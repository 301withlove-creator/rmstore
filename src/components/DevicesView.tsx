import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Check, Copy, Loader2, LogOut, Plus, QrCode, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { BaileysSessionSnapshot, DeviceRecord, HostConfig } from '../types';
import { copyToClipboard, isValidSafeUrl, makeSafeId, normalizePhoneDisplay } from '../utils/crypto';

interface DevicesViewProps {
  uid: string;
  devices: DeviceRecord[];
  hostConfig: HostConfig;
  onRefresh: () => Promise<void>;
}

const STATUS_META: Record<DeviceRecord['status'], { label: string; color: string }> = {
  connected: { label: 'Terhubung', color: 'text-emerald-700' },
  qr_pending: { label: 'Menunggu Scan QR', color: 'text-amber-700' },
  pairing: { label: 'Menghubungkan', color: 'text-amber-700' },
  disconnected: { label: 'Terputus', color: 'text-slate-500' },
};

export function DevicesView({ uid, devices, hostConfig, onRefresh }: DevicesViewProps) {
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedHealth, setCopiedHealth] = useState(false);

  const healthUrl = hostConfig.endpoints.health || `${hostConfig.baseUrl}/api/health`;

  const [selectedId, setSelectedId] = useState<string | null>(devices[0]?.deviceId || null);
  const [liveSession, setLiveSession] = useState<BaileysSessionSnapshot | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairImgFailed, setPairImgFailed] = useState(false);

  const selectedDevice = devices.find((d) => d.deviceId === selectedId) || devices[0] || null;

  useEffect(() => {
    if (!selectedId && devices.length > 0) {
      setSelectedId(devices[0].deviceId);
    }
  }, [devices, selectedId]);

  const authedFetch = async (url: string, init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    return fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });
  };

  // Poll live Baileys session status only when QR/pairing is active on the selected device
  useEffect(() => {
    if (!selectedDevice) {
      setLiveSession(null);
      return;
    }
    let cancelled = false;
    const loadStatus = async () => {
      try {
        const res = await authedFetch(`/api/baileys/${selectedDevice.deviceId}/status`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { success?: boolean; session?: BaileysSessionSnapshot };
        if (data.session && !cancelled) {
          setLiveSession(data.session);
          // Sync status change to Firestore when state transitions cleanly
          if (
            data.session.status === 'connected' &&
            selectedDevice.status !== 'connected'
          ) {
            try {
              await updateDoc(doc(db, 'devices', selectedDevice.deviceId), {
                status: 'connected',
                phoneNumber: (data.session.phoneNumber || '').slice(0, 32),
                lastConnectedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await onRefresh();
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `devices/${selectedDevice.deviceId}`);
            }
          }
        }
      } catch {
        // Ignore transient network errors
      }
    };

    void loadStatus();
    const shouldPoll =
      liveSession?.status === 'qr_pending' || liveSession?.status === 'pairing';
    if (!shouldPoll) return;
    const timer = setInterval(() => void loadStatus(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedDevice?.deviceId, liveSession?.status]);

  const handleCreateDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedWebhook = webhookUrl.trim();
    if (!trimmedName) {
      setFormError('Nama perangkat wajib diisi.');
      return;
    }
    if (trimmedWebhook && !isValidSafeUrl(trimmedWebhook)) {
      setFormError('URL webhook harus diawali http:// atau https://');
      return;
    }
    setFormError(null);
    setCreating(true);
    const deviceId = makeSafeId('dev');
    try {
      await setDoc(doc(collection(db, 'devices'), deviceId), {
        deviceId,
        ownerId: uid,
        name: trimmedName.slice(0, 80),
        status: 'disconnected',
        autoReconnect: true,
        ...(trimmedWebhook ? { webhookUrl: trimmedWebhook.slice(0, 500) } : {}),
        webhookEnabled: Boolean(trimmedWebhook),
        totalSent: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setName('');
      setWebhookUrl('');
      setShowForm(false);
      setSelectedId(deviceId);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `devices/${deviceId}`);
    } finally {
      setCreating(false);
    }
  };

  const handleStartQr = async () => {
    if (!selectedDevice) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await authedFetch(`/api/baileys/${selectedDevice.deviceId}/start`, {
        method: 'POST',
      });
      const data = (await res.json()) as { success?: boolean; session?: BaileysSessionSnapshot; error?: string };
      if (!res.ok || !data.success) {
        setActionError(data.error || 'Gagal memulai sesi Baileys.');
        return;
      }
      if (data.session) {
        setLiveSession(data.session);
        await updateDoc(doc(db, 'devices', selectedDevice.deviceId), {
          status: data.session.status,
          updatedAt: serverTimestamp(),
        });
        await onRefresh();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menghubungi server.');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDevice || !pairingPhone.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await authedFetch(`/api/baileys/${selectedDevice.deviceId}/pairing-code`, {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: pairingPhone.trim() }),
      });
      const data = (await res.json()) as { success?: boolean; session?: BaileysSessionSnapshot; error?: string };
      if (!res.ok || !data.success) {
        setActionError(data.error || 'Gagal meminta kode pairing.');
        return;
      }
      if (data.session) {
        setLiveSession(data.session);
        if (data.session.lastError) setActionError(data.session.lastError);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal meminta kode pairing.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleLogoutDevice = async () => {
    if (!selectedDevice) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await authedFetch(`/api/baileys/${selectedDevice.deviceId}/logout`, {
        method: 'POST',
      });
      await updateDoc(doc(db, 'devices', selectedDevice.deviceId), {
        status: 'disconnected',
        phoneNumber: '',
        updatedAt: serverTimestamp(),
      });
      setLiveSession(null);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `devices/${selectedDevice.deviceId}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteDevice = async (device: DeviceRecord) => {
    try {
      await authedFetch(`/api/baileys/${device.deviceId}/logout`, { method: 'POST' });
      await deleteDoc(doc(db, 'devices', device.deviceId));
      if (selectedId === device.deviceId) setSelectedId(null);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `devices/${device.deviceId}`);
    }
  };

  const handleToggleWebhook = async (device: DeviceRecord, nextUrl: string) => {
    const trimmed = nextUrl.trim();
    if (trimmed && !isValidSafeUrl(trimmed)) {
      setActionError('URL webhook tidak valid.');
      return;
    }
    try {
      await updateDoc(doc(db, 'devices', device.deviceId), {
        webhookUrl: trimmed.slice(0, 500),
        webhookEnabled: Boolean(trimmed),
        updatedAt: serverTimestamp(),
      });
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `devices/${device.deviceId}`);
    }
  };

  const effectiveStatus = liveSession?.status || selectedDevice?.status || 'disconnected';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Sesi WhatsApp Baileys</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Tambahkan perangkat baru dan tautkan nomor WhatsApp menggunakan QR Code atau kode pairing 8 digit.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Tambah Perangkat
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleCreateDevice}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900">Daftarkan Perangkat Baru</h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Perangkat
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: WA OTP Utama"
                maxLength={80}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Webhook URL (opsional)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://websiteanda.com/api/otp-webhook"
                maxLength={500}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
              />
            </div>
          </div>
          {formError && <p className="text-xs text-red-700">{formError}</p>}
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {creating ? 'Menyimpan...' : 'Simpan ke Database'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg transition-colors cursor-pointer"
            >
              Batal
            </button>
          </div>
        </form>
      )}

      {devices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid md:grid-cols-12 items-stretch">
          <div className="md:col-span-5 min-h-[220px] bg-slate-100">
            {!pairImgFailed ? (
              <img
                src="/src/assets/images/device_pairing_studio_1798211626896.jpg"
                alt="Perangkat smartphone siap dihubungkan ke gateway OTP"
                referrerPolicy="no-referrer"
                onError={() => setPairImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-slate-400">
                <Smartphone className="w-10 h-10" />
              </div>
            )}
          </div>
          <div className="md:col-span-7 p-8 flex flex-col justify-center">
            <h3 className="text-base font-semibold text-slate-900">Belum ada perangkat WhatsApp</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed max-w-md">
              Tambahkan perangkat pertama Anda untuk mendapatkan sesi Baileys, kode QR, dan mengikat API Key agar website Anda dapat mengirim OTP WhatsApp secara otomatis.
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setShowForm(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Buat Perangkat Pertama
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Device list */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
            {devices.map((dev) => {
              const selected = selectedDevice?.deviceId === dev.deviceId;
              const status = selected ? effectiveStatus : dev.status;
              const meta = STATUS_META[status];
              return (
                <button
                  key={dev.deviceId}
                  type="button"
                  onClick={() => {
                    setSelectedId(dev.deviceId);
                    setActionError(null);
                  }}
                  className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                    selected ? 'bg-slate-50' : 'hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{dev.name}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5 truncate">{dev.deviceId}</p>
                    </div>
                    <span className={`text-xs font-medium whitespace-nowrap ${meta.color}`}>
                      {meta.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-2 tabular-nums">
                    <span>{dev.phoneNumber ? normalizePhoneDisplay(dev.phoneNumber) : 'Belum tertaut'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{dev.totalSent} terkirim</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Device Pairing Panel */}
          {selectedDevice && (
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{selectedDevice.name}</h3>
                  <p className="text-xs text-slate-500 mt-1 font-mono">
                    ID: {selectedDevice.deviceId} · Status: {STATUS_META[effectiveStatus].label}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {effectiveStatus === 'connected' && (
                    <button
                      type="button"
                      onClick={handleLogoutDevice}
                      disabled={actionBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Putuskan Sesi
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteDevice(selectedDevice)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                </div>
              </div>

              {actionError && (
                <div className="bg-red-50 text-red-800 text-xs rounded-lg p-3 leading-relaxed">
                  {actionError}
                </div>
              )}

              {liveSession?.lastError && !actionError && (
                <div className="bg-amber-50 text-amber-900 text-xs rounded-lg p-3 leading-relaxed">
                  {liveSession.lastError}
                </div>
              )}

              {effectiveStatus === 'connected' ? (
                <div className="bg-emerald-50 rounded-xl p-5 space-y-1.5">
                  <p className="text-sm font-semibold text-emerald-900">
                    WhatsApp terhubung melalui Baileys
                  </p>
                  <p className="text-xs text-emerald-800 font-mono">
                    Nomor: {liveSession?.phoneNumber || selectedDevice.phoneNumber ? normalizePhoneDisplay(liveSession?.phoneNumber || selectedDevice.phoneNumber || '') : 'Tersambung'}
                    {liveSession?.pushName ? ` · ${liveSession.pushName}` : ''}
                  </p>
                  <p className="text-xs text-emerald-800 pt-1">
                    Perangkat ini siap mengirim OTP secara langsung melalui dashboard maupun REST API v1.
                  </p>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-6">
                  {/* QR Method */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold text-slate-900">Tautkan dengan QR Code</h4>
                    <div className="aspect-square max-w-[220px] bg-slate-50 border border-slate-200 rounded-xl flex flex-col items-center justify-center p-3 text-center">
                      {liveSession?.qrDataUrl ? (
                        <img
                          src={liveSession.qrDataUrl}
                          alt="Kode QR WhatsApp Baileys"
                          className="w-full h-full object-contain rounded-lg"
                        />
                      ) : actionBusy || effectiveStatus === 'pairing' ? (
                        <div className="flex flex-col items-center gap-2 text-slate-500">
                          <Loader2 className="w-6 h-6 animate-spin text-emerald-700" />
                          <span className="text-xs">Menunggu QR dari WhatsApp...</span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-2 text-slate-400">
                          <QrCode className="w-10 h-10" />
                          <span className="text-xs text-slate-500">
                            Klik tombol di bawah untuk membuat QR Baileys
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleStartQr}
                      disabled={actionBusy}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-4 h-4 ${actionBusy ? 'animate-spin' : ''}`} />
                      {liveSession?.qrDataUrl ? 'Muat Ulang QR' : 'Generate QR Baileys'}
                    </button>
                  </div>

                  {/* Pairing Code Method */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold text-slate-900">Atau Kode Pairing 8 Digit</h4>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Masukkan nomor WhatsApp (misal <span className="font-mono">6281234567890</span>) untuk menautkan perangkat dari menu Perangkat Tertaut di ponsel Anda.
                    </p>
                    <form onSubmit={handlePairingCode} className="space-y-3">
                      <input
                        type="tel"
                        value={pairingPhone}
                        onChange={(e) => setPairingPhone(e.target.value)}
                        placeholder="6281234567890"
                        className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy || !pairingPhone.trim()}
                        className="px-4 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                      >
                        Minta Kode Pairing
                      </button>
                    </form>

                    {liveSession?.pairingCode && (
                      <div className="bg-slate-900 text-white rounded-lg p-4 text-center mt-3">
                        <p className="text-[11px] text-slate-400 mb-1">Masukkan kode ini di WhatsApp</p>
                        <p className="text-xl font-mono font-bold tracking-[0.2em]">
                          {liveSession.pairingCode}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Webhook Config */}
              <WebhookInlineEditor
                device={selectedDevice}
                onSave={(url) => handleToggleWebhook(selectedDevice, url)}
              />
            </div>
          )}
        </div>
      )}

      {/* 24/7 Nonstop Reliability Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h3 className="text-base font-semibold text-slate-900">Mode Online 24 Jam Nonstop</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Server Baileys sudah dilengkapi auto-reconnect tanpa batas (backoff bertahap 3–60 detik), keep-alive WebSocket 25 detik, pemulihan sesi otomatis saat server restart, dan penutupan aman tanpa logout.
            </p>
          </div>
          <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
            Auto-Reconnect Aktif
          </span>
        </div>

        <div className="grid md:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-700">Endpoint Keep-Alive / Health Check</p>
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <code className="text-xs font-mono text-slate-900 truncate flex-1">{healthUrl}</code>
              <button
                type="button"
                onClick={async () => {
                  if (await copyToClipboard(healthUrl)) {
                    setCopiedHealth(true);
                    setTimeout(() => setCopiedHealth(false), 1800);
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedHealth ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedHealth ? 'Tersalin' : 'Salin'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Daftarkan URL ini ke UptimeRobot atau monitor uptime (interval 5 menit) agar server memantau status sesi aktif.
            </p>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-700">Deploy Nonstop (VPS / Docker)</p>
            <div className="bg-slate-950 text-slate-100 rounded-lg px-3.5 py-2.5 text-[11px] font-mono overflow-x-auto">
              pm2 start ecosystem.config.cjs && pm2 save
            </div>
            <p className="text-[11px] text-slate-500">
              Tersedia file <code className="font-mono">ecosystem.config.cjs</code> (PM2) dan <code className="font-mono">Dockerfile</code> dengan volume persisten <code className="font-mono">/app/data</code> untuk hosting 24/7 penuh tanpa sleep.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function WebhookInlineEditor({
  device,
  onSave,
}: {
  device: DeviceRecord;
  onSave: (url: string) => Promise<void>;
}) {
  const [url, setUrl] = useState(device.webhookUrl || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setUrl(device.webhookUrl || '');
  }, [device.deviceId, device.webhookUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(url);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="pt-5 border-t border-slate-200 space-y-2.5">
      <label className="block text-xs font-medium text-slate-700">
        Webhook Callback Perangkat (POST JSON + HMAC SHA-256)
      </label>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://websiteanda.com/webhook/nusaotp"
          maxLength={500}
          className="flex-1 px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
        />
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {saving ? 'Menyimpan...' : 'Simpan Webhook'}
        </button>
      </div>
    </form>
  );
}
