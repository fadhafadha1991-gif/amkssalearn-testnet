// GET /api/pi-entitlements
// يعيد العناصر المفتوحة للمستخدم الحالي من مخزن الخادم (مرجع الحقيقة).
// الواجهة تستدعيه عند كل تحميل، حتى تبقى الفتحات بعد إعادة تحميل الصفحة.

import { ok, handleError, requireMethod } from './_lib/http.js';
import { requireUser } from './_lib/auth.js';
import { getStore } from './_lib/store.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return;
  try {
    const user = await requireUser(req);
    const store = getStore();
    ok(res, {
      uid: user.uid,
      driver: store.driver,
      items: store.list(user.uid).map((entry) => entry.itemId),
      records: store.list(user.uid),
    });
  } catch (err) {
    handleError(res, err);
  }
}
