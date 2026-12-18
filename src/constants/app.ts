
import { TankType, PaymentMode, ExpenseCategory } from '../types/database';

export const TANK_TYPES: readonly TankType[] = ['OHT', 'UG', 'Sintex'] as const;

export const TANK_TYPE_LABELS: Record<TankType, string> = {
  OHT: 'Overhead Tank (OHT)',
  UG: 'Underground Sump (UG)',
  Sintex: 'Sintex Tank',
};

export const PAYMENT_MODES: readonly PaymentMode[] = ['GPay', 'Cash', 'Transfer'] as const;

export const COLLECTION_PAYMENT_MODES: readonly PaymentMode[] = ['Cash', 'Online'] as const;

export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  GPay: 'GPay',
  Cash: 'Cash',
  Transfer: 'Transfer',
  Online: 'Online',
};

export function isValidPaymentMode(mode: unknown): mode is PaymentMode {
  return mode === 'GPay' || mode === 'Cash' || mode === 'Transfer';
}

export function isValidCollectionPaymentMode(mode: unknown): mode is PaymentMode {
  return mode === 'Cash' || mode === 'Online' || mode === 'GPay' || mode === 'Transfer';
}

export function getPaymentModeBadgeClass(mode: string): string {
  switch (mode) {
    case 'Cash':
      return 'bg-emerald-50 text-emerald-700';
    case 'GPay':
    case 'Online':
      return 'bg-sky-50 text-sky-700';
    case 'Transfer':
      return 'bg-indigo-50 text-indigo-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'DIESEL',
  'PETROL',
  'SALARY',
  'DAILY_LABOUR',
  'MAINTENANCE_AND_SPARES',
] as const;

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  DIESEL: 'Diesel (Vehicle / Generator)',
  PETROL: 'Petrol (Two-Wheeler / Machine)',
  SALARY: 'Staff Monthly Salary',
  DAILY_LABOUR: 'Daily Labour & Bata',
  MAINTENANCE_AND_SPARES: 'Machine Spares & Maintenance',
};

export const RECYCLE_BIN_RETENTION_DAYS = 30;
