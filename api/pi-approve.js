// POST /api/pi-approve
// المرحلة الأولى: موافقة الخادم (Server-Side Approval).
// الجسم: { paymentId, kind: 'unlock' | 'tip', itemId? | storyId+author+amount }
// الترويسة: Authorization: Bearer <access token>
//
// يستدعي  POST https://api.minepi.com/v2/payments/{paymentId}/approve
// بترويسة  Authorization: Key <PI_API_KEY>
//
// المرجع: https://pi-apps.github.io/pi-sdk-docs/platform/Payments

import { ok, handleError, requireMethod, readJson, HttpError, str } from './_lib/http.js';
import { requireUser } from './_lib/auth.js';
import { approvePayment, hasServerApiKey } from './_lib/pi.js';
import { loadPaymentForUser } from './_lib/payments.js';
import { resolvePurchase } from './_lib/purchases.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return;
  try {
    const user = await requireUser(req);
    const body = await readJson(req);
    const paymentId = str(body.paymentId, { max: 200, field: 'معرّف الدفع (paymentId)' });
    const purchase = resolvePurchase(body);

    if (!hasServerApiKey()) {
      throw new HttpError(503, 'server_not_configured', 'مفتاح PI_API_KEY غير مضبوط على الخادم.');
    }

    const payment = await loadPaymentForUser(paymentId, user, {
      price: purchase.price,
      itemId: purchase.itemId,
      kind: purchase.kind,
    });

    if (payment.status?.developer_approved === true) {
      ok(res, {
        approved: true,
        alreadyApproved: true,
        kind: purchase.kind,
        paymentId,
        amount: payment.amount,
      });
      return;
    }

    const approval = await approvePayment(paymentId);
    if (!approval.ok) {
      // قد تكون الموافقة سابقة ونجحت رغم شكل الخطأ: نتحقق مرة أخرى قبل الرفض.
      const recheck = await loadPaymentForUser(paymentId, user, {
        price: purchase.price,
        itemId: purchase.itemId,
        kind: purchase.kind,
      }).catch(() => null);
      if (recheck?.status?.developer_approved === true) {
        ok(res, {
          approved: true,
          alreadyApproved: true,
          kind: purchase.kind,
          paymentId,
          amount: recheck.amount,
        });
        return;
      }
      throw new HttpError(502, 'approval_failed', 'رفض Pi الموافقة على الدفع.');
    }

    ok(res, {
      approved: true,
      kind: purchase.kind,
      paymentId,
      itemId: purchase.itemId ?? null,
      amount: approval.data?.amount ?? payment.amount,
    });
  } catch (err) {
    handleError(res, err);
  }
}
