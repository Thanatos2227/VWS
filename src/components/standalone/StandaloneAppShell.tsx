import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StandaloneDatabaseGuard } from './StandaloneDatabaseGuard';
import { AppLayout, type ActiveTab } from '../layout/AppLayout';
import { DashboardScreen } from '../dashboard/DashboardScreen';
import { SiteListScreen } from '../sites/SiteListScreen';
import { SiteEntryModal } from '../sites/SiteEntryModal';
import { SiteHistoryModal } from '../sites/SiteHistoryModal';
import { RecycleBinScreen } from '../sites/RecycleBinScreen';
import { AccountsScreen } from '../accounts/AccountsScreen';
import { CustomersScreen } from '../customers/CustomersScreen';
import { BillingScreen } from '../billing/BillingScreen';
import { BrandingSettingsScreen } from '../billing/BrandingSettingsScreen';
import { ReportsScreen } from '../reports/ReportsScreen';
import { RemindersScreen } from '../reminders/RemindersScreen';
import { BackupScreen } from '../backup/BackupScreen';
import { NotificationPanel } from '../notifications/NotificationPanel';
import { ServiceReminderPopup } from '../notifications/ServiceReminderPopup';
import {
  createSiteCorrection,
  createSiteEntry,
  restoreSite,
  softDeleteSite,
  subscribeActiveSites,
  subscribeAllActiveSites,
  subscribeRecycleBin,
  type SiteFormData
} from '../../services/siteService';
import {
  fetchAccountsForDateRange,
  subscribeDailyAccountsForYear
} from '../../services/accountService';
import { buildCustomerDirectory, subscribeCustomers } from '../../services/customerService';
import { subscribeInvoices } from '../../services/invoiceService';
import { DEFAULT_BUSINESS_BRANDING, subscribeBusinessBranding } from '../../services/brandingService';
import {
  loadLocalReminderStates,
  mergeReminderStateMaps,
  persistReminderStateUpdates,
  saveLocalReminderStates,
  subscribeCustomReminders,
  subscribeServiceReminderStates,
  type ReminderStateMap
} from '../../services/reminderService';
import { buildActiveServiceReminders } from '../../utils/reminders';
import { downloadExcelWorkbook } from '../../services/excelService';
import { getKolkataYear } from '../../utils/kolkataDate';
import type { DatabaseInitState } from '../../db/sqliteConnection';
import type { SqliteDriver } from '../../db/types';
import type {
  BusinessBrandingConfig,
  CustomerRecord,
  CustomServiceReminderRecord,
  DailyAccountsRecord,
  InvoiceRecord,
  ServiceReminderItem,
  SiteRecord
} from '../../types/database';

export interface StandaloneAppShellProps {
  driverOverride?: SqliteDriver;
}

const StandaloneWorkspace: React.FC<{ dbState: DatabaseInitState }> = ({ dbState }) => {
  const currentYear = useMemo(() => getKolkataYear(), []);
  const availableYears = useMemo(() => {
    const base = new Set<number>([currentYear, currentYear - 1, currentYear - 2, 2026, 2025, 2024]);
    return Array.from(base).sort((a, b) => b - a);
  }, [currentYear]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [reloadEpoch, setReloadEpoch] = useState<number>(0);

  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [allSites, setAllSites] = useState<SiteRecord[]>([]);
  const [recycleBinSites, setRecycleBinSites] = useState<SiteRecord[]>([]);
  const [accounts, setAccounts] = useState<DailyAccountsRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [branding, setBranding] = useState<BusinessBrandingConfig>(DEFAULT_BUSINESS_BRANDING);
  const [customReminders, setCustomReminders] = useState<CustomServiceReminderRecord[]>([]);

  const [reminderStateMap, setReminderStateMap] = useState<ReminderStateMap>(() =>
    loadLocalReminderStates()
  );
  const [reminderLoading, setReminderLoading] = useState<boolean>(true);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [isNotificationPanelOpen, setIsNotificationPanelOpen] = useState<boolean>(false);
  const [sessionPopupDismissed, setSessionPopupDismissed] = useState<boolean>(false);

  const [isSiteModalOpen, setIsSiteModalOpen] = useState<boolean>(false);
  const [editingSite, setEditingSite] = useState<SiteRecord | null>(null);
  const [historySite, setHistorySite] = useState<SiteRecord | null>(null);
  const [highlightedSiteId, setHighlightedSiteId] = useState<string | null>(null);
  const [accountsInitialDate, setAccountsInitialDate] = useState<string | undefined>(undefined);
  const [shellError, setShellError] = useState<string | null>(null);

  const tabHistoryRef = useRef<ActiveTab[]>(['dashboard']);

  const navigateToTab = useCallback((nextTab: ActiveTab) => {
    setActiveTab((prev) => {
      if (prev !== nextTab) {
        tabHistoryRef.current = [...tabHistoryRef.current.slice(-15), nextTab];
      }
      return nextTab;
    });
  }, []);

  const triggerReloadAll = useCallback(() => {
    setReloadEpoch((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const unsubSites = subscribeActiveSites(
      selectedYear,
      (records) => {
        setSites(records);
        setShellError(null);
      },
      (err) => setShellError(err.message)
    );
    const unsubRecycle = subscribeRecycleBin(
      (records) => setRecycleBinSites(records),
      (err) => setShellError(err.message)
    );
    const unsubAccounts = subscribeDailyAccountsForYear(
      selectedYear,
      (records) => setAccounts(records),
      (err) => setShellError(err.message)
    );
    const unsubAllSites = subscribeAllActiveSites(
      (records) => {
        setAllSites(records);
        setReminderLoading(false);
        setReminderError(null);
      },
      (err) => {
        setReminderLoading(false);
        setReminderError(err.message);
      }
    );
    const unsubCustomers = subscribeCustomers((records) => setCustomers(records));
    const unsubInvoices = subscribeInvoices((records) => setInvoices(records));
    const unsubBranding = subscribeBusinessBranding((cfg) => setBranding(cfg));
    const unsubCustomReminders = subscribeCustomReminders((items) => setCustomReminders(items));
    const unsubReminderStates = subscribeServiceReminderStates((sqlMap) => {
      setReminderStateMap((prev) => {
        const merged = mergeReminderStateMaps(mergeReminderStateMaps(loadLocalReminderStates(), prev), sqlMap);
        saveLocalReminderStates(merged);
        return merged;
      });
    });

    return () => {
      unsubSites();
      unsubRecycle();
      unsubAccounts();
      unsubAllSites();
      unsubCustomers();
      unsubInvoices();
      unsubBranding();
      unsubCustomReminders();
      unsubReminderStates();
    };
  }, [selectedYear, reloadEpoch]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      if (historySite) {
        setHistorySite(null);
        return;
      }
      if (isNotificationPanelOpen) {
        setIsNotificationPanelOpen(false);
        return;
      }
      if (isMenuOpen) {
        setIsMenuOpen(false);
        return;
      }
      if (isSiteModalOpen) {
        setIsSiteModalOpen(false);
        setEditingSite(null);
        return;
      }
      if (tabHistoryRef.current.length > 1) {
        tabHistoryRef.current = tabHistoryRef.current.slice(0, -1);
        setActiveTab(tabHistoryRef.current[tabHistoryRef.current.length - 1]);
        return;
      }
      if (activeTab !== 'dashboard') {
        setActiveTab('dashboard');
        return;
      }
      void CapacitorApp.exitApp();
    });

    return () => {
      void listenerPromise.then((handle) => handle.remove());
    };
  }, [activeTab, historySite, isMenuOpen, isNotificationPanelOpen, isSiteModalOpen]);

  const customerDirectory = useMemo(
    () => buildCustomerDirectory(customers, allSites.length > 0 ? allSites : sites),
    [customers, allSites, sites]
  );

  const activeReminders = useMemo<ServiceReminderItem[]>(
    () => buildActiveServiceReminders(allSites, reminderStateMap, new Date()),
    [allSites, reminderStateMap]
  );

  const unreadReminderCount = useMemo(
    () =>
      activeReminders.filter((r) => !r.isRead).length +
      customReminders.filter((r) => r.status === 'PENDING').length,
    [activeReminders, customReminders]
  );

  const totalReminderCount = activeReminders.length + customReminders.filter((r) => r.status === 'PENDING').length;

  const popupReminders = useMemo(
    () => (sessionPopupDismissed ? [] : activeReminders.filter((r) => !r.popupDismissed)),
    [activeReminders, sessionPopupDismissed]
  );

  const applyLocalReminderPatch = (items: ServiceReminderItem[], options: { markRead?: boolean; dismissPopup?: boolean }) => {
    setReminderStateMap((prev) => {
      const next = { ...prev };
      for (const item of items) {
        const cur = next[item.reminderId];
        next[item.reminderId] = {
          ...cur,
          reminderId: item.reminderId,
          stableSiteId: item.stableSiteId,
          anniversaryYear: item.anniversaryYear,
          anniversaryMonth: item.anniversaryMonth,
          anniversaryNumber: item.anniversaryNumber,
          originalServiceDate: item.originalServiceDate,
          dueDate: item.dueDate,
          isRead: Boolean(cur?.isRead) || Boolean(options.markRead),
          popupDismissed: Boolean(cur?.popupDismissed) || Boolean(options.dismissPopup)
        };
      }
      saveLocalReminderStates(next);
      return next;
    });
    void persistReminderStateUpdates(items, options);
  };

  const handleOpenNewSiteModal = () => {
    setEditingSite(null);
    setIsSiteModalOpen(true);
  };

  const handleEditSite = (site: SiteRecord) => {
    setEditingSite(site);
    setIsSiteModalOpen(true);
  };

  const handleSiteSubmit = async (formData: SiteFormData) => {
    if (editingSite) {
      await createSiteCorrection(editingSite, formData);
    } else {
      await createSiteEntry(formData);
    }
    triggerReloadAll();
  };

  const handleDeleteSite = async (siteId: string) => {
    await softDeleteSite(siteId);
    triggerReloadAll();
  };

  const handleRestoreSite = async (siteId: string) => {
    await restoreSite(siteId);
    triggerReloadAll();
  };

  const handleDownloadMasterExcel = async () => {
    try {
      await downloadExcelWorkbook({
        calendarYears: [selectedYear],
        sitesByYear: { [selectedYear]: sites },
        accountsByYear: { [selectedYear]: accounts }
      });
    } catch (err) {
      setShellError(err instanceof Error ? err.message : 'Failed to export Excel workbook.');
    }
  };

  const openSiteRecord = (siteId: string, siteYear: number) => {
    setSelectedYear(siteYear);
    setHighlightedSiteId(siteId);
    navigateToTab('sites');
  };

  return (
    <AppLayout
      activeTab={activeTab}
      onTabChange={navigateToTab}
      selectedYear={selectedYear}
      onYearChange={setSelectedYear}
      availableYears={availableYears}
      sqliteStatusLabel={`SQLite v${dbState.schemaVersion} (${dbState.driverKind})`}
      isMenuOpen={isMenuOpen}
      onMenuOpenChange={setIsMenuOpen}
      reminderCount={totalReminderCount}
      unreadReminderCount={unreadReminderCount}
      isNotificationPanelOpen={isNotificationPanelOpen}
      onToggleNotificationPanel={() => setIsNotificationPanelOpen((prev) => !prev)}
    >
      {shellError && (
        <div role="alert" className="mb-3 p-3 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-medium">
          {shellError}
        </div>
      )}

      {activeTab === 'dashboard' && (
        <DashboardScreen
          selectedYear={selectedYear}
          sites={sites}
          allSites={allSites}
          accounts={accounts}
          invoices={invoices}
          customerCount={customers.length}
          branding={branding}
          onFetchAccountsForRange={fetchAccountsForDateRange}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onOpenAccountsEntry={(date) => {
            setAccountsInitialDate(date);
            navigateToTab('accounts');
          }}
          onDownloadExcel={() => void handleDownloadMasterExcel()}
          onNavigateToTab={navigateToTab}
        />
      )}

      {activeTab === 'sites' && (
        <SiteListScreen
          selectedYear={selectedYear}
          sites={sites}
          branding={branding}
          highlightedSiteId={highlightedSiteId}
          onClearHighlight={() => setHighlightedSiteId(null)}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onEditSite={handleEditSite}
          onViewHistory={(site) => setHistorySite(site)}
          onDeleteSite={handleDeleteSite}
        />
      )}

      {activeTab === 'customers' && (
        <CustomersScreen
          customers={customers}
          sites={allSites.length > 0 ? allSites : sites}
          invoices={invoices}
          onOpenSiteRecord={openSiteRecord}
          onOpenBillingForCustomer={() => navigateToTab('billing')}
        />
      )}

      {activeTab === 'billing' && (
        <BillingScreen
          sites={allSites.length > 0 ? allSites : sites}
          invoices={invoices}
          customerDirectory={customerDirectory}
          branding={branding}
          onOpenSiteRecord={openSiteRecord}
          onOpenBrandingSettings={() => navigateToTab('branding-settings')}
        />
      )}

      {activeTab === 'accounts' && (
        <AccountsScreen
          selectedYear={selectedYear}
          accounts={accounts}
          branding={branding}
          initialSelectedDate={accountsInitialDate}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsScreen
          selectedYear={selectedYear}
          sites={sites}
          allSites={allSites.length > 0 ? allSites : sites}
          accounts={accounts}
          customers={customers}
          invoices={invoices}
          branding={branding}
        />
      )}

      {activeTab === 'reminders' && (
        <RemindersScreen
          annualReminders={activeReminders}
          customReminders={customReminders}
          customers={customers}
          onSelectAnnualReminder={(item) => {
            applyLocalReminderPatch([item], { markRead: true, dismissPopup: true });
            openSiteRecord(item.siteId, item.siteYear);
          }}
          onMarkAnnualRead={(item) => applyLocalReminderPatch([item], { markRead: true })}
        />
      )}

      {activeTab === 'backup' && (
        <BackupScreen
          selectedYear={selectedYear}
          sites={sites}
          accounts={accounts}
          onRestoreComplete={triggerReloadAll}
        />
      )}

      {activeTab === 'recycle-bin' && (
        <RecycleBinScreen deletedSites={recycleBinSites} onRestoreSite={handleRestoreSite} />
      )}

      {activeTab === 'branding-settings' && <BrandingSettingsScreen branding={branding} />}

      <SiteEntryModal
        isOpen={isSiteModalOpen}
        onClose={() => {
          setIsSiteModalOpen(false);
          setEditingSite(null);
        }}
        onSubmit={handleSiteSubmit}
        existingRecord={editingSite}
        customerDirectory={customerDirectory}
      />

      <SiteHistoryModal
        isOpen={historySite !== null}
        onClose={() => setHistorySite(null)}
        site={historySite}
      />

      <NotificationPanel
        isOpen={isNotificationPanelOpen}
        onClose={() => setIsNotificationPanelOpen(false)}
        reminders={activeReminders}
        loading={reminderLoading}
        error={reminderError}
        onSelectReminder={(item) => {
          setIsNotificationPanelOpen(false);
          applyLocalReminderPatch([item], { markRead: true, dismissPopup: true });
          openSiteRecord(item.siteId, item.siteYear);
        }}
        onMarkAsRead={(item) => applyLocalReminderPatch([item], { markRead: true })}
        onMarkAllAsRead={() => applyLocalReminderPatch(activeReminders.filter((r) => !r.isRead), { markRead: true })}
      />

      <ServiceReminderPopup
        reminders={popupReminders}
        onDismiss={() => {
          setSessionPopupDismissed(true);
          applyLocalReminderPatch(popupReminders, { dismissPopup: true });
        }}
        onMarkAsReadAndDismiss={() => {
          setSessionPopupDismissed(true);
          applyLocalReminderPatch(popupReminders, { markRead: true, dismissPopup: true });
        }}
        onViewInBellPanel={() => {
          setSessionPopupDismissed(true);
          setIsNotificationPanelOpen(true);
        }}
        onSelectReminder={(item) => {
          setSessionPopupDismissed(true);
          applyLocalReminderPatch([item], { markRead: true, dismissPopup: true });
          openSiteRecord(item.siteId, item.siteYear);
        }}
      />
    </AppLayout>
  );
};

/**
 * Zero-Firebase offline-first Android/React shell backed exclusively by SQLite.
 */
export const StandaloneAppShell: React.FC<StandaloneAppShellProps> = ({ driverOverride }) => {
  return (
    <StandaloneDatabaseGuard driverOverride={driverOverride}>
      {(dbState) => <StandaloneWorkspace dbState={dbState} />}
    </StandaloneDatabaseGuard>
  );
};

export default StandaloneAppShell;
