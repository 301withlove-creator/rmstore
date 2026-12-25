import { useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Ban, Check, Copy, Plus, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { ApiKeyRecord, ApiScope, DeviceRecord } from '../types';
import { copyToClipboard, formatTimestamp, generateRawApiKey, makeSafeId, sha256Hex } from '../utils/crypto';

interface ApiKeysViewProps {
  uid: string;
  devices: DeviceRecord[];
  apiKeys: ApiKeyRecord[];
  onRefresh: () => Promise<void>;
  onCreatedRawKey?: (rawKey: string) => void;
}

const ALL_SCOPES: Array<{ id: ApiScope; label: string }> = [
  { id: 'otp:send', label: 'otp:send (Kirim OTP)' },
  { id: 'otp:verify', label: 'otp:verify (Verifikasi OTP)' },
  { id: 'message:send', label: 'message:send (Pesan kustom)' },
  { id: 'device:read', label: 'device:read (Cek perangkat)' },
];

export function ApiKeysView({ uid, devices, apiKeys, onRefresh, onCreatedRawKey }: ApiKeysViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [deviceId, setDeviceId] = useState(devices[0]?.deviceId || '');
  const [allowedOrigins, setAllowedOrigins] = useState('*');
  const [rateLimit, setRateLimit] = useState(60);
  const [scopes, setScopes] = useState<ApiScope[]>(['otp:send', 'otp:verify', 'device:read']);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [justCreatedKey, setJustCreatedKey] = useState<{ name: string; rawKey: string } | null>(null);
  const [copiedNew, setCopiedNew] = useState(false);

  const effectiveDeviceId = deviceId || devices[0]?.deviceId || '';

  const toggleScope = (scope: ApiScope) => {
    setScopes((prev) =>
      prev.includes(scope)
        ? prev.length > 1
          ? prev.filter((s) => s !== scope)
          : prev
        : [...prev, scope]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDeviceId) {
      setFormError('Tambahkan minimal satu perangkat di menu Perangkat WA terlebih dahulu.');
      return;
    }
    if (!name.trim()) {
      setFormError('Nama API Key wajib diisi.');
      return;
    }
    setFormError(null);
    setCreating(true);
    const keyId = makeSafeId('key');
    const { rawKey, keyPrefix } = generateRawApiKey();
    try {
      const keyHash = await sha256Hex(rawKey);
      await setDoc(doc(collection(db, 'apiKeys'), keyId), {
        keyId,
        ownerId: uid,
        name: name.trim().slice(0, 100),
        keyPrefix,
        keyHash,
        deviceId: effectiveDeviceId,
        allowedOrigins: allowedOrigins.trim().slice(0, 300) || '*',
        scopes: scopes.slice(0, 6),
        status: 'active',
        rateLimitPerMinute: Math.min(6000, Math.max(1, Number(rateLimit) || 60)),
        totalRequests: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setJustCreatedKey({ name: name.trim(), rawKey });
      onCreatedRawKey?.(rawKey);
      setName('');
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `apiKeys/${keyId}`);
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (item: ApiKeyRecord) => {
    try {
      await updateDoc(doc(db, 'apiKeys', item.keyId), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `apiKeys/${item.keyId}`);
    }
  };

  const handleDelete = async (item: ApiKeyRecord) => {
    try {
      await deleteDoc(doc(db, 'apiKeys', item.keyId));
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `apiKeys/${item.keyId}`);
    }
  };

  const handleCopyRaw = async () => {
    if (!justCreatedKey) return;
    const ok = await copyToClipboard(justCreatedKey.rawKey);
    if (ok) {
      setCopiedNew(true);
      setTimeout(() => setCopiedNew(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">API Keys Integrasi</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Hanya hash SHA-256 kunci API yang disimpan di database. Simpan kunci baru Anda di variabel environment server website Anda.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Buat API Key
        </button>
      </div>

      {justCreatedKey && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-emerald-950">
              API Key “{justCreatedKey.name}” berhasil dibuat
            </h3>
            <button
              type="button"
              onClick={() => setJustCreatedKey(null)}
              className="text-xs font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer"
            >
              Tutup
            </button>
          </div>
          <p className="text-xs text-emerald-900">
            Salin sekarang — demi keamanan, kunci lengkap ini tidak akan ditampilkan lagi setelah Anda menutup pemberitahuan ini.
          </p>
          <div className="flex items-center gap-2 bg-white border border-emerald-200 rounded-lg px-3.5 py-2.5">
            <code className="text-xs sm:text-sm font-mono text-slate-900 break-all flex-1">
              {justCreatedKey.rawKey}
            </code>
            <button
              type="button"
              onClick={handleCopyRaw}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedNew ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedNew ? 'Tersalin' : 'Salin'}
            </button>
          </div>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Buat Kunci Integrasi Baru</h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Aplikasi / Website
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Backend TokoOnline.id"
                maxLength={100}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Perangkat WhatsApp Tertaut
              </label>
              <select
                value={effectiveDeviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {devices.length === 0 ? (
                  <option value="">Belum ada perangkat</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Allowed Origins (pisahkan koma, atau * untuk server-to-server)
              </label>
              <input
                type="text"
                value={allowedOrigins}
                onChange={(e) => setAllowedOrigins(e.target.value)}
                placeholder="https://tokoanda.com, https://app.tokoanda.com"
                maxLength={300}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Rate Limit (request / menit)
              </label>
              <input
                type="number"
                min={1}
                max={6000}
                value={rateLimit}
                onChange={(e) => setRateLimit(Number(e.target.value) || 60)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700 mb-2">Izin Endpoint (Scopes)</p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {ALL_SCOPES.map((s) => (
                <label key={s.id} className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scopes.includes(s.id)}
                    onChange={() => toggleScope(s.id)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  {s.label}
                </label>
              ))}
            </div>
          </div>

          {formError && <p className="text-xs text-red-700">{formError}</p>}

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {creating ? 'Membuat...' : 'Generate API Key'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              Batal
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {apiKeys.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">Belum ada API Key</p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Buat kunci integrasi agar website, toko online, atau aplikasi mobile Anda bisa memanggil endpoint OTP NusaOTP.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3">Nama & Prefix</th>
                  <th className="px-6 py-3">Izin</th>
                  <th className="px-6 py-3">Limit</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Dibuat</th>
                  <th className="px-6 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {apiKeys.map((item) => (
                  <tr key={item.keyId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3.5">
                      <p className="font-medium text-slate-900">{item.name}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">{item.keyPrefix}</p>
                    </td>
                    <td className="px-6 py-3.5 text-xs font-mono text-slate-600">
                      {item.scopes.join(', ')}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {item.rateLimitPerMinute}/mnt
                    </td>
                    <td className="px-6 py-3.5 text-xs font-medium whitespace-nowrap">
                      <span className={item.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>
                        {item.status === 'active' ? 'Aktif' : 'Dicabut'}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatTimestamp(item.createdAt)}
                    </td>
                    <td className="px-6 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {item.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleRevoke(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 rounded-md transition-colors cursor-pointer"
                            title="Cabut kunci"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            Cabut
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                          title="Hapus kunci"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
