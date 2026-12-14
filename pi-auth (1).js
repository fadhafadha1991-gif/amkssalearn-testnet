module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const { accessToken } = req.body || {};
  if (!accessToken) return res.status(400).json({ error: 'no token' });
  try {
    const r = await fetch('https://api.minepi.com/v2/me', {
      headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (!r.ok) return res.status(401).json({ error: 'invalid token' });
    const me = await r.json();
    res.status(200).json({ uid: me.uid, username: me.username });
  } catch (e) {
    res.status(502).json({ error: 'pi unreachable' });
  }
};
