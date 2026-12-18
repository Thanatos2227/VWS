import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StandaloneDatabaseGuard } from './StandaloneDatabaseGuard';
import { AppLayout, type ActiveTab } from '../layout/AppLayout';
import { DashboardScreen } from '../dashboard/DashboardScreen';
import { PendingDuesScreen } from '../dashboard/PendingDuesScreen';
import { InvoicePreviewModal } from '../billing/InvoicePreviewModal';
import { SiteListScreen } from '../sites/SiteListScreen';
import { SiteEntryModal, type SiteEntrySubmitOptions } from '../sites/SiteEntryModal';
import { SiteHistoryModal } from '../sites/SiteHistoryModal';
import { RecycleBinScreen } from '../sites/RecycleBinScreen';
import { AccountsScreen } from '../accounts/AccountsScreen';
import { CustomersScreen } from '../customers/CustomersScreen';
import { BillingScreen } from '../billing/BillingScreen';
import { BrandingSettingsScreen } from '../billing/BrandingSettingsScreen';
import { ReportsScreen } from '../reports/ReportsScreen';
import { DownloadCenterScreen } from '../download/DownloadCenterScreen';
import { RemindersScreen } from '../reminders/RemindersScreen';
import { BackupScreen } from '../backup/BackupScreen';
import { NotificationPanel } from '../notifications/NotificationPanel';
import { ServiceReminderPopup } from '../notifications/ServiceReminderPopup';
import {
  createSiteCorrection,
  createSiteEntry,
  recordPaymentForPendingSite,
  restoreSite,
  softDeleteSite,
  subscribeActiveSites,
  subscribeAllActiveSites,
  subscribeRecycleBin,
  subscribeSitePendingPayments,
  type SiteFormData
} from '../../services/siteService';
import {
  fetchAccountsForDateRange,
  subscribeDailyAccountsForYear
} from '../../services/accountService';
import {
  applyCustomerMasterToInvoice,
  applyCustomerMasterToSite,
  buildCustomerDirectory,
  buildCustomerMasterMap,
  subscribeCustomers
} from '../../services/customerService';
import {
  applyBrandingToInvoice,
  generateInvoiceForSite,
  recordPaymentForInvoice,
  resolveInvoiceForSite,
  subscribeInvoices,
  subscribeInvoicePayments
} from '../../services/invoiceService';
import {
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../repositories';
import type { CreateInvoicePaymentInput } from '../../repositories/interfaces';
import { deduplicatePaymentHistory, type PaymentRecordInput } from '../../utils/dashboardAnalytics';
import { normalizeInvoiceBillNumber } from '../../utils/invoiceMath';
import { DEFAULT_BUSINESS_BRANDING, subscribeBusinessBranding } from '../../services/brandingService';
import {
  loadLocalNextDueReminderStates,
  loadLocalReminderStates,
  mergeNextDueReminderStateMaps,
  mergeReminderStateMaps,
  persistNextDueReminderStatus,
  persistReminderStateUpdates,
  saveLocalNextDueReminderStates,
  saveLocalReminderStates,
  subscribeCustomReminders,
  subscribeNextDueReminderStates,
  subscribeServiceReminderStates,
  type NextDueReminderStateMap,
  type ReminderStateMap
} from '../../services/reminderService';
import type { NextDueEntry } from '../../utils/nextDue';
import { buildActiveServiceReminders } from '../../utils/reminders';
import { getKolkataYear } from '../../utils/kolkataDate';
import type { DatabaseInitState } from '../../db/sqliteConnection';
import type { SqliteDriver } from '../../db/types';
import type {
  BusinessBrandingConfig,
  CustomerRecord,
  CustomServiceReminderRecord,
  DailyAccountsRecord,
  InvoicePaymentRecord,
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
  const [invoicePayments, setInvoicePayments] = useState<InvoicePaymentRecord[]>([]);
  const [sitePendingPayments, setSitePendingPayments] = useState<InvoicePaymentRecord[]>([]);
  const [justGeneratedInvoice, setJustGeneratedInvoice] = useState<InvoiceRecord | null>(null);
  const [branding, setBranding] = useState<BusinessBrandingConfig>(DEFAULT_BUSINESS_BRANDING);
  const [customReminders, setCustomReminders] = useState<CustomServiceReminderRecord[]>([]);

  const [reminderStateMap, setReminderStateMap] = useState<ReminderStateMap>(() =>
    loadLocalReminderStates()
  );
  const [nextDueReminderStateMap, setNextDueReminderStateMap] = useState<NextDueReminderStateMap>(() =>
    loadLocalNextDueReminderStates()
  );
  const [reminderLoading, setReminderLoading] = useState<boolean>(true);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [isNotificationPanelOpen, setIsNotificationPanelOpen] = useState<boolean>(false);
  const [sessionPopupDismissed, setSessionPopupDismissed] = useState<boolean>(false);
  const inModalSavedSiteRef = useRef<SiteRecord | null>(null);
  const [inModalSavedSiteId, setInModalSavedSiteId] = useState<string | null>(null);

  const [isSiteModalOpen, setIsSiteModalOpen] = useState<boolean>(false);
  const [editingSite, setEditingSite] = useState<SiteRecord | null>(null);
  const [historySite, setHistorySite] = useState<SiteRecord | null>(null);
  const [highlightedSiteId, setHighlightedSiteId] = useState<string | null>(null);
  const [selectedCustomerIdForTab, setSelectedCustomerIdForTab] = useState<string | null>(null);
  const [accountsInitialDate, setAccountsInitialDate] = useState<string | undefined>(undefined);
  const [shellError, setShellError] = useState<string | null>(null);
  const [globalSaveToast, setGlobalSaveToast] = useState<string | null>(null);

  const showGlobalSaveToast = useCallback((message: string) => {
    setGlobalSaveToast(message);
    setTimeout(() => {
      setGlobalSaveToast((prev) => (prev === message ? null : prev));
    }, 4000);
  }, []);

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
    const unsubPayments = subscribeInvoicePayments((records) => setInvoicePayments(records));
    const unsubSitePendingPayments = subscribeSitePendingPayments((records) => setSitePendingPayments(records));
    const unsubBranding = subscribeBusinessBranding((cfg) => setBranding(cfg));
    const unsubCustomReminders = subscribeCustomReminders((items) => setCustomReminders(items));
    const unsubReminderStates = subscribeServiceReminderStates((sqlMap) => {
      setReminderStateMap((prev) => {
        const merged = mergeReminderStateMaps(mergeReminderStateMaps(loadLocalReminderStates(), prev), sqlMap);
        saveLocalReminderStates(merged);
        return merged;
      });
    });
    const unsubNextDueStates = subscribeNextDueReminderStates((sqlMap) => {
      setNextDueReminderStateMap((prev) => {
        const merged = mergeNextDueReminderStateMaps(
          mergeNextDueReminderStateMaps(loadLocalNextDueReminderStates(), prev),
          sqlMap
        );
        saveLocalNextDueReminderStates(merged);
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
      unsubPayments();
      unsubSitePendingPayments();
      unsubBranding();
      unsubCustomReminders();
      unsubReminderStates();
      unsubNextDueStates();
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
        const cancelledByChild = !window.dispatchEvent(
          new CustomEvent('vws-site-modal-back', { cancelable: true })
        );
        if (cancelledByChild) {
          return;
        }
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

  const customerMasterMap = useMemo(() => buildCustomerMasterMap(customers), [customers]);

  const resolvedSites = useMemo(
    () => sites.map((s) => applyCustomerMasterToSite(s, customerMasterMap)),
    [sites, customerMasterMap]
  );

  const resolvedAllSites = useMemo(
    () => allSites.map((s) => applyCustomerMasterToSite(s, customerMasterMap)),
    [allSites, customerMasterMap]
  );

  const resolvedInvoices = useMemo(
    () => invoices.map((inv) => applyCustomerMasterToInvoice(inv, customerMasterMap)),
    [invoices, customerMasterMap]
  );

  const resolvedEditingSite = useMemo(
    () => (editingSite ? applyCustomerMasterToSite(editingSite, customerMasterMap) : null),
    [editingSite, customerMasterMap]
  );

  const resolvedHistorySite = useMemo(
    () => (historySite ? applyCustomerMasterToSite(historySite, customerMasterMap) : null),
    [historySite, customerMasterMap]
  );

  const customerDirectory = useMemo(
    () =>
      buildCustomerDirectory(
        customers,
        resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites
      ),
    [customers, resolvedAllSites, resolvedSites]
  );

  const activeReminders = useMemo<ServiceReminderItem[]>(
    () =>
      buildActiveServiceReminders(resolvedAllSites, reminderStateMap, new Date()).map((item) => ({
        ...item,
        customerName: item.site.customerName,
        contactNumber: item.site.contactNumber
      })),
    [resolvedAllSites, reminderStateMap]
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
    inModalSavedSiteRef.current = null;
    setInModalSavedSiteId(null);
    setEditingSite(null);
    setIsSiteModalOpen(true);
  };

  const handleEditSite = (site: SiteRecord) => {
    inModalSavedSiteRef.current = null;
    setInModalSavedSiteId(null);
    setEditingSite(site);
    setIsSiteModalOpen(true);
  };

  const combinedPaymentHistory = useMemo(
    () => deduplicatePaymentHistory([...invoicePayments, ...sitePendingPayments]),
    [invoicePayments, sitePendingPayments]
  );

  const paymentInputsForAnalytics = useMemo<PaymentRecordInput[]>(
    () =>
      combinedPaymentHistory
        .filter((p) => !p.isDeleted)
        .map((p) => ({
          paymentId: p.paymentId,
          invoiceId: p.invoiceId,
          stableSiteId: p.stableSiteId,
          amountPaise: p.amountPaise,
          allocation: 'INCLUDED_IN_SNAPSHOT'
        })),
    [combinedPaymentHistory]
  );

  const syncAuthoritativeBillingAndSitesFromSqlite = useCallback(async () => {
    const siteRepo = new SqliteSiteRepository();
    const invRepo = new SqliteInvoiceRepository();
    const custRepo = new SqliteCustomerRepository();
    const [yearSites, allActiveSites, custRows, invRows, payRows, sitePendingRows] = await Promise.all([
      siteRepo.listActiveSitesByYear(selectedYear),
      siteRepo.listAllActiveSites(),
      custRepo.listCustomers(),
      invRepo.listInvoices(),
      invRepo.listInvoicePayments(),
      siteRepo.listSitePendingPayments()
    ]);
    setSites(yearSites);
    setAllSites(allActiveSites);
    setCustomers(custRows);
    setInvoices(invRows);
    setInvoicePayments(payRows);
    setSitePendingPayments(sitePendingRows);
  }, [selectedYear]);

  const handleRecordPayment = async (input: CreateInvoicePaymentInput & { siteId?: string }) => {
    if (input.invoiceId) {
      await recordPaymentForInvoice(input);
    } else if (input.siteId) {
      await recordPaymentForPendingSite({
        siteId: input.siteId,
        paymentDate: input.paymentDate,
        paymentMode: input.paymentMode,
        amountPaise: input.amountPaise,
        notes: input.notes,
        idempotencyKey: input.idempotencyKey
      });
    } else {
      await recordPaymentForInvoice(input);
    }
    await syncAuthoritativeBillingAndSitesFromSqlite();
    triggerReloadAll();
  };

  const handleSiteSubmit = async (
    formData: SiteFormData,
    options?: SiteEntrySubmitOptions
  ): Promise<{ invoice?: InvoiceRecord }> => {
    const existingTargetSite = editingSite || inModalSavedSiteRef.current;
    const invRepo = new SqliteInvoiceRepository();
    let generatedInvoice: InvoiceRecord | undefined;

    if (existingTargetSite) {
      if (options?.fromPreview) {
        const alreadyBilled =
          resolveInvoiceForSite(existingTargetSite, invoices) ||
          (await invRepo.getInvoiceBySiteId(existingTargetSite.originalRecordId || existingTargetSite.id));
        if (alreadyBilled) {
          throw new Error(
            `Duplicate invoice prevented: site already has generated Service Bill #${alreadyBilled.invoiceNumber}.`
          );
        }
      }
      const updatedSite = await createSiteCorrection(existingTargetSite, formData);
      inModalSavedSiteRef.current = updatedSite;
      setInModalSavedSiteId(updatedSite.id);
      if (options?.fromPreview) {
        const gen = await generateInvoiceForSite(updatedSite, {
          initialPaidPaise: options.initialPaidPaise,
          initialPaymentDate: formData.workDate,
          initialPaymentMode: formData.paymentMode
        });
        generatedInvoice = gen.invoice;
        setJustGeneratedInvoice(gen.invoice);
      }
    } else {
      const normalizedBillNo = normalizeInvoiceBillNumber(formData.billNumber || '');
      if (options?.fromPreview && normalizedBillNo) {
        const conflictingInvoice = invoices.find(
          (inv) =>
            !inv.isDeleted &&
            normalizeInvoiceBillNumber(inv.invoiceNumber) === normalizedBillNo
        );
        if (conflictingInvoice) {
          throw new Error(
            `Duplicate invoice number prevented: bill number #${String(formData.billNumber || '').trim()} is already used by another invoice.`
          );
        }
      }

      const createdSite = await createSiteEntry(formData);
      inModalSavedSiteRef.current = createdSite;
      setInModalSavedSiteId(createdSite.id);
      if (options?.fromPreview) {
        const gen = await generateInvoiceForSite(createdSite, {
          initialPaidPaise: options.initialPaidPaise,
          initialPaymentDate: formData.workDate,
          initialPaymentMode: formData.paymentMode
        });
        generatedInvoice = gen.invoice;
        setJustGeneratedInvoice(gen.invoice);
      }
    }

    await syncAuthoritativeBillingAndSitesFromSqlite();
    triggerReloadAll();
    return { invoice: generatedInvoice };
  };

  const handleDeleteSite = async (siteId: string) => {
    await softDeleteSite(siteId);
    triggerReloadAll();
  };

  const handleRestoreSite = async (siteId: string) => {
    await restoreSite(siteId);
    triggerReloadAll();
  };

  const handleToggleNextDueReminderSent = (entry: NextDueEntry) => {
    const nextStatus = entry.isReminderSent ? 'PENDING' : 'REMINDER_SENT';
    const nowIso = new Date().toISOString();
    setNextDueReminderStateMap((prev) => {
      const next: NextDueReminderStateMap = {
        ...prev,
        [entry.dueEventKey]: {
          ...prev[entry.dueEventKey],
          dueEventKey: entry.dueEventKey,
          customerId: entry.customerId ?? null,
          siteId: entry.stableSiteId,
          serviceCycle: entry.serviceCycle,
          lastServiceDate: entry.lastCompletedServiceDate,
          nextDueDate: entry.nextDueDate,
          reminderStatus: nextStatus,
          reminderSentAt: nextStatus === 'REMINDER_SENT' ? nowIso : null
        }
      };
      saveLocalNextDueReminderStates(next);
      return next;
    });
    void persistNextDueReminderStatus({
      dueEventKey: entry.dueEventKey,
      customerId: entry.customerId ?? null,
      siteId: entry.stableSiteId,
      serviceCycle: entry.serviceCycle,
      lastServiceDate: entry.lastCompletedServiceDate,
      nextDueDate: entry.nextDueDate,
      reminderStatus: nextStatus
    });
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
          sites={resolvedSites}
          allSites={resolvedAllSites}
          deletedSites={recycleBinSites}
          accounts={accounts}
          invoices={resolvedInvoices}
          payments={paymentInputsForAnalytics}
          paymentHistory={combinedPaymentHistory}
          customers={customers}
          branding={branding}
          customerCount={customers.length}
          nextDueReminderStates={nextDueReminderStateMap}
          onToggleNextDueReminderSent={handleToggleNextDueReminderSent}
          onOpenPendingDues={() => navigateToTab('pending-dues')}
          onRecordPayment={handleRecordPayment}
          onOpenSiteRecord={openSiteRecord}
          onOpenCustomerProfile={(customerId) => {
            setSelectedCustomerIdForTab(customerId);
            navigateToTab('customers');
          }}
          onFetchAccountsForRange={fetchAccountsForDateRange}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onOpenAccountsEntry={(date) => {
            setAccountsInitialDate(date);
            navigateToTab('accounts');
          }}
          onNavigateToTab={navigateToTab}
        />
      )}

      {activeTab === 'pending-dues' && (
        <PendingDuesScreen
          sites={resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites}
          deletedSites={recycleBinSites}
          invoices={resolvedInvoices}
          customers={customers}
          payments={paymentInputsForAnalytics}
          paymentHistory={combinedPaymentHistory}
          onRecordPayment={handleRecordPayment}
          onOpenSiteRecord={openSiteRecord}
          onBackToDashboard={() => navigateToTab('dashboard')}
        />
      )}

      {activeTab === 'sites' && (
        <SiteListScreen
          selectedYear={selectedYear}
          sites={resolvedSites}
          allSites={resolvedAllSites}
          branding={branding}
          highlightedSiteId={highlightedSiteId}
          onClearHighlight={() => setHighlightedSiteId(null)}
          onOpenNewSiteModal={handleOpenNewSiteModal}
          onEditSite={handleEditSite}
          onViewHistory={(site) => setHistorySite(site)}
          onDeleteSite={handleDeleteSite}
          onOpenRecycleBin={() => navigateToTab('recycle-bin')}
          onOpenCustomers={() => navigateToTab('customers')}
          onOpenBackup={() => navigateToTab('backup')}
        />
      )}

      {activeTab === 'customers' && (
        <CustomersScreen
          customers={customers}
          sites={resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites}
          invoices={resolvedInvoices}
          paymentHistory={combinedPaymentHistory}
          initialSelectedCustomerId={selectedCustomerIdForTab}
          onOpenSiteRecord={openSiteRecord}
          onOpenBillingForCustomer={() => navigateToTab('billing')}
        />
      )}

      {activeTab === 'billing' && (
        <BillingScreen
          sites={resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites}
          invoices={resolvedInvoices}
          customerDirectory={customerDirectory}
          paymentHistory={combinedPaymentHistory}
          branding={branding}
          onRecordPayment={handleRecordPayment}
          onOpenSiteRecord={openSiteRecord}
          onOpenBrandingSettings={() => navigateToTab('branding-settings')}
        />
      )}

      {activeTab === 'accounts' && (
        <AccountsScreen
          selectedYear={selectedYear}
          accounts={accounts}
          paymentHistory={combinedPaymentHistory}
          branding={branding}
          initialSelectedDate={accountsInitialDate}
          onYearChange={setSelectedYear}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsScreen
          selectedYear={selectedYear}
          sites={resolvedSites}
          allSites={resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites}
          accounts={accounts}
          customers={customers}
          invoices={resolvedInvoices}
          branding={branding}
        />
      )}

      {activeTab === 'download' && (
        <DownloadCenterScreen
          selectedYear={selectedYear}
          sites={resolvedAllSites.length > 0 ? resolvedAllSites : resolvedSites}
          accounts={accounts}
          branding={branding}
          onFetchAccountsForRange={fetchAccountsForDateRange}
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
          inModalSavedSiteRef.current = null;
          setInModalSavedSiteId(null);
          setIsSiteModalOpen(false);
          setEditingSite(null);
        }}
        onSubmit={handleSiteSubmit}
        onSaveSuccess={showGlobalSaveToast}
        existingRecord={resolvedEditingSite}
        existingInvoice={
          resolveInvoiceForSite(
            resolvedEditingSite ||
              (inModalSavedSiteId
                ? resolvedAllSites.find((s) => s.id === inModalSavedSiteId) || inModalSavedSiteRef.current
                : null),
            resolvedInvoices
          )
        }
        customerDirectory={customerDirectory}
        branding={branding}
      />

      <SiteHistoryModal
        isOpen={resolvedHistorySite !== null}
        onClose={() => setHistorySite(null)}
        site={resolvedHistorySite}
      />

      <InvoicePreviewModal
        isOpen={justGeneratedInvoice !== null}
        onClose={() => setJustGeneratedInvoice(null)}
        invoice={justGeneratedInvoice ? applyBrandingToInvoice(justGeneratedInvoice, branding) : null}
        isDraftPreview={false}
        branding={branding}
        mode="invoice"
        onOpenSiteRecord={(inv) => {
          setJustGeneratedInvoice(null);
          openSiteRecord(inv.siteId, inv.siteYear);
        }}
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

      {globalSaveToast && (
        <div
          role="status"
          data-testid="global-saved-toast"
          className="fixed bottom-5 right-5 z-[90] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold shadow-lg"
        >
          {globalSaveToast}
        </div>
      )}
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
