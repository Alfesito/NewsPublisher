import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildInstagramContainerParams,
  loadInstagramConfig,
  uploadVideoToInstagramReel,
} from "../scripts/lib/instagram-upload.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ep-ig-"));
}

test("loadInstagramConfig lee ig_user_id desde page.json (fallback)", () => {
  const dir = tmpDir();
  const fb = path.join(dir, "page.json");
  fs.writeFileSync(fb, JSON.stringify({ page_id: "1", ig_user_id: "1789", key: "token-abc-xyz" }));
  const cfg = loadInstagramConfig({ configPath: path.join(dir, "missing.json"), fallbackConfigPath: fb, env: {} });
  assert.equal(cfg.igUserId, "1789");
  assert.equal(cfg.pageId, "1");
  assert.equal(cfg.accessToken, "token-abc-xyz");
});

test("buildInstagramContainerParams crea params de reel resumable", () => {
  const p = buildInstagramContainerParams({ accessToken: "t", caption: "hola", shareToFeed: true });
  assert.equal(p.media_type, "REELS");
  assert.equal(p.upload_type, "resumable");
  assert.equal(p.caption, "hola");
  assert.equal(p.share_to_feed, "true");
});

test("uploadVideoToInstagramReel hace container/upload/status/publish", async () => {
  const dir = tmpDir();
  const configPath = path.join(dir, "account.json");
  const videoPath = path.join(dir, "final.mp4");
  fs.writeFileSync(configPath, JSON.stringify({ ig_user_id: "1789", page_access_token: "tok" }));
  fs.writeFileSync(videoPath, "fake-video-bytes");

  const calls = [];
  let statusChecks = 0;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const u = String(url);
    if (u.endsWith("/1789/media") && options.method === "POST") {
      return new Response(JSON.stringify({ id: "ctr1", uri: "https://rupload.facebook.com/ig-api-upload/v20.0/ctr1" }), { status: 200 });
    }
    if (u.startsWith("https://rupload.facebook.com/ig-api-upload/")) {
      assert.equal(options.headers.Authorization, "OAuth tok");
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (u.includes("/ctr1?fields=status_code")) {
      statusChecks += 1;
      const code = statusChecks < 2 ? "IN_PROGRESS" : "FINISHED";
      return new Response(JSON.stringify({ status_code: code }), { status: 200 });
    }
    if (u.endsWith("/1789/media_publish")) {
      const body = JSON.parse(options.body);
      assert.equal(body.creation_id, "ctr1");
      return new Response(JSON.stringify({ id: "media99" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const result = await uploadVideoToInstagramReel({
    configPath,
    filePath: videoPath,
    caption: "caption",
    pollIntervalMs: 1,
    maxPolls: 5,
    fetchImpl,
  });

  assert.equal(result.containerId, "ctr1");
  assert.equal(result.mediaId, "media99");
  assert.equal(result.statusCode, "FINISHED");
  assert.ok(calls.some((c) => c.url.includes("/media_publish")));
});
