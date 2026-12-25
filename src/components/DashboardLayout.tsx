import { useState } from 'react';
import {
  BookOpen,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareLock,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import type { DashboardTab, HostConfig, UserProfile } from '../types';

interface DashboardLayoutProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  hostConfig: HostConfig;
  onSignOut: () => void;
  onQuickAction: () => void;
  quickActionLabel: string;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: DashboardTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnlyLabel?: string;
}> = [
  { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
  { id: 'devices', label: 'Perangkat WA', icon: Smartphone },
  { id: 'otp', label: 'Kirim & Uji OTP', icon: MessageSquareLock },
  { id: 'apikeys', label: 'API Keys', icon: KeyRound },
  { id: 'docs', label: 'Dokumentasi API', icon: BookOpen },
  { id: 'logs', label: 'Log Pengiriman', icon: History },
  { id: 'users', label: 'Pengguna & Akses', icon: Users },
];

const TAB_TITLES: Record<DashboardTab, string> = {
  overview: 'Ringkasan Gateway',
  devices: 'Perangkat WhatsApp Baileys',
  otp: 'Kirim, Verifikasi & Templat OTP',
  apikeys: 'API Keys & Integrasi Domain',
  docs: 'Dokumentasi & Tester API',
  logs: 'Log Pengiriman OTP',
  users: 'Manajemen Pengguna & Kuota',
};

export function DashboardLayout({
  activeTab,
  onSelectTab,
  userProfile,
  isAdmin,
  hostConfig,
  onSignOut,
  onQuickAction,
  quickActionLabel,
  children,
}: DashboardLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const initials = (userProfile?.displayName || userProfile?.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const handleNav = (id: DashboardTab) => {
    onSelectTab(id);
    setMobileOpen(false);
  };

  const roleLabel = isAdmin
    ? 'Administrator'
    : userProfile?.role === 'operator'
      ? 'Operator'
      : 'Pengguna';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => handleNav('overview')}
          className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap cursor-pointer"
        >
          NusaOTP
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
          aria-label="Tutup navigasi"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-700' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3 border-t border-slate-200 text-xs text-slate-500">
        <p className="font-medium text-slate-700 mb-1">Host Aktif</p>
        <p className="font-mono text-[11px] truncate text-slate-500" title={hostConfig.baseUrl}>
          {hostConfig.hosting.host}
        </p>
      </div>

      <div className="p-3 border-t border-slate-200 shrink-0">
        <div className="flex items-center gap-3 px-2 py-2">
          {userProfile?.photoURL ? (
            <img
              src={userProfile.photoURL}
              alt={userProfile.displayName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900 truncate">
              {userProfile?.displayName || 'Pengguna'}
            </p>
            <p className="text-xs text-slate-500 truncate">{roleLabel}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors shrink-0 cursor-pointer"
            title="Keluar"
            aria-label="Keluar dari akun"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Buka navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400">NusaOTP</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 truncate">{TAB_TITLES[activeTab]}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={onQuickAction}
            className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {quickActionLabel}
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
