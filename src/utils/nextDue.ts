import type {
  CustomerPrefix,
  CustomerRecord,
  NextDueCycleType,
  NextDueReminderStateRecord,
  NextDueStatus,
  SiteRecord
} from '../types/database';
import { formatCustomerDisplayName, normalizeCustomerPrefix } from './customerPrefix';
import { formatIsoMonthShortLabel, formatIsoMonthToDisplayMMYYYY, getKolkataDateString } from './kolkataDate';
import { formatIsoDate, getDaysInMonth, parseIsoDateParts } from './reminders';

export const NEXT_DUE_SOON_WINDOW_DAYS = 15;

export interface NextDueEntry {
  dueEventKey: string;
  customerKey: string;
  customerId?: string;
  customerPrefix: CustomerPrefix;
  customerName: string;
  customerDisplayName: string;
  contactNumber: string;
  siteId: string;
  stableSiteId: string;
  siteNumber: number;
  siteYear: number;
  siteAddress: string;
  lastCompletedServiceDate: string;
  serviceCycle: NextDueCycleType;
  serviceCycleLabel: string;
  nextDueDate: string;
  dueMonthKey: string;
  dueMonthLabel: string;
  daysUntilDue: number;
  dueStage: Exclude<NextDueStatus, 'REMINDER_SENT'>;
  isOverdue: boolean;
  isReminderSent: boolean;
  status: NextDueStatus;
  statusLabel: string;
  reminderSentAt?: string | null;
  site: SiteRecord;
  customerServiceHistory: SiteRecord[];
}

export interface NextDueMonthGroup {
  monthKey: string;
  monthLabel: string;
  entries: NextDueEntry[];
  overdueCount: number;
  upcomingCount: number;
}

export interface NextDueTrackingSummary {
  referenceDateIso: string;
  entries: NextDueEntry[];
  monthGroups: NextDueMonthGroup[];
  totalCount: number;
  totalUpcomingCount: number;
  overdueCount: number;
  dueSoonCount: number;
  dueTodayCount: number;
  upcomingOnlyCount: number;
  reminderSentCount: number;
  sixMonthCount: number;
  oneYearCount: number;
}

const NON_COMPLETED_REASON_REGEX = /\b(cancel|cancelled|canceled|incomplete|aborted|void)\b/i;

/**
 * Adds `monthsToAdd` calendar months to `YYYY-MM-DD`, clamping month-end days
 * (including leap years such as 29 Feb -> 28 Feb on non-leap years or 31 Aug -> 29 Feb on leap years).
 */
export function addCalendarMonthsToIsoDate(isoDate: string, monthsToAdd: number): string {
  const parsed = parseIsoDateParts(isoDate);
  if (!parsed) {
    throw new Error(`Invalid YYYY-MM-DD date string for next due calculation: "${isoDate}"`);
  }
  const zeroBased = parsed.year * 12 + (parsed.month - 1) + Math.trunc(monthsToAdd);
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  const targetDay = Math.min(parsed.day, maxDay);
  return formatIsoDate(targetYear, targetMonth, targetDay);
}

/**
 * Calculates calendar-aware 6-month (`+6 months`) and 1-year (`+12 months`) next due date.
 */
export function calculateNextDueDateForCycle(
  lastCompletedServiceDate: string,
  cycle: NextDueCycleType
): string {
  const months = cycle === '6_MONTH' ? 6 : 12;
  return addCalendarMonthsToIsoDate(lastCompletedServiceDate, months);
}

/**
 * Computes signed day delta `(targetIso - referenceIso)` in UTC calendar days (`< 0` = past due).
 */
export function diffIsoCalendarDays(referenceIso: string, targetIso: string): number {
  const ref = parseIsoDateParts(referenceIso);
  const tgt = parseIsoDateParts(targetIso);
  if (!ref || !tgt) return 0;
  const refUtc = Date.UTC(ref.year, ref.month - 1, ref.day);
  const tgtUtc = Date.UTC(tgt.year, tgt.month - 1, tgt.day);
  return Math.round((tgtUtc - refUtc) / 86_400_000);
}

export function buildNextDueEventKey(
  customerKey: string,
  cycle: NextDueCycleType,
  lastCompletedServiceDate: string
): string {
  const cleanCustomer = customerKey.replace(/[^A-Za-z0-9_.-]/g, '_');
  return `nd_${cleanCustomer}_${cycle}_${lastCompletedServiceDate}`;
}

export function getServiceCycleLabel(cycle: NextDueCycleType): string {
  return cycle === '6_MONTH' ? 'Six-Month Service' : 'One-Year Service';
}

export function getNextDueStatusLabel(status: NextDueStatus): string {
  switch (status) {
    case 'REMINDER_SENT':
      return 'Reminder Sent';
    case 'OVERDUE':
      return 'Overdue';
    case 'DUE_TODAY':
      return 'Due Today';
    case 'DUE_SOON':
      return 'Due Soon';
    default:
      return 'Upcoming';
  }
}

/**
 * Authoritative completed-service eligibility rule:
 * - Excludes soft-deleted, superseded, non-latest, cancelled/incomplete, future-dated, or zero-tank entries.
 * - Excludes records linked to a soft-deleted customer master record.
 */
export function isCompletedValidServiceRecord(
  site: SiteRecord,
  referenceDateIso: string,
  customerMap?: ReadonlyMap<string, CustomerRecord>
): boolean {
  if (!site || site.isDeleted) return false;
  if (!site.isLatestValidVersion || site.status !== 'ACTIVE') return false;

  const workDate = String(site.workDate || '').trim();
  if (!parseIsoDateParts(workDate)) return false;
  if (parseIsoDateParts(referenceDateIso) && workDate > referenceDateIso) {
    // Future-dated scheduled entries are not completed services yet.
    return false;
  }

  const tankCount = Math.max(
    Number(site.totalTanks) || 0,
    Array.isArray(site.tanks) ? site.tanks.length : 0
  );
  if (tankCount < 1 || (Number(site.billValuePaise) || 0) <= 0) {
    return false;
  }

  if (site.correctionReason && NON_COMPLETED_REASON_REGEX.test(site.correctionReason)) {
    return false;
  }

  if (site.customerId && customerMap?.get(site.customerId)?.isDeleted) {
    return false;
  }

  return true;
}

function getRecordTimestampMs(val: SiteRecord['updatedAt'] | undefined): number {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().getTime();
  }
  return 0;
}

function compareCompletedSitesNewestFirst(a: SiteRecord, b: SiteRecord): number {
  if (a.workDate !== b.workDate) {
    return b.workDate.localeCompare(a.workDate);
  }
  const seqA = Number(a.siteNumber ?? a.sequenceNumber ?? 0);
  const seqB = Number(b.siteNumber ?? b.sequenceNumber ?? 0);
  if (seqA !== seqB) return seqB - seqA;
  const verA = Number(a.version || 0);
  const verB = Number(b.version || 0);
  if (verA !== verB) return verB - verA;
  return getRecordTimestampMs(b.updatedAt) - getRecordTimestampMs(a.updatedAt);
}

function resolveAuthoritativeCustomerKey(site: SiteRecord): string {
  const cid = String(site.customerId || '').trim();
  if (cid) return cid;
  const normPhone = String(site.contactNumber || '').replace(/\D+/g, '');
  const normName = String(site.customerName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (normPhone && normName) {
    return `legacy:${normPhone}:${normName}`;
  }
  return `site:${site.originalRecordId || site.id}`;
}

export function groupNextDueEntriesByMonth(entries: NextDueEntry[]): NextDueMonthGroup[] {
  const map = new Map<string, NextDueMonthGroup>();
  for (const entry of entries) {
    const existing = map.get(entry.dueMonthKey);
    if (existing) {
      existing.entries.push(entry);
      if (entry.isOverdue) {
        existing.overdueCount += 1;
      } else {
        existing.upcomingCount += 1;
      }
    } else {
      map.set(entry.dueMonthKey, {
        monthKey: entry.dueMonthKey,
        monthLabel: entry.dueMonthLabel,
        entries: [entry],
        overdueCount: entry.isOverdue ? 1 : 0,
        upcomingCount: entry.isOverdue ? 0 : 1
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
}

export function buildNextDueTrackingData(params: {
  sites: SiteRecord[];
  customers?: CustomerRecord[];
  reminderStates?: Record<string, Partial<NextDueReminderStateRecord>>;
  referenceDateIso?: string;
  dueSoonWindowDays?: number;
}): NextDueTrackingSummary {
  const referenceDateIso = params.referenceDateIso || getKolkataDateString();
  const dueSoonWindowDays = params.dueSoonWindowDays ?? NEXT_DUE_SOON_WINDOW_DAYS;
  const reminderStates = params.reminderStates || {};

  const customerMap = new Map<string, CustomerRecord>();
  for (const c of params.customers || []) {
    if (c && c.customerId) {
      customerMap.set(c.customerId, c);
    }
  }

  // Step 1: Collapse site version chains first so superseded v1 never masquerades alongside v2
  const latestBySiteId = new Map<string, SiteRecord>();
  for (const site of params.sites) {
    if (!site) continue;
    const stableSiteId = site.originalRecordId || site.id;
    const prev = latestBySiteId.get(stableSiteId);
    if (!prev) {
      latestBySiteId.set(stableSiteId, site);
      continue;
    }
    if (site.isLatestValidVersion && !prev.isLatestValidVersion) {
      latestBySiteId.set(stableSiteId, site);
    } else if (site.isLatestValidVersion === prev.isLatestValidVersion && (site.version || 0) >= (prev.version || 0)) {
      latestBySiteId.set(stableSiteId, site);
    }
  }

  // Step 2: Filter exclusively to valid completed services and group by customer
  const completedSitesByCustomer = new Map<string, SiteRecord[]>();
  for (const site of latestBySiteId.values()) {
    if (!isCompletedValidServiceRecord(site, referenceDateIso, customerMap)) {
      continue;
    }
    const customerKey = resolveAuthoritativeCustomerKey(site);
    const list = completedSitesByCustomer.get(customerKey) || [];
    list.push(site);
    completedSitesByCustomer.set(customerKey, list);
  }

  // Step 3: For each eligible customer, anchor on the latest completed service and emit ONLY its explicitly selected cycle
  const entries: NextDueEntry[] = [];
  const seenEventKeys = new Set<string>();

  for (const [customerKey, custSites] of completedSitesByCustomer.entries()) {
    const sortedHistory = [...custSites].sort(compareCompletedSitesNewestFirst);
    const latestSite = sortedHistory[0];
    const selectedCycle = latestSite.nextDueCycle;
    if (selectedCycle !== '6_MONTH' && selectedCycle !== '1_YEAR') {
      // Safe backward-compatibility rule: legacy unassigned records do not generate Next Due entries automatically.
      continue;
    }
    const cycles: readonly NextDueCycleType[] = [selectedCycle];
    const masterCustomer = latestSite.customerId ? customerMap.get(latestSite.customerId) : undefined;

    const customerPrefix = normalizeCustomerPrefix(
      masterCustomer ? masterCustomer.customerPrefix : latestSite.customerPrefix
    );
    const customerName = masterCustomer?.customerName || latestSite.customerName;
    const contactNumber = masterCustomer?.contactNumber || latestSite.contactNumber;
    const siteAddress = latestSite.location || masterCustomer?.primaryLocation || '';
    const customerDisplayName = formatCustomerDisplayName(customerName, customerPrefix);
    const lastCompletedServiceDate = latestSite.workDate;
    const siteNumber = Number(latestSite.siteNumber ?? latestSite.sequenceNumber ?? 1);
    const siteYear =
      latestSite.calendarYear ||
      latestSite.year ||
      parseIsoDateParts(lastCompletedServiceDate)?.year ||
      Number(referenceDateIso.slice(0, 4));

    for (const serviceCycle of cycles) {
      const dueEventKey = buildNextDueEventKey(customerKey, serviceCycle, lastCompletedServiceDate);
      if (seenEventKeys.has(dueEventKey)) continue;
      seenEventKeys.add(dueEventKey);

      const nextDueDate = calculateNextDueDateForCycle(lastCompletedServiceDate, serviceCycle);
      const dueMonthKey = nextDueDate.slice(0, 7);
      const dueMonthLabel = `${formatIsoMonthShortLabel(dueMonthKey)} (${formatIsoMonthToDisplayMMYYYY(dueMonthKey)})`;
      const daysUntilDue = diffIsoCalendarDays(referenceDateIso, nextDueDate);

      let dueStage: Exclude<NextDueStatus, 'REMINDER_SENT'> = 'UPCOMING';
      if (daysUntilDue < 0) {
        dueStage = 'OVERDUE';
      } else if (daysUntilDue === 0) {
        dueStage = 'DUE_TODAY';
      } else if (daysUntilDue <= dueSoonWindowDays) {
        dueStage = 'DUE_SOON';
      }

      const persisted = reminderStates[dueEventKey];
      const isReminderSent = persisted?.reminderStatus === 'REMINDER_SENT';
      const status: NextDueStatus = isReminderSent ? 'REMINDER_SENT' : dueStage;
      const isOverdue = dueStage === 'OVERDUE';

      const reminderSentAt =
        persisted?.reminderSentAt instanceof Date
          ? persisted.reminderSentAt.toISOString()
          : typeof persisted?.reminderSentAt === 'string'
            ? persisted.reminderSentAt
            : null;

      entries.push({
        dueEventKey,
        customerKey,
        customerId: latestSite.customerId,
        customerPrefix,
        customerName,
        customerDisplayName,
        contactNumber,
        siteId: latestSite.id,
        stableSiteId: latestSite.originalRecordId || latestSite.id,
        siteNumber,
        siteYear,
        siteAddress,
        lastCompletedServiceDate,
        serviceCycle,
        serviceCycleLabel: getServiceCycleLabel(serviceCycle),
        nextDueDate,
        dueMonthKey,
        dueMonthLabel,
        daysUntilDue,
        dueStage,
        isOverdue,
        isReminderSent,
        status,
        statusLabel: getNextDueStatusLabel(status),
        reminderSentAt,
        site: latestSite,
        customerServiceHistory: sortedHistory
      });
    }
  }

  entries.sort((a, b) => {
    if (a.nextDueDate !== b.nextDueDate) {
      return a.nextDueDate.localeCompare(b.nextDueDate);
    }
    if (a.serviceCycle !== b.serviceCycle) {
      return a.serviceCycle === '6_MONTH' ? -1 : 1;
    }
    return a.customerDisplayName.localeCompare(b.customerDisplayName);
  });

  const monthGroups = groupNextDueEntriesByMonth(entries);

  let totalUpcomingCount = 0;
  let overdueCount = 0;
  let dueSoonCount = 0;
  let dueTodayCount = 0;
  let upcomingOnlyCount = 0;
  let reminderSentCount = 0;
  let sixMonthCount = 0;
  let oneYearCount = 0;

  for (const e of entries) {
    if (e.isOverdue) {
      overdueCount += 1;
    } else {
      totalUpcomingCount += 1;
    }
    if (e.status === 'REMINDER_SENT') {
      reminderSentCount += 1;
    } else if (e.status === 'DUE_TODAY') {
      dueTodayCount += 1;
    } else if (e.status === 'DUE_SOON') {
      dueSoonCount += 1;
    } else if (e.status === 'UPCOMING') {
      upcomingOnlyCount += 1;
    }
    if (e.serviceCycle === '6_MONTH') {
      sixMonthCount += 1;
    } else {
      oneYearCount += 1;
    }
  }

  return {
    referenceDateIso,
    entries,
    monthGroups,
    totalCount: entries.length,
    totalUpcomingCount,
    overdueCount,
    dueSoonCount,
    dueTodayCount,
    upcomingOnlyCount,
    reminderSentCount,
    sixMonthCount,
    oneYearCount
  };
}
