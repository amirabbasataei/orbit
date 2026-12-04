// Usage:
//   API_URL=https://your-api-host node build-worker.js [file.html] [out.js]      (bash)
//   $env:API_URL='https://your-api-host'; node build-worker.js orbit.html        (PowerShell)
//   node build-worker.js forest/index.html worker-forest.js
//
// Generates a worker for ArvanCloud Edge Computing: serves the game HTML (local
// <script src> files are inlined) and proxies /api/* to the leaderboard server
// (server/server.js). Only the public API URL is embedded here - never DB credentials.
const fs = require("fs");
const path = require("path");

const file = process.argv[2] || "./orbit.html";
const out = process.argv[3] || "./worker.js";
const apiUrl = (process.env.API_URL || "").replace(/\/+$/, "");
const html = fs.readFileSync(file, "utf8").replace(/<script src="([^":]+)"><\/script>/g, (tag, src) => {
  const js = fs.readFileSync(path.join(path.dirname(file), src), "utf8");
  return "<script>" + js.replace(/<\/script/gi, "<\\/script") + "</script>";
});

const worker = `
const HTML = ${JSON.stringify(html)};
const API_URL = ${JSON.stringify(apiUrl)};

addEventListener("fetch", (event) => {
  event.respondWith(handle(event.request));
});

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

async function handle(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    if (!API_URL) return json({ error: "api_not_configured" }, 503);
    const headers = {};
    const ct = request.headers.get("content-type");
    const pid = request.headers.get("x-player-id");
    if (ct) headers["Content-Type"] = ct;
    if (pid) headers["X-Player-Id"] = pid;
    const init = { method: request.method, headers };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.text();
    try {
      const r = await fetch(API_URL + url.pathname + url.search, init);
      return new Response(await r.text(), {
        status: r.status,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: "upstream_unreachable" }, 502);
    }
  }
  return new Response(HTML, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" }
  });
}
`;

fs.writeFileSync(out, worker);

console.log("Generated " + out + " from " + file + " (" + Math.round(worker.length / 1024) + " KB)");
