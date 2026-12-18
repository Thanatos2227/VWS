import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver } from '../../db/types';
import type {
  CustomServiceReminderRecord,
  NextDueCycleType,
  NextDueReminderStateRecord,
  ServiceReminderStateRecord
} from '../../types/database';
import type { ReminderRepository } from '../interfaces';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

interface ReminderRow {
  reminder_id: string;
  site_id: string;
  anniversary_year: number;
  anniversary_month: number;
  anniversary_number: number;
  original_service_date: string;
  due_date: string;
  is_read: number;
  read_at: string | null;
  popup_dismissed: number;
  popup_dismissed_at: string | null;
  updated_at: string;
}

interface CustomReminderRow {
  reminder_id: string;
  customer_id: string | null;
  site_id: string | null;
  title: string;
  customer_name: string;
  contact_number: string;
  location: string;
  due_date: string;
  notes: string | null;
  status: 'PENDING' | 'COMPLETED';
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapCustomReminderRow(row: CustomReminderRow): CustomServiceReminderRecord {
  return {
    reminderId: row.reminder_id,
    customerId: row.customer_id,
    siteId: row.site_id,
    title: row.title,
    customerName: row.customer_name,
    contactNumber: row.contact_number,
    location: row.location,
    dueDate: row.due_date,
    notes: row.notes || undefined,
    status: row.status,
    completedAt: row.completed_at ? new Date(row.completed_at) : null,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at)
  };
}

export class SqliteReminderRepository implements ReminderRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  async upsertReminderStates(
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
  ): Promise<void> {
    if (updates.length === 0) return;
    const driver = this.getDriverFn();
    const nowIso = new Date().toISOString();

    await driver.transaction(async (tx) => {
      for (const item of updates) {
        const existingRows = await tx.query<ReminderRow>(
          'SELECT * FROM service_reminders WHERE reminder_id = ?;',
          [item.reminderId]
        );

        if (existingRows.length === 0) {
          const isRead = item.markRead ? 1 : 0;
          const popupDismissed = item.dismissPopup ? 1 : 0;
          await tx.run(
            `INSERT INTO service_reminders (
              reminder_id, site_id, anniversary_year, anniversary_month, anniversary_number,
              original_service_date, due_date, is_read, read_at, popup_dismissed, popup_dismissed_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              item.reminderId,
              item.siteId,
              item.anniversaryYear,
              item.anniversaryMonth,
              item.anniversaryNumber,
              item.originalServiceDate,
              item.dueDate,
              isRead,
              isRead === 1 ? nowIso : null,
              popupDismissed,
              popupDismissed === 1 ? nowIso : null,
              nowIso
            ]
          );
        } else {
          const prev = existingRows[0];
          const nextRead = prev.is_read === 1 || item.markRead ? 1 : 0;
          const nextDismissed = prev.popup_dismissed === 1 || item.dismissPopup ? 1 : 0;
          await tx.run(
            `UPDATE service_reminders SET
              is_read = ?, read_at = ?, popup_dismissed = ?, popup_dismissed_at = ?, updated_at = ?
             WHERE reminder_id = ?;`,
            [
              nextRead,
              prev.read_at ?? (nextRead === 1 ? nowIso : null),
              nextDismissed,
              prev.popup_dismissed_at ?? (nextDismissed === 1 ? nowIso : null),
              nowIso,
              item.reminderId
            ]
          );
        }
      }
    });
  }

  async listReminderStates(): Promise<ServiceReminderStateRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<ReminderRow>(
      'SELECT * FROM service_reminders ORDER BY due_date ASC;'
    );
    return rows.map((r) => ({
      reminderId: r.reminder_id,
      stableSiteId: r.site_id,
      anniversaryYear: r.anniversary_year,
      anniversaryMonth: r.anniversary_month,
      anniversaryNumber: r.anniversary_number,
      originalServiceDate: r.original_service_date,
      dueDate: r.due_date,
      isRead: r.is_read === 1,
      readAt: r.read_at ? new Date(r.read_at) : null,
      popupDismissed: r.popup_dismissed === 1,
      popupDismissedAt: r.popup_dismissed_at ? new Date(r.popup_dismissed_at) : null,
      updatedAt: new Date(r.updated_at),
      updatedBy: 'local_owner'
    }));
  }

  async createCustomReminder(input: {
    title: string;
    customerName: string;
    contactNumber: string;
    location: string;
    dueDate: string;
    notes?: string;
    customerId?: string | null;
    siteId?: string | null;
  }): Promise<CustomServiceReminderRecord> {
    const driver = this.getDriverFn();
    const title = String(input.title || '').trim();
    const customerName = String(input.customerName || '').trim();
    const contactNumber = String(input.contactNumber || '').trim();
    const location = String(input.location || '').trim();
    const dueDate = String(input.dueDate || '').trim();
    if (title.length < 2 || customerName.length < 2) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        'Reminder title and customer name must each be at least 2 characters.'
      );
    }
    if (!ISO_DATE_REGEX.test(dueDate)) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Valid reminder dueDate (YYYY-MM-DD) is required.');
    }

    const nowIso = new Date().toISOString();
    const rand = Math.random().toString(36).slice(2, 8);
    const reminderId = `crem_${Date.now().toString(36)}_${rand}`;

    return driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO custom_reminders (
          reminder_id, customer_id, site_id, title, customer_name, contact_number, location,
          due_date, notes, status, completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?);`,
        [
          reminderId,
          input.customerId?.trim() || null,
          input.siteId?.trim() || null,
          title,
          customerName,
          contactNumber,
          location,
          dueDate,
          input.notes?.trim() || null,
          nowIso,
          nowIso
        ]
      );

      const rows = await tx.query<CustomReminderRow>(
        'SELECT * FROM custom_reminders WHERE reminder_id = ?;',
        [reminderId]
      );
      return mapCustomReminderRow(rows[0]);
    });
  }

  async updateCustomReminder(input: {
    reminderId: string;
    title: string;
    customerName: string;
    contactNumber: string;
    location: string;
    dueDate: string;
    notes?: string;
    status: 'PENDING' | 'COMPLETED';
  }): Promise<CustomServiceReminderRecord> {
    const driver = this.getDriverFn();
    const title = String(input.title || '').trim();
    const customerName = String(input.customerName || '').trim();
    const dueDate = String(input.dueDate || '').trim();
    if (title.length < 2 || customerName.length < 2 || !ISO_DATE_REGEX.test(dueDate)) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        'Valid title (>= 2 chars), customerName (>= 2 chars), and dueDate (YYYY-MM-DD) are required.'
      );
    }
    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      const existing = await tx.query<CustomReminderRow>(
        'SELECT * FROM custom_reminders WHERE reminder_id = ?;',
        [input.reminderId]
      );
      if (existing.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Reminder "${input.reminderId}" does not exist.`);
      }
      const completedAt = input.status === 'COMPLETED' ? existing[0].completed_at || nowIso : null;
      await tx.run(
        `UPDATE custom_reminders SET
          title = ?, customer_name = ?, contact_number = ?, location = ?,
          due_date = ?, notes = ?, status = ?, completed_at = ?, updated_at = ?
         WHERE reminder_id = ?;`,
        [
          title,
          customerName,
          String(input.contactNumber || '').trim(),
          String(input.location || '').trim(),
          dueDate,
          input.notes?.trim() || null,
          input.status,
          completedAt,
          nowIso,
          input.reminderId
        ]
      );

      const rows = await tx.query<CustomReminderRow>(
        'SELECT * FROM custom_reminders WHERE reminder_id = ?;',
        [input.reminderId]
      );
      return mapCustomReminderRow(rows[0]);
    });
  }

  async listCustomReminders(): Promise<CustomServiceReminderRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<CustomReminderRow>(
      `SELECT * FROM custom_reminders ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, due_date ASC;`
    );
    return rows.map(mapCustomReminderRow);
  }

  async upsertNextDueReminderState(input: {
    dueEventKey: string;
    customerId?: string | null;
    siteId: string;
    serviceCycle: NextDueCycleType;
    lastServiceDate: string;
    nextDueDate: string;
    reminderStatus: 'PENDING' | 'REMINDER_SENT';
    reminderSentAt?: string | null;
    notes?: string;
  }): Promise<NextDueReminderStateRecord> {
    const driver = this.getDriverFn();
    const dueEventKey = String(input.dueEventKey || '').trim();
    const siteId = String(input.siteId || '').trim();
    if (!dueEventKey || !siteId) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'dueEventKey and siteId are required.');
    }
    if (!ISO_DATE_REGEX.test(input.lastServiceDate) || !ISO_DATE_REGEX.test(input.nextDueDate)) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Valid ISO dates are required for next due reminder state.');
    }

    const nowIso = new Date().toISOString();
    const reminderSentAt =
      input.reminderStatus === 'REMINDER_SENT'
        ? input.reminderSentAt || nowIso
        : null;

    await driver.run(
      `INSERT INTO next_due_reminder_states (
        due_event_key, customer_id, site_id, service_cycle,
        last_service_date, next_due_date, reminder_status, reminder_sent_at, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(due_event_key) DO UPDATE SET
        customer_id = excluded.customer_id,
        site_id = excluded.site_id,
        service_cycle = excluded.service_cycle,
        last_service_date = excluded.last_service_date,
        next_due_date = excluded.next_due_date,
        reminder_status = excluded.reminder_status,
        reminder_sent_at = COALESCE(excluded.reminder_sent_at, next_due_reminder_states.reminder_sent_at),
        notes = excluded.notes,
        updated_at = excluded.updated_at;`,
      [
        dueEventKey,
        input.customerId?.trim() || null,
        siteId,
        input.serviceCycle,
        input.lastServiceDate,
        input.nextDueDate,
        input.reminderStatus,
        reminderSentAt,
        input.notes?.trim() || null,
        nowIso
      ]
    );

    const rows = await driver.query<{
      due_event_key: string;
      customer_id: string | null;
      site_id: string;
      service_cycle: NextDueCycleType;
      last_service_date: string;
      next_due_date: string;
      reminder_status: 'PENDING' | 'REMINDER_SENT';
      reminder_sent_at: string | null;
      notes: string | null;
      updated_at: string;
    }>('SELECT * FROM next_due_reminder_states WHERE due_event_key = ?;', [dueEventKey]);

    const r = rows[0];
    return {
      dueEventKey: r.due_event_key,
      customerId: r.customer_id,
      siteId: r.site_id,
      serviceCycle: r.service_cycle,
      lastServiceDate: r.last_service_date,
      nextDueDate: r.next_due_date,
      reminderStatus: r.reminder_status,
      reminderSentAt: r.reminder_sent_at ? new Date(r.reminder_sent_at) : null,
      notes: r.notes || undefined,
      updatedAt: new Date(r.updated_at)
    };
  }

  async listNextDueReminderStates(): Promise<NextDueReminderStateRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<{
      due_event_key: string;
      customer_id: string | null;
      site_id: string;
      service_cycle: NextDueCycleType;
      last_service_date: string;
      next_due_date: string;
      reminder_status: 'PENDING' | 'REMINDER_SENT';
      reminder_sent_at: string | null;
      notes: string | null;
      updated_at: string;
    }>('SELECT * FROM next_due_reminder_states ORDER BY next_due_date ASC;');

    return rows.map((r) => ({
      dueEventKey: r.due_event_key,
      customerId: r.customer_id,
      siteId: r.site_id,
      serviceCycle: r.service_cycle,
      lastServiceDate: r.last_service_date,
      nextDueDate: r.next_due_date,
      reminderStatus: r.reminder_status,
      reminderSentAt: r.reminder_sent_at ? new Date(r.reminder_sent_at) : null,
      notes: r.notes || undefined,
      updatedAt: new Date(r.updated_at)
    }));
  }
}
