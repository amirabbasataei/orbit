// Usage:
//   API_URL=https://your-api-host node build-worker.js [file.html]      (bash)
//   $env:API_URL='https://your-api-host'; node build-worker.js orbit.html  (PowerShell)
//
// Generates worker.js for ArvanCloud Edge Computing: serves the game HTML and proxies
// /api/* to the leaderboard server (server/server.js). Only the public API URL is
// embedded here - never database credentials.
const fs = require("fs");

const file = process.argv[2] || "./orbit.html";
const apiUrl = (process.env.API_URL || "").replace(/\/+$/, "");
const html = fs.readFileSync(file, "utf8");

if (!apiUrl) console.warn("WARNING: API_URL is not set - /api/* will answer 503 (the game still works, without the online leaderboard).");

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

fs.writeFileSync("./worker.js", worker);

console.log("Worker generated successfully from " + file + (apiUrl ? " (API: " + apiUrl + ")" : ""));
