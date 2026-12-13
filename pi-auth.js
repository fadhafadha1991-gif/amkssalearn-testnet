// ضع هذا الملف في المسار: api/pi-auth.js
// أضف في Vercel > Settings > Environment Variables:
//   SESSION_SECRET  (نص عشوائي طويل، 32 حرفاً على الأقل)
//   APP_ORIGIN      (رابط موقعك الثابت، مثل https://your-app.vercel.app)
const crypto = require("crypto");

const MAX_AGE = 60 * 60 * 24; // يوم واحد

const sign = (data) =>
  crypto.createHmac("sha256", process.env.SESSION_SECRET).update(data).digest("base64url");

const cookie = (value, maxAge) =>
  `amk_session=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${maxAge}`;

function readSession(req) {
  const match = /(?:^|;\s*)amk_session=([^;]+)/.exec(req.headers.cookie || "");
  if (!match) return null;
  const [data, mac] = match[1].split(".");
  if (!data || !mac) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(data));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const session = JSON.parse(Buffer.from(data, "base64url").toString());
  return session.exp > Date.now() ? session : null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32 || !process.env.APP_ORIGIN) {
    return res.status(500).json({ error: "server_not_configured" });
  }

  if (req.method === "GET") {
    const s = readSession(req);
    return s ? res.status(200).json({ uid: s.uid, username: s.username }) : res.status(401).end();
  }

  // حماية من الطلبات القادمة من مواقع أخرى
  if (req.headers.origin !== process.env.APP_ORIGIN) return res.status(403).end();

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", cookie("", 0));
    return res.status(204).end();
  }
  if (req.method !== "POST") return res.status(405).end();

  const token = req.body && req.body.accessToken;
  if (typeof token !== "string" || !token) return res.status(400).end();

  try {
    const r = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return res.status(401).end();
    const { uid, username } = await r.json();
    if (!uid) return res.status(401).end();

    const data = Buffer.from(
      JSON.stringify({ uid, username, exp: Date.now() + MAX_AGE * 1000 })
    ).toString("base64url");
    res.setHeader("Set-Cookie", cookie(`${data}.${sign(data)}`, MAX_AGE));
    return res.status(200).json({ uid, username });
  } catch {
    return res.status(502).json({ error: "pi_unreachable" });
  }
};
