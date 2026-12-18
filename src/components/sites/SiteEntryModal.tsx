
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { isValidPaymentMode, PAYMENT_MODES } from '../../constants/app';
import {
  BusinessBrandingConfig,
  CustomerPrefix,
  InvoiceRecord,
  NextDueCycleType,
  PaymentMode,
  PredefinedTankType,
  SiteRecord,
  TankMeasurementMode
} from '../../types/database';
import { SiteFormData } from '../../services/siteService';
import { buildInvoicePreviewFromSite } from '../../services/invoiceService';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import { InvoicePreviewModal } from '../billing/InvoicePreviewModal';
import { RecentCallPickerModal } from '../common/RecentCallPickerModal';
import {
  generateOperationIdempotencyKey
} from '../../utils/idempotency';
import {
  CustomerDirectoryEntry,
  findPotentialCustomerMatches
} from '../../services/customerService';
import {
  CUSTOMER_PREFIX_OPTIONS,
  formatCustomerDisplayName,
  normalizeCustomerPrefix,
  splitCustomerNameAndPrefix,
  stripLeadingCustomerPrefix
} from '../../utils/customerPrefix';
import {
  calculateTankCapacityLitres,
  PREDEFINED_TANK_TYPES,
  resolveTankMeasurementMode
} from '../../utils/tank';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../utils/kolkataDate';
import { calculateNextDueDateForCycle } from '../../utils/nextDue';
import {
  calculateSiteBillingTotals,
  computeTankRowAmountPaise,
  computeTanksGrossTotalPaise
} from '../../utils/invoiceMath';
import { toPaise, toRupees, checkFinancialWarningCeilings, formatIndianRupees } from '../../utils/money';
import {
  X,
  Plus,
  Trash2,
  MapPin,
  Navigation,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Droplets,
  Search,
  UserCheck,
  Eye,
  Cylinder,
  CalendarClock,
  Save
} from 'lucide-react';

export interface SiteEntrySubmitOptions {
  fromPreview?: boolean;
  initialPaidPaise?: number;
  closeAfterSave?: boolean;
}

interface SiteEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (formData: SiteFormData, options?: SiteEntrySubmitOptions) => Promise<void | { invoice?: InvoiceRecord }>;
  onSaveSuccess?: (message: string) => void;
  existingRecord?: SiteRecord | null;
  existingInvoice?: InvoiceRecord | null;
  customerDirectory?: CustomerDirectoryEntry[];
  branding?: BusinessBrandingConfig;
}

function sanitizeIntegerText(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

export const SiteEntryModal: React.FC<SiteEntryModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  onSaveSuccess,
  existingRecord,
  existingInvoice = null,
  customerDirectory = [],
  branding = DEFAULT_BUSINESS_BRANDING
}) => {
  const isCorrection = Boolean(existingRecord);
  const [viewingSavedInvoice, setViewingSavedInvoice] = useState(false);

  const [workDate, setWorkDate] = useState<string>(() => getKolkataDateString());
  const [linkedCustomerId, setLinkedCustomerId] = useState<string>('');
  const [linkedCustomerPhoneDigits, setLinkedCustomerPhoneDigits] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [duplicateIgnored, setDuplicateIgnored] = useState<boolean>(false);
  const [customerPrefix, setCustomerPrefix] = useState<CustomerPrefix>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [location, setLocation] = useState<string>('');
  const [contactNumber, setContactNumber] = useState<string>('');
  const [googleLocation, setGoogleLocation] = useState<string>('');
  const [billNumber, setBillNumber] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode | ''>('');
  const [nextDueCycle, setNextDueCycle] = useState<NextDueCycleType | ''>('');
  const [billValue, setBillValue] = useState<number | ''>('');
  const [discount, setDiscount] = useState<number | ''>('');
  const [extraCharges, setExtraCharges] = useState<Array<{ id: string; description: string; amount: string }>>([]);
  const [initialPaymentType, setInitialPaymentType] = useState<'FULL' | 'PARTIAL' | 'ZERO'>('FULL');
  const [initialPaidAmount, setInitialPaidAmount] = useState<number | ''>('');
  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [isCallPickerOpen, setIsCallPickerOpen] = useState<boolean>(false);

  const [tanks, setTanks] = useState<Array<{
    tankType: PredefinedTankType;
    measurementMode: TankMeasurementMode | '';
    qty: number | '';
    rate: string;
    length: number | '';
    breadth: number | '';
    height: number | '';
    capacityLitres: string;
    preservedRatePaise?: number;
    preservedQty?: number;
  }>>([
    { tankType: 'OHT', measurementMode: 'LWB', qty: 1, rate: '', length: '', breadth: '', height: '', capacityLitres: '' }
  ]);

  const [saving, setSaving] = useState<boolean>(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [saveToastMsg, setSaveToastMsg] = useState<string | null>(null);
  const [capturingGps, setCapturingGps] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const pendingIdempotencyKeyRef = useRef<string | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (existingRecord) {
      const existingPrefix = normalizeCustomerPrefix(existingRecord.customerPrefix);
      setWorkDate(existingRecord.workDate);
      setLinkedCustomerId(existingRecord.customerId || '');
      setLinkedCustomerPhoneDigits(existingRecord.contactNumber.replace(/\D/g, ''));
      setCustomerSearch('');
      setDuplicateIgnored(false);
      setCustomerPrefix(existingPrefix);
      setCustomerName(
        existingPrefix
          ? stripLeadingCustomerPrefix(existingRecord.customerName, existingPrefix)
          : existingRecord.customerName
      );
      setLocation(existingRecord.location);
      setContactNumber(existingRecord.contactNumber);
      const gLoc = existingRecord.googleLocation;
      setGoogleLocation(typeof gLoc === 'string' ? gLoc : (gLoc?.mapsUrl || ''));
      setBillNumber(existingRecord.billNumber || '');
      setPaymentMode(isValidPaymentMode(existingRecord.paymentMode) ? existingRecord.paymentMode : '');
      setNextDueCycle(
        existingRecord.nextDueCycle === '6_MONTH' || existingRecord.nextDueCycle === '1_YEAR'
          ? existingRecord.nextDueCycle
          : ''
      );
      setBillValue(toRupees(existingRecord.billValuePaise));
      setDiscount(toRupees(existingRecord.discountPaise));
      setExtraCharges(
        Array.isArray(existingRecord.extraCharges)
          ? existingRecord.extraCharges.map((ec, idx) => ({
              id: ec.id || `ec_${idx + 1}`,
              description: ec.description || '',
              amount: ec.amountPaise > 0 ? String(toRupees(ec.amountPaise)) : ''
            }))
          : []
      );
      if (existingInvoice) {
        if (existingInvoice.paidPaise <= 0) {
          setInitialPaymentType('ZERO');
          setInitialPaidAmount(0);
        } else if (existingInvoice.paidPaise < existingInvoice.totalPaise) {
          setInitialPaymentType('PARTIAL');
          setInitialPaidAmount(toRupees(existingInvoice.paidPaise));
        } else {
          setInitialPaymentType('FULL');
          setInitialPaidAmount(toRupees(existingInvoice.paidPaise));
        }
      } else if (
        typeof existingRecord.initialPaidPaise === 'number' &&
        Number.isFinite(existingRecord.initialPaidPaise)
      ) {
        if (existingRecord.initialPaidPaise <= 0) {
          setInitialPaymentType('ZERO');
          setInitialPaidAmount(0);
        } else if (existingRecord.initialPaidPaise < existingRecord.finalValuePaise) {
          setInitialPaymentType('PARTIAL');
          setInitialPaidAmount(toRupees(existingRecord.initialPaidPaise));
        } else {
          setInitialPaymentType('FULL');
          setInitialPaidAmount(toRupees(existingRecord.initialPaidPaise));
        }
      } else {
        setInitialPaymentType('FULL');
        setInitialPaidAmount('');
      }
      setCorrectionReason('');
      setTanks(
        existingRecord.tanks.map((t) => {
          const restoredType: PredefinedTankType =
            t.tankType === 'UG' ? 'UG' : t.tankType === 'Sintex' ? 'Sintex' : 'OHT';
          const restoredMode = resolveTankMeasurementMode(t) || '';
          const hasDims = Number(t.length) > 0 && Number(t.breadth) > 0 && Number(t.height) > 0;
          const restoredQty = typeof t.qty === 'number' && t.qty >= 1 ? t.qty : 1;
          return {
            tankType: restoredType,
            measurementMode: restoredMode,
            qty: restoredQty,
            rate: typeof t.ratePaise === 'number' && t.ratePaise > 0 ? String(toRupees(t.ratePaise)) : '',
            length: hasDims ? t.length : '',
            breadth: hasDims ? t.breadth : '',
            height: hasDims ? t.height : '',
            capacityLitres: !hasDims && Number(t.capacityLitres) > 0 ? String(t.capacityLitres) : '',
            preservedRatePaise: typeof t.ratePaise === 'number' ? t.ratePaise : undefined,
            preservedQty: typeof t.qty === 'number' && t.qty >= 1 ? t.qty : undefined
          };
        })
      );
    } else {
      setWorkDate(getKolkataDateString());
      setLinkedCustomerId('');
      setLinkedCustomerPhoneDigits('');
      setCustomerSearch('');
      setDuplicateIgnored(false);
      setCustomerPrefix('');
      setCustomerName('');
      setLocation('');
      setContactNumber('');
      setGoogleLocation('');
      setBillNumber('');
      setPaymentMode('');
      setNextDueCycle('');
      setBillValue('');
      setDiscount('');
      setExtraCharges([]);
      setInitialPaymentType('FULL');
      setInitialPaidAmount('');
      setCorrectionReason('');
      setTanks([
        { tankType: 'OHT', measurementMode: 'LWB', qty: 1, rate: '', length: '', breadth: '', height: '', capacityLitres: '' }
      ]);
    }
    setErrorMessage(null);
    setWarningMessage(null);
    setSavedSignature(null);
    setSaveToastMsg(null);
    setPreviewInvoice(null);
    setViewingSavedInvoice(false);
    setIsCallPickerOpen(false);
    pendingIdempotencyKeyRef.current = null;
  }, [existingRecord, isOpen]);

  const searchableCustomerMatches = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q || isCorrection || customerDirectory.length === 0) return [];
    return customerDirectory
      .filter(
        (c) =>
          c.customerName.toLowerCase().includes(q) ||
          formatCustomerDisplayName(c.customerName, c.customerPrefix).toLowerCase().includes(q) ||
          c.primaryLocation.toLowerCase().includes(q) ||
          c.contactNumber.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [customerSearch, isCorrection, customerDirectory]);

  const potentialDuplicateMatches = useMemo(() => {
    if (isCorrection || linkedCustomerId || duplicateIgnored) return [];
    return findPotentialCustomerMatches(customerDirectory, customerName, contactNumber).slice(0, 3);
  }, [isCorrection, linkedCustomerId, duplicateIgnored, customerDirectory, customerName, contactNumber]);

  const handleLinkExistingCustomer = (entry: CustomerDirectoryEntry) => {
    const entryPrefix = normalizeCustomerPrefix(entry.customerPrefix);
    setLinkedCustomerId(entry.customerId);
    setLinkedCustomerPhoneDigits(entry.contactNumber.replace(/\D/g, ''));
    setCustomerPrefix(entryPrefix);
    setCustomerName(
      entryPrefix ? stripLeadingCustomerPrefix(entry.customerName, entryPrefix) : entry.customerName
    );
    setContactNumber(entry.contactNumber);
    if (!location.trim()) {
      setLocation(entry.primaryLocation);
    }
    setCustomerSearch('');
    setDuplicateIgnored(false);
  };

  const handlePickedCallOrContact = (picked: {
    phoneNumber: string;
    displayName: string;
    primaryLocation?: string;
    customerId?: string;
  }) => {
    if (picked.phoneNumber) {
      setContactNumber(picked.phoneNumber);
    }
    if (picked.displayName) {
      const split = splitCustomerNameAndPrefix(picked.displayName);
      if (split.customerPrefix) {
        setCustomerPrefix(split.customerPrefix);
      }
      if (split.customerName) {
        setCustomerName(split.customerName);
      }
    }
    if (picked.primaryLocation && !location.trim()) {
      setLocation(picked.primaryLocation);
    }
    if (!isCorrection) {
      setLinkedCustomerId(picked.customerId || '');
      setLinkedCustomerPhoneDigits((picked.phoneNumber || '').replace(/\D/g, ''));
    }
  };

  if (!isOpen) return null;

  const numericBill = Number(billValue) || 0;
  const numericDiscount = Number(discount) || 0;
  const normalizedExtraChargesSpec = extraCharges
    .map((ec, idx) => ({
      id: ec.id || `extra_${idx + 1}`,
      description: ec.description.trim(),
      amountPaise: ec.amount.trim() ? toPaise(Number(ec.amount) || 0) : 0
    }))
    .filter((ec) => ec.description !== '' || ec.amountPaise > 0);
  const extraChargesTotalPaise = normalizedExtraChargesSpec.reduce((s, c) => s + c.amountPaise, 0);

  const isFormDirty =
    Boolean(
      !existingRecord &&
        (customerPrefix !== '' ||
          customerName.trim() ||
          location.trim() ||
          contactNumber.trim() ||
          billNumber.trim() ||
          billValue !== '' ||
          extraCharges.length > 0 ||
          paymentMode !== '' ||
          nextDueCycle !== '')
    ) ||
    Boolean(
      existingRecord &&
        (customerPrefix !== normalizeCustomerPrefix(existingRecord.customerPrefix) ||
          customerName.trim() !==
            (existingRecord.customerPrefix
              ? stripLeadingCustomerPrefix(existingRecord.customerName, existingRecord.customerPrefix)
              : existingRecord.customerName) ||
          location.trim() !== existingRecord.location ||
          contactNumber.trim() !== existingRecord.contactNumber ||
          billNumber.trim() !== (existingRecord.billNumber || '').trim() ||
          paymentMode !== existingRecord.paymentMode ||
          (nextDueCycle || null) !== (existingRecord.nextDueCycle ?? null) ||
          toPaise(numericBill) !== existingRecord.billValuePaise ||
          toPaise(numericDiscount) !== existingRecord.discountPaise ||
          extraChargesTotalPaise !== (existingRecord.extraChargesPaise || 0) ||
          tanks.length !== existingRecord.tanks.length ||
          tanks.some((t, idx) => {
            const orig = existingRecord.tanks[idx];
            return (
              !orig ||
              t.tankType !== orig.tankType ||
              (Number(t.qty) || 1) !== (orig.qty || 1) ||
              (t.rate.trim() ? toPaise(Number(t.rate) || 0) : undefined) !== orig.ratePaise ||
              (Number(t.length) || 0) !== (orig.length || 0) ||
              (Number(t.breadth) || 0) !== (orig.breadth || 0) ||
              (Number(t.height) || 0) !== (orig.height || 0)
            );
          }))
    );

  const totalTankCount = tanks.reduce(
    (sum, t) => sum + Math.max(1, Math.round(Number(t.qty) || t.preservedQty || 1)),
    0
  );

  const currentFormSignature = JSON.stringify({
    workDate,
    customerPrefix,
    customerName: customerName.trim(),
    location: location.trim(),
    contactNumber: contactNumber.trim(),
    googleLocation: googleLocation.trim(),
    billNumber: billNumber.trim(),
    paymentMode,
    nextDueCycle,
    billValue,
    discount,
    extraCharges,
    initialPaymentType,
    initialPaidAmount,
    correctionReason: correctionReason.trim(),
    tanks
  });
  const isSavedUnchanged = Boolean(savedSignature && savedSignature === currentFormSignature);

  const handleRequestClose = () => {
    if (saving) return;
    if (isFormDirty && !isSavedUnchanged && !confirm('Discard unsaved site entry changes?')) {
      return;
    }
    onClose();
  };
  const billPaise = toPaise(numericBill);
  const discountPaise = toPaise(numericDiscount);
  const computedTotals = calculateSiteBillingTotals({
    billValuePaise: billPaise,
    discountPaise,
    extraCharges: normalizedExtraChargesSpec
  });
  const finalPaise = computedTotals.finalValuePaise;
  const finalRupees = toRupees(finalPaise);

  const resolvedInitialPaidPaise =
    initialPaymentType === 'ZERO'
      ? 0
      : initialPaymentType === 'PARTIAL'
        ? toPaise(Number(initialPaidAmount) || 0)
        : finalPaise;

  const handleAddTank = () => {
    setTanks([
      ...tanks,
      { tankType: 'OHT', measurementMode: 'LWB', qty: 1, rate: '', length: '', breadth: '', height: '', capacityLitres: '' }
    ]);
  };

  const handleRemoveTank = (index: number) => {
    if (tanks.length <= 1) return;
    const nextTanks = tanks.filter((_, i) => i !== index);
    setTanks(nextTanks);
    const recalculated = computeTanksGrossTotalPaise(
      nextTanks.map((row) => ({
        qty: Math.max(1, Math.round(Number(row.qty) || 1)),
        ratePaise: row.rate.trim() ? toPaise(Number(row.rate) || 0) : row.preservedRatePaise
      }))
    );
    if (recalculated.hasRates) {
      setBillValue(toRupees(recalculated.grossPaise));
    }
  };

  const handleTankChange = (
    index: number,
    field: 'tankType' | 'measurementMode' | 'qty' | 'rate' | 'length' | 'breadth' | 'height' | 'capacityLitres',
    val: string | number
  ) => {
    const updated = tanks.map((row, idx) => (idx === index ? { ...row } : row));
    if (field === 'tankType') {
      const nextType = val as PredefinedTankType;
      updated[index].tankType = nextType;
      if (nextType === 'Sintex') {
        updated[index].measurementMode = 'SINTEX';
        updated[index].length = '';
        updated[index].breadth = '';
        updated[index].height = '';
        updated[index].qty = updated[index].qty || 1;
      } else if (updated[index].measurementMode === 'SINTEX' || updated[index].measurementMode === '') {
        updated[index].measurementMode = 'LWB';
      }
    } else if (field === 'measurementMode') {
      const nextMode = val as TankMeasurementMode | '';
      updated[index].measurementMode = updated[index].measurementMode === nextMode ? '' : nextMode;
      if (updated[index].measurementMode === 'SINTEX') {
        updated[index].length = '';
        updated[index].breadth = '';
        updated[index].height = '';
      }
    } else if (field === 'qty') {
      if (val === '') {
        updated[index].qty = '';
      } else {
        const parsedQty = Math.floor(Number(val));
        updated[index].qty = Number.isFinite(parsedQty) ? Math.max(1, Math.min(50, parsedQty)) : 1;
      }
    } else if (field === 'rate') {
      const cleanedRate = String(val).replace(/[^0-9.]/g, '');
      const parts = cleanedRate.split('.');
      updated[index].rate = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleanedRate;
      updated[index].preservedRatePaise = undefined;
    } else if (field === 'capacityLitres') {
      updated[index].capacityLitres = sanitizeIntegerText(String(val));
    } else {
      updated[index][field] = val === '' ? '' : Number(val);
      if (val !== '' && Number(val) > 0) {
        updated[index].measurementMode = 'LWB';
      }
    }
    setTanks(updated);

    if (field === 'rate' || field === 'qty') {
      const grossCheck = computeTanksGrossTotalPaise(
        updated.map((row) => ({
          qty: Math.max(1, Math.round(Number(row.qty) || 1)),
          ratePaise: row.rate.trim() ? toPaise(Number(row.rate) || 0) : row.preservedRatePaise
        }))
      );
      if (grossCheck.hasRates) {
        setBillValue(toRupees(grossCheck.grossPaise));
      }
    }
  };

  const handleCaptureGps = async () => {
    setCapturingGps(true);
    try {
      if (Capacitor.isNativePlatform()) {
        const perms = await Geolocation.checkPermissions();
        if (perms.location !== 'granted') {
          await Geolocation.requestPermissions();
        }
        const position = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 10000
        });
        const { latitude, longitude } = position.coords;
        setGoogleLocation(`https://www.google.com/maps?q=${latitude},${longitude}`);
        setCapturingGps(false);
        return;
      }
      if (!navigator.geolocation) {
        alert('Geolocation is not supported by your browser.');
        setCapturingGps(false);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          setGoogleLocation(`https://www.google.com/maps?q=${latitude},${longitude}`);
          setCapturingGps(false);
        },
        (error) => {
          console.warn('Geolocation capture failed or denied:', error.message);
          setCapturingGps(false);
          alert('Could not capture GPS coordinates. You can paste a Google Maps link manually.');
        },
        { timeout: 10000, enableHighAccuracy: true }
      );
    } catch (err) {
      console.warn('Native geolocation failed:', err);
      setCapturingGps(false);
      alert('Could not capture GPS coordinates. You can paste a Google Maps link manually.');
    }
  };

  const validateAndBuildFormData = (allowCeilingConfirm: boolean): SiteFormData | null => {
    setErrorMessage(null);
    if (!allowCeilingConfirm) {
      setWarningMessage(null);
    }

    if (!workDate) {
      setErrorMessage('Work date is required.');
      return null;
    }
    if (!customerName.trim() || customerName.trim().length < 2) {
      setErrorMessage('Customer name must be at least 2 characters.');
      return null;
    }
    if (!location.trim() || location.trim().length < 2) {
      setErrorMessage('Location must be at least 2 characters.');
      return null;
    }
    if (!contactNumber.trim() || contactNumber.trim().length < 6) {
      setErrorMessage('Please enter a valid contact phone number.');
      return null;
    }
    if (!isValidPaymentMode(paymentMode)) {
      setErrorMessage('Payment mode selection is mandatory (Select GPay, Cash, or Transfer).');
      return null;
    }
    const isSelectedNextDueValid = nextDueCycle === '6_MONTH' || nextDueCycle === '1_YEAR';
    if (!isCorrection && !isSelectedNextDueValid) {
      setErrorMessage('Next Service Due selection is mandatory (Select 6 Months or 1 Year).');
      return null;
    }
    if (isCorrection && existingRecord?.nextDueCycle && !isSelectedNextDueValid) {
      setErrorMessage('Next Service Due selection is mandatory (Select 6 Months or 1 Year).');
      return null;
    }
    if (numericBill <= 0) {
      setErrorMessage('Bill value must be greater than ₹0.');
      return null;
    }
    if (numericDiscount > numericBill) {
      setErrorMessage('Discount cannot exceed the gross bill value.');
      return null;
    }
    for (let i = 0; i < extraCharges.length; i++) {
      const ec = extraCharges[i];
      const rawAmt = ec.amount.trim();
      const numAmt = rawAmt === '' ? 0 : Number(rawAmt);
      if (!Number.isFinite(numAmt) || numAmt < 0) {
        setErrorMessage(`Extra Charge #${i + 1} must be a valid non-negative amount.`);
        return null;
      }
      if (numAmt > 0 && !ec.description.trim()) {
        setErrorMessage(`Extra Charge #${i + 1}: description is required when amount is greater than ₹0.`);
        return null;
      }
    }
    if (initialPaymentType === 'PARTIAL') {
      const pPaise = toPaise(Number(initialPaidAmount) || 0);
      if (!Number.isFinite(Number(initialPaidAmount)) || pPaise <= 0 || pPaise >= finalPaise) {
        setErrorMessage(
          `Partial payment received must be greater than ₹0 and less than Final Payable (${formatIndianRupees(
            finalRupees
          )}).`
        );
        return null;
      }
    }

    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i];
      const len = Number(t.length) || 0;
      const brd = Number(t.breadth) || 0;
      const ht = Number(t.height) || 0;
      const hasAnyDim =
        t.length !== '' || t.breadth !== '' || t.height !== '' || len > 0 || brd > 0 || ht > 0;
      const hasAllPositiveDims = len > 0 && brd > 0 && ht > 0;
      if (len < 0 || brd < 0 || ht < 0 || (hasAnyDim && !hasAllPositiveDims)) {
        setErrorMessage(
          `Tank #${i + 1}: Enter positive Length, Breadth, and Height, or clear dimensions to keep measurement optional.`
        );
        return null;
      }
      const rowQty = Number(t.qty || t.preservedQty || 1);
      if (!Number.isInteger(rowQty) || rowQty < 1 || rowQty > 50) {
        setErrorMessage(`Tank #${i + 1}: No. of Tanks must be a whole number between 1 and 50.`);
        return null;
      }
    }

    const totalTankQtyCheck = tanks.reduce(
      (sum, t) => sum + Math.max(1, Math.round(Number(t.qty) || t.preservedQty || 1)),
      0
    );
    if (totalTankQtyCheck > 50) {
      setErrorMessage('Total number of tanks across all rows cannot exceed 50.');
      return null;
    }

    const warnings = checkFinancialWarningCeilings({ billValue: numericBill });
    if (warnings.length > 0 && !warningMessage) {
      setWarningMessage(warnings.join(' '));
      return null;
    }

    const cleanPrefix = normalizeCustomerPrefix(customerPrefix);
    const cleanCustomerName = cleanPrefix
      ? stripLeadingCustomerPrefix(customerName, cleanPrefix)
      : customerName.trim();

    if (!pendingIdempotencyKeyRef.current) {
      pendingIdempotencyKeyRef.current = generateOperationIdempotencyKey(
        isCorrection ? 'SITE_CORRECT' : 'SITE_CREATE',
        isCorrection
          ? `${existingRecord!.id}_v${existingRecord!.version + 1}`
          : (billNumber.trim() || `${cleanCustomerName}_${workDate}`)
      );
    }

    return {
      idempotencyKey: pendingIdempotencyKeyRef.current,
      workDate,
      customerId: linkedCustomerId || undefined,
      customerPrefix: cleanPrefix,
      customerName: cleanCustomerName,
      location,
      contactNumber,
      googleLocation: googleLocation.trim() || undefined,
      billNumber: billNumber.trim(),
      paymentMode: paymentMode as PaymentMode,
      nextDueCycle: isSelectedNextDueValid ? nextDueCycle : null,
      billValue: numericBill,
      discount: numericDiscount,
      extraCharges: normalizedExtraChargesSpec,
      ...( !existingInvoice ? { initialPaidPaise: resolvedInitialPaidPaise } : {}),
      correctionReason: isCorrection ? correctionReason : undefined,
      tanks: tanks.map((t) => {
        const len = Number(t.length) || 0;
        const brd = Number(t.breadth) || 0;
        const ht = Number(t.height) || 0;
        const hasDims = len > 0 && brd > 0 && ht > 0;
        const manualCap = t.capacityLitres.trim() ? Number(t.capacityLitres) : 0;
        const numQty = Math.round(Number(t.qty) || 1);
        const explicitRatePaise = t.rate.trim()
          ? toPaise(Number(t.rate) || 0)
          : t.preservedRatePaise;
        const resolvedRowQty =
          t.tankType === 'Sintex' ||
          t.measurementMode === 'SINTEX' ||
          numQty > 1 ||
          explicitRatePaise !== undefined ||
          typeof t.preservedQty === 'number'
            ? numQty
            : undefined;
        return {
          tankType: t.tankType,
          ...(t.measurementMode === 'SINTEX' ? { measurementMode: 'SINTEX' as const } : {}),
          length: hasDims ? len : 0,
          breadth: hasDims ? brd : 0,
          height: hasDims ? ht : 0,
          ...(!hasDims && manualCap > 0
            ? { capacityLitres: Math.max(0, Math.round(manualCap)) }
            : {}),
          ...(resolvedRowQty !== undefined ? { qty: resolvedRowQty } : {}),
          ...(typeof explicitRatePaise === 'number' ? { ratePaise: explicitRatePaise } : {})
        };
      })
    };
  };

  const handlePreviewBill = () => {
    if (saving) return;
    if (existingInvoice) {
      handleOpenSavedBill();
      return;
    }
    const formData = validateAndBuildFormData(true);
    if (!formData) {
      errorBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    const draftTanks = formData.tanks.map((t, idx) => ({
      tankIndex: idx + 1,
      tankType: t.tankType,
      ...(t.measurementMode ? { measurementMode: t.measurementMode } : {}),
      length: t.length,
      breadth: t.breadth,
      height: t.height,
      capacityLitres:
        t.length > 0 && t.breadth > 0 && t.height > 0
          ? calculateTankCapacityLitres(t)
          : Math.max(0, Math.round(Number(t.capacityLitres) || 0)),
      ...(typeof t.qty === 'number' ? { qty: t.qty } : {}),
      ...(typeof t.ratePaise === 'number'
        ? {
            ratePaise: t.ratePaise,
            amountPaise: computeTankRowAmountPaise(t.ratePaise, t.qty || 1)
          }
        : {})
    }));
    const totalDraftTankCount = draftTanks.reduce((sum, t) => sum + (t.qty || 1), 0);

    const now = new Date();
    const draftSite: SiteRecord = {
      id: existingRecord?.id || 'draft_preview_site',
      sequenceNumber: existingRecord?.sequenceNumber || 0,
      siteNumber: existingRecord?.siteNumber,
      year: Number(formData.workDate.slice(0, 4)) || now.getFullYear(),
      calendarYear: Number(formData.workDate.slice(0, 4)) || now.getFullYear(),
      customerId: formData.customerId || undefined,
      workDate: formData.workDate,
      customerPrefix: normalizeCustomerPrefix(formData.customerPrefix),
      customerName: formData.customerName.trim(),
      location: formData.location.trim(),
      contactNumber: formData.contactNumber.trim(),
      googleLocation: formData.googleLocation,
      billNumber: formData.billNumber || '',
      paymentMode: formData.paymentMode,
      nextDueCycle: formData.nextDueCycle ?? null,
      totalTanks: totalDraftTankCount,
      tanks: draftTanks,
      billValuePaise: billPaise,
      discountPaise,
      extraCharges: normalizedExtraChargesSpec,
      extraChargesPaise: extraChargesTotalPaise,
      finalValuePaise: finalPaise,
      initialPaidPaise: resolvedInitialPaidPaise,
      version: existingRecord?.version || 1,
      originalRecordId: existingRecord?.originalRecordId || 'draft_preview_site',
      status: 'ACTIVE',
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now
    };

    const draftInvoice = buildInvoicePreviewFromSite(draftSite, branding, now, resolvedInitialPaidPaise);
    setViewingSavedInvoice(false);
    setPreviewInvoice(draftInvoice);
  };

  const handleOpenSavedBill = () => {
    if (saving || !existingInvoice) return;
    setViewingSavedInvoice(true);
    setPreviewInvoice(existingInvoice);
  };

  const executeSave = async (options?: SiteEntrySubmitOptions) => {
    if (saving || (isSavedUnchanged && !options?.fromPreview && !options?.closeAfterSave)) return;
    const formData = validateAndBuildFormData(true);
    if (!formData) {
      errorBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      const submitResult = await onSubmit(formData, options);
      pendingIdempotencyKeyRef.current = null;
      setSavedSignature(currentFormSignature);
      const savedInvoiceNo =
        (submitResult && typeof submitResult === 'object' && submitResult.invoice?.invoiceNumber) ||
        formData.billNumber ||
        'Generated';
      const toastText = options?.fromPreview
        ? `Service Bill #${savedInvoiceNo} saved successfully.`
        : isCorrection
          ? 'Site changes saved to SQLite.'
          : 'Site entry saved to SQLite.';
      setSaveToastMsg(toastText);
      onSaveSuccess?.(toastText);
      setPreviewInvoice(null);
      if (options?.fromPreview || options?.closeAfterSave) {
        onClose();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unexpected error while saving site entry.';
      setErrorMessage(msg);
      if (options?.fromPreview) {
        setPreviewInvoice(null);
      }
      errorBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSave({ fromPreview: false });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto">
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-3xl max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200">
        
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center">
                <Droplets className="w-4 h-4" />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {isCorrection 
                  ? `Edit Site Record (v${existingRecord!.version + 1})`
                  : 'New Site Entry'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-6">
          
          {errorMessage && (
            <div
              ref={errorBannerRef}
              role="alert"
              className="p-3 bg-red-50 text-red-700 text-xs rounded-xl border border-red-200 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{errorMessage}</span>
              </div>
            </div>
          )}

          {warningMessage && (
            <div className="p-3 bg-amber-50 text-amber-800 text-xs rounded-xl border border-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>{warningMessage} Please confirm if this high amount is intentional.</span>
              </div>
              <button
                type="button"
                onClick={() => setWarningMessage(null)}
                className="px-2 py-1 bg-amber-200 hover:bg-amber-300 font-bold rounded text-[11px] text-amber-900 shrink-0"
              >
                Confirm
              </button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                1. Customer &amp; Location Details
              </h3>
              <button
                type="button"
                data-testid="customer-recent-call-plus-btn"
                aria-label="Pick phone number from recent calls or contacts"
                title="Pick from recent calls / contacts"
                onClick={() => setIsCallPickerOpen(true)}
                className="w-7 h-7 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 inline-flex items-center justify-center transition-colors shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {isCorrection ? null : linkedCustomerId ? (
              <div className="mb-3 px-3 py-2.5 bg-sky-50 border border-sky-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 text-sky-700 shrink-0" />
                  <div className="min-w-0">
                    <span className="font-bold text-sky-900">Linked Customer: </span>
                    <span className="text-sky-800 font-semibold">{customerName}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLinkedCustomerId('');
                    setLinkedCustomerPhoneDigits('');
                  }}
                  className="px-2 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg font-bold text-[11px]"
                >
                  Unlink / New Customer
                </button>
              </div>
            ) : customerDirectory.length > 0 ? (
              <div className="mb-3 bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
                <label className="block text-[11px] font-bold text-slate-700">
                  Search Existing Customer (Name, Location, or Mobile):
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Search customer name, location, or mobile..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:border-sky-500 outline-none"
                  />
                </div>
                {searchableCustomerMatches.length > 0 && (
                  <div className="divide-y divide-slate-100 bg-white border border-slate-200 rounded-lg overflow-hidden">
                    {searchableCustomerMatches.map((entry) => (
                      <button
                        key={entry.customerId}
                        type="button"
                        onClick={() => handleLinkExistingCustomer(entry)}
                        className="w-full px-3 py-2 text-left hover:bg-sky-50 transition-colors flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">
                            {formatCustomerDisplayName(entry.customerName, entry.customerPrefix)}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {entry.contactNumber} • {entry.primaryLocation}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold text-[10px] shrink-0">
                          Link ({entry.siteCount} {entry.siteCount === 1 ? 'Site' : 'Sites'})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {potentialDuplicateMatches.length > 0 && (
              <div className="mb-3 p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span>Matching customer found:</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDuplicateIgnored(true)}
                    className="text-[11px] font-semibold text-amber-700 hover:underline shrink-0"
                  >
                    Save Separately
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {potentialDuplicateMatches.map((match) => (
                    <button
                      key={match.customerId}
                      type="button"
                      onClick={() => handleLinkExistingCustomer(match)}
                      className="px-2.5 py-1 bg-white hover:bg-sky-50 border border-amber-300 rounded-lg text-[11px] font-bold text-slate-800 inline-flex items-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5 text-sky-700" />
                      <span>
                        Use {formatCustomerDisplayName(match.customerName, match.customerPrefix)} ({match.contactNumber})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Work Date *
                </label>
                <input
                  type="date"
                  value={workDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Prefix &amp; Customer Name *
                </label>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Customer Prefix"
                    data-testid="customer-prefix-select"
                    value={customerPrefix}
                    onChange={(e) => setCustomerPrefix(normalizeCustomerPrefix(e.target.value))}
                    className="w-32 shrink-0 px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold text-slate-800 focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  >
                    {CUSTOMER_PREFIX_OPTIONS.map((opt) => (
                      <option key={opt.value || 'none'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="e.g. Ramesh Kumar"
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      if (!isCorrection && linkedCustomerId && linkedCustomerPhoneDigits) {
                        const curDigits = contactNumber.replace(/\D/g, '');
                        if (curDigits !== linkedCustomerPhoneDigits) {
                          setLinkedCustomerId('');
                        }
                      }
                    }}
                    required
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Location / Address *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Anna Nagar, Madurai"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  required
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Contact Number *
                  </label>
                  <button
                    type="button"
                    aria-label="Select phone number from recent dial list"
                    onClick={() => setIsCallPickerOpen(true)}
                    className="text-[11px] font-bold text-sky-700 hover:text-sky-800 inline-flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Recent Calls</span>
                  </button>
                </div>
                <input
                  type="tel"
                  placeholder="e.g. 9842100000"
                  value={contactNumber}
                  onChange={(e) => {
                    const nextPhone = e.target.value;
                    setContactNumber(nextPhone);
                    if (!isCorrection && linkedCustomerId && linkedCustomerPhoneDigits) {
                      if (nextPhone.replace(/\D/g, '') !== linkedCustomerPhoneDigits) {
                        setLinkedCustomerId('');
                        setLinkedCustomerPhoneDigits('');
                      }
                    }
                  }}
                  required
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">
                    Google Maps Link or GPS (Optional)
                  </label>
                  <button
                    type="button"
                    onClick={handleCaptureGps}
                    disabled={capturingGps}
                    className="text-[11px] font-bold text-sky-700 hover:text-sky-800 flex items-center gap-1"
                  >
                    {capturingGps ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Detecting GPS...</span>
                      </>
                    ) : (
                      <>
                        <Navigation className="w-3 h-3" />
                        <span>Capture Current GPS</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Paste Google Maps URL or tap 'Capture Current GPS'"
                    value={googleLocation}
                    onChange={(e) => setGoogleLocation(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                </div>
              </div>

            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  2. Tank Measurements
                </h3>
                <span
                  data-testid="site-entry-tank-count"
                  className="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100 tabular-nums"
                >
                  {totalTankCount} {totalTankCount === 1 ? 'Tank' : 'Tanks'}
                </span>
              </div>
              <button
                type="button"
                data-testid="site-entry-add-tank-top-btn"
                onClick={handleAddTank}
                className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded-xl text-xs font-bold border border-sky-200 transition-colors inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5 text-sky-600" />
                <span>+ Add Another Tank</span>
              </button>
            </div>

            <div className="space-y-2 sm:space-y-0">
              <div
                data-testid="tank-measurements-header"
                className="hidden sm:grid sm:grid-cols-[56px_176px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_80px_28px] gap-2 items-center px-3 py-2 bg-slate-100 border border-slate-200 rounded-t-2xl text-[10px] font-black uppercase tracking-wider text-slate-600"
              >
                <div>Tank</div>
                <div>Type</div>
                <div className="text-center">Length</div>
                <div className="text-center">Width</div>
                <div className="text-center">Height</div>
                <div className="text-right">Capacity</div>
                <div aria-hidden="true" />
              </div>

              {tanks.map((tank, idx) => {
                const len = Number(tank.length) || 0;
                const brd = Number(tank.breadth) || 0;
                const ht = Number(tank.height) || 0;
                const isSintexMeasure = tank.measurementMode === 'SINTEX';
                const capacity =
                  len > 0 && brd > 0 && ht > 0
                    ? calculateTankCapacityLitres({ length: len, breadth: brd, height: ht })
                    : tank.capacityLitres.trim()
                      ? Math.max(0, Math.round(Number(tank.capacityLitres) || 0))
                      : 0;
                const isLastRow = idx === tanks.length - 1;

                return (
                  <div
                    key={idx}
                    data-testid="tank-measurement-row"
                    className={`p-3 sm:px-3 sm:py-2.5 bg-slate-50 border border-slate-200 sm:border-t-0 rounded-2xl sm:rounded-none ${
                      isLastRow ? 'sm:rounded-b-2xl' : ''
                    } space-y-2`}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-[56px_176px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_80px_28px] gap-2.5 sm:gap-2 items-center">
                      <div className="flex items-center justify-between gap-2 sm:contents">
                        <span className="text-xs font-black text-slate-800 whitespace-nowrap">
                          Tank {idx + 1}
                        </span>

                        <div className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            data-testid={`tank-type-icon-${idx}`}
                            aria-hidden="true"
                            className="w-6 h-6 rounded-lg bg-sky-100 text-sky-700 border border-sky-200 inline-flex items-center justify-center shrink-0"
                          >
                            <Cylinder className="w-3.5 h-3.5" />
                          </span>
                          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shadow-xs shrink-0">
                            {PREDEFINED_TANK_TYPES.map((typeOption) => {
                              const ariaLabel =
                                typeOption === 'OHT'
                                  ? `Tank ${idx + 1} Type OHT (Overhead)`
                                  : typeOption === 'UG'
                                    ? `Tank ${idx + 1} Type UG (Underground)`
                                    : `Tank ${idx + 1} Type Sintex`;
                              return (
                                <button
                                  key={typeOption}
                                  type="button"
                                  aria-label={ariaLabel}
                                  aria-pressed={tank.tankType === typeOption}
                                  onClick={() => handleTankChange(idx, 'tankType', typeOption)}
                                  className={`px-1.5 py-1 rounded text-[11px] font-bold transition-colors ${
                                    tank.tankType === typeOption
                                      ? 'bg-sky-600 text-white shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {typeOption}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="w-7 flex justify-end sm:order-last">
                          {tanks.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTank(idx)}
                              aria-label={`Remove Tank ${idx + 1}`}
                              className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors"
                              title={`Remove Tank ${idx + 1}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isSintexMeasure ? (
                        <div className="sm:col-span-3 flex flex-wrap items-center gap-2 bg-white border border-sky-200/80 rounded-lg px-2.5 py-1.5">
                          <span className="text-[11px] font-semibold text-sky-800">
                            Sintex (No dimensions required)
                          </span>
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                            <span>No. of Tanks</span>
                            <input
                              type="number"
                              min="1"
                              max="50"
                              step="1"
                              data-testid={`tank-sintex-count-${idx}`}
                              aria-label={`Tank ${idx + 1} Number of Tanks`}
                              value={tank.qty}
                              onChange={(e) => handleTankChange(idx, 'qty', e.target.value)}
                              className="w-16 px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-black text-slate-900 text-center outline-none focus:border-sky-500 tabular-nums"
                            />
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Tank ${idx + 1} Sintex Capacity (L)`}
                            placeholder="Optional Litres (e.g. 1000)"
                            value={tank.capacityLitres}
                            onChange={(e) => handleTankChange(idx, 'capacityLitres', e.target.value)}
                            className="flex-1 min-w-[110px] px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-bold text-slate-800 outline-none focus:border-sky-500 tabular-nums"
                          />
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5 sm:contents text-center">
                          <div>
                            <label className="block sm:hidden text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                              Length (ft)
                            </label>
                            <div className="relative flex items-center">
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                aria-label={`Tank ${idx + 1} Length (ft)`}
                                placeholder="e.g. 10"
                                value={tank.length}
                                onChange={(e) => handleTankChange(idx, 'length', e.target.value)}
                                className="w-full p-2 pr-5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 text-center outline-none focus:border-sky-500 tabular-nums"
                              />
                              <span className="text-[10px] font-semibold text-slate-400 absolute right-1.5 pointer-events-none">
                                ft
                              </span>
                            </div>
                          </div>

                          <div>
                            <label className="block sm:hidden text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                              Width (ft)
                            </label>
                            <div className="relative flex items-center">
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                aria-label={`Tank ${idx + 1} Width (ft)`}
                                placeholder="e.g. 8"
                                value={tank.breadth}
                                onChange={(e) => handleTankChange(idx, 'breadth', e.target.value)}
                                className="w-full p-2 pr-5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 text-center outline-none focus:border-sky-500 tabular-nums"
                              />
                              <span className="text-[10px] font-semibold text-slate-400 absolute right-1.5 pointer-events-none">
                                ft
                              </span>
                            </div>
                          </div>

                          <div>
                            <label className="block sm:hidden text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                              Height (ft)
                            </label>
                            <div className="relative flex items-center">
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                aria-label={`Tank ${idx + 1} Height (ft)`}
                                placeholder="e.g. 5"
                                value={tank.height}
                                onChange={(e) => handleTankChange(idx, 'height', e.target.value)}
                                className="w-full p-2 pr-5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 text-center outline-none focus:border-sky-500 tabular-nums"
                              />
                              <span className="text-[10px] font-semibold text-slate-400 absolute right-1.5 pointer-events-none">
                                ft
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="bg-sky-50/80 rounded-lg px-1.5 py-1.5 sm:py-2 border border-sky-100 flex flex-col sm:flex-row sm:items-center sm:justify-end justify-center text-center sm:text-right">
                        <span className="text-[10px] font-bold text-sky-700 uppercase sm:hidden">
                          Capacity
                        </span>
                        <span
                          data-testid={`tank-row-capacity-${idx}`}
                          className="text-xs font-black text-sky-900 truncate tabular-nums"
                        >
                          {capacity > 0 ? `${capacity.toLocaleString('en-IN')} L` : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Optional Measurement Type Selector + Qty & Rate per Tank Row Calculation */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-500">
                          Measurement (Optional):
                        </span>
                        <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5">
                          <button
                            type="button"
                            aria-label={`Tank ${idx + 1} Measurement L × W × B`}
                            aria-pressed={tank.measurementMode === 'LWB'}
                            onClick={() => handleTankChange(idx, 'measurementMode', 'LWB')}
                            className={`px-2 py-0.5 rounded font-bold transition-colors ${
                              tank.measurementMode === 'LWB'
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            L × W × B
                          </button>
                          <button
                            type="button"
                            aria-label={`Tank ${idx + 1} Measurement Sintex`}
                            aria-pressed={tank.measurementMode === 'SINTEX'}
                            onClick={() => handleTankChange(idx, 'measurementMode', 'SINTEX')}
                            className={`px-2 py-0.5 rounded font-bold transition-colors ${
                              tank.measurementMode === 'SINTEX'
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Sintex
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {tank.tankType === 'Sintex' && !isSintexMeasure && (
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                            <span>No. of Tanks</span>
                            <input
                              type="number"
                              min="1"
                              max="50"
                              step="1"
                              data-testid={`tank-sintex-count-${idx}`}
                              aria-label={`Tank ${idx + 1} Number of Tanks`}
                              value={tank.qty}
                              onChange={(e) => handleTankChange(idx, 'qty', e.target.value)}
                              className="w-16 px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-black text-slate-900 text-center outline-none focus:border-sky-500 tabular-nums"
                            />
                          </label>
                        )}
                        {tank.tankType !== 'Sintex' && (
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                            <span>No. of Tanks</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              data-testid={`tank-qty-${idx}`}
                              aria-label={`Tank ${idx + 1} Number of Tanks`}
                              value={tank.qty}
                              onChange={(e) => handleTankChange(idx, 'qty', e.target.value.replace(/[^0-9]/g, ''))}
                              className="w-14 px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-black text-slate-900 text-center outline-none focus:border-sky-500 tabular-nums"
                            />
                          </label>
                        )}
                        <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                          <span>Rate (₹)</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-testid={`tank-rate-${idx}`}
                            aria-label={`Tank ${idx + 1} Rate per Tank`}
                            placeholder="0"
                            value={tank.rate}
                            onChange={(e) => handleTankChange(idx, 'rate', e.target.value)}
                            className="w-20 px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-black text-slate-900 text-right outline-none focus:border-sky-500 tabular-nums"
                          />
                        </label>
                        {tank.rate.trim() !== '' && Number(tank.rate) > 0 && (
                          <span
                            data-testid={`tank-row-total-${idx}`}
                            className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-black tabular-nums"
                          >
                            {formatIndianRupees(
                              toRupees(
                                computeTankRowAmountPaise(
                                  toPaise(Number(tank.rate) || 0),
                                  Math.max(1, Math.round(Number(tank.qty) || 1))
                                )
                              )
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
              3. Billing, Physical Bill Book & Payment Mode
            </h3>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Gross Bill Value (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="e.g. 3500"
                  value={billValue}
                  onChange={(e) => setBillValue(e.target.value === '' ? '' : Number(e.target.value))}
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 outline-none bg-slate-50 focus:bg-white focus:border-sky-500 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Discount Given (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value === '' ? '' : Number(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 focus:bg-white focus:border-sky-500 outline-none tabular-nums"
                />
              </div>
            </div>

            {/* Extra Charges Section Immediately Before Final Payable */}
            <div data-testid="site-entry-extra-charges-section" className="mb-4 p-3 rounded-2xl bg-amber-50/50 border border-amber-200/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Extra Charges (Optional)</span>
                <button
                  type="button"
                  data-testid="site-entry-add-extra-charge-btn"
                  onClick={() =>
                    setExtraCharges((prev) => [
                      ...prev,
                      { id: `ec_${Date.now()}_${prev.length + 1}`, description: '', amount: '' }
                    ])
                  }
                  className="px-2.5 py-1 bg-white hover:bg-amber-50 border border-amber-300 text-amber-900 font-bold rounded-lg text-[11px] inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Another Charge</span>
                </button>
              </div>
              {extraCharges.length > 0 && (
                <div className="space-y-2">
                  {extraCharges.map((ec, ecIdx) => (
                    <div
                      key={ec.id}
                      data-testid={`extra-charge-row-${ecIdx}`}
                      className="flex flex-wrap sm:flex-nowrap items-center gap-2"
                    >
                      <input
                        type="text"
                        data-testid={`extra-charge-desc-${ecIdx}`}
                        aria-label={`Extra Charge Description ${ecIdx + 1}`}
                        placeholder="Charge Description"
                        value={ec.description}
                        onChange={(e) =>
                          setExtraCharges((prev) =>
                            prev.map((row, i) => (i === ecIdx ? { ...row, description: e.target.value } : row))
                          )
                        }
                        className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-sky-500"
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        data-testid={`extra-charge-amount-${ecIdx}`}
                        aria-label={`Extra Charge Amount ${ecIdx + 1}`}
                        placeholder="Amount (₹)"
                        value={ec.amount}
                        onChange={(e) => {
                          const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                          const p = cleaned.split('.');
                          const nextVal = p.length > 2 ? `${p[0]}.${p.slice(1).join('')}` : cleaned;
                          setExtraCharges((prev) =>
                            prev.map((row, i) => (i === ecIdx ? { ...row, amount: nextVal } : row))
                          );
                        }}
                        className="w-28 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-900 text-right outline-none focus:border-sky-500 tabular-nums"
                      />
                      <button
                        type="button"
                        data-testid={`extra-charge-remove-${ecIdx}`}
                        aria-label={`Remove Extra Charge ${ecIdx + 1}`}
                        onClick={() => setExtraCharges((prev) => prev.filter((_, i) => i !== ecIdx))}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mb-4">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Final Payable (₹)
              </label>
              <div
                data-testid="site-entry-final-payable"
                className="w-full px-3 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm font-black text-emerald-800 tabular-nums"
              >
                {formatIndianRupees(finalRupees)}
              </div>
            </div>

            {!existingInvoice && (
              <div className="mb-4 p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">Payment Received Status</span>
                  <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 text-[11px]">
                    {([
                      { id: 'FULL', label: 'Full Payment' },
                      { id: 'PARTIAL', label: 'Partial' },
                      { id: 'ZERO', label: 'Zero (Unpaid)' }
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`site-entry-pay-type-${opt.id.toLowerCase()}`}
                        onClick={() => {
                          setInitialPaymentType(opt.id);
                          if (opt.id === 'FULL') setInitialPaidAmount(finalRupees);
                          if (opt.id === 'ZERO') setInitialPaidAmount(0);
                          if (opt.id === 'PARTIAL' && (initialPaidAmount === '' || Number(initialPaidAmount) >= finalRupees)) {
                            setInitialPaidAmount('');
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                          initialPaymentType === opt.id
                            ? 'bg-sky-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {initialPaymentType === 'PARTIAL' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[160px]">
                      <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                        Amount Received Now (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={finalRupees}
                        data-testid="site-entry-partial-paid-input"
                        placeholder="Enter partial amount received"
                        value={initialPaidAmount}
                        onChange={(e) => setInitialPaidAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-sky-500 tabular-nums"
                      />
                    </div>
                    <div className="text-xs font-bold text-amber-800 pt-4">
                      Pending Balance: {formatIndianRupees(toRupees(Math.max(0, finalPaise - resolvedInitialPaidPaise)))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Physical Bill Book No. (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Optional (e.g. 1042 or VWS-502)"
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-800 focus:bg-white focus:border-sky-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Payment Mode *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PAYMENT_MODES.map((mode) => {
                    const isSelected = paymentMode === mode;
                    const activeClasses =
                      mode === 'Cash'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : mode === 'GPay'
                          ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                          : 'bg-indigo-600 text-white border-indigo-600 shadow-sm';
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPaymentMode(mode)}
                        className={`py-2 px-2 rounded-xl border text-xs font-bold transition-all ${
                          isSelected
                            ? activeClasses
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {mode}
                      </button>
                    );
                  })}
                </div>
              </div>

            </div>

            <div className="pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <CalendarClock className="w-3.5 h-3.5 text-sky-600" />
                  <span>Next Service Due *</span>
                </label>
                {(nextDueCycle === '6_MONTH' || nextDueCycle === '1_YEAR') && /^\d{4}-\d{2}-\d{2}$/.test(workDate) && (
                  <span
                    data-testid="site-entry-next-due-preview"
                    className="text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full tabular-nums"
                  >
                    Next Due: {formatIsoDateToDisplayDDMMYYYY(calculateNextDueDateForCycle(workDate, nextDueCycle))}
                  </span>
                )}
              </div>
              <div
                role="radiogroup"
                aria-label="Next Service Due"
                data-testid="site-entry-next-due-selector"
                className="grid grid-cols-2 gap-2.5"
              >
                {([
                  { value: '6_MONTH' as const, label: '6 Months' },
                  { value: '1_YEAR' as const, label: '1 Year' }
                ]).map((opt) => {
                  const isSelected = nextDueCycle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-testid={`site-entry-next-due-${opt.value === '6_MONTH' ? '6m' : '1y'}`}
                      onClick={() => setNextDueCycle(opt.value)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all ${
                        isSelected
                          ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {isCorrection && (
            <div className="border-t border-slate-100 pt-5">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Correction Reason (Optional)
              </label>
              <input
                type="text"
                placeholder="Reason for correction"
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:border-sky-500 outline-none"
              />
            </div>
          )}

        </form>

        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 rounded-b-2xl sm:rounded-b-3xl flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleRequestClose}
            disabled={saving}
            className="px-3.5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200/80 rounded-xl transition-colors"
          >
            Cancel
          </button>
          {existingInvoice ? (
            <button
              type="button"
              onClick={handleOpenSavedBill}
              disabled={saving}
              className="px-4 py-2.5 bg-orange-50 hover:bg-orange-100 border border-orange-300 text-orange-700 disabled:opacity-60 text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5"
            >
              <Eye className="w-4 h-4" />
              <span>View Bill</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="site-entry-preview-btn"
              onClick={handlePreviewBill}
              disabled={saving}
              className="px-4 py-2.5 bg-orange-50 hover:bg-orange-100 border border-orange-300 text-orange-700 disabled:opacity-60 text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5"
            >
              <Eye className="w-4 h-4" />
              <span>Site Preview</span>
            </button>
          )}
          <button
            type="button"
            data-testid="site-entry-save-btn"
            aria-label={isSavedUnchanged ? 'Saved' : isCorrection ? 'Commit Correction' : 'Save Site Entry'}
            title={isSavedUnchanged ? 'Saved' : isCorrection ? 'Commit Correction' : 'Save Site Entry'}
            disabled={saving || isSavedUnchanged}
            onClick={() => void executeSave({ fromPreview: false })}
            className={`p-2.5 sm:px-3.5 text-white rounded-xl shadow-md transition-all inline-flex items-center justify-center disabled:opacity-70 ${
              isSavedUnchanged
                ? 'bg-emerald-600 shadow-emerald-600/20 cursor-not-allowed'
                : 'bg-sky-600 hover:bg-sky-700 active:bg-sky-800 shadow-sky-600/20'
            }`}
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isSavedUnchanged ? (
              <CheckCircle2 className="w-4 h-4" data-testid="site-entry-saved-icon" />
            ) : (
              <Save className="w-4 h-4" data-testid="site-entry-save-icon" />
            )}
          </button>
        </div>

      </div>

      {saveToastMsg && (
        <div
          role="status"
          data-testid="site-entry-saved-toast"
          className="fixed bottom-5 right-5 z-[80] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold shadow-lg flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{saveToastMsg}</span>
        </div>
      )}

      <InvoicePreviewModal
        isOpen={previewInvoice !== null}
        onClose={() => {
          setPreviewInvoice(null);
          setViewingSavedInvoice(false);
        }}
        invoice={previewInvoice}
        branding={branding}
        isDraftPreview={!viewingSavedInvoice}
        mode={viewingSavedInvoice ? 'invoice' : 'site-entry-preview'}
        siteNumber={existingRecord?.sequenceNumber}
        savingConfirm={saving}
        confirmError={errorMessage}
        onEditDetails={() => {
          setPreviewInvoice(null);
          setViewingSavedInvoice(false);
        }}
        onSaveSiteWithoutBill={() => executeSave({ fromPreview: false, closeAfterSave: true })}
        onExitPreview={() => {
          setPreviewInvoice(null);
          setViewingSavedInvoice(false);
          onClose();
        }}
        onConfirmAndSave={() =>
          executeSave({ fromPreview: true, initialPaidPaise: resolvedInitialPaidPaise })
        }
      />

      <RecentCallPickerModal
        isOpen={isCallPickerOpen}
        onClose={() => setIsCallPickerOpen(false)}
        onSelectContact={handlePickedCallOrContact}
        customerDirectory={customerDirectory}
      />
    </div>
  );
};
