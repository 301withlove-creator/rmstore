import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { OtpLogRecord } from '../types';
import { formatTimestamp, normalizePhoneDisplay } from '../utils/crypto';

interface LogsViewProps {
  logs: OtpLogRecord[];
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

export function LogsView({ logs }: LogsViewProps) {
  const [filter, setFilter] = useState<'all' | OtpLogRecord['status']>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (filter !== 'all' && log.status !== filter) return false;
      if (!q) return true;
      return (
        log.recipient.toLowerCase().includes(q) ||
        log.appName.toLowerCase().includes(q) ||
        (log.externalRef || '').toLowerCase().includes(q)
      );
    });
  }, [logs, filter, search]);

  const handleExportCsv = () => {
    const header = ['log_id', 'recipient', 'app_name', 'mode', 'status', 'external_ref', 'created_at'];
    const rows = filtered.map((l) =>
      [
        l.logId,
        l.recipient,
        `"${l.appName.replace(/"/g, '""')}"`,
        l.mode,
        l.status,
        l.externalRef || '',
        l.createdAt?.toDate ? l.createdAt.toDate().toISOString() : '',
      ].join(',')
    );
    const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nusaotp-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            { id: 'all', label: 'Semua' },
            { id: 'sent', label: 'Terkirim' },
            { id: 'verified', label: 'Terverifikasi' },
            { id: 'failed', label: 'Gagal' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor atau aplikasi..."
            className="flex-1 sm:w-64 px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            CSV
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            Tidak ada log OTP yang sesuai filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3">Nomor Tujuan</th>
                  <th className="px-6 py-3">Aplikasi</th>
                  <th className="px-6 py-3">Mode</th>
                  <th className="px-6 py-3">Pratinjau (Tersamar)</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((log) => (
                  <tr key={log.logId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {normalizePhoneDisplay(log.recipient)}
                    </td>
                    <td className="px-6 py-3 text-slate-700 whitespace-nowrap">{log.appName}</td>
                    <td className="px-6 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {log.mode === 'live' ? 'Live' : 'Simulasi'}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-600 max-w-xs truncate">
                      {log.messagePreview}
                    </td>
                    <td className={`px-6 py-3 text-xs font-medium whitespace-nowrap ${STATUS_COLOR[log.status]}`}>
                      {STATUS_LABEL[log.status]}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-500 text-right tabular-nums whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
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
