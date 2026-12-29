// POST /api/pi-auth
// الجسم: { accessToken }
// يتحقق من الرمز عبر  GET https://api.minepi.com/v2/me  (Authorization: Bearer <token>)
// ويعيد { uid, username } كما يقرّره Pi — لا كما يقوله المتصفح.
//
// المرجع: https://pi-apps.github.io/pi-sdk-docs/platform/PlatformAPI

import { ok, handleError, requireMethod, readJson, HttpError, str } from './_lib/http.js';
import { getMe } from './_lib/pi.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return;
  try {
    const body = await readJson(req);
    const accessToken = str(body.accessToken, { max: 4096, field: 'رمز الدخول (accessToken)' });

    const result = await getMe(accessToken);

    if (result.status === 401 || result.status === 403) {
      throw new HttpError(401, 'invalid_token', 'رمز الدخول مرفوض من Pi.');
    }
    if (!result.ok) {
      throw new HttpError(502, 'pi_unavailable', 'تعذّر التحقق من الرمز لدى Pi. حاول لاحقاً.');
    }
    const data = result.data || {};
    const uid = typeof data.uid === 'string' ? data.uid : '';
    if (!uid) {
      throw new HttpError(502, 'pi_bad_response', 'رد Pi لا يحتوي على معرّف مستخدم.');
    }
    ok(res, {
      uid,
      username: typeof data.username === 'string' ? data.username : null,
      scopes: Array.isArray(data.credentials?.scopes) ? data.credentials.scopes : [],
    });
  } catch (err) {
    handleError(res, err);
  }
}
