import { useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { CheckCircle2, Loader2, Plus, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { DeviceRecord, OtpTemplateRecord, UserProfile } from '../types';
import { makeSafeId, normalizePhonePayload } from '../utils/crypto';

interface OtpPlaygroundViewProps {
  uid: string;
  userProfile: UserProfile | null;
  devices: DeviceRecord[];
  templates: OtpTemplateRecord[];
  onRefresh: () => Promise<void>;
}

const DEFAULT_TEMPLATE =
  'Kode OTP {{app}} Anda adalah *{{code}}*.\nBerlaku selama {{minutes}} menit. Jangan bagikan kode ini kepada siapa pun.';

export function OtpPlaygroundView({
  uid,
  userProfile,
  devices,
  templates,
  onRefresh,
}: OtpPlaygroundViewProps) {
  const [selectedDeviceId, setSelectedDeviceId] = useState(devices[0]?.deviceId || '');
  const [phone, setPhone] = useState('6281234567890');
  const [appName, setAppName] = useState(templates[0]?.appName || 'TokoAnda');
  const [codeLength, setCodeLength] = useState(templates[0]?.codeLength || 6);
  const [expiryMinutes, setExpiryMinutes] = useState(templates[0]?.expiryMinutes || 5);
  const [messageBody, setMessageBody] = useState(templates[0]?.messageBody || DEFAULT_TEMPLATE);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const [activeChallenge, setActiveChallenge] = useState<{
    challengeId: string;
    logId: string;
    recipient: string;
    mode: 'live' | 'simulation';
    sandboxCode?: string;
    expiresAt: string;
  } | null>(null);

  const [verifyCode, setVerifyCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{ verified: boolean; message: string } | null>(null);

  // Template form state
  const [showTplForm, setShowTplForm] = useState(false);
  const [tplName, setTplName] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  const effectiveDeviceId = selectedDeviceId || devices[0]?.deviceId || '';
  const selectedDevice = devices.find((d) => d.deviceId === effectiveDeviceId);

  const handleApplyTemplate = (tpl: OtpTemplateRecord) => {
    setAppName(tpl.appName);
    setCodeLength(tpl.codeLength);
    setExpiryMinutes(tpl.expiryMinutes);
    setMessageBody(tpl.messageBody);
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDeviceId) {
      setSendError('Buat minimal satu perangkat di menu Perangkat WA terlebih dahulu.');
      return;
    }
    const cleanPhone = normalizePhonePayload(phone);
    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      setSendError('Nomor WhatsApp harus 8–15 digit (misal 6281234567890).');
      return;
    }
    setSending(true);
    setSendError(null);
    setVerifyResult(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/dashboard/otp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          deviceId: effectiveDeviceId,
          phone: cleanPhone,
          appName: appName.trim() || 'NusaOTP',
          template: messageBody.trim(),
          codeLength,
          expiryMinutes,
          simulateIfDisconnected: true,
          webhookUrl: selectedDevice?.webhookUrl || undefined,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        challengeId?: string;
        recipient?: string;
        mode?: 'live' | 'simulation';
        sandboxCode?: string;
        expiresAt?: string;
        messagePreview?: string;
        messageId?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.challengeId) {
        setSendError(data.error || 'Gagal mengirim OTP.');
        return;
      }

      const logId = makeSafeId('log');
      await setDoc(doc(collection(db, 'otpLogs'), logId), {
        logId,
        ownerId: uid,
        deviceId: effectiveDeviceId,
        recipient: data.recipient || cleanPhone,
        channel: 'whatsapp_otp',
        appName: (appName.trim() || 'NusaOTP').slice(0, 60),
        status: 'sent',
        mode: data.mode || 'simulation',
        messagePreview: (data.messagePreview || 'Kode OTP terkirim').slice(0, 240),
        externalRef: (data.challengeId || data.messageId || '').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Safely increment device and user counters if within quota
      try {
        await updateDoc(doc(db, 'devices', effectiveDeviceId), {
          totalSent: increment(1),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-critical counter update
      }
      if (userProfile && userProfile.status === 'active' && userProfile.otpSentThisMonth < userProfile.monthlyQuota) {
        try {
          await updateDoc(doc(db, 'users', uid), {
            otpSentThisMonth: increment(1),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-critical counter update
        }
      }

      setActiveChallenge({
        challengeId: data.challengeId,
        logId,
        recipient: data.recipient || cleanPhone,
        mode: data.mode || 'simulation',
        sandboxCode: data.sandboxCode,
        expiresAt: data.expiresAt || '',
      });
      setVerifyCode(data.sandboxCode || '');
      await onRefresh();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Gagal mengirim OTP.');
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChallenge || !verifyCode.trim()) return;
    setVerifying(true);
    setVerifyResult(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/dashboard/otp/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          challengeId: activeChallenge.challengeId,
          code: verifyCode.trim(),
        }),
      });
      const data = (await res.json()) as { verified?: boolean; reason?: string; error?: string };
      if (data.verified) {
        setVerifyResult({
          verified: true,
          message: 'Kode OTP valid dan telah ditandai sebagai terverifikasi di database.',
        });
        try {
          await updateDoc(doc(db, 'otpLogs', activeChallenge.logId), {
            status: 'verified',
            verifiedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await onRefresh();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `otpLogs/${activeChallenge.logId}`);
        }
      } else {
        const reasonMap: Record<string, string> = {
          invalid_code: 'Kode OTP tidak cocok. Periksa kembali angka yang dimasukkan.',
          expired: 'Kode OTP sudah kedaluwarsa. Kirim ulang kode baru.',
          already_verified: 'Kode OTP ini sudah pernah digunakan.',
          too_many_attempts: 'Batas 5 kali percobaan tercapai.',
          not_found: 'Sesi OTP tidak ditemukan.',
        };
        setVerifyResult({
          verified: false,
          message: reasonMap[data.reason || ''] || data.error || 'Verifikasi gagal.',
        });
      }
    } catch (err) {
      setVerifyResult({
        verified: false,
        message: err instanceof Error ? err.message : 'Gagal memverifikasi kode.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || messageBody.trim().length < 5) return;
    setSavingTpl(true);
    const templateId = makeSafeId('tpl');
    try {
      await setDoc(doc(collection(db, 'otpTemplates'), templateId), {
        templateId,
        ownerId: uid,
        name: tplName.trim().slice(0, 80),
        appName: (appName.trim() || 'NusaOTP').slice(0, 60),
        messageBody: messageBody.trim().slice(0, 500),
        codeLength: Math.min(8, Math.max(4, codeLength)),
        expiryMinutes: Math.min(60, Math.max(1, expiryMinutes)),
        isDefault: templates.length === 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTplName('');
      setShowTplForm(false);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `otpTemplates/${templateId}`);
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'otpTemplates', id));
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `otpTemplates/${id}`);
    }
  };

  const previewText = messageBody
    .replace(/\{\{\s*app\s*\}\}/gi, appName || 'TokoAnda')
    .replace(/\{\{\s*code\s*\}\}/gi, '482910'.slice(0, codeLength))
    .replace(/\{\{\s*minutes\s*\}\}/gi, String(expiryMinutes));

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Send OTP Form */}
        <form
          onSubmit={handleSendOtp}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">Kirim OTP WhatsApp</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Menggunakan sesi Baileys aktif jika terhubung, atau mode simulasi uji coba otomatis jika perangkat belum ditautkan.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Perangkat Pengirim
              </label>
              <select
                value={effectiveDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {devices.length === 0 ? (
                  <option value="">Belum ada perangkat</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.name} ({d.status === 'connected' ? 'Terhubung' : 'Belum tertaut'})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nomor WhatsApp Tujuan
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="6281234567890"
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Aplikasi
              </label>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                maxLength={60}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Panjang Digit
              </label>
              <select
                value={codeLength}
                onChange={(e) => setCodeLength(Number(e.target.value))}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {[4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} digit
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Berlaku (menit)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={expiryMinutes}
                onChange={(e) => setExpiryMinutes(Math.min(60, Math.max(1, Number(e.target.value) || 5)))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700">
                Isi Pesan OTP
              </label>
              <span className="text-[11px] text-slate-500 font-mono">
                {'{{app}} · {{code}} · {{minutes}}'}
              </span>
            </div>
            <textarea
              rows={3}
              value={messageBody}
              onChange={(e) => setMessageBody(e.target.value)}
              maxLength={500}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="bg-slate-50 rounded-lg p-3.5 text-xs text-slate-700 whitespace-pre-line">
            <p className="text-[11px] font-medium text-slate-500 mb-1">Pratinjau Pesan</p>
            {previewText}
          </div>

          {sendError && <p className="text-xs text-red-700">{sendError}</p>}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Kirim Uji OTP
            </button>
            <button
              type="button"
              onClick={() => setShowTplForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Simpan Sebagai Templat
            </button>
          </div>
        </form>

        {/* Verify Challenge Panel */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4.5 h-4.5 text-emerald-700" />
            <h2 className="text-base font-semibold text-slate-900">Verifikasi Challenge OTP</h2>
          </div>

          {!activeChallenge ? (
            <p className="text-sm text-slate-500 leading-relaxed">
              Setelah mengirim uji OTP dari panel kiri, masukkan kode yang diterima (atau kode simulasi) di sini untuk memverifikasi validasi HMAC server.
            </p>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="bg-slate-50 rounded-lg p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Challenge ID</span>
                  <code className="font-mono text-slate-900 truncate">{activeChallenge.challengeId}</code>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Mode</span>
                  <span className={activeChallenge.mode === 'live' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {activeChallenge.mode === 'live' ? 'WhatsApp Live' : 'Simulasi Uji Coba'}
                  </span>
                </div>
                {activeChallenge.sandboxCode && (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
                    <span className="text-slate-500">Kode Simulasi</span>
                    <code className="font-mono text-sm font-bold text-slate-900 tracking-widest">
                      {activeChallenge.sandboxCode}
                    </code>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Masukkan Kode OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="6 digit kode"
                  maxLength={8}
                  className="w-full px-3.5 py-2.5 text-center text-lg font-mono tracking-[0.25em] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <button
                type="submit"
                disabled={verifying || verifyCode.length < 4}
                className="w-full px-4 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {verifying ? 'Memverifikasi...' : 'Verifikasi Kode'}
              </button>

              {verifyResult && (
                <div
                  className={`flex items-start gap-2 text-xs p-3 rounded-lg ${
                    verifyResult.verified
                      ? 'bg-emerald-50 text-emerald-900'
                      : 'bg-red-50 text-red-800'
                  }`}
                >
                  {verifyResult.verified && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />}
                  <span>{verifyResult.message}</span>
                </div>
              )}
            </form>
          )}
        </div>
      </div>

      {showTplForm && (
        <form
          onSubmit={handleSaveTemplate}
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row items-end gap-3"
        >
          <div className="flex-1 w-full">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Nama Templat Baru
            </label>
            <input
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="Contoh: Login Member Toko"
              maxLength={80}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <button
            type="submit"
            disabled={savingTpl || !tplName.trim()}
            className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingTpl ? 'Menyimpan...' : 'Simpan Templat'}
          </button>
        </form>
      )}

      {/* Saved Templates */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">Templat Pesan Tersimpan</h3>
        </div>
        {templates.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-500 text-center">
            Belum ada templat tersimpan di database. Gunakan tombol “Simpan Sebagai Templat” di atas.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {templates.map((tpl) => (
              <div key={tpl.templateId} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">{tpl.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {tpl.appName} · {tpl.codeLength} digit · berlaku {tpl.expiryMinutes} menit
                  </p>
                  <p className="text-xs text-slate-600 mt-1 truncate">{tpl.messageBody}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleApplyTemplate(tpl)}
                    className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                  >
                    Pakai
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(tpl.templateId)}
                    className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                    aria-label="Hapus templat"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
