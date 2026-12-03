import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_REMINDER_INTERVAL_DAYS,
  buildCustomerIdentityKey,
  calculateNextReminderDate,
  completeCustomerReminder,
  computeReminderStatus,
  getReminderDaysDelta,
  saveCustomerReminder,
  saveReminderSettings,
  sortReminders
} from '../../src/services/reminderService';
import { CustomerReminderRecord } from '../../src/types/database';
import * as firestoreSdk from 'firebase/firestore';

const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);
const mockSetDoc = vi.fn().mockResolvedValue(undefined);
const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);

vi.mock('../../src/config/firebase', () => ({
  db: { __mockDb: true }
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof firestoreSdk>('firebase/firestore');
  return {
    ...actual,
    doc: vi.fn((_db, col, id) => ({ path: `${col}/${id}`, id })),
    collection: vi.fn((_db, col) => ({ path: col })),
    setDoc: vi.fn((...args: any[]) => mockSetDoc(...args)),
    updateDoc: vi.fn((...args: any[]) => mockUpdateDoc(...args)),
    writeBatch: vi.fn(() => ({
      set: mockBatchSet,
      update: mockBatchUpdate,
      commit: mockBatchCommit
    })),
    Timestamp: {
      now: vi.fn(() => ({ seconds: 1796200000, nanoseconds: 0 }))
    }
  };
});

describe('reminderService — Core Calculations, Status, Persistence & Cycle Management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Date Calculation & Default Interval', () => {
    it('defaults reminder interval to 30 days and calculates Dec 2, 2026 + 30 days = Jan 1, 2027', () => {
      expect(DEFAULT_REMINDER_INTERVAL_DAYS).toBe(30);
      expect(calculateNextReminderDate('2026-12-02', 30)).toBe('2027-01-01');
    });

    it('calculates preset and custom intervals accurately across month and leap boundaries', () => {
      expect(calculateNextReminderDate('2026-12-02', 15)).toBe('2026-12-17');
      expect(calculateNextReminderDate('2026-12-02', 45)).toBe('2027-01-16');
      expect(calculateNextReminderDate('2026-12-02', 60)).toBe('2027-01-31');
      expect(calculateNextReminderDate('2026-12-02', 90)).toBe('2027-03-02');
      expect(calculateNextReminderDate('2028-02-20', 10)).toBe('2028-03-01');
    });
  });

  describe('Status Evaluation & Sorting', () => {
    it('correctly identifies OVERDUE, DUE_TODAY, UPCOMING, and COMPLETED statuses', () => {
      const refDate = '2026-12-10';

      expect(
        computeReminderStatus({ status: 'ACTIVE', nextReminderDate: '2026-12-05' }, refDate)
      ).toBe('OVERDUE');
      expect(getReminderDaysDelta('2026-12-05', refDate)).toBe(-5);

      expect(
        computeReminderStatus({ status: 'ACTIVE', nextReminderDate: '2026-12-10' }, refDate)
      ).toBe('DUE_TODAY');
      expect(getReminderDaysDelta('2026-12-10', refDate)).toBe(0);

      expect(
        computeReminderStatus({ status: 'ACTIVE', nextReminderDate: '2026-12-22' }, refDate)
      ).toBe('UPCOMING');
      expect(getReminderDaysDelta('2026-12-22', refDate)).toBe(12);

      expect(
        computeReminderStatus({ status: 'COMPLETED', nextReminderDate: '2026-12-01' }, refDate)
      ).toBe('COMPLETED');
    });

    it('sorts reminders by earliest reminder date first', () => {
      const base: Omit<CustomerReminderRecord, 'id' | 'nextReminderDate' | 'customerName'> = {
        customerKey: 'k',
        sourceSiteId: 's',
        sourceSiteOriginalId: 's',
        contactNumber: '9842100000',
        location: 'Madurai',
        serviceDate: '2026-11-01',
        intervalDays: 30,
        isManualDate: false,
        status: 'ACTIVE',
        cycleNumber: 1,
        createdAt: '2026-11-01',
        updatedAt: '2026-11-01'
      };

      const sorted = sortReminders(
        [
          { ...base, id: '3', customerName: 'C', nextReminderDate: '2027-01-15' },
          { ...base, id: '1', customerName: 'A', nextReminderDate: '2026-12-01' },
          { ...base, id: '2', customerName: 'B', nextReminderDate: '2026-12-15' }
        ],
        'earliest'
      );

      expect(sorted.map((r) => r.id)).toEqual(['1', '2', '3']);
    });
  });

  describe('Duplicate Prevention, Cycle Reset, Completion & Settings Isolation', () => {
    it('creates a new cycle 1 reminder in Firestore for a new customer', async () => {
      const saved = await saveCustomerReminder(
        {
          sourceSiteId: 'site_1',
          sourceSiteOriginalId: 'site_1',
          customerName: 'Ravi',
          contactNumber: '9876543210',
          location: 'Anna Nagar',
          serviceDate: '2026-12-02',
          intervalDays: 30,
          nextReminderDate: '2027-01-01',
          isManualDate: false
        },
        [],
        'vetriwatersolution@gmail.com'
      );

      expect(saved.cycleNumber).toBe(1);
      expect(saved.status).toBe('ACTIVE');
      expect(saved.nextReminderDate).toBe('2027-01-01');
      expect(mockSetDoc).toHaveBeenCalledTimes(1);
      expect(mockBatchCommit).not.toHaveBeenCalled();
    });

    it('updates instead of creating a duplicate when saved again for the same sourceSiteOriginalId', async () => {
      const existing: CustomerReminderRecord = {
        id: 'rem_existing_1',
        customerKey: buildCustomerIdentityKey('Ravi', '9876543210'),
        sourceSiteId: 'site_1',
        sourceSiteOriginalId: 'site_1',
        customerName: 'Ravi',
        contactNumber: '9876543210',
        location: 'Anna Nagar',
        serviceDate: '2026-12-02',
        intervalDays: 30,
        nextReminderDate: '2027-01-01',
        isManualDate: false,
        status: 'ACTIVE',
        cycleNumber: 1,
        createdAt: '2026-12-02',
        updatedAt: '2026-12-02'
      };

      const saved = await saveCustomerReminder(
        {
          sourceSiteId: 'site_1_v2',
          sourceSiteOriginalId: 'site_1',
          customerName: 'Ravi',
          contactNumber: '9876543210',
          location: 'Anna Nagar',
          serviceDate: '2026-12-02',
          intervalDays: 45,
          nextReminderDate: '2027-01-16',
          isManualDate: false
        },
        [existing],
        'vetriwatersolution@gmail.com'
      );

      expect(saved.id).toBe('rem_existing_1');
      expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
      expect(mockSetDoc).not.toHaveBeenCalled();
    });

    it('closes previous active cycle and creates cycle 2 when a genuinely new service is saved for same customer', async () => {
      const previousReminder: CustomerReminderRecord = {
        id: 'rem_cycle_1',
        customerKey: buildCustomerIdentityKey('Ravi', '9876543210'),
        sourceSiteId: 'site_1',
        sourceSiteOriginalId: 'site_1',
        customerName: 'Ravi',
        contactNumber: '9876543210',
        location: 'Anna Nagar',
        serviceDate: '2026-12-02',
        intervalDays: 30,
        nextReminderDate: '2027-01-01',
        isManualDate: false,
        status: 'ACTIVE',
        cycleNumber: 1,
        createdAt: '2026-12-02',
        updatedAt: '2026-12-02'
      };

      const newCycle = await saveCustomerReminder(
        {
          sourceSiteId: 'site_2',
          sourceSiteOriginalId: 'site_2',
          customerName: 'Ravi',
          contactNumber: '9876543210',
          location: 'Anna Nagar',
          serviceDate: '2027-01-02',
          intervalDays: 30,
          nextReminderDate: '2027-02-01',
          isManualDate: false
        },
        [previousReminder],
        'vetriwatersolution@gmail.com'
      );

      expect(newCycle.cycleNumber).toBe(2);
      expect(newCycle.status).toBe('ACTIVE');
      expect(mockBatchSet).toHaveBeenCalledTimes(1);
      expect(mockBatchUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'rem_cycle_1' }),
        expect.objectContaining({
          status: 'COMPLETED',
          completionReason: 'NEW_SERVICE_RECORDED',
          supersededByReminderId: newCycle.id
        })
      );
      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    it('marks reminder completed only when explicitly completed', async () => {
      await completeCustomerReminder('rem_123');
      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'rem_123' }),
        expect.objectContaining({
          status: 'COMPLETED',
          completionReason: 'MANUAL_COMPLETE'
        })
      );
    });

    it('saves default reminder settings only to reminder_settings without altering existing reminders', async () => {
      const settings = await saveReminderSettings(45, 'vetriwatersolution@gmail.com');
      expect(settings.defaultIntervalDays).toBe(45);
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'reminder_settings/default' }),
        expect.objectContaining({ defaultIntervalDays: 45 }),
        { merge: true }
      );
      expect(mockUpdateDoc).not.toHaveBeenCalled();
      expect(mockBatchCommit).not.toHaveBeenCalled();
    });
  });
});
