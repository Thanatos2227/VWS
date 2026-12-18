
import { AttendanceStatus, CustomerPrefix, ExtraChargeSpec, NextDueCycleType, PaymentMode, StaffType, TankMeasurementMode, TankType } from '../../types/database';
import { normalizeCustomerPrefix } from '../../utils/customerPrefix';
import { calculateSiteBillingTotals } from '../../utils/invoiceMath';
import { toPaise } from '../../utils/money';
import { calculateTankCapacityLitres } from '../../utils/tank';

export interface CommitSiteJobPayload {
  idempotencyKey: string;
  clientDeviceId: string;
  workDate: string;
  customerId?: string;
  customerPrefix?: CustomerPrefix;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation?: string;
  billNumber?: string;
  paymentMode: PaymentMode;
  billValuePaise: number;
  discountPaise: number;
  extraCharges?: ExtraChargeSpec[];
  extraChargesPaise?: number;
  finalValuePaise: number;
  initialPaidPaise?: number | null;
  nextDueCycle?: NextDueCycleType | null;
  tanks: Array<{
    tankType: TankType;
    measurementMode?: TankMeasurementMode | null;
    length: number;
    breadth: number;
    height: number;
    capacityLitres: number;
    qty?: number;
    ratePaise?: number;
    amountPaise?: number;
  }>;
}

export interface CommitSiteCorrectionPayload extends CommitSiteJobPayload {
  previousRecordId: string;
  expectedPreviousVersion: number;
  correctionReason?: string;
}

export interface CommitDailyAccountsPayload {
  idempotencyKey: string;
  clientDeviceId: string;
  entryDate: string;
  official: {
    refreshmentPaise: number;
    transportPaise: number;
    sparesHOPaise: number;
    customEntries?: Array<{
      id: string;
      categoryName: string;
      amountPaise: number;
    }>;
    staffAttendanceCount: number;
    staffAttendanceExpensePaise: number;
    attendanceEntries?: Array<{
      attendanceId?: string;
      staffId?: string;
      staffName: string;
      staffType: StaffType;
      status: AttendanceStatus;
    }>;
    staffSalaryPaise: number;
    salaryEntries?: Array<{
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
    customEntries?: Array<{
      id: string;
      categoryName: string;
      amountPaise: number;
    }>;
    notes?: string;
  };
  auditReason?: string;
}

export interface SiteFormInput {
  idempotencyKey?: string;
  workDate: string;
  customerId?: string;
  customerPrefix?: CustomerPrefix;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation?: string;
  billNumber?: string;
  paymentMode: PaymentMode;
  billValue: number;
  discount: number;
  extraCharges?: ExtraChargeSpec[];
  initialPaidPaise?: number | null;
  nextDueCycle?: NextDueCycleType | null;
  tanks: Array<{
    tankType: TankType;
    measurementMode?: TankMeasurementMode | null;
    length: number;
    breadth: number;
    height: number;
    capacityLitres?: number;
    qty?: number;
    ratePaise?: number;
  }>;
  correctionReason?: string;
}

export interface CustomExpenseFormEntryInput {
  id?: string;
  categoryName: string;
  amount: number;
}

export interface OfficialExpenseFormInput {
  refreshment?: number;
  transport?: number;
  sparesHO?: number;
  customEntries?: CustomExpenseFormEntryInput[];
  staffAttendanceCount: number;
  staffAttendanceExpense: number;
  attendanceEntries?: Array<{
    attendanceId?: string;
    staffId?: string;
    staffName: string;
    staffType: StaffType;
    status: AttendanceStatus;
  }>;
  staffSalary: number;
  salaryEntries?: Array<{
    id: string;
    staffName: string;
    amountPaise: number;
    notes?: string;
  }>;
  notes?: string;
}

export interface PersonalExpenseFormInput {
  transport?: number;
  refreshment?: number;
  groceriesVegMilk?: number;
  lunchDinner?: number;
  other?: number;
  customEntries?: CustomExpenseFormEntryInput[];
  notes?: string;
}

export function adaptSiteFormToJobPayload(
  data: SiteFormInput,
  idempotencyKey: string,
  clientDeviceId: string
): CommitSiteJobPayload {
  const billValuePaise = toPaise(data.billValue);
  const discountPaise = toPaise(data.discount || 0);
  const totals = calculateSiteBillingTotals({
    billValuePaise,
    discountPaise,
    extraCharges: data.extraCharges
  });

  return {
    idempotencyKey,
    clientDeviceId,
    workDate: data.workDate,
    customerId: data.customerId?.trim() || undefined,
    customerPrefix: normalizeCustomerPrefix(data.customerPrefix),
    customerName: data.customerName.trim(),
    location: data.location.trim(),
    contactNumber: data.contactNumber.trim(),
    googleLocation: data.googleLocation?.trim() || undefined,
    billNumber: (data.billNumber || '').trim(),
    paymentMode: data.paymentMode,
    billValuePaise: totals.billValuePaise,
    discountPaise: totals.discountPaise,
    extraCharges: totals.extraCharges,
    extraChargesPaise: totals.extraChargesPaise,
    finalValuePaise: totals.finalValuePaise,
    ...(typeof data.initialPaidPaise === 'number' ? { initialPaidPaise: data.initialPaidPaise } : {}),
    ...(data.nextDueCycle ? { nextDueCycle: data.nextDueCycle } : {}),
    tanks: data.tanks.map((t) => ({
      tankType: t.tankType,
      ...(t.measurementMode ? { measurementMode: t.measurementMode } : {}),
      length: t.length,
      breadth: t.breadth,
      height: t.height,
      capacityLitres:
        t.length > 0 && t.breadth > 0 && t.height > 0
          ? calculateTankCapacityLitres({ length: t.length, breadth: t.breadth, height: t.height })
          : Math.max(0, Math.round(Number(t.capacityLitres) || 0))
    }))
  };
}

export function adaptSiteFormToCorrectionPayload(
  previousRecordId: string,
  expectedPreviousVersion: number,
  data: SiteFormInput,
  idempotencyKey: string,
  clientDeviceId: string
): CommitSiteCorrectionPayload {
  const jobPayload = adaptSiteFormToJobPayload(data, idempotencyKey, clientDeviceId);

  return {
    ...jobPayload,
    previousRecordId,
    expectedPreviousVersion,
    correctionReason: data.correctionReason?.trim() || undefined
  };
}

export function adaptAccountsFormToPayload(
  entryDate: string,
  official: OfficialExpenseFormInput,
  personal: PersonalExpenseFormInput,
  idempotencyKey: string,
  clientDeviceId: string,
  auditReason?: string
): CommitDailyAccountsPayload {
  const mappedOffCustom = Array.isArray(official.customEntries)
    ? official.customEntries.map((entry, idx) => ({
        id: String(entry.id || `off_custom_${idx + 1}`),
        categoryName: String(entry.categoryName || '').trim(),
        amountPaise: toPaise(entry.amount)
      }))
    : undefined;
  const mappedPersCustom = Array.isArray(personal.customEntries)
    ? personal.customEntries.map((entry, idx) => ({
        id: String(entry.id || `pers_custom_${idx + 1}`),
        categoryName: String(entry.categoryName || '').trim(),
        amountPaise: toPaise(entry.amount)
      }))
    : undefined;

  return {
    idempotencyKey,
    clientDeviceId,
    entryDate,
    official: {
      refreshmentPaise: mappedOffCustom ? 0 : toPaise(official.refreshment ?? 0),
      transportPaise: mappedOffCustom ? 0 : toPaise(official.transport ?? 0),
      sparesHOPaise: mappedOffCustom ? 0 : toPaise(official.sparesHO ?? 0),
      ...(mappedOffCustom !== undefined ? { customEntries: mappedOffCustom } : {}),
      staffAttendanceCount: Math.max(0, Math.floor(official.staffAttendanceCount || 0)),
      staffAttendanceExpensePaise: toPaise(official.staffAttendanceExpense),
      ...(official.attendanceEntries !== undefined
        ? { attendanceEntries: official.attendanceEntries }
        : {}),
      staffSalaryPaise: toPaise(official.staffSalary),
      salaryEntries: official.salaryEntries,
      notes: official.notes?.trim() || undefined
    },
    personal: {
      transportPaise: mappedPersCustom ? 0 : toPaise(personal.transport ?? 0),
      refreshmentPaise: mappedPersCustom ? 0 : toPaise(personal.refreshment ?? 0),
      groceriesVegMilkPaise: mappedPersCustom ? 0 : toPaise(personal.groceriesVegMilk ?? 0),
      lunchDinnerPaise: mappedPersCustom ? 0 : toPaise(personal.lunchDinner ?? 0),
      otherPaise: mappedPersCustom ? 0 : toPaise(personal.other ?? 0),
      ...(mappedPersCustom !== undefined ? { customEntries: mappedPersCustom } : {}),
      notes: personal.notes?.trim() || undefined
    },
    auditReason: auditReason?.trim() || undefined
  };
}

