// POST /api/pi-complete
// المرحلة الثالثة: إكمال الخادم (Server-Side Completion) ثم تسليم ما دُفع مقابله.
// الجسم: { paymentId, txid, kind: 'unlock' | 'tip', itemId? | storyId+author+amount }
// الترويسة: Authorization: Bearer <access token>
//
// يستدعي  POST https://api.minepi.com/v2/payments/{paymentId}/complete  بالجسم { txid }
// بترويسة  Authorization: Key <PI_API_KEY>
//
// لا يُمنح أي وصول ولا يُسجَّل أي دعم إلا بعد نجاح هذا الطلب على الخادم.
// المرجع: https://pi-apps.github.io/pi-sdk-docs/platform/Payments

import { ok, handleError, requireMethod, readJson, HttpError, str } from './_lib/http.js';
import { requireUser } from './_lib/auth.js';
import { completePayment, hasServerApiKey } from './_lib/pi.js';
import { loadPaymentForUser } from './_lib/payments.js';
import { resolvePurchase } from './_lib/purchases.js';
import { getStore } from './_lib/store.js';

function deliver(store, user, purchase, { paymentId, txid, amount }) {
  if (purchase.kind === 'tip') {
    const tip = store.recordTip(user.uid, {
      paymentId,
      storyId: purchase.storyId,
      author: purchase.author,
      amount: amount ?? purchase.price,
    });
    store.savePayment(paymentId, {
      kind: 'tip',
      uid: user.uid,
      storyId: purchase.storyId,
      author: purchase.author,
      amount: amount ?? purchase.price,
      txid: txid ?? null,
      status: 'completed',
    });
    return { kind: 'tip', tip };
  }

  const record = store.grant(user.uid, purchase.itemId, {
    paymentId,
    amount: amount ?? purchase.price,
  });
  store.savePayment(paymentId, {
    kind: 'unlock',
    uid: user.uid,
    itemId: purchase.itemId,
    amount: amount ?? purchase.price,
    txid: txid ?? null,
    status: 'completed',
  });
  return { kind: 'unlock', record };
}

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return;
  try {
    const user = await requireUser(req);
    const body = await readJson(req);
    const paymentId = str(body.paymentId, { max: 200, field: 'معرّف الدفع (paymentId)' });
    const purchase = resolvePurchase(body);
    const store = getStore();

    const txid = str(body.txid, { max: 200, field: 'معرّف المعاملة (txid)' });

    if (!hasServerApiKey()) {
      throw new HttpError(503, 'server_not_configured', 'مفتاح PI_API_KEY غير مضبوط على الخادم.');
    }

    const payment = await loadPaymentForUser(paymentId, user, {
      price: purchase.price,
      itemId: purchase.itemId,
      kind: purchase.kind,
      txid,
    });

    // إكمال متكرّر لنفس الدفع: لا نعيد الاتصال بـ Pi، ونسلّم نفس النتيجة.
    if (payment.status?.developer_completed === true) {
      const result = deliver(store, user, purchase, {
        paymentId,
        txid,
        amount: payment.amount,
        });
      ok(res, {
        completed: true,
        alreadyCompleted: true,
        kind: purchase.kind,
        itemId: purchase.itemId ?? null,
        grantedAt: result.record?.grantedAt ?? result.tip?.at ?? null,
      });
      return;
    }

    const completion = await completePayment(paymentId, txid);
    if (!completion.ok) {
      const recheck = await loadPaymentForUser(paymentId, user, {
        price: purchase.price,
        itemId: purchase.itemId,
        kind: purchase.kind,
        txid,
      }).catch(() => null);
      if (recheck?.status?.developer_completed === true) {
        const result = deliver(store, user, purchase, {
          paymentId,
          txid,
          amount: recheck.amount,
            });
        ok(res, {
          completed: true,
          alreadyCompleted: true,
          kind: purchase.kind,
          itemId: purchase.itemId ?? null,
          grantedAt: result.record?.grantedAt ?? result.tip?.at ?? null,
        });
        return;
      }
      throw new HttpError(502, 'completion_failed', 'رفض Pi إكمال الدفع. لم يُمنح أي وصول.');
    }

    const result = deliver(store, user, purchase, {
      paymentId,
      txid,
      amount: completion.data?.amount ?? payment.amount,
    });

    ok(res, {
      completed: true,
      kind: purchase.kind,
      itemId: purchase.itemId ?? null,
      storyId: purchase.storyId ?? null,
      grantedAt: result.record?.grantedAt ?? result.tip?.at ?? null,
    });
  } catch (err) {
    handleError(res, err);
  }
}
