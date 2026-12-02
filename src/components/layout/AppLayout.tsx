
import React, { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { useAuth } from '../../context/AuthContext';
import { useBranding } from '../../context/BrandingContext';
import { CompanyLogo } from '../branding/CompanyLogo';
import { MobileMenuDrawer } from './MobileMenuDrawer';
import { 
  LayoutDashboard, 
  Building2, 
  Wallet, 
  Cloud, 
  Trash2, 
  LogOut, 
  Wifi, 
  WifiOff, 
  Calendar,
  Bell,
  Menu,
  Settings
} from 'lucide-react';

export type ActiveTab = 'dashboard' | 'sites' | 'accounts' | 'backup' | 'recycle-bin';

interface AppLayoutProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  selectedYear: number;
  onYearChange: (year: number) => void;
  isMenuOpen?: boolean;
  onMenuOpenChange?: (isOpen: boolean) => void;
  reminderAlertCount?: number;
  onOpenReminders?: () => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeTab,
  onTabChange,
  selectedYear,
  onYearChange,
  isMenuOpen: controlledMenuOpen,
  onMenuOpenChange,
  reminderAlertCount = 0,
  onOpenReminders,
  children
}) => {
  const { currentUser, signOut } = useAuth();
  const { companyName } = useBranding();
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [internalMenuOpen, setInternalMenuOpen] = useState<boolean>(false);
  const isMenuOpen = controlledMenuOpen ?? internalMenuOpen;
  const updateMenuOpen = onMenuOpenChange ?? setInternalMenuOpen;

  const closeMenu = useCallback(() => updateMenuOpen(false), [updateMenuOpen]);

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

  const handleSignOut = async () => {
    if (confirm('Are you sure you want to sign out?')) {
      setSigningOut(true);
      try {
        await signOut();
      } finally {
        setSigningOut(false);
      }
    }
  };

  const availableYears = [2026, 2025, 2024];

  return (
    <div className="app-shell bg-slate-50 flex flex-col text-slate-900">
      <header className="app-header sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 min-h-16 py-2 xl:py-0 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
          
          <div 
            onClick={() => onTabChange('dashboard')} 
            className="flex min-w-0 flex-1 items-center gap-2.5 cursor-pointer select-none"
          >
            <CompanyLogo
              className="h-10 w-10 rounded-xl bg-gradient-to-tr from-sky-600 to-cyan-500 shadow-md shadow-sky-600/20"
              iconClassName="h-6 w-6 text-white"
            />
            <div className="min-w-0">
              <div className="text-base sm:text-lg font-black tracking-tight text-slate-900 leading-none">
                VWS
              </div>
              <div className="truncate text-[10px] sm:text-xs font-semibold text-sky-700 tracking-wide uppercase leading-tight">
                {companyName}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={isMenuOpen}
            aria-controls="app-menu-drawer"
            className="xl:hidden shrink-0 rounded-lg p-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <Menu className="h-5 w-5" />
          </button>

          {!isMenuOpen && <nav className="hidden xl:flex items-center gap-1">
            <button
              onClick={() => onTabChange('dashboard')}
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'dashboard' 
                  ? 'bg-sky-50 text-sky-700' 
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Dashboard</span>
            </button>
            <button
              onClick={() => onTabChange('sites')}
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'sites' 
                  ? 'bg-sky-50 text-sky-700' 
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Building2 className="w-4 h-4" />
              <span>Site Details</span>
            </button>
            <button
              onClick={() => onTabChange('accounts')}
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'accounts' 
                  ? 'bg-sky-50 text-sky-700' 
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Wallet className="w-4 h-4" />
              <span>Daily Accounts</span>
            </button>
            <button
              onClick={() => onTabChange('backup')}
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'backup' 
                  ? 'bg-sky-50 text-sky-700' 
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Cloud className="w-4 h-4" />
              <span>Backup & Sync</span>
            </button>
            <button
              onClick={() => onTabChange('recycle-bin')}
              className={`px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'recycle-bin' 
                  ? 'bg-sky-50 text-sky-700' 
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Trash2 className="w-4 h-4" />
              <span>Recycle Bin</span>
            </button>
          </nav>}

          <div className="flex w-full items-center justify-between gap-2 xl:w-auto xl:justify-end xl:gap-3">
            
            <div className="flex items-center gap-1 bg-slate-100 hover:bg-slate-200/80 rounded-lg px-2 py-1 transition-colors border border-slate-200/60">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <select
                value={selectedYear}
                onChange={(e) => onYearChange(Number(e.target.value))}
                aria-label="Select Financial Year"
                className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <div 
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                isOnline 
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
              title={isOnline ? 'Online - Cloud Sync Active' : 'Offline - Local Cache Active'}
            >
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">Online</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                  <span className="hidden sm:inline">Offline Cache</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 pl-1 border-l border-slate-200">
              {onOpenReminders && (
                <button
                  type="button"
                  onClick={onOpenReminders}
                  aria-label="Customer Service Reminders"
                  title="Customer Service Reminders"
                  className="relative p-1.5 text-slate-600 hover:text-sky-700 hover:bg-sky-50 rounded-lg transition-colors"
                >
                  <Bell className="w-5 h-5" />
                  {reminderAlertCount > 0 && (
                    <span
                      data-testid="notification-bell-badge"
                      className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shadow-xs"
                    >
                      {reminderAlertCount > 99 ? '99+' : reminderAlertCount}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => updateMenuOpen(true)}
                aria-label="Company settings"
                aria-expanded={isMenuOpen}
                aria-controls="app-menu-drawer"
                title="Company Settings"
                className="hidden xl:inline-flex rounded-lg p-1.5 text-slate-600 transition-colors hover:bg-sky-50 hover:text-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <Settings className="h-5 w-5" />
              </button>
              <div 
                className="w-8 h-8 rounded-full bg-sky-100 border border-sky-300 text-sky-800 flex items-center justify-center text-xs font-bold uppercase"
                title={currentUser?.email || 'Owner'}
              >
                {currentUser?.email ? currentUser.email.charAt(0) : 'V'}
              </div>
              <button
                onClick={handleSignOut}
                disabled={signingOut}
                title="Sign Out"
                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full min-w-0 mx-auto p-3 sm:p-6">
        {children}
      </main>

      <nav className="app-bottom-nav xl:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 shadow-lg flex items-center">
        <button
          onClick={() => onTabChange('dashboard')}
          aria-current={activeTab === 'dashboard' ? 'page' : undefined}
          className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl transition-colors ${
            activeTab === 'dashboard' ? 'bg-sky-50 text-sky-700 font-bold' : 'text-slate-500 font-medium'
          }`}
        >
          <LayoutDashboard className="w-5 h-5 shrink-0" />
          <span className="text-[10px] leading-tight">Dashboard</span>
        </button>

        <button
          onClick={() => onTabChange('sites')}
          aria-current={activeTab === 'sites' ? 'page' : undefined}
          className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl transition-colors ${
            activeTab === 'sites' ? 'bg-sky-50 text-sky-700 font-bold' : 'text-slate-500 font-medium'
          }`}
        >
          <Building2 className="w-5 h-5 shrink-0" />
          <span className="text-[10px] leading-tight">Sites</span>
        </button>

        <button
          onClick={() => onTabChange('accounts')}
          aria-current={activeTab === 'accounts' ? 'page' : undefined}
          className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl transition-colors ${
            activeTab === 'accounts' ? 'bg-sky-50 text-sky-700 font-bold' : 'text-slate-500 font-medium'
          }`}
        >
          <Wallet className="w-5 h-5 shrink-0" />
          <span className="text-[10px] leading-tight">Accounts</span>
        </button>

        <button
          onClick={() => onTabChange('backup')}
          aria-current={activeTab === 'backup' ? 'page' : undefined}
          className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl transition-colors ${
            activeTab === 'backup' ? 'bg-sky-50 text-sky-700 font-bold' : 'text-slate-500 font-medium'
          }`}
        >
          <Cloud className="w-5 h-5 shrink-0" />
          <span className="text-[10px] leading-tight">Backup</span>
        </button>

        <button
          onClick={() => onTabChange('recycle-bin')}
          aria-current={activeTab === 'recycle-bin' ? 'page' : undefined}
          className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl transition-colors ${
            activeTab === 'recycle-bin' ? 'bg-sky-50 text-sky-700 font-bold' : 'text-slate-500 font-medium'
          }`}
        >
          <Trash2 className="w-5 h-5 shrink-0" />
          <span className="text-[10px] leading-tight">Trash</span>
        </button>
      </nav>

      <MobileMenuDrawer
        isOpen={isMenuOpen}
        activeTab={activeTab}
        onTabChange={onTabChange}
        onClose={closeMenu}
      />
    </div>
  );
};

