
const fs = require("fs");

const html = fs.readFileSync("./index.html", "utf8");

const worker = `
addEventListener("fetch", (event) => {
  event.respondWith(
    new Response(${JSON.stringify(html)}, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8"
      }
    })
  );
});
`;

fs.writeFileSync("./worker.js", worker);

console.log("Worker generated successfully.");
