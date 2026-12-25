import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkOriginAllowed,
  checkRateLimit,
  createOtpChallenge,
  dispatchWebhook,
  generateNumericOtp,
  isValidId,
  lookupApiKey,
  normalizePhoneNumber,
  syncOwnerApiKeys,
  verifyFirebaseIdToken,
  verifyOtpChallenge,
  type SyncedApiKey,
} from './server/otpStore.ts';
import {
  getActiveSessionsSummary,
  getSessionStatus,
  isDeviceConnected,
  logoutSession,
  requestPairingCode,
  restorePersistedSessions,
  sendWhatsAppMessage,
  shutdownSessions,
  startSession,
} from './server/baileysManager.ts';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

function resolveBaseUrl(req: Request): { baseUrl: string; protocol: string; host: string } {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || req.get('host') || 'localhost:3000';
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  const protocol = forwardedProto || (isLocal ? req.protocol || 'http' : 'https');

  if (host && host !== 'localhost:3000') {
    return { baseUrl: `${protocol}://${host}`, protocol, host };
  }
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    try {
      const parsed = new URL(envUrl);
      return {
        baseUrl: envUrl,
        protocol: parsed.protocol.replace(':', ''),
        host: parsed.host,
      };
    } catch {
      // Fallback below
    }
  }
  return { baseUrl: `${protocol}://${host}`, protocol, host };
}

function extractApiKey(req: Request): string {
  const xKey = req.header('x-api-key');
  if (xKey) return xKey.trim();
  const auth = req.header('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function applyApiCors(req: Request, res: Response, allowedOrigins: string): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  if (!checkOriginAllowed(allowedOrigins, origin)) {
    return false;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  return true;
}

function formatOtpMessage(template: string | undefined, appName: string, code: string, expiryMinutes: number): string {
  const fallback = `Kode OTP ${appName} Anda adalah *${code}*.\nBerlaku selama ${expiryMinutes} menit. Jangan bagikan kode ini kepada siapa pun.`;
  const base = template && template.trim().length >= 5 ? template.trim() : fallback;
  return base
    .replace(/\{\{\s*app\s*\}\}/gi, appName)
    .replace(/\{\{\s*code\s*\}\}/gi, code)
    .replace(/\{\{\s*minutes\s*\}\}/gi, String(expiryMinutes));
}

// 1. Lightweight Health & Uptime Endpoint for 24/7 monitoring / keep-alive pings
app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const summary = getActiveSessionsSummary();
  res.json({
    ok: true,
    service: 'NusaOTP',
    uptimeSeconds: Math.floor(process.uptime()),
    sessions: summary,
    timestamp: new Date().toISOString(),
  });
});

// 2. Dynamic Hosting Configuration (Always follows the hosted domain automatically)
app.get('/api/config', (req: Request, res: Response) => {
  const { baseUrl, protocol, host } = resolveBaseUrl(req);
  res.json({
    appName: 'NusaOTP',
    baseUrl,
    apiBaseUrl: `${baseUrl}/api/v1`,
    hosting: { protocol, host },
    endpoints: {
      health: `${baseUrl}/api/health`,
      status: `${baseUrl}/api/v1/status`,
      sendOtp: `${baseUrl}/api/v1/otp/send`,
      verifyOtp: `${baseUrl}/api/v1/otp/verify`,
      sendMessage: `${baseUrl}/api/v1/messages/send`,
      devices: `${baseUrl}/api/v1/devices`,
    },
  });
});

// 2. Sync authenticated user's active hashed API keys from Firestore to server registry
app.post('/api/sync/keys', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Sesi pengguna tidak valid.' });
    return;
  }
  const rawKeys = Array.isArray(req.body?.keys) ? req.body.keys : [];
  const safeKeys: SyncedApiKey[] = rawKeys.slice(0, 100).map((k: Record<string, unknown>) => ({
    keyId: String(k.keyId || ''),
    ownerId: user.uid,
    name: String(k.name || 'API Key').slice(0, 100),
    keyHash: String(k.keyHash || ''),
    deviceId: String(k.deviceId || ''),
    allowedOrigins: String(k.allowedOrigins || '').slice(0, 300),
    scopes: Array.isArray(k.scopes) ? k.scopes.map(String).slice(0, 6) : ['otp:send', 'otp:verify'],
    rateLimitPerMinute: Number(k.rateLimitPerMinute) || 60,
    status: k.status === 'active' ? 'active' : 'revoked',
    webhookUrl: typeof k.webhookUrl === 'string' ? k.webhookUrl.slice(0, 500) : undefined,
  }));
  syncOwnerApiKeys(user.uid, safeKeys);
  res.json({ success: true, syncedCount: safeKeys.filter((k) => k.status === 'active').length });
});

// 3. Authenticated Baileys Session Control Routes
app.post('/api/baileys/:deviceId/start', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const { deviceId } = req.params;
  if (!isValidId(deviceId)) {
    res.status(400).json({ success: false, error: 'ID perangkat tidak valid.' });
    return;
  }
  try {
    const snapshot = await startSession(deviceId, user.uid);
    res.json({ success: true, session: snapshot });
  } catch (err) {
    res.status(403).json({ success: false, error: err instanceof Error ? err.message : 'Gagal memulai sesi.' });
  }
});

app.post('/api/baileys/:deviceId/pairing-code', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const { deviceId } = req.params;
  const phoneNumber = String(req.body?.phoneNumber || '');
  if (!isValidId(deviceId)) {
    res.status(400).json({ success: false, error: 'ID perangkat tidak valid.' });
    return;
  }
  try {
    const snapshot = await requestPairingCode(deviceId, user.uid, phoneNumber);
    res.json({ success: true, session: snapshot });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Gagal membuat kode pairing.' });
  }
});

app.get('/api/baileys/:deviceId/status', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const { deviceId } = req.params;
  if (!isValidId(deviceId)) {
    res.status(400).json({ success: false, error: 'ID perangkat tidak valid.' });
    return;
  }
  try {
    const snapshot = getSessionStatus(deviceId, user.uid);
    res.json({ success: true, session: snapshot });
  } catch (err) {
    res.status(403).json({ success: false, error: err instanceof Error ? err.message : 'Akses ditolak.' });
  }
});

app.post('/api/baileys/:deviceId/logout', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const { deviceId } = req.params;
  if (!isValidId(deviceId)) {
    res.status(400).json({ success: false, error: 'ID perangkat tidak valid.' });
    return;
  }
  try {
    const snapshot = await logoutSession(deviceId, user.uid);
    res.json({ success: true, session: snapshot });
  } catch (err) {
    res.status(403).json({ success: false, error: err instanceof Error ? err.message : 'Gagal memutuskan sesi.' });
  }
});

// 4. Dashboard OTP Dispatch & Verification (Authenticated via Firebase ID token)
app.post('/api/dashboard/otp/send', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const deviceId = String(req.body?.deviceId || '');
  const phone = normalizePhoneNumber(String(req.body?.phone || ''));
  const appName = String(req.body?.appName || 'NusaOTP').slice(0, 60);
  const template = typeof req.body?.template === 'string' ? req.body.template.slice(0, 500) : undefined;
  const codeLength = Number(req.body?.codeLength) || 6;
  const expiryMinutes = Math.min(60, Math.max(1, Number(req.body?.expiryMinutes) || 5));
  const simulateIfDisconnected = req.body?.simulateIfDisconnected !== false;
  const webhookUrl = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl : undefined;

  if (!isValidId(deviceId) || !phone) {
    res.status(400).json({ success: false, error: 'Perangkat dan nomor tujuan WhatsApp wajib valid.' });
    return;
  }

  const code = generateNumericOtp(codeLength);
  const messageText = formatOtpMessage(template, appName, code, expiryMinutes);
  const maskedPreview = formatOtpMessage(template, appName, '•'.repeat(Math.min(8, Math.max(4, codeLength))), expiryMinutes).slice(0, 220);

  const liveReady = isDeviceConnected(deviceId, user.uid);
  if (liveReady) {
    try {
      const sent = await sendWhatsAppMessage(deviceId, user.uid, phone, messageText);
      const challenge = createOtpChallenge({
        ownerId: user.uid,
        deviceId,
        recipient: phone,
        code,
        appName,
        expiryMinutes,
        mode: 'live',
        externalRef: sent.messageId,
        webhookUrl,
      });
      if (webhookUrl) {
        void dispatchWebhook(webhookUrl, 'otp.sent', {
          challengeId: challenge.challengeId,
          recipient: phone,
          mode: 'live',
          appName,
        });
      }
      res.json({
        success: true,
        challengeId: challenge.challengeId,
        recipient: phone,
        mode: 'live',
        messageId: sent.messageId,
        expiresAt: new Date(challenge.expiresAt).toISOString(),
        messagePreview: maskedPreview,
      });
      return;
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim pesan melalui Baileys.',
      });
      return;
    }
  }

  if (!simulateIfDisconnected) {
    res.status(503).json({
      success: false,
      code: 'DEVICE_NOT_CONNECTED',
      error: 'Perangkat WhatsApp belum terhubung. Scan QR atau gunakan kode pairing terlebih dahulu.',
    });
    return;
  }

  const challenge = createOtpChallenge({
    ownerId: user.uid,
    deviceId,
    recipient: phone,
    code,
    appName,
    expiryMinutes,
    mode: 'simulation',
    externalRef: `sim_${Date.now()}`,
    webhookUrl,
  });

  res.json({
    success: true,
    challengeId: challenge.challengeId,
    recipient: phone,
    mode: 'simulation',
    sandboxCode: code,
    expiresAt: new Date(challenge.expiresAt).toISOString(),
    messagePreview: maskedPreview,
  });
});

app.post('/api/dashboard/otp/verify', async (req: Request, res: Response) => {
  const user = await verifyFirebaseIdToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan.' });
    return;
  }
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : undefined;
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined;
  const code = String(req.body?.code || '').trim();
  if (!code || code.length < 4 || code.length > 10) {
    res.status(400).json({ success: false, verified: false, error: 'Masukkan kode OTP yang valid.' });
    return;
  }
  const result = verifyOtpChallenge({
    ownerId: user.uid,
    challengeId,
    recipient: phone,
    code,
  });
  if (result.verified && result.challenge?.webhookUrl) {
    void dispatchWebhook(result.challenge.webhookUrl, 'otp.verified', {
      challengeId: result.challenge.challengeId,
      recipient: result.challenge.recipient,
      verifiedAt: new Date(result.challenge.verifiedAt || Date.now()).toISOString(),
    });
  }
  res.status(result.verified ? 200 : 400).json({
    success: result.success,
    verified: result.verified,
    reason: result.reason,
    challengeId: result.challenge?.challengeId,
    recipient: result.challenge?.recipient,
    verifiedAt: result.challenge?.verifiedAt ? new Date(result.challenge.verifiedAt).toISOString() : undefined,
  });
});

// 5. Public REST API v1 for External Websites / Apps
app.options('/api/v1/*', (req: Request, res: Response) => {
  const origin = req.header('origin');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  res.status(204).end();
});

app.get('/api/v1/status', (req: Request, res: Response) => {
  const { baseUrl } = resolveBaseUrl(req);
  const rawKey = extractApiKey(req);
  if (!rawKey) {
    res.json({
      success: true,
      service: 'NusaOTP Gateway API',
      baseUrl,
      authenticated: false,
    });
    return;
  }
  const apiKey = lookupApiKey(rawKey);
  if (!apiKey) {
    res.status(401).json({ success: false, code: 'INVALID_API_KEY', error: 'API Key tidak valid atau telah dicabut.' });
    return;
  }
  if (!applyApiCors(req, res, apiKey.allowedOrigins)) {
    res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Origin tidak diizinkan untuk API Key ini.' });
    return;
  }
  const device = getSessionStatus(apiKey.deviceId, apiKey.ownerId);
  res.json({
    success: true,
    service: 'NusaOTP Gateway API',
    baseUrl,
    authenticated: true,
    keyName: apiKey.name,
    scopes: apiKey.scopes,
    device: {
      deviceId: device.deviceId,
      status: device.status,
      phoneNumber: device.phoneNumber,
    },
  });
});

app.post('/api/v1/otp/send', async (req: Request, res: Response) => {
  const rawKey = extractApiKey(req);
  const apiKey = lookupApiKey(rawKey);
  if (!apiKey) {
    res.status(401).json({ success: false, code: 'INVALID_API_KEY', error: 'API Key tidak valid, belum disinkronkan, atau telah dicabut.' });
    return;
  }
  if (!applyApiCors(req, res, apiKey.allowedOrigins)) {
    res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Domain asal tidak diizinkan oleh API Key ini.' });
    return;
  }
  if (!apiKey.scopes.includes('otp:send')) {
    res.status(403).json({ success: false, code: 'INSUFFICIENT_SCOPE', error: 'API Key tidak memiliki izin otp:send.' });
    return;
  }
  const rate = checkRateLimit(apiKey.keyHash, apiKey.rateLimitPerMinute);
  res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
  if (!rate.allowed) {
    res.status(429).json({ success: false, code: 'RATE_LIMIT_EXCEEDED', error: 'Batas permintaan per menit tercapai.' });
    return;
  }

  const phone = normalizePhoneNumber(String(req.body?.phone || ''));
  if (!phone) {
    res.status(400).json({ success: false, code: 'INVALID_PHONE', error: 'Parameter phone harus berupa nomor WhatsApp valid (8-15 digit).' });
    return;
  }
  const appName = String(req.body?.app_name || req.body?.appName || 'Website').slice(0, 60);
  const template = typeof req.body?.template === 'string' ? req.body.template.slice(0, 500) : undefined;
  const codeLength = Math.min(8, Math.max(4, Number(req.body?.code_length || req.body?.codeLength) || 6));
  const expiryMinutes = Math.min(60, Math.max(1, Number(req.body?.expiry_minutes || req.body?.expiryMinutes) || 5));
  const simulate = req.body?.simulate === true;

  const code = generateNumericOtp(codeLength);
  const messageText = formatOtpMessage(template, appName, code, expiryMinutes);

  if (isDeviceConnected(apiKey.deviceId, apiKey.ownerId) && !simulate) {
    try {
      const sent = await sendWhatsAppMessage(apiKey.deviceId, apiKey.ownerId, phone, messageText);
      const challenge = createOtpChallenge({
        ownerId: apiKey.ownerId,
        deviceId: apiKey.deviceId,
        apiKeyId: apiKey.keyId,
        recipient: phone,
        code,
        appName,
        expiryMinutes,
        mode: 'live',
        externalRef: sent.messageId,
        webhookUrl: apiKey.webhookUrl,
      });
      void dispatchWebhook(apiKey.webhookUrl, 'otp.sent', {
        challengeId: challenge.challengeId,
        recipient: phone,
        appName,
        mode: 'live',
      });
      res.json({
        success: true,
        challenge_id: challenge.challengeId,
        recipient: phone,
        expires_at: new Date(challenge.expiresAt).toISOString(),
        mode: 'live',
        message_id: sent.messageId,
      });
      return;
    } catch (err) {
      res.status(502).json({
        success: false,
        code: 'BAILEYS_SEND_FAILED',
        error: err instanceof Error ? err.message : 'Gagal mengirim OTP ke WhatsApp.',
      });
      return;
    }
  }

  if (!simulate) {
    res.status(503).json({
      success: false,
      code: 'DEVICE_NOT_CONNECTED',
      error: 'Perangkat WhatsApp Baileys belum terhubung. Hubungkan perangkat di dashboard atau kirim simulate: true untuk pengujian.',
    });
    return;
  }

  const challenge = createOtpChallenge({
    ownerId: apiKey.ownerId,
    deviceId: apiKey.deviceId,
    apiKeyId: apiKey.keyId,
    recipient: phone,
    code,
    appName,
    expiryMinutes,
    mode: 'simulation',
    externalRef: `sim_${Date.now()}`,
    webhookUrl: apiKey.webhookUrl,
  });

  res.json({
    success: true,
    challenge_id: challenge.challengeId,
    recipient: phone,
    expires_at: new Date(challenge.expiresAt).toISOString(),
    mode: 'simulation',
    sandbox_code: code,
  });
});

app.post('/api/v1/otp/verify', (req: Request, res: Response) => {
  const rawKey = extractApiKey(req);
  const apiKey = lookupApiKey(rawKey);
  if (!apiKey) {
    res.status(401).json({ success: false, code: 'INVALID_API_KEY', error: 'API Key tidak valid atau telah dicabut.' });
    return;
  }
  if (!applyApiCors(req, res, apiKey.allowedOrigins)) {
    res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Domain asal tidak diizinkan.' });
    return;
  }
  if (!apiKey.scopes.includes('otp:verify')) {
    res.status(403).json({ success: false, code: 'INSUFFICIENT_SCOPE', error: 'API Key tidak memiliki izin otp:verify.' });
    return;
  }
  const rate = checkRateLimit(apiKey.keyHash, apiKey.rateLimitPerMinute);
  if (!rate.allowed) {
    res.status(429).json({ success: false, code: 'RATE_LIMIT_EXCEEDED', error: 'Batas permintaan per menit tercapai.' });
    return;
  }

  const challengeId = typeof req.body?.challenge_id === 'string'
    ? req.body.challenge_id.trim()
    : typeof req.body?.challengeId === 'string'
      ? req.body.challengeId.trim()
      : undefined;
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined;
  const code = String(req.body?.code || '').trim();

  const result = verifyOtpChallenge({
    ownerId: apiKey.ownerId,
    challengeId,
    recipient: phone,
    code,
  });

  if (result.verified && apiKey.webhookUrl) {
    void dispatchWebhook(apiKey.webhookUrl, 'otp.verified', {
      challengeId: result.challenge?.challengeId,
      recipient: result.challenge?.recipient,
      verifiedAt: new Date(result.challenge?.verifiedAt || Date.now()).toISOString(),
    });
  }

  res.status(result.verified ? 200 : 400).json({
    success: result.success,
    verified: result.verified,
    reason: result.reason,
    challenge_id: result.challenge?.challengeId,
    verified_at: result.challenge?.verifiedAt ? new Date(result.challenge.verifiedAt).toISOString() : undefined,
  });
});

app.post('/api/v1/messages/send', async (req: Request, res: Response) => {
  const rawKey = extractApiKey(req);
  const apiKey = lookupApiKey(rawKey);
  if (!apiKey) {
    res.status(401).json({ success: false, code: 'INVALID_API_KEY', error: 'API Key tidak valid atau telah dicabut.' });
    return;
  }
  if (!applyApiCors(req, res, apiKey.allowedOrigins)) {
    res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Domain asal tidak diizinkan.' });
    return;
  }
  if (!apiKey.scopes.includes('message:send')) {
    res.status(403).json({ success: false, code: 'INSUFFICIENT_SCOPE', error: 'API Key tidak memiliki izin message:send.' });
    return;
  }
  const rate = checkRateLimit(apiKey.keyHash, apiKey.rateLimitPerMinute);
  if (!rate.allowed) {
    res.status(429).json({ success: false, code: 'RATE_LIMIT_EXCEEDED', error: 'Batas permintaan per menit tercapai.' });
    return;
  }

  const phone = normalizePhoneNumber(String(req.body?.phone || ''));
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  if (!phone || !message) {
    res.status(400).json({ success: false, code: 'INVALID_PAYLOAD', error: 'Parameter phone dan message wajib diisi.' });
    return;
  }

  if (!isDeviceConnected(apiKey.deviceId, apiKey.ownerId)) {
    res.status(503).json({
      success: false,
      code: 'DEVICE_NOT_CONNECTED',
      error: 'Perangkat WhatsApp Baileys belum terhubung.',
    });
    return;
  }

  try {
    const sent = await sendWhatsAppMessage(apiKey.deviceId, apiKey.ownerId, phone, message);
    res.json({
      success: true,
      recipient: phone,
      message_id: sent.messageId,
      mode: 'live',
    });
  } catch (err) {
    res.status(502).json({
      success: false,
      code: 'BAILEYS_SEND_FAILED',
      error: err instanceof Error ? err.message : 'Gagal mengirim pesan WhatsApp.',
    });
  }
});

app.get('/api/v1/devices', (req: Request, res: Response) => {
  const rawKey = extractApiKey(req);
  const apiKey = lookupApiKey(rawKey);
  if (!apiKey) {
    res.status(401).json({ success: false, code: 'INVALID_API_KEY', error: 'API Key tidak valid atau telah dicabut.' });
    return;
  }
  if (!applyApiCors(req, res, apiKey.allowedOrigins)) {
    res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Domain asal tidak diizinkan.' });
    return;
  }
  if (!apiKey.scopes.includes('device:read')) {
    res.status(403).json({ success: false, code: 'INSUFFICIENT_SCOPE', error: 'API Key tidak memiliki izin device:read.' });
    return;
  }
  const status = getSessionStatus(apiKey.deviceId, apiKey.ownerId);
  res.json({
    success: true,
    device: {
      deviceId: status.deviceId,
      status: status.status,
      phoneNumber: status.phoneNumber,
      pushName: status.pushName,
      updatedAt: status.updatedAt,
    },
  });
});

// Mount Vite in dev or serve static build in production
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`NusaOTP server listening on http://0.0.0.0:${PORT}`);
    void restorePersistedSessions().then((count) => {
      if (count > 0) {
        console.log(`Restored ${count} Baileys WhatsApp session(s)`);
      }
    });
  });

  const handleShutdown = (signal: string) => {
    console.log(`Received ${signal}, closing WhatsApp sockets cleanly without logout...`);
    shutdownSessions();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
