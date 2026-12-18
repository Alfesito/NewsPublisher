import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildFacebookReelFinishParams,
  buildFacebookReelStartParams,
  loadFacebookConfig,
  normalizeFacebookVideoState,
  uploadVideoToFacebookReel,
} from "../scripts/lib/facebook-upload.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ep-fb-"));
}

test("loadFacebookConfig lee page_id y token (key) desde JSON", () => {
  const dir = tmpDir();
  const configPath = path.join(dir, "page.json");
  fs.writeFileSync(configPath, JSON.stringify({ page_id: "123", key: "token-abc-xyz" }));
  const cfg = loadFacebookConfig({ configPath, env: {} });
  assert.equal(cfg.pageId, "123");
  assert.equal(cfg.accessToken, "token-abc-xyz");
  assert.equal(cfg.tokenPreview, "toke...-xyz");
});

test("loadFacebookConfig acepta variables de entorno", () => {
  const cfg = loadFacebookConfig({
    configPath: path.join(tmpDir(), "missing.json"),
    env: { FACEBOOK_PAGE_ID: "p1", FACEBOOK_PAGE_ACCESS_TOKEN: "secret-token" },
  });
  assert.equal(cfg.pageId, "p1");
  assert.equal(cfg.accessToken, "secret-token");
});

test("normalizeFacebookVideoState usa DRAFT por defecto y valida", () => {
  assert.equal(normalizeFacebookVideoState(), "DRAFT");
  assert.equal(normalizeFacebookVideoState("draft"), "DRAFT");
  assert.equal(normalizeFacebookVideoState("PUBLISHED"), "PUBLISHED");
  assert.throws(() => normalizeFacebookVideoState("PRIVATE"), /state inválido/);
});

test("build params incluyen fase y estado correcto", () => {
  const start = buildFacebookReelStartParams({ accessToken: "t" });
  assert.deepEqual(start, { upload_phase: "start", access_token: "t" });

  const finish = buildFacebookReelFinishParams({
    accessToken: "t",
    videoId: "vid1",
    videoState: "DRAFT",
    title: "Hola",
    description: "Desc",
  });
  assert.equal(finish.upload_phase, "finish");
  assert.equal(finish.video_id, "vid1");
  assert.equal(finish.video_state, "DRAFT");
  assert.equal(finish.title, "Hola");
  assert.equal(finish.description, "Desc");
});

test("uploadVideoToFacebookReel hace start/upload/finish como DRAFT", async () => {
  const dir = tmpDir();
  const configPath = path.join(dir, "page.json");
  const videoPath = path.join(dir, "final.mp4");
  fs.writeFileSync(configPath, JSON.stringify({ page_id: "123", page_access_token: "tok" }));
  fs.writeFileSync(videoPath, "fake-video-bytes");

  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/video_reels") && !String(url).includes("rupload")) {
      const body = JSON.parse(options.body);
      if (body.upload_phase === "start") {
        return new Response(JSON.stringify({ video_id: "vid99", upload_url: "https://rupload.facebook.com/video-upload/vid99" }), { status: 200 });
      }
      if (body.upload_phase === "finish") {
        assert.equal(body.video_state, "DRAFT");
        assert.equal(body.video_id, "vid99");
        return new Response(JSON.stringify({ success: true, post_id: "post1" }), { status: 200 });
      }
    }
    if (String(url).startsWith("https://rupload.facebook.com/video-upload/vid99")) {
      assert.equal(options.headers.offset, "0");
      assert.equal(options.headers.file_size, String("fake-video-bytes".length));
      assert.equal(options.headers.Authorization, "OAuth tok");
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (String(url).includes("/vid99?fields=status")) {
      return new Response(JSON.stringify({ status: { uploading_phase: { status: "complete" } } }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const result = await uploadVideoToFacebookReel({
    configPath,
    filePath: videoPath,
    title: "Titular",
    description: "Desc",
    videoState: "DRAFT",
    fetchImpl,
  });

  assert.equal(result.videoId, "vid99");
  assert.equal(result.pageId, "123");
  assert.equal(result.videoState, "DRAFT");
  assert.equal(result.postId, "post1");
  assert.equal(calls.filter((c) => c.url.includes("/video_reels")).length, 2);
  assert.equal(calls.filter((c) => c.url.includes("rupload.facebook.com")).length, 1);
});
