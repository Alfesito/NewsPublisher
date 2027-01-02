import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildTikTokPostInfo,
  loadTikTokConfig,
  normalizeTikTokMode,
  pickTikTokPrivacyLevel,
  queryTikTokCreatorInfo,
  uploadVideoToTikTok,
} from "../scripts/lib/tiktok-upload.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ep-tt-"));
}

function writeAuthFiles(dir, { tokenScope = "video.upload,user.info.basic" } = {}) {
  const configPath = path.join(dir, "credentials.json");
  const tokenPath = path.join(dir, "token.json");
  fs.writeFileSync(configPath, JSON.stringify({
    client_key: "ck_test",
    client_secret: "cs_test",
  }));
  fs.writeFileSync(tokenPath, JSON.stringify({
    access_token: "tok_test",
    refresh_token: "rt_test",
    scope: tokenScope,
    expires_at: Date.now() + 60 * 60 * 1000,
    token_type: "Bearer",
  }));
  return { configPath, tokenPath };
}

test("normalizeTikTokMode acepta inbox/direct y alias", () => {
  assert.equal(normalizeTikTokMode(), "inbox");
  assert.equal(normalizeTikTokMode("inbox"), "inbox");
  assert.equal(normalizeTikTokMode("draft"), "inbox");
  assert.equal(normalizeTikTokMode("direct"), "direct");
  assert.equal(normalizeTikTokMode("publish"), "direct");
  assert.throws(() => normalizeTikTokMode("wat"), /Modo TikTok inválido/);
});

test("pickTikTokPrivacyLevel usa SELF_ONLY por defecto cuando está disponible", () => {
  const picked = pickTikTokPrivacyLevel("", { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"] });
  assert.equal(picked, "SELF_ONLY");
});

test("pickTikTokPrivacyLevel rechaza una opción no permitida", () => {
  assert.throws(
    () => pickTikTokPrivacyLevel("PUBLIC_TO_EVERYONE", { privacy_level_options: ["SELF_ONLY"] }),
    /no permitido/,
  );
});

test("buildTikTokPostInfo incluye caption como title y privacy_level", () => {
  const postInfo = buildTikTokPostInfo({
    caption: "Titular #ElPanoramax #Politica",
    privacyLevel: "SELF_ONLY",
  });
  assert.equal(postInfo.privacy_level, "SELF_ONLY");
  assert.equal(postInfo.title, "Titular #ElPanoramax #Politica");
});

test("queryTikTokCreatorInfo parsea respuesta", async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /creator_info\/query/);
    return new Response(JSON.stringify({
      data: {
        creator_username: "demo",
        creator_nickname: "Demo",
        privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"],
        comment_disabled: false,
        duet_disabled: true,
        stitch_disabled: false,
        max_video_post_duration_sec: 90,
      },
      error: { code: "ok", message: "" },
    }), { status: 200 });
  };
  const info = await queryTikTokCreatorInfo({ accessToken: "tok", fetchImpl });
  assert.equal(info.creatorUsername, "demo");
  assert.deepEqual(info.privacyLevelOptions, ["SELF_ONLY", "PUBLIC_TO_EVERYONE"]);
  assert.equal(info.duetDisabled, true);
  assert.equal(info.maxVideoPostDurationSec, 90);
});

test("uploadVideoToTikTok inbox no envía post_info pero conserva caption en resultado", async () => {
  const dir = tmpDir();
  const { configPath, tokenPath } = writeAuthFiles(dir);
  const videoPath = path.join(dir, "final.mp4");
  fs.writeFileSync(videoPath, "fake-video-bytes");

  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const u = String(url);
    if (u.includes("/inbox/video/init/")) {
      const body = JSON.parse(options.body);
      assert.ok(body.source_info);
      assert.equal(body.post_info, undefined);
      return new Response(JSON.stringify({
        data: { publish_id: "pub1", upload_url: "https://upload.example.com/u1" },
        error: { code: "ok", message: "" },
      }), { status: 200 });
    }
    if (u === "https://upload.example.com/u1") {
      assert.equal(options.method, "PUT");
      return new Response("", { status: 201 });
    }
    return new Response("not found", { status: 404 });
  };

  const result = await uploadVideoToTikTok({
    configPath,
    tokenPath,
    filePath: videoPath,
    caption: "Hola #ElPanoramax",
    mode: "inbox",
    fetchImpl,
  });

  assert.equal(result.mode, "inbox");
  assert.equal(result.publishId, "pub1");
  assert.equal(result.caption, "Hola #ElPanoramax");
  assert.equal(result.captionSent, "");
  assert.ok(calls.some((c) => c.url.includes("/inbox/video/init/")));
  assert.ok(!calls.some((c) => c.url.includes("/publish/video/init/")));
});

test("uploadVideoToTikTok direct consulta creator_info y envía post_info.title con caption/hashtags", async () => {
  const dir = tmpDir();
  const { configPath, tokenPath } = writeAuthFiles(dir, { tokenScope: "video.publish,user.info.basic" });
  const videoPath = path.join(dir, "final.mp4");
  fs.writeFileSync(videoPath, "fake-video-bytes");

  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const u = String(url);
    if (u.includes("/creator_info/query/")) {
      assert.equal(options.method, "POST");
      return new Response(JSON.stringify({
        data: {
          creator_username: "canal",
          creator_nickname: "Canal",
          privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
          comment_disabled: false,
          duet_disabled: false,
          stitch_disabled: false,
          max_video_post_duration_sec: 300,
        },
        error: { code: "ok", message: "" },
      }), { status: 200 });
    }
    if (u.includes("/post/publish/video/init/")) {
      const body = JSON.parse(options.body);
      assert.equal(body.post_info.title, "Titular duro\n\nDescripción\n\n#ElPanoramax #Venezuela");
      assert.equal(body.post_info.privacy_level, "SELF_ONLY");
      assert.equal(body.source_info.source, "FILE_UPLOAD");
      return new Response(JSON.stringify({
        data: { publish_id: "pub2", upload_url: "https://upload.example.com/u2" },
        error: { code: "ok", message: "" },
      }), { status: 200 });
    }
    if (u === "https://upload.example.com/u2") {
      return new Response("", { status: 201 });
    }
    return new Response("not found", { status: 404 });
  };

  const result = await uploadVideoToTikTok({
    configPath,
    tokenPath,
    filePath: videoPath,
    caption: "Titular duro\n\nDescripción\n\n#ElPanoramax #Venezuela",
    mode: "direct",
    privacyLevel: "SELF_ONLY",
    fetchImpl,
  });

  assert.equal(result.mode, "direct");
  assert.equal(result.publishId, "pub2");
  assert.equal(result.captionSent, "Titular duro\n\nDescripción\n\n#ElPanoramax #Venezuela");
  assert.equal(result.privacyLevel, "SELF_ONLY");
  assert.equal(result.creatorInfo.username, "canal");
  assert.ok(calls.find((c) => c.url.includes("/creator_info/query/")));
  assert.ok(calls.find((c) => c.url.includes("/post/publish/video/init/")));
});
