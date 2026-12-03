import type {
  AuditLogEntry,
  BusinessBrandingConfig,
  BusinessBrandingData,
  CustomerRecord,
  CustomServiceReminderRecord,
  DailyAccountsRecord,
  InvoiceRecord,
  PaymentMode,
  ServiceReminderStateRecord,
  SiteRecord,
  TankType
} from '../types/database';

export interface CreateSiteInput {
  workDate: string;
  customerId?: string;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation?: string;
  billNumber: string;
  paymentMode: PaymentMode;
  billValuePaise: number;
  discountPaise: number;
  tanks: Array<{
    tankType: TankType;
    length: number;
    breadth: number;
    height: number;
  }>;
}

export interface CreateSiteCorrectionInput extends CreateSiteInput {
  previousVersionId: string;
  expectedPreviousVersion: number;
  correctionReason?: string;
}

export interface SaveDailyAccountsInput {
  entryDate: string;
  official: {
    refreshmentPaise: number;
    transportPaise: number;
    sparesHOPaise: number;
    staffAttendanceCount: number;
    staffAttendanceExpensePaise: number;
    staffSalaryMode: 'COMBINED' | 'INDIVIDUAL';
    staffSalaryPaise: number;
    salaryEntries: Array<{
      id: string;
      staffName: string;
      amountPaise: number;
      notes?: string;
    }>;
    notes?: string;
  };
  personal: {
    transportPaise: number;
    refreshmentPaise: number;
    groceriesVegMilkPaise: number;
    lunchDinnerPaise: number;
    otherPaise: number;
    notes?: string;
  };
  auditReason?: string;
}

export interface LocalBackupMetadataSummary {
  backupId: string;
  backupType: string;
  schemaVersion: string;
  scope: 'COMPLETE_DATABASE' | 'SELECTED_YEAR_LOCAL_CACHE';
  sha256Checksum: string;
  fileName: string;
  fileSizeBytes: number;
  recordCounts: Record<string, number>;
  status: string;
  createdAt: string;
}

export interface LocalBackupBundleResult {
  jsonString: string;
  sha256Hex: string;
  canonicalTablesSha256?: string;
  fileName: string;
  fileSizeBytes: number;
  schemaVersion: string;
  sqliteSchemaVersion?: number;
  exportedAt: string;
  recordCounts: Record<string, number>;
}

export interface RestoreDryRunSummary {
  valid: boolean;
  schemaVersion: string;
  scope: string;
  checksumVerified: boolean;
  canonicalChecksumVerified?: boolean;
  actualFileSha256?: string;
  sqliteSchemaVersion?: number;
  migratedFromVersion?: string;
  recordCounts: Record<string, number>;
  existingRecordCounts?: Record<string, number>;
  recordsToReplace?: Record<string, number>;
  unsupportedData?: string[];
  validationErrors?: string[];
  warnings: string[];
}

export interface EmergencyPreRestoreBackup {
  fileName: string;
  jsonString: string;
  sha256Hex: string;
  fileSizeBytes: number;
  totalRecords: number;
}

export interface BackupRestoreExecutionSummary {
  restored: boolean;
  schemaVersion: string;
  sqliteSchemaVersion: number;
  migratedFromVersion?: string;
  checksumVerified: boolean;
  restoredCounts: Record<string, number>;
  restoredAt: string;
  emergencyBackup?: EmergencyPreRestoreBackup;
}

export interface SiteRepository {
  createSite(input: CreateSiteInput): Promise<SiteRecord>;
  createSiteCorrection(input: CreateSiteCorrectionInput): Promise<SiteRecord>;
  softDeleteSite(siteId: string): Promise<void>;
  restoreSite(siteId: string): Promise<void>;
  listActiveSitesByYear(calendarYear: number): Promise<SiteRecord[]>;
  listAllActiveSites(): Promise<SiteRecord[]>;
  listRecycleBinSites(): Promise<SiteRecord[]>;
  getSiteVersionHistory(siteId: string): Promise<SiteRecord[]>;
}

export interface AccountsRepository {
  saveDailyAccounts(input: SaveDailyAccountsInput): Promise<DailyAccountsRecord>;
  getDailyAccountForDate(entryDate: string): Promise<DailyAccountsRecord | null>;
  listDailyAccountsForYear(calendarYear: number): Promise<DailyAccountsRecord[]>;
  listDailyAccountsInRange(startDate: string, endDate: string): Promise<DailyAccountsRecord[]>;
  getAuditLogForDate(entryDate: string): Promise<AuditLogEntry[]>;
}

export interface CustomerRepository {
  createCustomer(input: {
    customerName: string;
    primaryLocation: string;
    contactNumber: string;
  }): Promise<CustomerRecord>;
  updateCustomer(input: {
    customerId: string;
    customerName: string;
    primaryLocation: string;
    contactNumber: string;
  }): Promise<CustomerRecord>;
  getCustomerById(customerId: string): Promise<CustomerRecord | null>;
  listCustomers(): Promise<CustomerRecord[]>;
  searchCustomers(query: string): Promise<CustomerRecord[]>;
}

export interface InvoiceRepository {
  createInvoiceForSite(siteId: string): Promise<InvoiceRecord>;
  getInvoiceBySiteId(siteId: string): Promise<InvoiceRecord | null>;
  listInvoices(): Promise<InvoiceRecord[]>;
}

export interface ReminderRepository {
  upsertReminderStates(
    updates: Array<{
      reminderId: string;
      siteId: string;
      anniversaryYear: number;
      anniversaryMonth: number;
      anniversaryNumber: number;
      originalServiceDate: string;
      dueDate: string;
      markRead?: boolean;
      dismissPopup?: boolean;
    }>
  ): Promise<void>;
  listReminderStates(): Promise<ServiceReminderStateRecord[]>;
  createCustomReminder(input: {
    title: string;
    customerName: string;
    contactNumber: string;
    location: string;
    dueDate: string;
    notes?: string;
    customerId?: string | null;
    siteId?: string | null;
  }): Promise<CustomServiceReminderRecord>;
  updateCustomReminder(input: {
    reminderId: string;
    title: string;
    customerName: string;
    contactNumber: string;
    location: string;
    dueDate: string;
    notes?: string;
    status: 'PENDING' | 'COMPLETED';
  }): Promise<CustomServiceReminderRecord>;
  listCustomReminders(): Promise<CustomServiceReminderRecord[]>;
}

export interface BrandingRepository {
  getBranding(): Promise<BusinessBrandingConfig>;
  saveBranding(branding: BusinessBrandingData): Promise<BusinessBrandingConfig>;
}

export interface BackupRepository {
  exportCompleteDatabaseJson(): Promise<LocalBackupBundleResult>;
  listRecentBackups(limitCount?: number): Promise<LocalBackupMetadataSummary[]>;
  dryRunValidateBackupJson(rawJson: string, expectedSha256Hex?: string): Promise<RestoreDryRunSummary>;
  executeConfirmedRestore(options: {
    rawJson: string;
    expectedSha256Hex?: string;
    confirmationText: string;
  }): Promise<BackupRestoreExecutionSummary>;
}
