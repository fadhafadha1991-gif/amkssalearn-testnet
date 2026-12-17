'use strict';

/**
 * POST /api/pi-auth
 * Body: { "accessToken": "<token from Pi.authenticate()>" }
 * Returns: 200 { ok:true, uid, username }
 *
 * How verification works (Pi Platform API):
 *   GET https://api.minepi.com/v2/me
 *   Authorization: Bearer <user access token>
 *   -> 200 UserDTO { uid, credentials:{scopes, valid_until}, username? }
 *   -> 401 if the token is fake, tampered with or expired.
 * Docs: https://pi-apps.github.io/pi-sdk-docs/platform/PlatformAPI
 *       https://pi-apps.github.io/pi-sdk-docs/platform/Authentication
 *
 * About PI_API_KEY: the /me call above is authorized by the user's access
 * token, not by the app key (that is what Pi documents). The app key is the
 * server credential Pi issues in the Developer Portal for your app's other
 * server-side calls (payments, ads), and it must never reach the browser.
 * This function reads it from the environment and refuses to run without it,
 * so a half-configured deployment fails loudly instead of looking healthy.
 * If you ever want to drop that guard, delete the CONFIG block below.
 */

const PI_ME_URL = 'https://api.minepi.com/v2/me';
const PI_TIMEOUT_MS = 8000;
const MAX_TOKEN_LENGTH = 4096;
const MAX_BODY_BYTES = 16 * 1024;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    // Platform already read the stream: parse the string, never re-read.
    try {
      body = JSON.parse(body);
    } catch (e) {
      return { error: true };
    }
  } else if (body === undefined || body === null) {
    const raw = await readBody(req);
    if (!raw) return { error: true };
    try {
      body = JSON.parse(raw);
    } catch (e) {
      return { error: true };
    }
  }
  // JSON "null", numbers, strings and arrays are not valid bodies.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: true };
  return { body };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, {
      ok: false,
      code: 'BAD_METHOD',
      message: 'Use POST with a JSON body: {"accessToken":"..."}.'
    });
  }

  let parsed;
  try {
    parsed = await parseBody(req);
  } catch (e) {
    return send(res, 400, {
      ok: false,
      code: 'BAD_BODY',
      message: 'Request body could not be read.'
    });
  }
  if (parsed.error) {
    return send(res, 400, {
      ok: false,
      code: 'BAD_BODY',
      message: 'Request body must be JSON: {"accessToken":"..."}.'
    });
  }

  const token =
    typeof parsed.body.accessToken === 'string' ? parsed.body.accessToken.trim() : '';

  // 1) Missing or malformed token -> 400
  if (!token) {
    return send(res, 400, {
      ok: false,
      code: 'MISSING_TOKEN',
      message: 'accessToken is required.'
    });
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    return send(res, 400, {
      ok: false,
      code: 'MISSING_TOKEN',
      message: 'accessToken is not a valid Pi access token.'
    });
  }

  // 2) Server not configured -> 500 (the key stays on the server, never in the response)
  const apiKey = (process.env.PI_API_KEY || '').trim();
  if (!apiKey) {
    return send(res, 500, {
      ok: false,
      code: 'CONFIG',
      message:
        'PI_API_KEY is not set on the server. Add it in your hosting environment variables and redeploy.'
    });
  }

  // 3) Ask Pi who this token belongs to
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PI_TIMEOUT_MS);
  let response;
  let raw;
  try {
    response = await fetch(PI_ME_URL, {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    raw = await response.text();
  } catch (e) {
    clearTimeout(timer);
    return send(res, 502, {
      ok: false,
      code: 'PI_UNREACHABLE',
      message: 'The server could not reach the Pi Platform API. Try again shortly.'
    });
  }
  clearTimeout(timer);

  if (response.status === 401 || response.status === 403) {
    return send(res, 401, {
      ok: false,
      code: 'INVALID_TOKEN',
      message: 'Pi rejected this access token (invalid, expired or tampered with).'
    });
  }
  if (!response.ok) {
    return send(res, 502, {
      ok: false,
      code: 'PI_ERROR',
      message: 'The Pi Platform API answered with HTTP ' + response.status + '.'
    });
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return send(res, 502, {
      ok: false,
      code: 'PI_ERROR',
      message: 'The Pi Platform API returned a response that is not JSON.'
    });
  }

  const uid = data && (data.uid || (data.user && data.user.uid));
  const username =
    (data && (data.username || (data.user && data.user.username))) || null;

  if (!uid) {
    return send(res, 502, {
      ok: false,
      code: 'PI_ERROR',
      message: 'The Pi Platform API response did not contain a uid.'
    });
  }

  return send(res, 200, {
    ok: true,
    uid: String(uid),
    username: username ? String(username) : null
  });
};
