import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SyncedApiKey {
  keyId: string;
  ownerId: string;
  name: string;
  keyHash: string;
  deviceId: string;
  allowedOrigins: string;
  scopes: string[];
  rateLimitPerMinute: number;
  status: 'active' | 'revoked';
  webhookUrl?: string;
}

export interface OtpChallenge {
  challengeId: string;
  ownerId: string;
  deviceId: string;
  apiKeyId?: string;
  recipient: string;
  codeHash: string;
  appName: string;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  verified: boolean;
  verifiedAt?: number;
  mode: 'live' | 'simulation';
  externalRef?: string;
  webhookUrl?: string;
  createdAt: number;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

// Runtime HMAC signing secret (env var in production, random bytes per process otherwise)
const OTP_SECRET = process.env.OTP_SECRET || crypto.randomBytes(32).toString('hex');

const apiKeyRegistry = new Map<string, SyncedApiKey>();
const ownerKeyIndex = new Map<string, Set<string>>();
const otpChallenges = new Map<string, OtpChallenge>();
const rateBuckets = new Map<string, number[]>();

// Load Firebase projectId safely from generated config
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (typeof parsed.projectId === 'string' && parsed.projectId.length > 0) {
      firebaseProjectId = parsed.projectId;
    }
  }
} catch {
  // Ignore config read errors here; token verification will safely reject
}

// Cache Google public JWKS certificates for Firebase ID token verification (no IAM required)
let cachedJwks: { keys: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('Gagal memuat sertifikat verifikasi identitas.');
  }
  const keys = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 60 * 60 * 1000) : 15 * 60 * 1000;
  cachedJwks = { keys, expiresAt: now + ttlMs };
  return keys;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + '='.repeat(4 - pad) : normalized, 'base64');
}

export async function verifyFirebaseIdToken(authHeader: string | undefined): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !firebaseProjectId) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      user_id?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      exp?: number;
      iat?: number;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec - 30) return null;
    if (!payload.iat || payload.iat > nowSec + 60) return null;
    if (payload.aud !== firebaseProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) return null;

    const uid = payload.sub || payload.user_id || '';
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;

    const certs = await getGoogleCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sig = decodeBase64Url(parts[2]);
    if (!verifier.verify(certPem, sig)) return null;

    return {
      uid,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: payload.email_verified === true,
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch {
    return null;
  }
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function hmacOtp(challengeId: string, code: string): string {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${challengeId}:${code}`, 'utf8').digest('hex');
}

export function generateNumericOtp(length = 6): string {
  const safeLen = Math.min(8, Math.max(4, Math.floor(length)));
  let out = '';
  for (let i = 0; i < safeLen; i++) {
    out += String(crypto.randomInt(0, 10));
  }
  return out;
}

export function normalizePhoneNumber(input: string): string | null {
  if (typeof input !== 'string') return null;
  const digits = input.replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

export function isValidId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function syncOwnerApiKeys(ownerId: string, keys: SyncedApiKey[]): void {
  const previous = ownerKeyIndex.get(ownerId);
  if (previous) {
    for (const oldHash of previous) {
      apiKeyRegistry.delete(oldHash);
    }
  }
  const nextSet = new Set<string>();
  for (const item of keys) {
    if (
      item &&
      typeof item.keyHash === 'string' &&
      /^[a-f0-9]{64}$/.test(item.keyHash) &&
      item.status === 'active' &&
      isValidId(item.keyId) &&
      isValidId(item.deviceId)
    ) {
      apiKeyRegistry.set(item.keyHash, {
        ...item,
        ownerId,
      });
      nextSet.add(item.keyHash);
    }
  }
  ownerKeyIndex.set(ownerId, nextSet);
}

export function lookupApiKey(rawKey: string): SyncedApiKey | null {
  if (typeof rawKey !== 'string' || rawKey.trim().length < 16 || rawKey.length > 160) {
    return null;
  }
  const hash = sha256Hex(rawKey.trim());
  const record = apiKeyRegistry.get(hash);
  if (!record || record.status !== 'active') return null;
  return record;
}

export function checkOriginAllowed(allowedOrigins: string, requestOrigin: string | undefined): boolean {
  const trimmed = (allowedOrigins || '').trim();
  if (!trimmed || trimmed === '*') return true;
  if (!requestOrigin) return true; // Server-to-server requests typically omit Origin header
  const list = trimmed
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean);
  if (list.length === 0 || list.includes('*')) return true;
  const normalizedReq = requestOrigin.trim().toLowerCase().replace(/\/+$/, '');
  return list.includes(normalizedReq);
}

export function checkRateLimit(bucketKey: string, limitPerMinute: number): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const windowStart = now - 60_000;
  const safeLimit = Math.max(1, Math.min(6000, limitPerMinute));
  const timestamps = (rateBuckets.get(bucketKey) || []).filter((t) => t > windowStart);
  if (timestamps.length >= safeLimit) {
    rateBuckets.set(bucketKey, timestamps);
    return { allowed: false, remaining: 0 };
  }
  timestamps.push(now);
  rateBuckets.set(bucketKey, timestamps);
  return { allowed: true, remaining: safeLimit - timestamps.length };
}

export function createOtpChallenge(params: {
  ownerId: string;
  deviceId: string;
  apiKeyId?: string;
  recipient: string;
  code: string;
  appName: string;
  expiryMinutes: number;
  mode: 'live' | 'simulation';
  externalRef?: string;
  webhookUrl?: string;
}): OtpChallenge {
  // Periodic pruning of expired records older than 2 hours
  const now = Date.now();
  if (otpChallenges.size > 2000) {
    for (const [id, ch] of otpChallenges.entries()) {
      if (ch.expiresAt + 2 * 60 * 60 * 1000 < now) {
        otpChallenges.delete(id);
      }
    }
  }
  const challengeId = `otp_${crypto.randomBytes(12).toString('hex')}`;
  const safeExpiry = Math.min(60, Math.max(1, Math.floor(params.expiryMinutes)));
  const record: OtpChallenge = {
    challengeId,
    ownerId: params.ownerId,
    deviceId: params.deviceId,
    apiKeyId: params.apiKeyId,
    recipient: params.recipient,
    codeHash: hmacOtp(challengeId, params.code),
    appName: params.appName,
    expiresAt: now + safeExpiry * 60_000,
    attempts: 0,
    maxAttempts: 5,
    verified: false,
    mode: params.mode,
    externalRef: params.externalRef,
    webhookUrl: params.webhookUrl,
    createdAt: now,
  };
  otpChallenges.set(challengeId, record);
  return record;
}

export function verifyOtpChallenge(params: {
  ownerId: string;
  challengeId?: string;
  recipient?: string;
  code: string;
}): {
  success: boolean;
  verified: boolean;
  reason: 'verified' | 'invalid_code' | 'expired' | 'not_found' | 'already_verified' | 'too_many_attempts';
  challenge?: OtpChallenge;
} {
  let target: OtpChallenge | undefined;
  if (params.challengeId) {
    const ch = otpChallenges.get(params.challengeId);
    if (ch && ch.ownerId === params.ownerId) {
      target = ch;
    }
  } else if (params.recipient) {
    const norm = normalizePhoneNumber(params.recipient);
    if (norm) {
      let latest: OtpChallenge | undefined;
      for (const ch of otpChallenges.values()) {
        if (ch.ownerId === params.ownerId && ch.recipient === norm && !ch.verified) {
          if (!latest || ch.createdAt > latest.createdAt) {
            latest = ch;
          }
        }
      }
      target = latest;
    }
  }

  if (!target) {
    return { success: false, verified: false, reason: 'not_found' };
  }
  if (target.verified) {
    return { success: false, verified: false, reason: 'already_verified', challenge: target };
  }
  if (Date.now() > target.expiresAt) {
    return { success: false, verified: false, reason: 'expired', challenge: target };
  }
  if (target.attempts >= target.maxAttempts) {
    return { success: false, verified: false, reason: 'too_many_attempts', challenge: target };
  }

  target.attempts += 1;
  const expected = Buffer.from(target.codeHash, 'hex');
  const candidate = Buffer.from(hmacOtp(target.challengeId, String(params.code || '').trim()), 'hex');

  if (expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate)) {
    target.verified = true;
    target.verifiedAt = Date.now();
    return { success: true, verified: true, reason: 'verified', challenge: target };
  }

  return { success: false, verified: false, reason: 'invalid_code', challenge: target };
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function isSafeWebhookUrl(urlString: string | undefined): boolean {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (isPrivateHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function dispatchWebhook(
  webhookUrl: string | undefined,
  event: string,
  payload: Record<string, unknown>
): Promise<{ delivered: boolean; status?: number }> {
  if (!isSafeWebhookUrl(webhookUrl)) {
    return { delivered: false };
  }
  const body = JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    data: payload,
  });
  const signature = crypto.createHmac('sha256', OTP_SECRET).update(body).digest('hex');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(webhookUrl as string, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-NusaOTP-Event': event,
        'X-NusaOTP-Signature': `sha256=${signature}`,
      },
      body,
      signal: controller.signal,
    });
    return { delivered: res.ok, status: res.status };
  } catch {
    return { delivered: false };
  } finally {
    clearTimeout(timeout);
  }
}
