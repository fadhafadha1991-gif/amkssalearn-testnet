module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "DELETE") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  try {
    const token = req.body && req.body.accessToken;
    if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) {
      return res.status(400).json({ error: "no_token" });
    }
    const r = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return res.status(401).json({ error: "invalid_token" });
    const u = await r.json();
    if (!u.uid) return res.status(502).json({ error: "bad_reply" });
    return res.status(200).json({ uid: String(u.uid), username: String(u.username || "Pioneer") });
  } catch {
    return res.status(502).json({ error: "pi_unreachable" });
  }
};
