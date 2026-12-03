
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BrandingProvider } from './context/BrandingContext';
import { OwnerAuthGuard } from './components/auth/OwnerAuthGuard';
import { AppLayout, ActiveTab } from './components/layout/AppLayout';
import { DashboardScreen } from './components/dashboard/DashboardScreen';
import { SiteListScreen } from './components/sites/SiteListScreen';
import { SiteEntryModal, SiteCustomerPrefill } from './components/sites/SiteEntryModal';
import { SiteHistoryModal } from './components/sites/SiteHistoryModal';
import { RecycleBinScreen } from './components/sites/RecycleBinScreen';
import { AccountsScreen } from './components/accounts/AccountsScreen';
import { BackupScreen } from './components/backup/BackupScreen';
import { SetReminderModal, SetReminderTarget } from './components/reminders/SetReminderModal';
import { RemindersDashboardModal } from './components/reminders/RemindersDashboardModal';
import {
  SiteRecord,
  DailyAccountsRecord,
  CustomerReminderRecord,
  ReminderSettingsRecord
} from './types/database';
import { 
  subscribeActiveSites, 
  subscribeRecycleBin, 
  createSiteEntry, 
  createSiteCorrection, 
  softDeleteSite, 
  restoreSite, 
  SiteFormData 
} from './services/siteService';
import { subscribeDailyAccountsForYear } from './services/accountService';
import {
  DEFAULT_REMINDER_INTERVAL_DAYS,
  buildCustomerIdentityKey,
  completeCustomerReminder,
  computeReminderStatus,
  getLocalDateString,
  saveCustomerReminder,
  saveReminderSettings,
  subscribeCustomerReminders,
  subscribeReminderSettings
} from './services/reminderService';
import { downloadExcelWorkbook } from './services/excelService';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

const AuthenticatedApp: React.FC = () => {
  const { currentUser } = useAuth();
  const currentYear = new Date().getFullYear();

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);

  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [deletedSites, setDeletedSites] = useState<SiteRecord[]>([]);
  const [accounts, setAccounts] = useState<DailyAccountsRecord[]>([]);
  const [reminders, setReminders] = useState<CustomerReminderRecord[]>([]);
  const [reminderSettings, setReminderSettings] = useState<ReminderSettingsRecord>({
    id: 'default',
    defaultIntervalDays: DEFAULT_REMINDER_INTERVAL_DAYS,
    updatedAt: ''
  });
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getLocalDateString());

  const [isSiteModalOpen, setIsSiteModalOpen] = useState<boolean>(false);
  const [editingSite, setEditingSite] = useState<SiteRecord | null>(null);
  const [prefillCustomer, setPrefillCustomer] = useState<SiteCustomerPrefill | null>(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState<boolean>(false);
  const [historySite, setHistorySite] = useState<SiteRecord | null>(null);
  const [accountsInitialDate, setAccountsInitialDate] = useState<string | undefined>(undefined);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState<boolean>(false);
  const [isSetReminderModalOpen, setIsSetReminderModalOpen] = useState<boolean>(false);
  const [reminderTarget, setReminderTarget] = useState<SetReminderTarget | null>(null);

  const refreshTodayDate = useCallback(() => {
    const currentLocalDate = getLocalDateString();
    setTodayDateKey((prev) => (prev === currentLocalDate ? prev : currentLocalDate));
  }, []);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      SplashScreen.hide().catch(() => {});

      if (Capacitor.getPlatform() === 'android') {
        StatusBar.setOverlaysWebView({ overlay: false }).catch((error) => {
          console.error('[VWS StatusBar] Failed to disable status bar overlay:', error);
        });
      }
      StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      StatusBar.setBackgroundColor({ color: '#0284c7' }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    refreshTodayDate();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshTodayDate();
      }
    };

    window.addEventListener('focus', refreshTodayDate);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const intervalId = window.setInterval(refreshTodayDate, 60_000);

    let appStateListener: Promise<{ remove: () => Promise<void> }> | undefined;
    if (Capacitor.isNativePlatform()) {
      appStateListener = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          refreshTodayDate();
        }
      });
    }

    return () => {
      window.removeEventListener('focus', refreshTodayDate);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
      if (appStateListener) {
        appStateListener.then((handle) => handle.remove());
      }
    };
  }, [refreshTodayDate]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const backListener = CapacitorApp.addListener('backButton', () => {
      if (isSetReminderModalOpen) {
        setIsSetReminderModalOpen(false);
        setReminderTarget(null);
        return;
      }
      if (isRemindersModalOpen) {
        setIsRemindersModalOpen(false);
        return;
      }
      if (isSiteModalOpen) {
        setIsSiteModalOpen(false);
        return;
      }
      if (isHistoryModalOpen) {
        setIsHistoryModalOpen(false);
        return;
      }
      if (isMobileMenuOpen) {
        setIsMobileMenuOpen(false);
        return;
      }
      if (activeTab !== 'dashboard') {
        setActiveTab('dashboard');
        return;
      }
      CapacitorApp.exitApp();
    });

    return () => {
      backListener.then((handle) => handle.remove());
    };
  }, [isSetReminderModalOpen, isRemindersModalOpen, isSiteModalOpen, isHistoryModalOpen, isMobileMenuOpen, activeTab]);

  useEffect(() => {
    const unsubReminders = subscribeCustomerReminders((updatedReminders) => {
      setReminders(updatedReminders);
    });
    const unsubSettings = subscribeReminderSettings((updatedSettings) => {
      setReminderSettings(updatedSettings);
    });
    return () => {
      unsubReminders();
      unsubSettings();
    };
  }, []);

  useEffect(() => {
    const unsubSites = subscribeActiveSites(selectedYear, (updatedSites) => {
      setSites(updatedSites);
    });

    const unsubRecycle = subscribeRecycleBin((updatedDeleted) => {
      setDeletedSites(updatedDeleted);
    });

    const unsubAccounts = subscribeDailyAccountsForYear(selectedYear, (updatedAccounts) => {
      setAccounts(updatedAccounts);
    });

    return () => {
      unsubSites();
      unsubRecycle();
      unsubAccounts();
    };
  }, [selectedYear]);

  const reminderAlertCount = useMemo(() => {
    return reminders.reduce((count, r) => {
      const status = computeReminderStatus(r, todayDateKey);
      return status === 'OVERDUE' || status === 'DUE_TODAY' ? count + 1 : count;
    }, 0);
  }, [reminders, todayDateKey]);

  const existingActiveReminderForTarget = useMemo(() => {
    if (!reminderTarget || reminderTarget.reminderId) return null;
    const key = buildCustomerIdentityKey(reminderTarget.customerName, reminderTarget.contactNumber);
    return (
      reminders.find(
        (r) =>
          !r.isDeleted &&
          r.status === 'ACTIVE' &&
          r.customerKey === key &&
          r.sourceSiteOriginalId !== reminderTarget.sourceSiteOriginalId
      ) || null
    );
  }, [reminders, reminderTarget]);

  const handleOpenNewSiteModal = () => {
    setEditingSite(null);
    setPrefillCustomer(null);
    setIsSiteModalOpen(true);
  };

  const handleEditSite = (site: SiteRecord) => {
    setEditingSite(site);
    setPrefillCustomer(null);
    setIsSiteModalOpen(true);
  };

  const handleViewHistory = (site: SiteRecord) => {
    setHistorySite(site);
    setIsHistoryModalOpen(true);
  };

  const handleSaveSiteForm = async (formData: SiteFormData) => {
    const creatorEmail = currentUser?.email || 'Owner';
    if (editingSite) {
      await createSiteCorrection(editingSite, formData, creatorEmail);
    } else {
      const savedSite = await createSiteEntry(formData, creatorEmail);
      setPrefillCustomer(null);
      setReminderTarget({
        sourceSiteId: savedSite.id,
        sourceSiteOriginalId: savedSite.originalRecordId || savedSite.id,
        customerName: savedSite.customerName,
        contactNumber: savedSite.contactNumber,
        location: savedSite.location,
        serviceDate: savedSite.workDate
      });
      setIsSetReminderModalOpen(true);
    }
  };

  const handleConfigureReminderForSite = (site: SiteRecord) => {
    const originalId = site.originalRecordId || site.id;
    const existingForSite = reminders.find(
      (r) => !r.isDeleted && r.status === 'ACTIVE' && r.sourceSiteOriginalId === originalId
    );

    if (existingForSite) {
      setReminderTarget({
        reminderId: existingForSite.id,
        sourceSiteId: existingForSite.sourceSiteId,
        sourceSiteOriginalId: existingForSite.sourceSiteOriginalId,
        customerName: existingForSite.customerName,
        contactNumber: existingForSite.contactNumber,
        location: existingForSite.location,
        serviceDate: existingForSite.serviceDate,
        initialIntervalDays: existingForSite.intervalDays,
        initialNextReminderDate: existingForSite.nextReminderDate,
        initialIsManualDate: existingForSite.isManualDate
      });
    } else {
      setReminderTarget({
        sourceSiteId: site.id,
        sourceSiteOriginalId: originalId,
        customerName: site.customerName,
        contactNumber: site.contactNumber,
        location: site.location,
        serviceDate: site.workDate
      });
    }
    setIsSetReminderModalOpen(true);
  };

  const handleEditReminder = (reminder: CustomerReminderRecord) => {
    setReminderTarget({
      reminderId: reminder.id,
      sourceSiteId: reminder.sourceSiteId,
      sourceSiteOriginalId: reminder.sourceSiteOriginalId,
      customerName: reminder.customerName,
      contactNumber: reminder.contactNumber,
      location: reminder.location,
      serviceDate: reminder.serviceDate,
      initialIntervalDays: reminder.intervalDays,
      initialNextReminderDate: reminder.nextReminderDate,
      initialIsManualDate: reminder.isManualDate
    });
    setIsSetReminderModalOpen(true);
  };

  const handleSaveReminder = async (data: {
    reminderId?: string;
    sourceSiteId: string;
    sourceSiteOriginalId: string;
    customerName: string;
    contactNumber: string;
    location: string;
    serviceDate: string;
    intervalDays: number;
    nextReminderDate: string;
    isManualDate: boolean;
  }) => {
    await saveCustomerReminder(data, reminders, currentUser?.email || 'Owner');
    setIsSetReminderModalOpen(false);
    setReminderTarget(null);
  };

  const handleSkipReminder = () => {
    setIsSetReminderModalOpen(false);
    setReminderTarget(null);
  };

  const handleStartNewServiceFromReminder = (reminder: CustomerReminderRecord) => {
    const matchingSite = sites.find(
      (s) =>
        s.id === reminder.sourceSiteId ||
        (s.originalRecordId || s.id) === reminder.sourceSiteOriginalId
    );
    const gLoc = matchingSite?.googleLocation;
    const googleLocationStr =
      typeof gLoc === 'string' ? gLoc : gLoc?.mapsUrl || undefined;

    setIsRemindersModalOpen(false);
    setEditingSite(null);
    setPrefillCustomer({
      customerName: reminder.customerName,
      location: reminder.location,
      contactNumber: reminder.contactNumber,
      googleLocation: googleLocationStr
    });
    setIsSiteModalOpen(true);
  };

  const handleSaveDefaultInterval = async (days: number) => {
    await saveReminderSettings(days, currentUser?.email || 'Owner');
  };

  const handleDeleteSite = async (siteId: string) => {
    const userEmail = currentUser?.email || 'Owner';
    await softDeleteSite(siteId, userEmail);
  };

  const handleRestoreSite = async (siteId: string) => {
    await restoreSite(siteId);
  };

  const handleOpenAccountsEntry = (date?: string) => {
    setAccountsInitialDate(date);
    setActiveTab('accounts');
  };

  const handleDownloadExcel = async () => {
    try {
      await downloadExcelWorkbook({
        calendarYears: [selectedYear],
        sitesByYear: { [selectedYear]: sites },
        accountsByYear: { [selectedYear]: accounts }
      });
    } catch (err) {
      console.error('Error downloading Excel:', err);
      alert('Failed to generate Excel workbook.');
    }
  };

  return (
    <AppLayout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      selectedYear={selectedYear}
      onYearChange={setSelectedYear}
      isMenuOpen={isMobileMenuOpen}
      onMenuOpenChange={setIsMobileMenuOpen}
      reminderAlertCount={reminderAlertCount}
      onOpenReminders={() => {
        refreshTodayDate();
        setIsRemindersModalOpen(true);
      }}
    >
      {activeTab === 'dashboard' && (
        <DashboardScreen
          selectedYear={selectedYear}
          sites={sites}
          accounts={accounts}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onOpenAccountsEntry={handleOpenAccountsEntry}
          onDownloadExcel={handleDownloadExcel}
          onNavigateToTab={(tab) => setActiveTab(tab)}
        />
      )}

      {activeTab === 'sites' && (
        <SiteListScreen
          selectedYear={selectedYear}
          sites={sites}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onEditSite={handleEditSite}
          onViewHistory={handleViewHistory}
          onDeleteSite={handleDeleteSite}
          onConfigureReminder={handleConfigureReminderForSite}
        />
      )}

      {activeTab === 'accounts' && (
        <AccountsScreen
          selectedYear={selectedYear}
          accounts={accounts}
          initialSelectedDate={accountsInitialDate}
        />
      )}

      {activeTab === 'backup' && (
        <BackupScreen
          selectedYear={selectedYear}
          sites={sites}
          accounts={accounts}
        />
      )}

      {activeTab === 'recycle-bin' && (
        <RecycleBinScreen
          deletedSites={deletedSites}
          onRestoreSite={handleRestoreSite}
        />
      )}

      <SiteEntryModal
        isOpen={isSiteModalOpen}
        onClose={() => {
          setIsSiteModalOpen(false);
          setPrefillCustomer(null);
        }}
        onSubmit={handleSaveSiteForm}
        existingRecord={editingSite}
        prefillCustomer={prefillCustomer}
      />

      <SiteHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        site={historySite}
      />

      <RemindersDashboardModal
        isOpen={isRemindersModalOpen}
        onClose={() => setIsRemindersModalOpen(false)}
        reminders={reminders}
        sites={sites}
        defaultIntervalDays={reminderSettings.defaultIntervalDays}
        referenceDate={todayDateKey}
        onSaveDefaultInterval={handleSaveDefaultInterval}
        onCompleteReminder={completeCustomerReminder}
        onEditReminder={handleEditReminder}
        onStartNewService={handleStartNewServiceFromReminder}
        onConfigureSiteReminder={(site) => {
          setIsRemindersModalOpen(false);
          handleConfigureReminderForSite(site);
        }}
      />

      <SetReminderModal
        isOpen={isSetReminderModalOpen}
        target={reminderTarget}
        defaultIntervalDays={reminderSettings.defaultIntervalDays}
        existingActiveReminderForCustomer={existingActiveReminderForTarget}
        onSave={handleSaveReminder}
        onSkip={handleSkipReminder}
      />
    </AppLayout>
  );
};

export const App: React.FC = () => {
  return (
    <BrandingProvider>
      <AuthProvider>
        <OwnerAuthGuard>
          <AuthenticatedApp />
        </OwnerAuthGuard>
      </AuthProvider>
    </BrandingProvider>
  );
};

export default App;

