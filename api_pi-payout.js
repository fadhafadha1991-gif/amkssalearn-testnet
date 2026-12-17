'use strict';

/**
 * POST /api/pi-payout  -  App-to-User (A2U) payout, Pi Testnet only.
 *
 * Sends Test-Pi from the app wallet to a user's Pi wallet.
 *
 * SDK: pi-backend (npm), the official Node.js SDK listed on
 *   https://pi-apps.github.io/pi-sdk-docs/platform/PaymentsAdvanced
 *   https://github.com/pi-apps/pi-nodejs
 *
 * The three SDK calls that make up one A2U payment (0.1.3 README, "Overall flow"):
 *   const pi = new PiNetwork(PI_API_KEY, PI_APP_WALLET_SEED);
 *   const paymentId = await pi.createPayment({ amount, memo, metadata, uid });
 *   const txid      = await pi.submitPayment(paymentId);   // signs + sends on chain
 *   const payment   = await pi.completePayment(paymentId, txid);
 * `submitPayment` is the call that actually moves Pi: it builds the Stellar
 * payment transaction, signs it with the app wallet seed and submits it to the
 * Pi Horizon server. `completePayment` tells the Pi backend the txid.
 *
 * Security rules enforced here:
 *   - POST only, admin bearer token from PAYOUT_ADMIN_TOKEN (timing-safe compare).
 *   - PI_API_KEY and the wallet seed come from env only. The seed is never
 *     logged, echoed or returned; only a redacted fingerprint is logged.
 *   - Refuses to run unless PI_PAYOUT_NETWORK=testnet, and additionally refuses
 *     any payment whose Pi record is not on "Pi Testnet" before submitting it,
 *     so a misconfigured deployment cannot move real Pi.
 *   - One attempt per idempotency key, ever. A key that reached the Pi API is
 *     never reused, so a retry cannot double-pay.
 *
 * Env:
 *   PI_API_KEY            app server API key (Pi Developer Portal)
 *   PI_APP_WALLET_SEED    app wallet secret seed (S..., 56 chars). Secret.
 *   PAYOUT_ADMIN_TOKEN    bearer token the caller must present. Secret.
 *   MAX_PAYOUT            max amount per transfer, in Pi (e.g. 0.5)
 *   PI_PAYOUT_NETWORK     must be exactly "testnet"
 *   PAYOUT_STORE          memory (default, local only) | kv | postgres
 */

const crypto = require('crypto');
const { createStore } = require('../lib/payout-store');
const { createPiClient } = require('../lib/payout-sdk');

const TESTNET_LABEL = 'Pi Testnet';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_MEMO_CHARS = 100;
const MAX_METADATA_BYTES = 2048;
const MIN_AMOUNT = 0.0000001; // 1e-7: Pi amounts carry at most 7 decimals
const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ADDRESS_RE = /^G[A-Z2-7]{55}$/;
const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

class PayoutError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

/* ------------------------------------------------------------------ config */

function readConfig(env) {
  const source = env || process.env;
  const str = (name) => String(source[name] == null ? '' : source[name]).trim();

  const maxRaw = str('MAX_PAYOUT');
  const maxNumber = Number(maxRaw);
  const maxPayout =
    maxRaw !== '' && Number.isFinite(maxNumber) && maxNumber > 0 ? maxNumber : null;

  return {
    apiKey: str('PI_API_KEY'),
    seed: str('PI_APP_WALLET_SEED'),
    adminToken: str('PAYOUT_ADMIN_TOKEN'),
    maxPayout,
    network: str('PI_PAYOUT_NETWORK').toLowerCase(),
    storeKind: str('PAYOUT_STORE').toLowerCase() || 'memory'
  };
}

/**
 * Startup guard: called once when the module is loaded (cold start).
 * A deployment without the app wallet seed is broken, so it fails loudly here
 * instead of returning a vague error on the first payout request.
 * The message names the variable and never contains the value.
 */
function assertStartupConfig(env) {
  const config = readConfig(env);
  const problems = [];

  if (!config.seed) {
    problems.push('PI_APP_WALLET_SEED is not set (the app wallet secret seed, S..., 56 chars).');
  } else if (config.seed.length !== 56 || config.seed.charAt(0) !== 'S') {
    problems.push(
      'PI_APP_WALLET_SEED does not look like a Pi wallet secret seed (must be 56 chars and start with "S").'
    );
  }

  if (problems.length) {
    const message =
      'api/pi-payout.js cannot start: ' +
      problems.join(' ') +
      ' Set it in Vercel > Settings > Environment Variables, then redeploy.';
    console.error('[pi-payout] STARTUP FAILED: ' + message);
    throw new Error(message);
  }

  console.log(
    '[pi-payout] startup ok (network flag: ' +
      (config.network || 'unset') +
      ', store: ' +
      config.storeKind +
      ', wallet fingerprint: ' +
      walletFingerprint(config.seed) +
      ')'
  );
  return config;
}

/** Redacted, non-reversible marker for the seed, safe to log. */
function walletFingerprint(seed) {
  if (!seed) return 'none';
  return 'sha256:' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);
}

/* ----------------------------------------------------------------- helpers */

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
      return null;
    }
  } else if (body === undefined || body === null) {
    const raw = await readBody(req);
    if (!raw) return null;
    try {
      body = JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  return body;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function bearerToken(req) {
  const header = req.headers && (req.headers.authorization || req.headers.Authorization);
  if (typeof header !== 'string') return '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* -------------------------------------------------------------- validation */

/**
 * Pure input validation. Throws PayoutError(400) on anything the caller can fix.
 * Returns a normalised payout request.
 */
function validatePayoutInput(input, config) {
  if (!isPlainObject(input)) {
    throw new PayoutError(400, 'BAD_BODY', 'Request body must be a JSON object.');
  }

  // --- recipient -----------------------------------------------------------
  const uid = typeof input.uid === 'string' ? input.uid.trim() : '';
  const walletAddressRaw =
    typeof input.walletAddress === 'string' ? input.walletAddress.trim().toUpperCase() : '';

  if (walletAddressRaw && !ADDRESS_RE.test(walletAddressRaw)) {
    throw new PayoutError(
      400,
      'INVALID_WALLET_ADDRESS',
      'walletAddress must be a Pi wallet address: 56 characters starting with G.'
    );
  }
  if (!uid) {
    throw new PayoutError(
      400,
      'UID_REQUIRED_FOR_A2U',
      walletAddressRaw
        ? 'The Pi A2U API sends by user uid, not by address: pass the recipient uid. walletAddress is only cross-checked against the address Pi returns.'
        : 'uid is required: the Pi A2U API identifies the recipient by app user uid.'
    );
  }
  if (!UID_RE.test(uid)) {
    throw new PayoutError(400, 'INVALID_UID', 'uid must be 1-64 characters of A-Z, a-z, 0-9, "_" or "-".');
  }

  // --- amount --------------------------------------------------------------
  let amount = input.amount;
  if (typeof amount === 'string' && amount.trim() !== '') amount = Number(amount);
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new PayoutError(400, 'INVALID_AMOUNT', 'amount must be a finite number of Pi.');
  }
  if (amount <= 0) {
    throw new PayoutError(400, 'INVALID_AMOUNT', 'amount must be greater than 0.');
  }
  if (amount < MIN_AMOUNT) {
    throw new PayoutError(400, 'INVALID_AMOUNT', 'amount is below the smallest payable unit (' + MIN_AMOUNT + ' Pi).');
  }
  // String(1.5e-7) is "1.5e-7", so counting characters after "." misses it:
  // compare against the value rounded to 7 decimals instead.
  if (Number(amount.toFixed(7)) !== amount) {
    throw new PayoutError(400, 'INVALID_AMOUNT', 'amount may have at most 7 decimal places.');
  }
  if (config.maxPayout === null) {
    throw new PayoutError(
      503,
      'CONFIG',
      'MAX_PAYOUT is not set on the server. Set it (max Pi per transfer) and redeploy.'
    );
  }
  if (amount > config.maxPayout) {
    throw new PayoutError(
      400,
      'AMOUNT_ABOVE_MAX',
      'amount exceeds the per-transfer limit set by MAX_PAYOUT (' + config.maxPayout + ' Pi).'
    );
  }

  // --- memo ----------------------------------------------------------------
  const memo = typeof input.memo === 'string' ? input.memo.trim() : '';
  if (!memo) {
    throw new PayoutError(400, 'INVALID_MEMO', 'memo is required: it is what the user sees in their wallet.');
  }
  if (memo.length > MAX_MEMO_CHARS) {
    throw new PayoutError(400, 'INVALID_MEMO', 'memo must be at most ' + MAX_MEMO_CHARS + ' characters.');
  }

  // --- idempotency key -----------------------------------------------------
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (!idempotencyKey) {
    throw new PayoutError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'idempotencyKey is required (body field or Idempotency-Key header). Use a new value for every payout you intend to send.'
    );
  }
  if (!KEY_RE.test(idempotencyKey)) {
    throw new PayoutError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'idempotencyKey must be 8-128 characters of A-Z, a-z, 0-9, "_", "-", "." or ":".'
    );
  }

  // --- metadata (optional, passed through to Pi) ---------------------------
  let metadata = input.metadata;
  if (metadata === undefined || metadata === null) {
    metadata = {};
  }
  if (!isPlainObject(metadata)) {
    throw new PayoutError(400, 'INVALID_METADATA', 'metadata must be a JSON object.');
  }
  if (Buffer.byteLength(JSON.stringify(metadata), 'utf8') > MAX_METADATA_BYTES) {
    throw new PayoutError(400, 'INVALID_METADATA', 'metadata must be under ' + MAX_METADATA_BYTES + ' bytes.');
  }

  return {
    uid,
    walletAddress: walletAddressRaw || null,
    amount,
    memo,
    idempotencyKey,
    metadata
  };
}

/* ------------------------------------------------------------ error mapping */

/**
 * Maps SDK / Pi API / Horizon failures to a stable JSON code.
 * Never includes the seed or the raw exception text in the response.
 */
function mapSdkError(err) {
  const rawCode = err && typeof err.code === 'string' ? err.code : '';
  const message = err && typeof err.message === 'string' ? err.message : '';

  if (rawCode === 'PI_SDK_MISSING' || rawCode === 'PI_SDK_BAD_EXPORT') {
    return { status: 503, code: 'SDK_UNAVAILABLE', message: 'The Pi backend SDK is not installed on the server.' };
  }

  // pi-backend 0.1.3 throws plain Errors with these messages.
  if (/^Missing (amount|memo|metadata|uid)$/.test(message)) {
    return { status: 400, code: 'BAD_PAYMENT_ARGS', message: 'The Pi SDK rejected the payment arguments.' };
  }
  if (/Wallet private seed must/.test(message)) {
    return {
      status: 503,
      code: 'BAD_SEED_CONFIG',
      message: 'PI_APP_WALLET_SEED is not a valid Pi wallet seed. Fix the environment variable and redeploy.'
    };
  }
  if (/private seed of your app wallet/.test(message)) {
    return {
      status: 409,
      code: 'WALLET_MISMATCH',
      message: 'The seed in PI_APP_WALLET_SEED does not belong to the wallet Pi has for this app.'
    };
  }
  if (/already has a linked txid/.test(message)) {
    return {
      status: 409,
      code: 'PAYMENT_ALREADY_SENT',
      message: 'This Pi payment already has a blockchain transaction. Look it up instead of sending again.'
    };
  }

  const response = err && err.response;
  if (response) {
    const data = response.data && typeof response.data === 'object' ? response.data : {};
    const piError = typeof data.error === 'string' && CODE_RE.test(data.error) ? data.error : '';

    if (piError === 'ongoing_payment_found') {
      return {
        status: 409,
        code: 'ONGOING_PAYMENT',
        message: 'Pi reports an unfinished A2U payment for this app. Resolve it with getIncompleteServerPayments before sending another.'
      };
    }
    if (piError === 'payment_not_found') {
      return { status: 404, code: 'PAYMENT_NOT_FOUND', message: 'Pi has no payment with that identifier.' };
    }
    if (piError === 'invalid_api_key' || piError === 'unauthorized' || response.status === 401 || response.status === 403) {
      return {
        status: 503,
        code: 'PI_API_KEY_REJECTED',
        message: 'Pi rejected PI_API_KEY. Check the key in the Pi Developer Portal and redeploy.'
      };
    }

    const resultCodes = data.extras && data.extras.result_codes;
    if (resultCodes) {
      const txCode =
        (Array.isArray(resultCodes.operations) && resultCodes.operations[0]) ||
        resultCodes.transaction ||
        'unknown';
      const safe = CODE_RE.test(String(txCode)) ? String(txCode) : 'unknown';
      const status = safe === 'tx_insufficient_balance' || safe === 'tx_bad_seq' ? 409 : 400;
      return {
        status,
        code: 'TX_FAILED',
        message: 'The Pi blockchain rejected the transaction (' + safe + ').',
        txCode: safe
      };
    }

    if (piError) {
      return {
        status: 502,
        code: 'PI_API_ERROR',
        message: 'The Pi Platform API returned an error (' + piError + ').',
        piError
      };
    }
    return {
      status: 502,
      code: 'PI_API_ERROR',
      message: 'The Pi Platform API answered with HTTP ' + (response.status || 'unknown') + '.'
    };
  }

  if (err && (err.request || /ECONN|ETIMEDOUT|ENOTFOUND|socket hang up|timeout/i.test(message))) {
    return {
      status: 502,
      code: 'PI_UNREACHABLE',
      message: 'The server could not reach Pi. The payout may or may not have been sent: check the ledger and Pi before retrying.'
    };
  }

  return { status: 502, code: 'SDK_ERROR', message: 'The Pi SDK failed in an unexpected way.' };
}

/* ------------------------------------------------------------------ handler */

// The Pi integration guide notes that only one A2U payment can be in flight at
// a time (one sequence number per account). This serialises payouts inside one
// instance; with several instances you also need a distributed lock.
let chain = Promise.resolve();
function serialize(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function createHandler(deps) {
  const options = deps || {};
  const env = options.env || process.env;
  const store = options.store || createStore(env);
  const sdkFactory = options.createSdk || createPiClient;

  async function run(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return send(res, 405, { ok: false, code: 'BAD_METHOD', message: 'Use POST with a JSON body.' });
    }

    let body;
    try {
      body = await parseBody(req);
    } catch (e) {
      return send(res, 400, { ok: false, code: 'BAD_BODY', message: 'Request body could not be read.' });
    }
    if (!body) {
      return send(res, 400, { ok: false, code: 'BAD_BODY', message: 'Request body must be a JSON object.' });
    }

    // Accept the idempotency key as a header too (Node lowercases header names).
    if (body.idempotencyKey === undefined || body.idempotencyKey === null || body.idempotencyKey === '') {
      const headerKey = req.headers && req.headers['idempotency-key'];
      if (typeof headerKey === 'string' && headerKey.trim()) {
        body = Object.assign({}, body, { idempotencyKey: headerKey.trim() });
      }
    }

    // --- 1) auth ----------------------------------------------------------
    const config = readConfig(env);
    if (!config.adminToken) {
      return send(res, 503, {
        ok: false,
        code: 'CONFIG',
        message: 'PAYOUT_ADMIN_TOKEN is not set on the server. Payouts are disabled until it is.'
      });
    }
    const presented = bearerToken(req);
    if (!presented || !safeEqual(presented, config.adminToken)) {
      return send(res, 401, {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'A valid admin bearer token is required.'
      });
    }

    // --- 2) config + network guard ---------------------------------------
    if (!config.apiKey) {
      return send(res, 503, {
        ok: false,
        code: 'CONFIG',
        message: 'PI_API_KEY is not set on the server. Add it and redeploy.'
      });
    }
    if (!config.seed) {
      return send(res, 503, {
        ok: false,
        code: 'CONFIG',
        message: 'PI_APP_WALLET_SEED is not set on the server. Add it and redeploy.'
      });
    }
    if (config.network !== 'testnet') {
      return send(res, 403, {
        ok: false,
        code: 'MAINNET_REFUSED',
        message:
          'A2U payouts are Testnet-only. Set PI_PAYOUT_NETWORK=testnet to enable them; any other value keeps this endpoint switched off.'
      });
    }

    // --- 3) validation ----------------------------------------------------
    let payout;
    try {
      payout = validatePayoutInput(body, config);
    } catch (err) {
      if (err instanceof PayoutError) {
        return send(res, err.status, { ok: false, code: err.code, message: err.message });
      }
      throw err;
    }

    // --- 4) idempotency ---------------------------------------------------
    const reservation = await store.reserve(payout.idempotencyKey, {
      status: 'pending',
      amount: payout.amount,
      uid: payout.uid,
      walletAddress: payout.walletAddress,
      memo: payout.memo
    });
    if (!reservation.created) {
      const previous = reservation.record || {};
      return send(res, 409, {
        ok: false,
        code: 'DUPLICATE_IDEMPOTENCY_KEY',
        message:
          'This idempotencyKey was already used. Nothing was sent. Use a new key for a new payout; a failed attempt keeps its key so it can never be retried into a double payment.',
        ledger: {
          status: previous.status || 'unknown',
          paymentId: previous.paymentId || null,
          txid: previous.txid || null,
          amount: previous.amount,
          code: previous.code || null,
          createdAt: previous.createdAt || null
        }
      });
    }

    return serialize(() => executePayout({ res, payout, config, store, sdkFactory }));
  }

  return function handler(req, res) {
    return run(req, res).catch((err) => {
      // Last-resort guard: never leak internals (or the seed) to the caller.
      console.error('[pi-payout] unhandled error: ' + (err && err.code ? err.code : 'unknown'));
      if (!res.headersSent) {
        send(res, 500, { ok: false, code: 'INTERNAL', message: 'Unexpected server error.' });
      }
    });
  };
}

async function executePayout(ctx) {
  const { res, payout, config, store, sdkFactory } = ctx;
  const key = payout.idempotencyKey;
  let paymentId = null;
  let txid = null;

  const fail = async (mapped) => {
    await store.update(key, { status: 'failed', code: mapped.code, paymentId, txid });
    console.error('[pi-payout] failed key=' + key + ' code=' + mapped.code + ' paymentId=' + (paymentId || '-'));
    const payload = { ok: false, code: mapped.code, message: mapped.message };
    if (mapped.txCode) payload.txCode = mapped.txCode;
    if (paymentId) payload.paymentId = paymentId;
    if (txid) payload.txid = txid;
    return send(res, mapped.status, payload);
  };

  let sdk;
  try {
    sdk = sdkFactory({ apiKey: config.apiKey, seed: config.seed });
  } catch (err) {
    return fail(mapSdkError(err));
  }

  // 1) Create the A2U payment on the Pi backend (no money moves yet).
  try {
    paymentId = await sdk.createPayment({
      amount: payout.amount,
      memo: payout.memo,
      metadata: Object.assign({ app: 'amkssalearn', idempotencyKey: key }, payout.metadata),
      uid: payout.uid
    });
  } catch (err) {
    return fail(mapSdkError(err));
  }
  if (typeof paymentId !== 'string' || !paymentId) {
    return fail({ status: 502, code: 'SDK_ERROR', message: 'The Pi SDK did not return a payment id.' });
  }
  await store.update(key, { status: 'payment_created', paymentId });

  // 2) Read it back and check it is really a Testnet, app-to-user payment of
  //    the requested amount before any Pi is signed away.
  let dto;
  try {
    dto = await sdk.getPayment(paymentId);
  } catch (err) {
    return fail(mapSdkError(err));
  }
  if (!dto || typeof dto !== 'object') {
    return fail({ status: 502, code: 'SDK_ERROR', message: 'Pi did not return the created payment.' });
  }

  const network = String(dto.network || '');
  if (network !== TESTNET_LABEL) {
    await cancelQuietly(sdk, paymentId);
    return fail({
      status: 403,
      code: 'NETWORK_NOT_TESTNET',
      message:
        'Pi recorded this payment on "' + (network || 'an unknown network') + '", not on Pi Testnet. It was cancelled and nothing was sent. Check that the app itself is a Testnet app in the Pi Developer Portal.'
    });
  }
  if (dto.direction && dto.direction !== 'app_to_user') {
    await cancelQuietly(sdk, paymentId);
    return fail({ status: 409, code: 'WRONG_DIRECTION', message: 'Pi recorded this payment as user_to_app, not app_to_user. It was cancelled.' });
  }
  if (Number(dto.amount) !== payout.amount) {
    await cancelQuietly(sdk, paymentId);
    return fail({
      status: 409,
      code: 'AMOUNT_MISMATCH',
      message: 'Pi recorded a different amount (' + String(dto.amount) + ') than requested. The payment was cancelled.'
    });
  }
  if (payout.walletAddress && String(dto.to_address || '').toUpperCase() !== payout.walletAddress) {
    await cancelQuietly(sdk, paymentId);
    return fail({
      status: 409,
      code: 'RECIPIENT_MISMATCH',
      message: 'The wallet address Pi returned for this user does not match walletAddress. The payment was cancelled; the user may have changed wallets.'
    });
  }

  // 3) Sign and submit on chain. This is the irreversible step.
  try {
    txid = await sdk.submitPayment(paymentId);
  } catch (err) {
    return fail(mapSdkError(err));
  }
  if (typeof txid !== 'string' || !txid) {
    return fail({ status: 502, code: 'SDK_ERROR', message: 'The Pi SDK did not return a txid. Check the payment in Pi before retrying.' });
  }
  await store.update(key, { status: 'submitted', txid, network });

  // 4) Tell the Pi backend the txid so the payment closes for the user.
  let completed = false;
  try {
    const result = await sdk.completePayment(paymentId, txid);
    completed = !!(result && result.status && result.status.developer_completed === true);
  } catch (err) {
    const mapped = mapSdkError(err);
    await store.update(key, { status: 'submitted', code: mapped.code });
    console.error('[pi-payout] submitted but not completed key=' + key + ' code=' + mapped.code + ' txid=' + txid);
    return send(res, 502, {
      ok: false,
      code: 'COMPLETE_FAILED',
      message:
        'Test-Pi was sent (txid below) but the Pi backend was not told it completed. Do not resend: call completePayment with this txid.',
      txid,
      paymentId,
      network: TESTNET_LABEL,
      amount: payout.amount
    });
  }

  await store.update(key, { status: completed ? 'completed' : 'submitted' });
  console.log('[pi-payout] ok key=' + key + ' amount=' + payout.amount + ' uid=' + payout.uid + ' txid=' + txid);

  return send(res, 200, {
    ok: true,
    status: completed ? 'completed' : 'submitted',
    txid,
    paymentId,
    network: TESTNET_LABEL,
    amount: payout.amount,
    memo: payout.memo,
    recipient: { uid: payout.uid, walletAddress: payout.walletAddress },
    idempotencyKey: key
  });
}

async function cancelQuietly(sdk, paymentId) {
  try {
    await sdk.cancelPayment(paymentId);
  } catch (err) {
    console.error('[pi-payout] cancel failed paymentId=' + paymentId);
  }
}

/* --------------------------------------------------------------- bootstrap */

// Loud startup guard: a missing or malformed seed stops the function from
// loading at all rather than letting it look healthy.
assertStartupConfig();

const defaultHandler = createHandler();

module.exports = defaultHandler;
module.exports.createHandler = createHandler;
module.exports.validatePayoutInput = validatePayoutInput;
module.exports.mapSdkError = mapSdkError;
module.exports.readConfig = readConfig;
module.exports.assertStartupConfig = assertStartupConfig;
module.exports.walletFingerprint = walletFingerprint;
module.exports.PayoutError = PayoutError;
