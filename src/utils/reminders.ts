import {
  SiteRecord,
  ServiceReminderItem,
  ServiceReminderStateRecord
} from '../types/database';

export interface ParsedDateParts {
  year: number;
  month: number;
  day: number;
}

export interface AnnualReminderDueInfo {
  anniversaryYear: number;
  anniversaryMonth: number;
  anniversaryNumber: number;
  originalServiceDate: string;
  dueDate: string;
  displayPeriodStart: string;
  displayPeriodEnd: string;
}

const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year: number, month1To12: number): number {
  switch (month1To12) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseIsoDateParts(dateStr?: string | null): ParsedDateParts | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) return null;
  const maxDay = getDaysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;

  return { year, month, day };
}

export function formatIsoDate(year: number, month1To12: number, day: number): string {
  const mm = String(month1To12).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function formatDisplayDate(isoDate: string): string {
  const parsed = parseIsoDateParts(isoDate);
  if (!parsed) return isoDate;
  const monthLabel = MONTH_NAMES_SHORT[parsed.month - 1] || '';
  return `${String(parsed.day).padStart(2, '0')} ${monthLabel} ${parsed.year}`;
}

export function buildStableReminderId(stableSiteId: string, anniversaryYear: number): string {
  const sanitizedSiteId = stableSiteId.replace(/[^A-Za-z0-9_.-]/g, '_');
  return `rem_${sanitizedSiteId}_${anniversaryYear}`;
}

export function resolveOriginalServiceDate(
  site: SiteRecord,
  originalDateLookup?: Record<string, string>
): string {
  if (site.originalServiceDate && parseIsoDateParts(site.originalServiceDate)) {
    return site.originalServiceDate;
  }
  const stableSiteId = site.originalRecordId || site.id;
  if (originalDateLookup && originalDateLookup[stableSiteId]) {
    const mapped = originalDateLookup[stableSiteId];
    if (parseIsoDateParts(mapped)) {
      return mapped;
    }
  }
  return site.workDate;
}

export function computeAnnualReminderDueInfo(
  originalServiceDate: string,
  referenceDate: Date = new Date()
): AnnualReminderDueInfo | null {
  const orig = parseIsoDateParts(originalServiceDate);
  if (!orig) return null;

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth() + 1;

  const anniversaryNumber = refYear - orig.year;
  if (anniversaryNumber < 1) {
    return null;
  }

  if (refMonth !== orig.month) {
    return null;
  }

  const daysInTargetMonth = getDaysInMonth(refYear, orig.month);
  const dueDay = Math.min(orig.day, daysInTargetMonth);

  return {
    anniversaryYear: refYear,
    anniversaryMonth: orig.month,
    anniversaryNumber,
    originalServiceDate: formatIsoDate(orig.year, orig.month, orig.day),
    dueDate: formatIsoDate(refYear, orig.month, dueDay),
    displayPeriodStart: formatIsoDate(refYear, orig.month, 1),
    displayPeriodEnd: formatIsoDate(refYear, orig.month, daysInTargetMonth)
  };
}

export function buildActiveServiceReminders(
  sites: SiteRecord[],
  stateMap: Record<string, Partial<ServiceReminderStateRecord>>,
  referenceDate: Date = new Date(),
  originalDateLookup?: Record<string, string>
): ServiceReminderItem[] {
  const seenReminderIds = new Set<string>();
  const items: ServiceReminderItem[] = [];

  for (const site of sites) {
    if (!site.isLatestValidVersion || site.isDeleted) {
      continue;
    }

    const stableSiteId = site.originalRecordId || site.id;
    const originalServiceDate = resolveOriginalServiceDate(site, originalDateLookup);
    const dueInfo = computeAnnualReminderDueInfo(originalServiceDate, referenceDate);

    if (!dueInfo) {
      continue;
    }

    const reminderId = buildStableReminderId(stableSiteId, dueInfo.anniversaryYear);
    if (seenReminderIds.has(reminderId)) {
      continue;
    }
    seenReminderIds.add(reminderId);

    const persisted = stateMap[reminderId];
    const isRead = Boolean(persisted?.isRead);
    const popupDismissed = Boolean(persisted?.popupDismissed);

    items.push({
      reminderId,
      stableSiteId,
      siteId: site.id,
      siteYear: site.calendarYear || site.year || parseIsoDateParts(site.workDate)?.year || dueInfo.anniversaryYear,
      customerName: site.customerName,
      location: site.location,
      contactNumber: site.contactNumber || '',
      originalServiceDate: dueInfo.originalServiceDate,
      dueDate: dueInfo.dueDate,
      anniversaryYear: dueInfo.anniversaryYear,
      anniversaryMonth: dueInfo.anniversaryMonth,
      anniversaryNumber: dueInfo.anniversaryNumber,
      displayPeriodStart: dueInfo.displayPeriodStart,
      displayPeriodEnd: dueInfo.displayPeriodEnd,
      isRead,
      popupDismissed,
      site
    });
  }

  items.sort((a, b) => {
    if (a.isRead !== b.isRead) {
      return a.isRead ? 1 : -1;
    }
    if (a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    return a.customerName.localeCompare(b.customerName);
  });

  return items;
}
