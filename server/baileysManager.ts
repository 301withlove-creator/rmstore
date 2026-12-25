import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import { isValidId, normalizePhoneNumber } from './otpStore.ts';

export type BaileysConnectionState = 'disconnected' | 'qr_pending' | 'pairing' | 'connected';

export interface SessionSnapshot {
  deviceId: string;
  ownerId: string;
  status: BaileysConnectionState;
  qrDataUrl: string | null;
  pairingCode: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
}

interface InternalSession extends SessionSnapshot {
  socket: WASocket | null;
  stopping: boolean;
  reconnectAttempts: number;
  reconnectTimer: NodeJS.Timeout | null;
}

interface SessionMeta {
  deviceId: string;
  ownerId: string;
  autoReconnect: boolean;
}

const SESSIONS_BASE_DIR = path.resolve(process.cwd(), 'data', 'baileys-sessions');
const logger = pino({ level: 'silent' });
const sessions = new Map<string, InternalSession>();

const BASE_RECONNECT_DELAY_MS = 3_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

function writeSessionMeta(authDir: string, meta: SessionMeta): void {
  try {
    fs.writeFileSync(path.join(authDir, 'session-meta.json'), JSON.stringify(meta), 'utf8');
  } catch {
    // Non-fatal metadata write failure
  }
}

function getReconnectDelayMs(attempt: number): number {
  const exp = Math.min(attempt, 5);
  return Math.min(MAX_RECONNECT_DELAY_MS, BASE_RECONNECT_DELAY_MS * Math.pow(2, exp));
}

export function getActiveSessionsSummary(): { total: number; connected: number; pairing: number } {
  let connected = 0;
  let pairing = 0;
  for (const s of sessions.values()) {
    if (s.status === 'connected') connected += 1;
    else if (s.status === 'pairing' || s.status === 'qr_pending') pairing += 1;
  }
  return { total: sessions.size, connected, pairing };
}

function getSafeSessionDir(deviceId: string): string {
  if (!isValidId(deviceId)) {
    throw new Error('ID perangkat tidak valid.');
  }
  const resolved = path.resolve(SESSIONS_BASE_DIR, deviceId);
  if (!resolved.startsWith(SESSIONS_BASE_DIR + path.sep)) {
    throw new Error('Jalur sesi perangkat tidak diizinkan.');
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function removeSafeSessionDir(deviceId: string): void {
  if (!isValidId(deviceId)) return;
  const resolved = path.resolve(SESSIONS_BASE_DIR, deviceId);
  if (!resolved.startsWith(SESSIONS_BASE_DIR + path.sep)) return;
  if (fs.existsSync(resolved)) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

function toSnapshot(s: InternalSession): SessionSnapshot {
  return {
    deviceId: s.deviceId,
    ownerId: s.ownerId,
    status: s.status,
    qrDataUrl: s.qrDataUrl,
    pairingCode: s.pairingCode,
    phoneNumber: s.phoneNumber,
    pushName: s.pushName,
    lastError: s.lastError,
    updatedAt: s.updatedAt,
  };
}

export function getSessionStatus(deviceId: string, ownerId: string): SessionSnapshot {
  const existing = sessions.get(deviceId);
  if (!existing) {
    return {
      deviceId,
      ownerId,
      status: 'disconnected',
      qrDataUrl: null,
      pairingCode: null,
      phoneNumber: null,
      pushName: null,
      lastError: null,
      updatedAt: new Date().toISOString(),
    };
  }
  if (existing.ownerId !== ownerId) {
    throw new Error('Akses ke perangkat ini ditolak.');
  }
  return toSnapshot(existing);
}

export function isDeviceConnected(deviceId: string, ownerId: string): boolean {
  const s = sessions.get(deviceId);
  return Boolean(s && s.ownerId === ownerId && s.status === 'connected' && s.socket);
}

export async function startSession(deviceId: string, ownerId: string): Promise<SessionSnapshot> {
  if (!isValidId(deviceId)) {
    throw new Error('ID perangkat tidak valid.');
  }

  const prev = sessions.get(deviceId);
  if (prev && prev.ownerId !== ownerId) {
    throw new Error('Akses ke perangkat ini ditolak.');
  }
  if (prev?.reconnectTimer) {
    clearTimeout(prev.reconnectTimer);
    prev.reconnectTimer = null;
  }
  if (prev && prev.socket && (prev.status === 'connected' || prev.status === 'qr_pending')) {
    return toSnapshot(prev);
  }

  const session: InternalSession = {
    deviceId,
    ownerId,
    status: 'pairing',
    qrDataUrl: null,
    pairingCode: null,
    phoneNumber: prev?.phoneNumber || null,
    pushName: prev?.pushName || null,
    lastError: null,
    updatedAt: new Date().toISOString(),
    socket: null,
    stopping: false,
    reconnectAttempts: prev?.reconnectAttempts || 0,
    reconnectTimer: null,
  };
  sessions.set(deviceId, session);

  try {
    const authDir = getSafeSessionDir(deviceId);
    writeSessionMeta(authDir, { deviceId, ownerId, autoReconnect: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let waVersion: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      waVersion = latest.version;
    } catch {
      waVersion = undefined;
    }

    const sock = makeWASocket({
      version: waVersion,
      auth: state,
      logger,
      printQRInTerminal: false,
      browser: ['NusaOTP Gateway', 'Chrome', '1.0.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      connectTimeoutMs: 30_000,
      keepAliveIntervalMs: 25_000,
      defaultQueryTimeoutMs: 60_000,
    });

    session.socket = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      if (session.stopping) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          session.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 280,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          session.status = 'qr_pending';
          session.lastError = null;
          session.updatedAt = new Date().toISOString();
        } catch {
          session.lastError = 'Gagal merender kode QR.';
        }
      }

      if (connection === 'open') {
        const userJid = sock.user?.id || '';
        const phone = userJid.split(':')[0].split('@')[0].replace(/[^\d]/g, '');
        session.status = 'connected';
        session.qrDataUrl = null;
        session.pairingCode = null;
        session.phoneNumber = phone || session.phoneNumber;
        session.pushName = sock.user?.name || null;
        session.lastError = null;
        session.reconnectAttempts = 0;
        session.updatedAt = new Date().toISOString();
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        session.qrDataUrl = null;
        session.socket = null;
        session.updatedAt = new Date().toISOString();

        if (loggedOut) {
          session.status = 'disconnected';
          session.phoneNumber = null;
          session.pushName = null;
          session.reconnectAttempts = 0;
          session.lastError = 'Sesi keluar dari WhatsApp. Silakan hubungkan ulang.';
          removeSafeSessionDir(deviceId);
        } else if (!session.stopping) {
          const delayMs = getReconnectDelayMs(session.reconnectAttempts);
          session.reconnectAttempts += 1;
          session.status = 'pairing';
          session.lastError = `Koneksi terputus, menyambungkan ulang otomatis dalam ${Math.round(delayMs / 1000)} detik (percobaan #${session.reconnectAttempts})...`;
          if (session.reconnectTimer) {
            clearTimeout(session.reconnectTimer);
          }
          session.reconnectTimer = setTimeout(() => {
            session.reconnectTimer = null;
            if (!session.stopping) {
              startSession(deviceId, ownerId).catch(() => {
                session.status = 'disconnected';
                session.lastError = 'Tidak dapat terhubung ke server WhatsApp. Mencoba lagi...';
              });
            }
          }, delayMs);
        } else {
          session.status = 'disconnected';
        }
      }
    });

    return toSnapshot(session);
  } catch (err) {
    session.status = 'disconnected';
    session.socket = null;
    session.lastError = err instanceof Error ? err.message : 'Gagal memulai sesi Baileys.';
    session.updatedAt = new Date().toISOString();
    return toSnapshot(session);
  }
}

export async function requestPairingCode(
  deviceId: string,
  ownerId: string,
  phoneNumber: string
): Promise<SessionSnapshot> {
  const normalized = normalizePhoneNumber(phoneNumber);
  if (!normalized) {
    throw new Error('Format nomor WhatsApp tidak valid. Gunakan awalan 62 atau 08.');
  }
  const existing = sessions.get(deviceId);
  if (existing && existing.ownerId !== ownerId) {
    throw new Error('Akses ke perangkat ini ditolak.');
  }

  let active = existing;
  if (!active || !active.socket) {
    await startSession(deviceId, ownerId);
    active = sessions.get(deviceId);
  }
  if (!active || !active.socket) {
    throw new Error('Sesi Baileys belum siap. Coba lagi dalam beberapa detik.');
  }

  active.phoneNumber = normalized;
  active.status = 'pairing';
  active.updatedAt = new Date().toISOString();

  try {
    const code = await active.socket.requestPairingCode(normalized);
    active.pairingCode = code;
    active.lastError = null;
    active.updatedAt = new Date().toISOString();
    return toSnapshot(active);
  } catch (err) {
    active.lastError =
      err instanceof Error
        ? `Gagal membuat kode pairing: ${err.message}`
        : 'Gagal membuat kode pairing dari WhatsApp.';
    active.updatedAt = new Date().toISOString();
    return toSnapshot(active);
  }
}

export async function logoutSession(deviceId: string, ownerId: string): Promise<SessionSnapshot> {
  const existing = sessions.get(deviceId);
  if (existing && existing.ownerId !== ownerId) {
    throw new Error('Akses ke perangkat ini ditolak.');
  }
  if (existing) {
    existing.stopping = true;
    if (existing.reconnectTimer) {
      clearTimeout(existing.reconnectTimer);
      existing.reconnectTimer = null;
    }
    try {
      await existing.socket?.logout();
    } catch {
      try {
        existing.socket?.end(undefined);
      } catch {
        // Ignore socket teardown error
      }
    }
    sessions.delete(deviceId);
  }
  removeSafeSessionDir(deviceId);
  return {
    deviceId,
    ownerId,
    status: 'disconnected',
    qrDataUrl: null,
    pairingCode: null,
    phoneNumber: null,
    pushName: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
}

export async function restorePersistedSessions(): Promise<number> {
  if (!fs.existsSync(SESSIONS_BASE_DIR)) {
    return 0;
  }
  let restored = 0;
  const entries = fs.readdirSync(SESSIONS_BASE_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidId(entry.name)) continue;
    const dir = path.resolve(SESSIONS_BASE_DIR, entry.name);
    if (!dir.startsWith(SESSIONS_BASE_DIR + path.sep)) continue;
    const credsPath = path.join(dir, 'creds.json');
    const metaPath = path.join(dir, 'session-meta.json');
    if (!fs.existsSync(credsPath) || !fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<SessionMeta>;
      if (meta.autoReconnect && typeof meta.ownerId === 'string' && isValidId(meta.ownerId)) {
        void startSession(entry.name, meta.ownerId).catch(() => undefined);
        restored += 1;
      }
    } catch {
      // Ignore unreadable session metadata
    }
  }
  return restored;
}

export function shutdownSessions(): void {
  for (const session of sessions.values()) {
    session.stopping = true;
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    try {
      session.socket?.end(undefined);
    } catch {
      // Ignore close errors during shutdown
    }
  }
}

export async function sendWhatsAppMessage(
  deviceId: string,
  ownerId: string,
  recipient: string,
  text: string
): Promise<{ messageId: string }> {
  const session = sessions.get(deviceId);
  if (!session || session.ownerId !== ownerId || session.status !== 'connected' || !session.socket) {
    throw new Error('Perangkat WhatsApp belum terhubung melalui Baileys.');
  }
  const normalized = normalizePhoneNumber(recipient);
  if (!normalized) {
    throw new Error('Nomor tujuan tidak valid.');
  }
  const jid = `${normalized}@s.whatsapp.net`;
  const result = await session.socket.sendMessage(jid, { text });
  return {
    messageId: result?.key?.id || `msg_${Date.now()}`,
  };
}
