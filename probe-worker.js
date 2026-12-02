// Diagnostic worker for ArvanCloud Edge Computing - paste it into a NEW test app in the panel
// (not the game's app), publish, then open its arvanedge.ir address.
//
//   https://<your-app>.arvanedge.ir/                          -> what the runtime offers
//   https://<your-app>.arvanedge.ir/?host=<DB_HOST>&port=5432  -> also tries raw TCP to the DB host
//
// It never reads or prints environment variable VALUES (only their existence) and never
// needs the DB password. Delete the test app afterwards.
addEventListener("fetch", (event) => {
  event.respondWith(probe(event.request));
});

const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + " timeout")), ms))]);

async function probe(request) {
  const url = new URL(request.url);
  const out = { time: new Date().toISOString() };

  out.globals = Object.getOwnPropertyNames(globalThis).sort();
  out.types = {};
  for (const n of ["connect", "Deno", "Bun", "process", "require", "Buffer", "WebSocket", "caches",
    "Cache", "EdgeRuntime", "navigator", "XMLHttpRequest", "WebAssembly", "TextEncoder",
    "ReadableStream", "WritableStream", "TransformStream", "crypto", "structuredClone",
    "FormData", "URLSearchParams", "HTMLRewriter", "setTimeout", "BigInt"]) {
    out.types[n] = typeof globalThis[n];
  }
  out.types.crypto_subtle = typeof (globalThis.crypto && globalThis.crypto.subtle);
  out.types.env = typeof env;                       // bare identifier: safe even if undeclared
  try { if (typeof env === "object" && env) out.envKeys = Object.keys(env); } catch (e) { out.envKeys = String(e); }
  try { out.navigator = typeof navigator === "object" ? Object.getOwnPropertyNames(Object.getPrototypeOf(navigator)).concat(Object.keys(navigator)) : null; } catch (e) {}

  // can the runtime import node built-ins / remote modules? (would open a TCP route)
  out.imports = {};
  for (const spec of ["node:net", "node:tls", "node:dns", "node:buffer", "https://esm.sh/pg-protocol@1.7.0"]) {
    try {
      const m = await withTimeout(import(spec), 6000, "import");
      out.imports[spec] = "OK: " + Object.keys(m).slice(0, 8).join(",");
    } catch (e) { out.imports[spec] = "ERR " + (e && e.message); }
  }

  // does localStorage persist between requests / PoPs? (hit this URL several times)
  try {
    const n = Number(localStorage.getItem("probe_n") || 0) + 1;
    localStorage.setItem("probe_n", String(n));
    out.localStorageCounter = n;
  } catch (e) { out.localStorageCounter = "ERR " + (e && e.message); }

  // outbound HTTPS works?
  try {
    const r = await withTimeout(fetch("https://example.com/"), 5000, "fetch");
    out.outboundFetch = r.status;
  } catch (e) { out.outboundFetch = "ERR " + e.message; }

  // raw TCP candidates, only when ?host= is given
  const host = url.searchParams.get("host");
  const port = Number(url.searchParams.get("port") || 5432);
  if (host) {
    out.tcp = {};
    const attempts = {
      "connect({hostname,port}) (cloudflare:sockets style)": async () => {
        if (typeof connect !== "function") return "not available";
        const s = connect({ hostname: host, port });
        if (s.opened) await withTimeout(s.opened, 6000, "open");
        try { s.close(); } catch (e) {}
        return "OPENED";
      },
      "connect(host:port string)": async () => {
        if (typeof connect !== "function") return "not available";
        const s = connect(host + ":" + port);
        if (s.opened) await withTimeout(s.opened, 6000, "open");
        try { s.close(); } catch (e) {}
        return "OPENED";
      },
      "Deno.connect": async () => {
        if (typeof Deno === "undefined" || !Deno.connect) return "not available";
        const c = await withTimeout(Deno.connect({ hostname: host, port }), 6000, "open");
        try { c.close(); } catch (e) {}
        return "OPENED";
      },
      "import('node:net').connect": async () => {
        const net = await import("node:net");
        const mod = net.default || net;
        await withTimeout(new Promise((res, rej) => {
          const s = mod.connect({ host, port }, () => { s.destroy(); res(); });
          s.on("error", rej);
        }), 6000, "open");
        return "OPENED";
      },
    };
    for (const [name, fn] of Object.entries(attempts)) {
      try { out.tcp[name] = await fn(); } catch (e) { out.tcp[name] = "ERR " + (e && e.message); }
    }
  }

  return new Response(JSON.stringify(out, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
