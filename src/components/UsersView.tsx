import { useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Check, Shield, UserCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { GatewaySettingsRecord, UserProfile, UserRole, UserStatus } from '../types';
import { formatNumber, formatTimestamp } from '../utils/crypto';

interface UsersViewProps {
  currentUser: UserProfile | null;
  isAdmin: boolean;
  allUsers: UserProfile[];
  settings: GatewaySettingsRecord | null;
  onRefresh: () => Promise<void>;
}

export function UsersView({
  currentUser,
  isAdmin,
  allUsers,
  settings,
  onRefresh,
}: UsersViewProps) {
  const [displayName, setDisplayName] = useState(currentUser?.displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  const [quotaInput, setQuotaInput] = useState(settings?.defaultMonthlyQuota ?? 1000);
  const [rateInput, setRateInput] = useState(settings?.defaultRateLimit ?? 60);
  const [expiryInput, setExpiryInput] = useState(settings?.defaultOtpExpiryMinutes ?? 5);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const handleSaveOwnProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !displayName.trim()) return;
    setSavingProfile(true);
    setProfileSaved(false);
    try {
      await updateDoc(doc(db, 'users', currentUser.uid), {
        displayName: displayName.trim().slice(0, 120),
        updatedAt: serverTimestamp(),
      });
      setProfileSaved(true);
      await onRefresh();
      setTimeout(() => setProfileSaved(false), 2000);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdateUser = async (
    target: UserProfile,
    patch: { role?: UserRole; status?: UserStatus; monthlyQuota?: number }
  ) => {
    if (!isAdmin || !currentUser) return;
    setUpdatingUid(target.uid);
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        ...patch,
        updatedAt: serverTimestamp(),
      });

      // Keep /admins lookup collection synchronized when role changes
      if (patch.role && patch.role !== target.role) {
        if (patch.role === 'admin') {
          await setDoc(doc(db, 'admins', target.uid), {
            uid: target.uid,
            email: target.email,
            grantedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          });
        } else if (target.role === 'admin' && target.uid !== currentUser.uid) {
          await deleteDoc(doc(db, 'admins', target.uid));
        }
      }
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !currentUser) return;
    setSavingSettings(true);
    setSettingsSaved(false);
    try {
      await setDoc(doc(db, 'gatewaySettings', 'global'), {
        settingId: 'global',
        defaultMonthlyQuota: Math.min(10000000, Math.max(10, Number(quotaInput) || 1000)),
        defaultRateLimit: Math.min(6000, Math.max(1, Number(rateInput) || 60)),
        defaultOtpExpiryMinutes: Math.min(60, Math.max(1, Number(expiryInput) || 5)),
        requireOriginCheck: true,
        maintenanceMode: false,
        updatedBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      setSettingsSaved(true);
      await onRefresh();
      setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'gatewaySettings/global');
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredUsers = allUsers.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Own Profile */}
      <form
        onSubmit={handleSaveOwnProfile}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <UserCheck className="w-4.5 h-4.5 text-emerald-700" />
          <h2 className="text-base font-semibold text-slate-900">Profil Akun Anda</h2>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Nama Tampilan</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={120}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Email Terverifikasi</label>
            <input
              type="text"
              value={currentUser?.email || ''}
              disabled
              className="w-full px-3.5 py-2 text-sm bg-slate-50 text-slate-600 border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={savingProfile}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savingProfile ? 'Menyimpan...' : 'Simpan Profil'}
            </button>
            {profileSaved && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <Check className="w-3.5 h-3.5" /> Tersimpan
              </span>
            )}
          </div>
        </div>
        <p className="text-xs text-slate-500 tabular-nums">
          Peran: {currentUser?.role || 'user'} · Status: {currentUser?.status === 'suspended' ? 'Ditangguhkan' : 'Aktif'} · Kuota: {formatNumber(currentUser?.otpSentThisMonth ?? 0)} / {formatNumber(currentUser?.monthlyQuota ?? 1000)} OTP per bulan
        </p>
      </form>

      {/* Admin User Management Table */}
      {isAdmin ? (
        <>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Daftar Pengguna Database</h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {allUsers.length} akun terdaftar di Firestore. Perubahan peran dan kuota berlaku langsung.
                </p>
              </div>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama atau email..."
                className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-3">Pengguna</th>
                    <th className="px-6 py-3">Peran</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Pemakaian / Kuota</th>
                    <th className="px-6 py-3 text-right">Terdaftar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredUsers.map((u) => {
                    const isSelf = u.uid === currentUser?.uid;
                    const busy = updatingUid === u.uid;
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-6 py-3.5">
                          <p className="font-medium text-slate-900">
                            {u.displayName} {isSelf && <span className="text-xs text-slate-400">(Anda)</span>}
                          </p>
                          <p className="text-xs text-slate-500">{u.email}</p>
                        </td>
                        <td className="px-6 py-3.5">
                          <select
                            value={u.role}
                            disabled={busy || isSelf}
                            onChange={(e) => handleUpdateUser(u, { role: e.target.value as UserRole })}
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white disabled:opacity-60"
                          >
                            <option value="user">user</option>
                            <option value="operator">operator</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td className="px-6 py-3.5">
                          <select
                            value={u.status}
                            disabled={busy || isSelf}
                            onChange={(e) => handleUpdateUser(u, { status: e.target.value as UserStatus })}
                            className={`px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white disabled:opacity-60 ${
                              u.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            <option value="active">Aktif</option>
                            <option value="suspended">Ditangguhkan</option>
                          </select>
                        </td>
                        <td className="px-6 py-3.5">
                          <div className="flex items-center gap-2 text-xs tabular-nums">
                            <span className="text-slate-600">{formatNumber(u.otpSentThisMonth)} /</span>
                            <input
                              type="number"
                              defaultValue={u.monthlyQuota}
                              min={0}
                              max={10000000}
                              disabled={busy}
                              onBlur={(e) => {
                                const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                if (val !== u.monthlyQuota) {
                                  void handleUpdateUser(u, { monthlyQuota: val });
                                }
                              }}
                              className="w-24 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md"
                            />
                          </div>
                        </td>
                        <td className="px-6 py-3.5 text-xs text-slate-500 text-right tabular-nums whitespace-nowrap">
                          {formatTimestamp(u.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Global Gateway Policy */}
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Shield className="w-4.5 h-4.5 text-emerald-700" />
              <h2 className="text-base font-semibold text-slate-900">Kebijakan Default Gateway</h2>
            </div>
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Kuota Bulanan Default
                </label>
                <input
                  type="number"
                  value={quotaInput}
                  onChange={(e) => setQuotaInput(Number(e.target.value))}
                  min={10}
                  max={10000000}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Rate Limit Default (/menit)
                </label>
                <input
                  type="number"
                  value={rateInput}
                  onChange={(e) => setRateInput(Number(e.target.value))}
                  min={1}
                  max={6000}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Masa Berlaku OTP Default (menit)
                </label>
                <input
                  type="number"
                  value={expiryInput}
                  onChange={(e) => setExpiryInput(Number(e.target.value))}
                  min={1}
                  max={60}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {savingSettings ? 'Menyimpan...' : 'Simpan Kebijakan'}
              </button>
              {settingsSaved && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="w-3.5 h-3.5" /> Tersimpan
                </span>
              )}
            </div>
          </form>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900">Manajemen Tim</h3>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            Pengelolaan peran pengguna lain, penangguhan akun, dan perubahan kuota global hanya tersedia untuk akun Administrator. Hubungi admin workspace Anda jika memerlukan peningkatan kuota OTP bulanan.
          </p>
        </div>
      )}
    </div>
  );
}
