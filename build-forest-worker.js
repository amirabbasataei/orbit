// Usage: node build-forest-worker.js
//
// Generates worker-forest.js for ArvanCloud Edge Computing: one self-contained worker
// that serves the 3D forest game. three.min.js is inlined into the page, so there are
// no other files, CDNs or servers to deploy. worker.js (Orbit Hopper) is not touched.
const fs = require("fs"), path = require("path");

const dir = path.join(__dirname, "forest");
const lib = fs.readFileSync(path.join(dir, "three.min.js"), "utf8");
const page = fs.readFileSync(path.join(dir, "index.html"), "utf8");

const tag = '<script src="three.min.js"></script>';
if (!page.includes(tag)) throw new Error("three.min.js script tag not found in forest/index.html");
if (/<\/script/i.test(lib)) throw new Error("three.min.js contains </script and cannot be inlined as is");
const html = page.replace(tag, () => "<script>\n" + lib + "\n</script>");

const worker = `
const HTML = ${JSON.stringify(html)};

addEventListener("fetch", (event) => {
  event.respondWith(handle(event.request));
});

function handle(request) {
  const url = new URL(request.url);
  if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });
  return new Response(HTML, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" }
  });
}
`;

const out = path.join(__dirname, "worker-forest.js");
fs.writeFileSync(out, worker);
console.log("worker-forest.js generated: " + Math.round(fs.statSync(out).size / 1024) + " KB");
