// GET /api/config
// حالة الخادم للواجهة (شاشة الإعدادات). لا يكشف أي سرّ.

import { ok, handleError, requireMethod } from './_lib/http.js';
import { getStore } from './_lib/store.js';
import { hasServerApiKey } from './_lib/pi.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return;
  try {
    const sandbox = String(process.env.PI_SANDBOX ?? 'true').trim().toLowerCase() !== 'false';
    ok(res, {
      app: 'amkssacineai',
      version: '0.1.0-prototype',
      sandbox,
      network: sandbox ? 'Pi Testnet' : 'Pi Network',
      apiKeyConfigured: hasServerApiKey(),
      store: getStore().driver,
      time: new Date().toISOString(),
    });
  } catch (err) {
    handleError(res, err);
  }
}
