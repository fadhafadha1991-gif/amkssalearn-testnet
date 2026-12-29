#!/usr/bin/env node
// خادم محلي للتطوير فقط: يقدّم الملفات الثابتة + دوال api/*.js بنفس توقيع Vercel.
// التشغيل:  npm run dev   ثم افتح http://127.0.0.1:4321
//
// هذا الملف ليس جزءاً من نشر الإنتاج على Vercel (Vercel يتعرف على api/ تلقائياً).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '127.0.0.1';

// قراءة .env المحلي إن وُجد (بدون أي مكتبات خارجية).
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadDotEnv();

// للتشغيل المحلي: احتفظ بالفتحات في ملف حتى تبقى بعد إعادة التشغيل.
if (!process.env.STORE_DRIVER) process.env.STORE_DRIVER = 'file';
if (!process.env.STORE_FILE) process.env.STORE_FILE = path.join(ROOT, '.local-store.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const handlerCache = new Map();

async function loadHandler(name) {
  if (handlerCache.has(name)) return handlerCache.get(name);
  const file = path.join(ROOT, 'api', `${name}.js`);
  if (!fs.existsSync(file)) return null;
  const mod = await import(pathToFileURL(file).href);
  const fn = mod.default || mod.handler;
  if (typeof fn !== 'function') return null;
  handlerCache.set(name, fn);
  return fn;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  // SPA fallback
  const index = path.join(ROOT, 'index.html');
  if (fs.existsSync(index)) {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    fs.createReadStream(index).pipe(res);
    return;
  }
  res.writeHead(404).end('Not found');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    const name = pathname.slice('/api/'.length).replace(/\/+$/, '');
    if (!/^[a-z0-9-]+$/.test(name)) {
      sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'غير موجود.' } });
      return;
    }
    let handler;
    try {
      handler = await loadHandler(name);
    } catch (err) {
      console.error('[dev-server] فشل تحميل الدالة', name, err);
      sendJson(res, 500, { ok: false, error: { code: 'handler_load_failed', message: 'خطأ داخلي.' } });
      return;
    }
    if (!handler) {
      sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'غير موجود.' } });
      return;
    }
    try {
      await handler(req, res);
    } catch (err) {
      console.error('[dev-server]', err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: { code: 'server_error', message: 'خطأ غير متوقع.' } });
      }
    }
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`amkssacineai — خادم محلي على http://${HOST}:${PORT}`);
  console.log(`  PI_SANDBOX=${process.env.PI_SANDBOX ?? 'true'}  PI_API_KEY=${process.env.PI_API_KEY ? 'مضبوط' : 'غير مضبوط'}`);
  console.log(`  STORE_DRIVER=${process.env.STORE_DRIVER}`);
});
