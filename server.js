// خادم AmkssaLearn: يقدم التطبيق ويتحقق من دخول Pi (Node 18+، بدون مكتبات خارجية)
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const PI_API = process.env.PI_API_URL || "https://api.minepi.com/v2/me";
const SANDBOX = process.env.PI_SANDBOX === "1";
// الملفات المسموح بتقديمها فقط
const files = {
  "/": ["index.html", "text/html"],
  "/index.html": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/content.js": ["content.js", "text/javascript"],
  "/app.js": ["app.js", "text/javascript"],
  // مطلوب من Pi للتحقق من ملكية النطاق: يجب أن يُخدَّم من جذر الموقع
  "/validation-key.txt": ["validation-key.txt", "text/plain"],
};
const config = "window.PI_ENABLED = true;\nwindow.PI_SANDBOX = " + SANDBOX + ";\n";

const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

async function piAuth(req, res) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10000) return json(res, 413, { error: "too_large" });
  }
  let token;
  try { token = JSON.parse(raw).accessToken; } catch { return json(res, 400, { error: "bad_json" }); }
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) return json(res, 400, { error: "no_token" });
  try {
    const r = await fetch(PI_API, { headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return json(res, 401, { error: "invalid_token" });
    const u = await r.json();
    if (!u.uid) return json(res, 502, { error: "bad_reply" });
    json(res, 200, { uid: String(u.uid), username: String(u.username || "Pioneer") });
  } catch {
    json(res, 502, { error: "pi_unreachable" });
  }
}

http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (req.method === "DELETE" && url === "/api/pi-auth") { res.writeHead(204); return res.end(); }
  if (req.method === "POST" && url === "/api/pi-auth") return piAuth(req, res).catch(() => res.destroy());
  if (req.method === "GET") {
    if (url === "/config.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      return res.end(config);
    }
    if (Object.hasOwn(files, url)) {
      const [file, type] = files[url];
      res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
      return res.end(fs.readFileSync(path.join(__dirname, file)));
    }
  }
  res.writeHead(404);
  res.end("Not found");
}).listen(PORT, () => console.log("AmkssaLearn: http://localhost:" + PORT));
