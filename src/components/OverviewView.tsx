import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type {
  ApiKeyRecord,
  DashboardTab,
  DeviceRecord,
  HostConfig,
  OtpLogRecord,
  UserProfile,
} from '../types';
import { copyToClipboard, formatNumber, formatShortDate, formatTimestamp, normalizePhoneDisplay } from '../utils/crypto';

interface OverviewViewProps {
  userProfile: UserProfile | null;
  devices: DeviceRecord[];
  apiKeys: ApiKeyRecord[];
  logs: OtpLogRecord[];
  hostConfig: HostConfig;
  loading: boolean;
  onNavigate: (tab: DashboardTab) => void;
}

const STATUS_LABEL: Record<OtpLogRecord['status'], string> = {
  queued: 'Antrean',
  sent: 'Terkirim',
  verified: 'Terverifikasi',
  expired: 'Kedaluwarsa',
  failed: 'Gagal',
};

const STATUS_COLOR: Record<OtpLogRecord['status'], string> = {
  queued: 'text-slate-600',
  sent: 'text-amber-700',
  verified: 'text-emerald-700',
  expired: 'text-slate-500',
  failed: 'text-red-700',
};

export function OverviewView({
  userProfile,
  devices,
  apiKeys,
  logs,
  hostConfig,
  loading,
  onNavigate,
}: OverviewViewProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const stats = useMemo(() => {
    const connectedDevices = devices.filter((d) => d.status === 'connected').length;
    const activeKeys = apiKeys.filter((k) => k.status === 'active').length;
    const verifiedCount = logs.filter((l) => l.status === 'verified').length;
    const totalSent = logs.length;
    const successRate = totalSent > 0 ? Math.round((verifiedCount / totalSent) * 100) : 0;
    return { connectedDevices, activeKeys, verifiedCount, totalSent, successRate };
  }, [devices, apiKeys, logs]);

  const chartData = useMemo(() => {
    const days: Array<{ key: string; label: string; terkirim: number; terverifikasi: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      days.push({
        key,
        label: new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' }).format(d),
        terkirim: 0,
        terverifikasi: 0,
      });
    }
    const index = new Map(days.map((d) => [d.key, d]));
    for (const log of logs) {
      const dt = log.createdAt?.toDate ? log.createdAt.toDate() : null;
      if (!dt) continue;
      const bucket = index.get(dt.toISOString().slice(0, 10));
      if (!bucket) continue;
      bucket.terkirim += 1;
      if (log.status === 'verified') {
        bucket.terverifikasi += 1;
      }
    }
    return days;
  }, [logs]);

  const quotaUsed = userProfile?.otpSentThisMonth ?? 0;
  const quotaMax = userProfile?.monthlyQuota ?? 1000;
  const quotaPercent = quotaMax > 0 ? Math.min(100, Math.round((quotaUsed / quotaMax) * 100)) : 0;

  const handleCopy = async () => {
    const ok = await copyToClipboard(hostConfig.apiBaseUrl);
    if (ok) {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Perangkat Terhubung</p>
          <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {stats.connectedDevices}
            <span className="text-sm font-normal text-slate-400"> / {devices.length}</span>
          </p>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="text-xs font-medium text-emerald-700 hover:text-emerald-800 mt-2 inline-flex items-center gap-1 cursor-pointer"
          >
            Kelola sesi <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">API Keys Aktif</p>
          <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{stats.activeKeys}</p>
          <button
            type="button"
            onClick={() => onNavigate('apikeys')}
            className="text-xs font-medium text-emerald-700 hover:text-emerald-800 mt-2 inline-flex items-center gap-1 cursor-pointer"
          >
            Atur kunci <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total OTP Tercatat</p>
          <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(stats.totalSent)}
          </p>
          <p className="text-xs text-slate-500 mt-2 tabular-nums">
            {formatNumber(stats.verifiedCount)} terverifikasi ({stats.successRate}%)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Kuota Bulan Ini</p>
          <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(quotaUsed)}
            <span className="text-sm font-normal text-slate-400"> / {formatNumber(quotaMax)}</span>
          </p>
          <div className="w-full h-1.5 bg-slate-100 rounded-full mt-3 overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all"
              style={{ width: `${quotaPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Main Split: Volume Chart + Dynamic Hosting API Card */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Aktivitas OTP 7 Hari Terakhir</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Perbandingan OTP tercatat dan yang berhasil diverifikasi dari database.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span>Terkirim</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 font-medium">Terverifikasi</span>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="sentGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0f172a" stopOpacity={0.12} />
                    <stop offset="95%" stopColor="#0f172a" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="verGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.06)',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="terkirim"
                  name="Tercatat"
                  stroke="#0f172a"
                  strokeWidth={2}
                  fill="url(#sentGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="terverifikasi"
                  name="Terverifikasi"
                  stroke="#059669"
                  strokeWidth={2}
                  fill="url(#verGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Endpoint Otomatis</h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Seluruh URL REST API otomatis mengikuti domain tempat website ini dihosting.
            </p>
            <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] text-slate-500 mb-1">API Base URL</p>
              <code className="text-xs font-mono text-slate-900 break-all block">
                {hostConfig.apiBaseUrl}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Base URL Tersalin' : 'Salin Base URL'}
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-2.5 text-sm">
            <button
              type="button"
              onClick={() => onNavigate('otp')}
              className="w-full flex items-center justify-between py-1.5 text-slate-700 hover:text-emerald-700 transition-colors cursor-pointer"
            >
              <span>Uji Kirim & Verifikasi OTP</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('docs')}
              className="w-full flex items-center justify-between py-1.5 text-slate-700 hover:text-emerald-700 transition-colors cursor-pointer"
            >
              <span>Buka Dokumentasi API</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Recent OTP Logs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">Aktivitas OTP Terbaru</h2>
          <button
            type="button"
            onClick={() => onNavigate('logs')}
            className="text-xs font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap cursor-pointer"
          >
            Lihat semua log
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">Belum ada pengiriman OTP</p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Buat perangkat WhatsApp lalu kirim uji OTP pertama Anda untuk melihat riwayat tersimpan di database.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('otp')}
              className="mt-4 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              Kirim Uji OTP
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3">Tujuan</th>
                  <th className="px-6 py-3">Aplikasi</th>
                  <th className="px-6 py-3">Mode</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.slice(0, 6).map((log) => (
                  <tr key={log.logId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {normalizePhoneDisplay(log.recipient)}
                    </td>
                    <td className="px-6 py-3 text-slate-700 whitespace-nowrap">{log.appName}</td>
                    <td className="px-6 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {log.mode === 'live' ? 'WhatsApp Live' : 'Simulasi'}
                    </td>
                    <td className={`px-6 py-3 text-xs font-medium whitespace-nowrap ${STATUS_COLOR[log.status]}`}>
                      {STATUS_LABEL[log.status]}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-500 text-right tabular-nums whitespace-nowrap">
                      {formatTimestamp(log.createdAt) !== '—'
                        ? formatTimestamp(log.createdAt)
                        : formatShortDate(log.createdAt)}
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
