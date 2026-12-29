// GET /api/pi-ledger
// سجل دعم الكتّاب للمستخدم الحالي (كل دفعة: القصة، الكاتب، المبلغ).
// ملاحظة: التحويل الفعلي للكاتب يدوي في هذا النموذج — راجع README.

import { ok, handleError, requireMethod } from './_lib/http.js';
import { requireUser } from './_lib/auth.js';
import { getStore } from './_lib/store.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return;
  try {
    const user = await requireUser(req);
    const store = getStore();
    const tips = store.listTips(user.uid);
    const total = tips.reduce((sum, tip) => sum + (Number(tip.amount) || 0), 0);
    ok(res, {
      uid: user.uid,
      driver: store.driver,
      count: tips.length,
      total: Math.round(total * 10000) / 10000,
      tips,
    });
  } catch (err) {
    handleError(res, err);
  }
}
