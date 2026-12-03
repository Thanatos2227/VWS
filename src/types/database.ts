
export interface TimestampLike {
  seconds: number;
  nanoseconds: number;
  toDate(): Date;
}

export type PredefinedTankType = 'OHT' | 'UG';
export type TankType = PredefinedTankType | (string & {});

export type PaymentMode = 'Cash' | 'Online';
export type RecordStatus = 'ACTIVE' | 'SUPERSEDED';

export type ExpenseCategory = 
  | 'DIESEL'
  | 'PETROL'
  | 'SALARY'
  | 'DAILY_LABOUR'
  | 'MAINTENANCE_AND_SPARES';

export interface TankSpec {
  tankId?: string;
  tankIndex?: number;
  tankType: TankType;
  length: number;
  breadth: number;
  height: number;
  capacityLitres: number;
  capacity?: number;
  measurementUnit?: 'Feet';
  capacityUnit?: 'Litres';
  notes?: string;
}

export type TankCleaningDetail = TankSpec;

export interface GoogleLocationData {
  mapsUrl?: string;
  coordinates?: {
    latitude: number;
    longitude: number;
  } | null;
  captureMethod?: 'MANUAL_URL' | 'GPS' | 'BOTH' | 'NONE';
}

export interface SiteRecord {
  id: string;
  sequenceNumber: number;
  siteNumber?: number;
  year: number;
  calendarYear?: number;
  customerId?: string;
  workDate: string;
  originalServiceDate?: string;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation?: string | GoogleLocationData | null;
  
  billNumber: string;
  paymentMode: PaymentMode;
  totalTanks: number;
  tanks: TankSpec[];
  
  billValuePaise: number;
  discountPaise: number;
  finalValuePaise: number;
  
  version: number;
  originalRecordId: string;
  previousRecordId?: string | null;
  status: RecordStatus;
  isLatestValidVersion: boolean;
  correctedAt?: TimestampLike | Date | null;
  correctionReason?: string | null;
  
  isDeleted: boolean;
  deletedAt?: TimestampLike | Date | null;
  deletedBy?: string | null;
  expiresForPurgeAt?: TimestampLike | Date | null;
  
  createdAt: TimestampLike | Date;
  updatedAt: TimestampLike | Date;
  createdBy?: string;
}

export interface SalaryEntry {
  type: 'INDIVIDUAL' | 'COMBINED_LUMP_SUM';
  staffName?: string;
  amountPaise: number;
  salaryMonth?: string;
  notes?: string;
}

export type ExpenseItem = SalaryEntry;

export interface OfficialExpenseData {
  refreshmentPaise: number;
  transportPaise: number;
  sparesHOPaise: number;
  staffAttendanceCount: number;
  staffAttendanceExpensePaise: number;
  salaryEntries?: SalaryEntry[];
  staffSalaryPaise: number;
  notes?: string;
  totalOfficialPaise: number;
}

export interface PersonalExpenseData {
  transportPaise: number;
  refreshmentPaise: number;
  groceriesVegMilkPaise: number;
  lunchDinnerPaise: number;
  otherPaise: number;
  notes?: string;
  totalPersonalPaise: number;
}

export interface DailyAccountsRecord {
  id?: string;
  entryDate: string;
  date?: string;
  year?: number;
  calendarYear?: number;
  
  official: OfficialExpenseData;
  personal: PersonalExpenseData;
  
  dailyGrandTotalPaise: number;
  revisionsCount: number;
  
  isDeleted?: boolean;
  deletedAt?: TimestampLike | Date | null;
  deletedBy?: string | null;
  expiresForPurgeAt?: TimestampLike | Date | null;
  
  createdAt?: TimestampLike | Date;
  updatedAt?: TimestampLike | Date;
  createdBy?: string;
}

export type DailyAccountRecord = DailyAccountsRecord;

export interface AuditLogEntry {
  revisionId: string;
  revisionNumber?: number;
  entryDate?: string;
  timestamp: TimestampLike | Date;
  modifiedBy: string;
  previousTotals?: {
    officialPaise: number;
    personalPaise: number;
    grandTotalPaise: number;
  };
  newTotals?: {
    officialPaise: number;
    personalPaise: number;
    grandTotalPaise: number;
  };
  reason?: string;
}

export type CanonicalTaskType = 
  | 'SCHEDULED_DAILY_BACKUP'
  | 'CLIENT_MANUAL_EXPORT'
  | 'DATABASE_JSON_DUMP'
  | 'DRIVE_RESUMABLE_UPLOAD'
  | 'METADATA_AUDIT';

export type CanonicalTaskStatus = 
  | 'PENDING'
  | 'CLAIMED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'RETRY_WAIT'
  | 'FAILED_PERMANENT'
  | 'WAITING_REAUTH';

export interface SystemTaskRecord {
  taskId: string;
  taskType: CanonicalTaskType;
  status: CanonicalTaskStatus;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  initiatingSource: 'CLOUD_SCHEDULER' | 'CLIENT_WEB' | 'CLIENT_ANDROID' | 'WORKER_INTERNAL';
  initiatorInstanceId: string;
  leaseOwner?: string | null;
  leaseExpiry?: TimestampLike | Date | null;
  heartbeatAt?: TimestampLike | Date | null;
  createdAt: TimestampLike | Date;
  scheduledFor: TimestampLike | Date;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: TimestampLike | Date | null;
  exportVersion?: number | null;
  payloadChecksum?: string | null;
  stagedPayloadUri?: string | null;
  payloadSizeBytes?: number | null;
  driveFileId?: string | null;
  resumableSessionUri?: string | null;
  bytesUploaded?: number | null;
  errorClassification?: string | null;
  terminalFailureReason?: string | null;
  lastError?: string | null;
  updatedAt: TimestampLike | Date;
  completedAt?: TimestampLike | Date | null;
}

export type BackupStatus =
  | 'LOCAL_EXPORT'
  | 'PENDING'
  | 'UPLOADED_AND_VERIFIED'
  | 'FAILED'
  | 'WAITING_REAUTH';

export type BackupExportScope = 'COMPLETE_DATABASE' | 'SELECTED_YEAR_LOCAL_CACHE';

export interface BackupMetadataRecord {
  id: string;
  taskId?: string | null;
  timestamp: TimestampLike | Date;
  backupType: 'COMPLETE_DATABASE_JSON' | 'TYPE_2_DATABASE_JSON_DUMP';
  schemaVersion: string;
  scope: BackupExportScope;
  exportVersion: number;
  status: BackupStatus;
  driveFileId?: string | null;
  driveFileName?: string | null;
  remoteChecksumSha256?: string | null;
  remoteVerified?: boolean;
  sha256Checksum: string;
  fileSizeBytes: number;
  calendarYear: number | null;
  recordsAudited: {
    activeSites: number;
    totalSitesDocs: number;
    correctionsCount: number;
    deletedSitesCount: number;
    customersCount: number;
    accountsDays: number;
    auditLogEntriesCount: number;
    invoicesCount: number;
    remindersCount: number;
    systemCountersCount: number;
    systemTasksCount: number;
    systemStateCount: number;
    totalCollectionsPaise: number;
  };
  snapshotStartTime: TimestampLike | Date;
  snapshotEndTime: TimestampLike | Date;
  errorDetail?: string | null;
}

export interface CommittedOperationRecord {
  idempotencyKey: string;
  operationId: string;
  status: 'IN_PROGRESS' | 'COMMITTED' | 'ABORTED_TERMINAL';
  fenceToken: number;
  leaseExpiresAt: TimestampLike | Date;
  workerId: string;
  targetCollection: 'sites' | 'accounts_daily' | 'system_state' | 'service_reminders' | 'invoices';
  committedServerDocId?: string | null;
  committedVersion?: number | null;
  serverCommittedAt?: TimestampLike | Date | null;
  terminalReason?: string | null;
  abortedAt?: TimestampLike | Date | null;
  clientDeviceId: string;
  createdAt: TimestampLike | Date;
  updatedAt: TimestampLike | Date;
}

export interface MasterWorkbookPointerRecord {
  currentDriveFileId: string;
  currentFileName: string;
  currentExportVersion: number;
  publicationStatus: 'PUBLISHED_TO_ROOT' | 'ROOT_COPY_FAILED';
  checksumSha256: string;
  updatedAt: TimestampLike | Date;
}

export interface ServiceReminderStateRecord {
  reminderId: string;
  stableSiteId: string;
  anniversaryYear: number;
  anniversaryMonth: number;
  anniversaryNumber: number;
  originalServiceDate: string;
  dueDate: string;
  isRead: boolean;
  readAt?: TimestampLike | Date | null;
  popupDismissed: boolean;
  popupDismissedAt?: TimestampLike | Date | null;
  updatedAt: TimestampLike | Date;
  updatedBy?: string;
}

export interface ServiceReminderItem {
  reminderId: string;
  stableSiteId: string;
  siteId: string;
  siteYear: number;
  customerName: string;
  location: string;
  contactNumber: string;
  originalServiceDate: string;
  dueDate: string;
  anniversaryYear: number;
  anniversaryMonth: number;
  anniversaryNumber: number;
  displayPeriodStart: string;
  displayPeriodEnd: string;
  isRead: boolean;
  popupDismissed: boolean;
  site: SiteRecord;
}

export interface CustomServiceReminderRecord {
  reminderId: string;
  customerId?: string | null;
  siteId?: string | null;
  title: string;
  customerName: string;
  contactNumber: string;
  location: string;
  dueDate: string;
  notes?: string;
  status: 'PENDING' | 'COMPLETED';
  completedAt?: TimestampLike | Date | null;
  createdAt: TimestampLike | Date;
  updatedAt: TimestampLike | Date;
}

export interface BusinessBrandingData {
  businessName: string;
  brandTagline: string;
  franchiseLabel: string;
  serviceAreas: string;
  phoneNumber: string;
  servicesList: string[];
  thankYouMessage: string;
  authorizedSignatoryLabel: string;
  logoDataUrl: string | null;
  signatureDataUrl: string | null;
}

export interface BusinessBrandingConfig extends BusinessBrandingData {
  id: 'business_branding';
  updatedAt?: TimestampLike | Date;
  updatedBy?: string;
}

export interface InvoiceLineItem {
  tankIndex: number;
  tankType: TankType;
  description: string;
  measurements: string;
  capacityLitres: number;
  qty: number;
  ratePaise: number;
  amountPaise: number;
}

export interface InvoiceRecord {
  invoiceId: string;
  invoiceNumber: string;
  customerId?: string;
  stableSiteId: string;
  siteId: string;
  siteYear: number;
  invoiceDate: string;
  invoiceDateTimeIso: string;
  customerName: string;
  customerLocation: string;
  customerContact: string;
  paymentMode: PaymentMode;
  items: InvoiceLineItem[];
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  paidPaise: number;
  duePaise: number;
  brandingSnapshot: BusinessBrandingData;
  isDeleted?: boolean;
  createdAt: TimestampLike | Date;
  updatedAt: TimestampLike | Date;
  createdBy?: string;
}

export interface CustomerRecord {
  customerId: string;
  sequenceNumber: number;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
  normalizedPhone: string;
  normalizedName: string;
  isDeleted?: boolean;
  createdAt: TimestampLike | Date;
  updatedAt: TimestampLike | Date;
  createdBy?: string;
}

export type ReminderStoredStatus = 'ACTIVE' | 'COMPLETED';

export type ReminderComputedStatus = 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'COMPLETED';

export interface CustomerReminderRecord {
  id: string;
  customerKey: string;
  sourceSiteId: string;
  sourceSiteOriginalId: string;
  customerName: string;
  contactNumber: string;
  location: string;
  serviceDate: string;
  intervalDays: number;
  nextReminderDate: string;
  isManualDate: boolean;
  status: ReminderStoredStatus;
  cycleNumber: number;
  completedAt?: Timestamp | Date | string | null;
  completionReason?: 'MANUAL_COMPLETE' | 'NEW_SERVICE_RECORDED' | null;
  supersededByReminderId?: string | null;
  isDeleted?: boolean;
  createdAt: Timestamp | Date | string;
  updatedAt: Timestamp | Date | string;
  createdBy?: string;
}

export interface ReminderSettingsRecord {
  id: 'default';
  defaultIntervalDays: number;
  updatedAt: Timestamp | Date | string;
  updatedBy?: string;
}
