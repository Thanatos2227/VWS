import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import {
  Droplets,
  LayoutDashboard,
  Building2,
  Wallet,
  Trash2,
  Wifi,
  WifiOff,
  Calendar,
  Menu,
  X,
  User,
  Bell,
  Receipt,
  Settings,
  Users,
  BarChart3,
  BellRing,
  HardDrive
} from 'lucide-react';

export type ActiveTab =
  | 'dashboard'
  | 'sites'
  | 'customers'
  | 'billing'
  | 'accounts'
  | 'reports'
  | 'reminders'
  | 'backup'
  | 'recycle-bin'
  | 'branding-settings';

interface AppLayoutProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  selectedYear: number;
  onYearChange: (year: number) => void;
  availableYears?: number[];
  sqliteStatusLabel?: string;
  isMenuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  reminderCount?: number;
  unreadReminderCount?: number;
  isNotificationPanelOpen?: boolean;
  onToggleNotificationPanel?: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'sites', label: 'Site Details', icon: Building2 },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'billing', label: 'Billing', icon: Receipt },
  { id: 'accounts', label: 'Accounts', icon: Wallet },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'reminders', label: 'Reminders', icon: BellRing },
  { id: 'backup', label: 'Backup', icon: HardDrive },
  { id: 'recycle-bin', label: 'Trash', icon: Trash2 }
];

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeTab,
  onTabChange,
  selectedYear,
  onYearChange,
  availableYears: propYears,
  sqliteStatusLabel,
  isMenuOpen: controlledMenuOpen,
  onMenuOpenChange,
  reminderCount = 0,
  unreadReminderCount = 0,
  isNotificationPanelOpen = false,
  onToggleNotificationPanel,
  children
}) => {
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [internalMenuOpen, setInternalMenuOpen] = useState<boolean>(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const isMenuOpen = controlledMenuOpen !== undefined ? controlledMenuOpen : internalMenuOpen;

  const setMenuOpen = (open: boolean) => {
    if (onMenuOpenChange) {
      onMenuOpenChange(open);
    }
    if (controlledMenuOpen === undefined) {
      setInternalMenuOpen(open);
    }
  };

  useEffect(() => {
    let cleanup: (() => void) | undefined;

    if (Capacitor.isPluginAvailable('Network')) {
      Network.getStatus().then((status) => setIsOnline(status.connected));
      const networkListener = Network.addListener('networkStatusChange', (status) => {
        setIsOnline(status.connected);
      });
      cleanup = () => {
        networkListener.then((handle) => handle.remove());
      };
    } else {
      const handleOnline = () => setIsOnline(true);
      const handleOffline = () => setIsOnline(false);

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);

      cleanup = () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      };
    }

    return () => {
      if (cleanup) cleanup();
    };
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    closeButtonRef.current?.focus();

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isMenuOpen]);

  const handleNavigate = (tab: ActiveTab) => {
    onTabChange(tab);
    setMenuOpen(false);
  };

  const availableYears = propYears && propYears.length > 0 ? propYears : [2026, 2025, 2024];
  const ownerEmail = 'Offline Android Storage';
  const ownerInitial = 'V';

  useEffect(() => {
    const activeLabel =
      activeTab === 'branding-settings'
        ? 'Logo & Signature Settings'
        : NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'VWS';
    document.title = `${activeLabel} — Vetri Water Solutions`;
  }, [activeTab]);

  return (
    <div className="min-h-dvh bg-slate-50 flex flex-col text-slate-900 pb-[env(safe-area-inset-bottom)]">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200 shadow-sm">
        <div
          aria-hidden="true"
          className="h-[env(safe-area-inset-top)] bg-sky-600 w-full"
        />
        <div className="max-w-7xl mx-auto px-3 sm:px-6 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] h-14 sm:h-16 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-2 sm:gap-2.5 text-left min-w-0 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-xl p-0.5"
          >
            <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 bg-gradient-to-tr from-sky-600 to-cyan-500 rounded-xl flex items-center justify-center shadow-md shadow-sky-600/20">
              <Droplets className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-sm sm:text-lg font-black tracking-tight text-slate-900 leading-none">
                VWS
              </div>
              <div className="text-[10px] sm:text-xs font-semibold text-sky-700 tracking-wide uppercase leading-tight truncate">
                Vetri Water Solutions
                {sqliteStatusLabel && (
                  <span
                    data-testid="standalone-db-badge"
                    className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[10px] font-bold normal-case text-sky-800"
                  >
                    {sqliteStatusLabel}
                  </span>
                )}
              </div>
            </div>
          </button>

          <nav aria-label="Desktop Navigation" className="hidden lg:flex items-center gap-0.5 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-sky-50 text-sky-700'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isMenuOpen) setMenuOpen(false);
                onToggleNotificationPanel?.();
              }}
              aria-label={`Open service reminders${reminderCount > 0 ? ` (${reminderCount} pending, ${unreadReminderCount} unread)` : ''}`}
              aria-expanded={isNotificationPanelOpen}
              aria-controls="vws-notification-panel"
              className="relative shrink-0 w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <Bell className="w-5 h-5" />
              {reminderCount > 0 && (
                <span
                  data-testid="notification-count-badge"
                  className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black text-white flex items-center justify-center leading-none shadow-sm ring-2 ring-white ${
                    unreadReminderCount > 0 ? 'bg-sky-600' : 'bg-slate-500'
                  }`}
                >
                  {reminderCount > 99 ? '99+' : reminderCount}
                </span>
              )}
              {unreadReminderCount > 0 && (
                <span
                  data-testid="notification-unread-dot"
                  aria-label="Unread notifications"
                  className="absolute bottom-1 right-1 w-2 h-2 rounded-full bg-rose-500 ring-1 ring-white"
                />
              )}
            </button>

            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(!isMenuOpen)}
              aria-label={isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMenuOpen}
              aria-controls="vws-navigation-drawer"
              className="shrink-0 w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              {isMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-3 py-3 sm:px-5 sm:py-5 lg:px-6 lg:py-6 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] min-w-0">
        {children}
      </main>

      {isMenuOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs transition-opacity"
          />

          <aside
            id="vws-navigation-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="VWS Navigation Menu"
            className="relative z-10 w-[min(86vw,320px)] h-dvh bg-white shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
          >
            <div
              aria-hidden="true"
              className="h-[env(safe-area-inset-top)] bg-sky-600 w-full shrink-0"
            />

            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 pr-[max(1rem,env(safe-area-inset-right))]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 shrink-0 bg-gradient-to-tr from-sky-600 to-cyan-500 rounded-lg flex items-center justify-center">
                  <Droplets className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-black text-slate-900 leading-tight">
                    VWS Menu
                  </div>
                  <div className="text-[11px] font-semibold text-sky-700 truncate">
                    Vetri Water Solutions
                  </div>
                </div>
              </div>

              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  menuButtonRef.current?.focus();
                }}
                aria-label="Close menu"
                className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4 pb-[max(1rem,env(safe-area-inset-bottom))] pr-[max(0.75rem,env(safe-area-inset-right))]">
              <nav aria-label="Menu Navigation" className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full px-3 py-2.5 rounded-xl text-sm font-bold flex items-center gap-3 transition-colors text-left ${
                        isActive
                          ? 'bg-sky-50 text-sky-700 border border-sky-200/80'
                          : 'text-slate-700 hover:bg-slate-100 active:bg-slate-200/70'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-sky-600' : 'text-slate-500'}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => handleNavigate('branding-settings')}
                  aria-current={activeTab === 'branding-settings' ? 'page' : undefined}
                  className={`w-full px-3 py-2.5 rounded-xl text-sm font-bold flex items-center gap-3 transition-colors text-left ${
                    activeTab === 'branding-settings'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200/80'
                      : 'text-slate-700 hover:bg-slate-100 active:bg-slate-200/70'
                  }`}
                >
                  <Settings
                    className={`w-4 h-4 shrink-0 ${
                      activeTab === 'branding-settings' ? 'text-sky-600' : 'text-slate-500'
                    }`}
                  />
                  <span>Logo &amp; Signature Settings</span>
                </button>
              </nav>

              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>Calendar Year</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Calendar Year">
                    {availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => onYearChange(yr)}
                        aria-pressed={selectedYear === yr}
                        className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-colors ${
                          selectedYear === yr
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    {isOnline ? (
                      <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>Connection Status</span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${
                      isOnline
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {isOnline ? 'Online' : 'Offline Cache'}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <User className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>Profile</span>
                  </div>
                  <div className="flex items-center gap-2.5 pt-0.5 min-w-0">
                    <div className="w-8 h-8 shrink-0 rounded-full bg-sky-100 border border-sky-300 text-sky-800 flex items-center justify-center text-xs font-bold uppercase">
                      {ownerInitial}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">Authorized Owner</div>
                      <div className="text-[11px] text-slate-500 break-all">{ownerEmail}</div>
                      {sqliteStatusLabel && (
                        <div className="text-[10px] font-semibold text-sky-700 mt-0.5">
                          {sqliteStatusLabel}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
