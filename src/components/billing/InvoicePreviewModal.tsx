import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BusinessBrandingConfig, BusinessBrandingData, InvoiceRecord } from '../../types/database';
import { formatIndianRupees, toRupees } from '../../utils/money';
import {
  computeInvoiceRowTotalPaise,
  formatAmountInWordsINR,
  formatTankCapacityDisplay,
  formatTankMeasurementDisplay,
  resolveInvoiceItemDetailsType
} from '../../utils/invoiceMath';
import { formatCustomerDisplayName } from '../../utils/customerPrefix';
import { describeFileSaveOutcome, describeShareOutcome } from '../../utils/fileDownloader';
import { downloadInvoicePdf, generateInvoicePdfBlob } from '../../services/pdfService';
import { normalizeBusinessBranding } from '../../services/brandingService';
import {
  canUseNativeOrTestThermalPrint,
  loadPreferredInvoiceLayout,
  loadPreferredThermalPaperSize,
  printThermalInvoice,
  sanitizeVwsFranchiseLabel,
  sanitizeVwsInvoiceCompanyName,
  sanitizeVwsInvoiceFooter,
  sanitizeVwsServicesList,
  savePreferredInvoiceLayout,
  savePreferredThermalPaperSize,
  THERMAL_PAPER_SPECS,
  type InvoiceLayoutMode,
  type ThermalPaperSize
} from '../../utils/thermalPrint';
import {
  X,
  Download,
  Share2,
  Printer,
  CheckCircle2,
  Loader2,
  Droplets,
  Building2,
  AlertTriangle,
  MessageCircle,
  Pencil,
  ArrowLeft,
  Save
} from 'lucide-react';

interface InvoicePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: InvoiceRecord | null;
  isDraftPreview: boolean;
  branding?: BusinessBrandingConfig | BusinessBrandingData | null;
  mode?: 'invoice' | 'site-entry-preview';
  siteNumber?: number;
  savingConfirm?: boolean;
  confirmError?: string | null;
  onEditDetails?: () => void;
  onConfirmAndSave?: () => Promise<void>;
  onSaveSiteWithoutBill?: () => Promise<void>;
  onExitPreview?: () => void;
  onGenerateInvoice?: () => Promise<void>;
  onOpenSiteRecord?: (invoice: InvoiceRecord) => void;
}

function formatInvoiceDateOnlyDDMMYYYY(
  invoiceDate?: string,
  invoiceDateTimeIso?: string
): string {
  const isoMatch = String(invoiceDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }

  const parsed = new Date(invoiceDateTimeIso || invoiceDate || '');
  if (!Number.isNaN(parsed.getTime())) {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    return `${day}/${month}/${year}`;
  }

  return invoiceDate || 'N/A';
}

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  isOpen,
  onClose,
  invoice,
  isDraftPreview,
  branding: currentBranding = null,
  mode = 'invoice',
  siteNumber,
  savingConfirm = false,
  confirmError = null,
  onEditDetails,
  onConfirmAndSave,
  onSaveSiteWithoutBill,
  onExitPreview,
  onGenerateInvoice,
  onOpenSiteRecord
}) => {
  const [layout, setLayout] = useState<InvoiceLayoutMode>(() => loadPreferredInvoiceLayout());
  const [paperSize, setPaperSize] = useState<ThermalPaperSize>(() => loadPreferredThermalPaperSize());
  const [generating, setGenerating] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [showBackConfirm, setShowBackConfirm] = useState(false);

  useEffect(() => {
    setErrorMsg(null);
    setStatusMsg(null);
    setGenerating(false);
    setDownloadingPdf(false);
    setSharingPdf(false);
    setPrintingReceipt(false);
    setShowBackConfirm(false);
  }, [isOpen, invoice?.invoiceId]);

  useEffect(() => {
    if (!isOpen || mode !== 'site-entry-preview') return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowBackConfirm(true);
      }
    };
    const handleHardwareBack = (e: Event) => {
      e.preventDefault();
      setShowBackConfirm(true);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('vws-site-modal-back', handleHardwareBack);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('vws-site-modal-back', handleHardwareBack);
    };
  }, [isOpen, mode]);

  if (!isOpen || !invoice) return null;

  const branding = normalizeBusinessBranding(invoice.brandingSnapshot);
  const companyName = sanitizeVwsInvoiceCompanyName(branding.businessName, branding.brandTagline);
  const effectiveFranchiseRaw = sanitizeVwsFranchiseLabel(
    branding.franchiseLabel || currentBranding?.franchiseLabel
  );
  const franchiseDisplay = effectiveFranchiseRaw
    ? /franchise/i.test(effectiveFranchiseRaw)
      ? effectiveFranchiseRaw
      : `Franchisee: ${effectiveFranchiseRaw}`
    : '';
  const effectiveInvoice: InvoiceRecord =
    effectiveFranchiseRaw && !branding.franchiseLabel
      ? {
          ...invoice,
          brandingSnapshot: {
            ...invoice.brandingSnapshot,
            franchiseLabel: effectiveFranchiseRaw
          }
        }
      : invoice;
  const servicesList = sanitizeVwsServicesList(branding.servicesList);
  const footerText = sanitizeVwsInvoiceFooter(branding.thankYouMessage);
  const dateText = formatInvoiceDateOnlyDDMMYYYY(
    invoice.invoiceDate,
    invoice.invoiceDateTimeIso
  );
  const amountInWords = formatAmountInWordsINR(invoice.totalPaise);
  const paperSpec = THERMAL_PAPER_SPECS[paperSize];
  const is58 = paperSize === '58mm';
  const isMinimal = layout === 'minimal';
  const taxPaiseRaw = Number((invoice as { taxPaise?: number }).taxPaise);
  const taxPaise = Number.isFinite(taxPaiseRaw) && taxPaiseRaw > 0 ? Math.round(taxPaiseRaw) : 0;
  const extraChargesList = Array.isArray(invoice.extraCharges) ? invoice.extraCharges : [];
  const extraChargesTotalPaise =
    Number(invoice.extraChargesPaise) ||
    extraChargesList.reduce((sum, item) => sum + (Number(item.amountPaise) || 0), 0);

  const normalizedItems =
    Array.isArray(invoice.items) && invoice.items.length > 0
      ? invoice.items.map((item, idx) => ({
          key: String(item.tankIndex || idx),
          qty: item.qty,
          details: resolveInvoiceItemDetailsType(item),
          measurement: formatTankMeasurementDisplay(item.measurements),
          capacity: formatTankCapacityDisplay(item.capacityLitres),
          ratePaise: item.ratePaise,
          totalPaise: computeInvoiceRowTotalPaise(item)
        }))
      : [
          {
            key: '0',
            qty: 1,
            details: 'Tank Cleaning',
            measurement: '—',
            capacity: '—',
            ratePaise: invoice.subtotalPaise,
            totalPaise: invoice.subtotalPaise
          }
        ];

  const handleLayoutChange = (nextLayout: InvoiceLayoutMode) => {
    setLayout(nextLayout);
    savePreferredInvoiceLayout(nextLayout);
  };

  const handlePaperSizeChange = (nextSize: ThermalPaperSize) => {
    setPaperSize(nextSize);
    savePreferredThermalPaperSize(nextSize);
  };

  const handleGenerate = async () => {
    if (!onGenerateInvoice || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onGenerateInvoice();
      setStatusMsg(`Service Bill #${invoice.invoiceNumber} generated and saved locally.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate Service Bill.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf || sharingPdf || printingReceipt) return;
    setDownloadingPdf(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saveRes = await downloadInvoicePdf(effectiveInvoice, { layout, paperSize });
      setStatusMsg(describeFileSaveOutcome(saveRes));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSharePdf = async () => {
    if (downloadingPdf || sharingPdf || printingReceipt) return;
    setSharingPdf(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saveRes = await downloadInvoicePdf(effectiveInvoice, {
        layout,
        paperSize,
        shareAfterSave: true,
        shareTitle: `VWS Service Bill #${invoice.invoiceNumber}`
      });
      const outcome = describeShareOutcome(saveRes);
      if (outcome.ok) {
        setStatusMsg(outcome.message);
      } else {
        setErrorMsg(outcome.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to share PDF.');
    } finally {
      setSharingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (downloadingPdf || sharingPdf || printingReceipt) return;
    setErrorMsg(null);
    setStatusMsg(null);

    if (!canUseNativeOrTestThermalPrint()) {
      void printThermalInvoice({
        invoiceNumber: invoice.invoiceNumber || 'Bill',
        layout,
        paperSize,
        createPdfBlob: () => generateInvoicePdfBlob(effectiveInvoice, { layout, paperSize })
      });
      return;
    }

    setPrintingReceipt(true);
    try {
      const res = await printThermalInvoice({
        invoiceNumber: invoice.invoiceNumber || 'Bill',
        layout,
        paperSize,
        createPdfBlob: () => generateInvoicePdfBlob(effectiveInvoice, { layout, paperSize })
      });
      if (!res.printed && res.error) {
        setErrorMsg(res.error);
      } else if (res.method === 'ANDROID_PRINT_MANAGER') {
        setStatusMsg(
          layout === 'minimal'
            ? 'Opened Android print preview (Minimal A4).'
            : `Opened Android thermal print (${paperSpec.label}).`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Print failed.');
    } finally {
      setPrintingReceipt(false);
    }
  };

  const handleWhatsAppShare = async () => {
    if (downloadingPdf || sharingPdf || printingReceipt) return;
    if (Capacitor.isNativePlatform()) {
      await handleSharePdf();
      return;
    }
    const cleanPhone = String(invoice.customerContact || '').replace(/\D/g, '');
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const summaryText = [
      `${companyName} — Service Bill`,
      ...(franchiseDisplay ? [franchiseDisplay] : []),
      `Receipt No.: ${invoice.invoiceNumber || 'Pending'}`,
      `Receipt Date: ${dateText}`,
      `Customer: ${formatCustomerDisplayName(invoice.customerName, invoice.customerPrefix)}`,
      `Payment Mode: ${invoice.paymentMode}`,
      `Grand Total: ${formatIndianRupees(toRupees(invoice.totalPaise))}`,
      `Paid Amount: ${formatIndianRupees(toRupees(invoice.paidPaise))}`
    ].join('\n');
    const waUrl = waPhone
      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(summaryText)}`
      : `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && mode === 'site-entry-preview') {
          setShowBackConfirm(true);
        }
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] overflow-y-auto print:static print:bg-white print:p-0"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-2xl max-h-[94dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden print:max-h-none print:shadow-none print:border-0 print:rounded-none">
        {/* Top Modal Header, Layout Mode & Thermal Paper Width Selector */}
        <div className="px-3.5 py-2.5 sm:px-5 sm:py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50 print:hidden">
          <div className="min-w-0 flex-1 flex items-center gap-2">
            {mode === 'site-entry-preview' && (
              <button
                type="button"
                data-testid="site-preview-header-back-btn"
                aria-label="Back from Site Preview"
                onClick={() => setShowBackConfirm(true)}
                disabled={savingConfirm}
                className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
              {mode === 'site-entry-preview'
                ? 'Site Preview'
                : isDraftPreview
                  ? `Service Bill Preview — Receipt #${invoice.invoiceNumber || 'Draft'}`
                  : `Service Bill — #${invoice.invoiceNumber}`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div
              role="group"
              aria-label="Invoice Layout"
              className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shrink-0"
            >
              {([
                { id: 'thermal', label: 'Thermal' },
                { id: 'minimal', label: 'Minimal' }
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`invoice-layout-${opt.id}`}
                  aria-pressed={layout === opt.id}
                  onClick={() => handleLayoutChange(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                    layout === opt.id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {layout === 'thermal' && (
              <div
                role="group"
                aria-label="Thermal Paper Size"
                className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shrink-0"
              >
                {(['80mm', '58mm'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    data-testid={`paper-size-${sz}`}
                    aria-pressed={paperSize === sz}
                    onClick={() => handlePaperSizeChange(sz)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      paperSize === sz
                        ? 'bg-orange-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {THERMAL_PAPER_SPECS[sz].label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (mode === 'site-entry-preview') {
                setShowBackConfirm(true);
              } else {
                onClose();
              }
            }}
            aria-label="Close invoice preview"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Receipt / Invoice Scroll Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-100/80 print:bg-white print:p-0 print:overflow-visible">
          {(errorMsg || confirmError) && (
            <div
              role="alert"
              className="mb-3 max-w-md mx-auto p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2 print:hidden"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{confirmError || errorMsg}</span>
            </div>
          )}

          {statusMsg && (
            <div className="mb-3 max-w-md mx-auto p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2 print:hidden">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="font-semibold">{statusMsg}</span>
            </div>
          )}

          {isMinimal ? (
            /* MINIMAL SERVICE BILL SHEET — Clean Compact Left-Aligned Receipt & Full-Width 6-Column Table */
            <article
              id="vws-printable-invoice"
              data-invoice-layout="minimal"
              data-paper-size="a4"
              className="mx-auto w-full max-w-2xl bg-white border border-slate-200 shadow-md rounded-xl p-3 sm:p-5 space-y-2.5 sm:space-y-3 text-slate-950 font-sans print:border-0 print:shadow-none print:rounded-none print:max-w-none print:p-0"
            >
              <div className="h-1.5 w-full bg-orange-600 rounded-full print:bg-orange-600" />

              {/* A. Company Header & Left-Aligned Service Bill Metadata */}
              <header className="space-y-2 border-b border-slate-200 pb-2.5 text-left">
                <div className="space-y-0.5 min-w-0">
                  {branding.logoDataUrl ? (
                    <img
                      src={branding.logoDataUrl}
                      alt={`${companyName} Logo`}
                      className="h-11 w-auto max-w-[130px] object-contain"
                    />
                  ) : (
                    <div className="w-10 h-10 bg-orange-600 rounded-xl flex items-center justify-center mb-1">
                      <Droplets className="w-5 h-5 text-white" />
                    </div>
                  )}
                  <div className="text-base sm:text-lg font-black tracking-tight text-slate-950 break-words">
                    {companyName}
                  </div>
                  {franchiseDisplay && (
                    <div
                      data-testid="invoice-franchisee-info"
                      className="text-xs font-bold text-slate-800 break-words"
                    >
                      {franchiseDisplay}
                    </div>
                  )}
                  {branding.serviceAreas && (
                    <div className="text-xs text-slate-600 leading-snug break-words">
                      {branding.serviceAreas}
                    </div>
                  )}
                  {branding.phoneNumber && (
                    <div className="text-xs font-bold text-slate-800">
                      Mob: {branding.phoneNumber}
                    </div>
                  )}
                </div>

                <div className="pt-1 border-t border-slate-100 space-y-0.5 text-left">
                  <div className="text-base sm:text-lg font-black tracking-wide text-orange-600 uppercase">
                    Service Bill
                  </div>
                  <div className="text-xs text-slate-700">
                    <span className="text-slate-600">Receipt No.: </span>
                    <strong className="font-mono text-slate-950">
                      {invoice.invoiceNumber || 'Pending'}
                    </strong>
                  </div>
                  {typeof siteNumber === 'number' && siteNumber > 0 && (
                    <div className="text-xs text-slate-700">
                      <span className="text-slate-600">Site No: </span>
                      <strong className="font-mono text-slate-950">#{siteNumber}</strong>
                    </div>
                  )}
                  <div className="text-xs text-slate-700 tabular-nums">
                    <span className="text-slate-600">Receipt Date: </span>
                    <strong className="text-slate-900">{dateText}</strong>
                  </div>
                </div>
              </header>

              {/* B. Left-Aligned Customer & Payment Information */}
              <section className="space-y-0.5 text-xs border-b border-slate-200 pb-2.5 text-left">
                <div className="text-[10px] font-black uppercase tracking-wider text-orange-600">
                  Billed To
                </div>
                <div className="text-sm font-black text-slate-950 break-words">
                  {formatCustomerDisplayName(invoice.customerName, invoice.customerPrefix)}
                </div>
                {invoice.customerLocation && (
                  <div className="text-slate-700 break-words">
                    Address: {invoice.customerLocation}
                  </div>
                )}
                {invoice.customerContact && (
                  <div className="font-semibold text-slate-900">
                    Mobile: {invoice.customerContact}
                  </div>
                )}
                <div className="text-slate-700">
                  Payment Mode: <strong className="text-slate-950">{invoice.paymentMode}</strong>
                </div>
              </section>

              {/* C. Full-Width Mandatory 6-Column Billing Table */}
              <section className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b-2 border-orange-600 text-slate-900 font-bold">
                      <th className="py-2 px-1.5 text-center">Qty</th>
                      <th className="py-2 px-1.5 text-left">Details</th>
                      <th className="py-2 px-1.5 text-left">Measurement</th>
                      <th className="py-2 px-1.5 text-right">Capacity</th>
                      <th className="py-2 px-1.5 text-right">Rate per Tank</th>
                      <th className="py-2 px-1.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {normalizedItems.map((row) => (
                      <tr key={row.key} className="align-top">
                        <td className="py-2 px-1.5 text-center font-bold tabular-nums">{row.qty}</td>
                        <td className="py-2 px-1.5 font-bold text-slate-950">{row.details}</td>
                        <td className="py-2 px-1.5 text-slate-700 break-words">{row.measurement}</td>
                        <td className="py-2 px-1.5 text-right text-slate-700 tabular-nums whitespace-nowrap">
                          {row.capacity}
                        </td>
                        <td className="py-2 px-1.5 text-right tabular-nums whitespace-nowrap">
                          {formatIndianRupees(toRupees(row.ratePaise))}
                        </td>
                        <td className="py-2 px-1.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">
                          {formatIndianRupees(toRupees(row.totalPaise))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              {/* D. Minimal Financial Summary (Zero Due Amount Displayed) */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-200 pt-2.5 text-xs">
                <div className="min-w-0">
                  <div
                    data-testid="invoice-amount-in-words"
                    className="font-bold text-slate-800 leading-snug break-words"
                  >
                    In Words: {amountInWords}
                  </div>
                </div>

                <div className="space-y-1 sm:ml-auto sm:w-64">
                  <div className="flex justify-between gap-2 text-slate-700">
                    <span>Subtotal</span>
                    <span className="font-bold text-slate-950 tabular-nums">
                      {formatIndianRupees(toRupees(invoice.subtotalPaise))}
                    </span>
                  </div>
                  {invoice.discountPaise > 0 && (
                    <div className="flex justify-between gap-2 text-slate-700">
                      <span>Discount</span>
                      <span className="font-bold tabular-nums">
                        - {formatIndianRupees(toRupees(invoice.discountPaise))}
                      </span>
                    </div>
                  )}
                  {extraChargesList.length > 0 ? (
                    extraChargesList.map((ec, ecIdx) => (
                      <div key={ec.id || ecIdx} className="flex justify-between gap-2 text-slate-700">
                        <span className="truncate">{ec.description || 'Extra Charge'}</span>
                        <span className="font-bold tabular-nums shrink-0">
                          + {formatIndianRupees(toRupees(ec.amountPaise))}
                        </span>
                      </div>
                    ))
                  ) : extraChargesTotalPaise > 0 ? (
                    <div className="flex justify-between gap-2 text-slate-700">
                      <span>Extra Charges</span>
                      <span className="font-bold tabular-nums">
                        + {formatIndianRupees(toRupees(extraChargesTotalPaise))}
                      </span>
                    </div>
                  ) : null}
                  {taxPaise > 0 && (
                    <div className="flex justify-between gap-2 text-slate-700">
                      <span>Tax</span>
                      <span className="font-bold tabular-nums">
                        {formatIndianRupees(toRupees(taxPaise))}
                      </span>
                    </div>
                  )}
                  <div className="bg-orange-600 text-white px-2.5 py-1.5 rounded-lg flex justify-between items-center font-black text-sm">
                    <span>Grand Total</span>
                    <span data-testid="invoice-grand-total" className="tabular-nums">
                      {formatIndianRupees(toRupees(invoice.totalPaise))}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 font-bold text-slate-900 pt-0.5">
                    <span>Paid Amount</span>
                    <span className="tabular-nums">
                      {formatIndianRupees(toRupees(invoice.paidPaise))}
                    </span>
                  </div>
                </div>
              </section>

              {/* E. Our Service (Left) and Authorised Signatory Signature (Right) on the SAME Horizontal Line */}
              <section
                data-testid="invoice-service-signature-row"
                className="border-t border-slate-200 pt-2.5 flex flex-row items-start justify-between gap-3"
              >
                <div
                  data-testid="invoice-our-service"
                  className="flex-1 min-w-0 text-left text-[11px] text-slate-700 space-y-0.5"
                >
                  {servicesList.length > 0 && (
                    <>
                      <div className="font-bold text-slate-900 uppercase tracking-wide text-[10px]">
                        Our Service
                      </div>
                      <div className="leading-snug break-words">{servicesList.join(', ')}</div>
                    </>
                  )}
                </div>

                <div
                  data-testid="invoice-signature-section"
                  className="shrink-0 w-44 ml-auto text-right flex flex-col justify-end items-end"
                >
                  <div className="text-[10px] font-black uppercase tracking-wider text-orange-700 mb-1">
                    AUTHORISED SIGNATORY
                  </div>
                  {branding.signatureDataUrl ? (
                    <img
                      src={branding.signatureDataUrl}
                      alt="Authorised Signature"
                      className="h-11 w-auto max-w-[140px] object-contain ml-auto mb-1"
                    />
                  ) : (
                    <div className="h-10 w-full" aria-hidden="true" />
                  )}
                  <div className="w-44 border-t border-slate-400 pt-1 text-xs font-bold text-slate-950 text-right ml-auto break-words">
                    {companyName}
                  </div>
                </div>
              </section>

              {/* F. Single-Line Centered Footer */}
              <footer
                data-testid="invoice-footer-message"
                className="border-t border-slate-200 pt-2 text-center text-[11px] sm:text-xs font-semibold text-slate-600 whitespace-nowrap overflow-hidden text-ellipsis"
              >
                {footerText}
              </footer>
            </article>
          ) : (
            /* THERMAL RECEIPT SHEET — Compact 80mm / 58mm Service Bill Layout */
            <article
              id="vws-printable-invoice"
              data-invoice-layout="thermal"
              data-paper-size={paperSize}
              style={{ maxWidth: `${paperSpec.previewMaxWidthPx}px` }}
              className={`mx-auto w-full bg-white border border-orange-200 shadow-md rounded-xl ${
                is58 ? 'p-2 text-[10px] space-y-1.5' : 'p-2.5 text-xs space-y-2'
              } text-slate-950 font-sans print:border-0 print:shadow-none print:rounded-none print:text-black`}
            >
              <div className="h-1 w-full bg-orange-600 rounded-full print:bg-black" />

              {/* A. Centered Company Header with Franchisee */}
              <header className="text-center space-y-0.5 border-b border-dashed border-slate-300 pb-2 print:border-black">
                {branding.logoDataUrl ? (
                  <img
                    src={branding.logoDataUrl}
                    alt={`${companyName} Logo`}
                    className="h-10 w-auto max-w-[110px] object-contain mx-auto"
                  />
                ) : (
                  <div className="w-9 h-9 mx-auto bg-orange-600 print:bg-black rounded-lg flex items-center justify-center">
                    <Droplets className="w-4 h-4 text-white" />
                  </div>
                )}

                <div
                  className={`font-black tracking-tight text-slate-950 print:text-black break-words ${
                    is58 ? 'text-xs' : 'text-sm'
                  }`}
                >
                  {companyName}
                </div>

                {franchiseDisplay && (
                  <div
                    data-testid="invoice-franchisee-info"
                    className="text-[10.5px] font-bold text-slate-800 print:text-black break-words"
                  >
                    {franchiseDisplay}
                  </div>
                )}

                {branding.serviceAreas && (
                  <div className="text-[10.5px] text-slate-700 print:text-black leading-snug break-words">
                    {branding.serviceAreas}
                  </div>
                )}

                {branding.phoneNumber && (
                  <div className="text-[10.5px] font-bold text-slate-900 print:text-black">
                    Mob: {branding.phoneNumber}
                  </div>
                )}
              </header>

              <div className="text-center border-b border-dashed border-slate-300 pb-1 print:border-black">
                <span className="text-xs font-black tracking-wider text-orange-600 print:text-black uppercase">
                  Service Bill
                </span>
              </div>

              {/* B. Compact Left-Aligned Receipt & Customer Info */}
              <section className="space-y-0.5 text-[11px] text-left border-b border-dashed border-slate-300 pb-2 print:border-black break-words">
                <div>
                  <span className="text-slate-600 print:text-black">Receipt No.: </span>
                  <strong className="font-mono text-slate-950 print:text-black break-all">
                    {invoice.invoiceNumber || 'Pending'}
                  </strong>
                </div>
                {typeof siteNumber === 'number' && siteNumber > 0 && (
                  <div>
                    <span className="text-slate-600 print:text-black">Site No: </span>
                    <strong className="font-mono text-slate-950 print:text-black">#{siteNumber}</strong>
                  </div>
                )}
                <div>
                  <span className="text-slate-600 print:text-black">Receipt Date: </span>
                  <span className="font-semibold text-slate-950 print:text-black tabular-nums">
                    {dateText}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 print:text-black">Customer: </span>
                  <strong className="text-slate-950 print:text-black break-words">
                    {formatCustomerDisplayName(invoice.customerName, invoice.customerPrefix)}
                  </strong>
                </div>
                {invoice.customerLocation && (
                  <div className="text-slate-800 print:text-black break-words">
                    Address: {invoice.customerLocation}
                  </div>
                )}
                {invoice.customerContact && (
                  <div className="text-slate-900 print:text-black font-semibold">
                    Mobile: {invoice.customerContact}
                  </div>
                )}
                <div>
                  <span className="text-slate-600 print:text-black">Payment Mode: </span>
                  <strong className="text-slate-950 print:text-black">{invoice.paymentMode}</strong>
                </div>
              </section>

              {/* C. Mandatory Compact 6-Column Billing Table */}
              <section className="border-b border-dashed border-slate-300 pb-2 print:border-black">
                <table
                  className={`w-full border-collapse table-fixed ${
                    is58 ? 'text-[8.5px]' : 'text-[9.5px]'
                  }`}
                >
                  <thead>
                    <tr className="bg-orange-600 text-white print:bg-black print:text-white font-bold leading-tight">
                      <th className="py-1 px-0.5 text-center w-[9%]">Qty</th>
                      <th className="py-1 px-0.5 text-left w-[14%]">Details</th>
                      <th className="py-1 px-0.5 text-left w-[22%]">Measurement</th>
                      <th className="py-1 px-0.5 text-right w-[17%]">Capacity</th>
                      <th className="py-1 px-0.5 text-right w-[19%]">Rate per Tank</th>
                      <th className="py-1 px-0.5 text-right w-[19%]">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 print:divide-black">
                    {normalizedItems.map((row) => (
                      <tr key={row.key} className="align-top leading-tight">
                        <td className="py-1.5 px-0.5 text-center font-bold tabular-nums">{row.qty}</td>
                        <td className="py-1.5 px-0.5 font-bold text-slate-950 print:text-black break-words">
                          {row.details}
                        </td>
                        <td className="py-1.5 px-0.5 text-slate-700 print:text-black break-words">
                          {row.measurement}
                        </td>
                        <td className="py-1.5 px-0.5 text-right text-slate-700 print:text-black tabular-nums break-words">
                          {row.capacity}
                        </td>
                        <td className="py-1.5 px-0.5 text-right tabular-nums break-all">
                          {formatIndianRupees(toRupees(row.ratePaise))}
                        </td>
                        <td className="py-1.5 px-0.5 text-right font-bold tabular-nums break-all">
                          {formatIndianRupees(toRupees(row.totalPaise))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              {/* D. Financial Summary (Zero Due Amount Displayed) */}
              <section className="space-y-1.5 text-[11px] border-b border-dashed border-slate-300 pb-2.5 print:border-black">
                <div className="flex justify-between gap-2 text-slate-700 print:text-black">
                  <span>Subtotal</span>
                  <span className="font-bold text-slate-950 print:text-black tabular-nums">
                    {formatIndianRupees(toRupees(invoice.subtotalPaise))}
                  </span>
                </div>

                {invoice.discountPaise > 0 && (
                  <div className="flex justify-between gap-2 text-slate-700 print:text-black">
                    <span>Discount</span>
                    <span className="font-bold tabular-nums">
                      - {formatIndianRupees(toRupees(invoice.discountPaise))}
                    </span>
                  </div>
                )}

                {extraChargesList.length > 0 ? (
                  extraChargesList.map((ec, ecIdx) => (
                    <div key={ec.id || ecIdx} className="flex justify-between gap-2 text-slate-700 print:text-black">
                      <span className="truncate">{ec.description || 'Extra Charge'}</span>
                      <span className="font-bold tabular-nums shrink-0">
                        + {formatIndianRupees(toRupees(ec.amountPaise))}
                      </span>
                    </div>
                  ))
                ) : extraChargesTotalPaise > 0 ? (
                  <div className="flex justify-between gap-2 text-slate-700 print:text-black">
                    <span>Extra Charges</span>
                    <span className="font-bold tabular-nums">
                      + {formatIndianRupees(toRupees(extraChargesTotalPaise))}
                    </span>
                  </div>
                ) : null}

                {taxPaise > 0 && (
                  <div className="flex justify-between gap-2 text-slate-700 print:text-black">
                    <span>Tax</span>
                    <span className="font-bold tabular-nums">
                      {formatIndianRupees(toRupees(taxPaise))}
                    </span>
                  </div>
                )}

                <div className="bg-orange-600 text-white print:bg-white print:text-black print:border-y print:border-black px-2.5 py-1.5 rounded-lg print:rounded-none flex justify-between items-center font-black text-sm">
                  <span>Grand Total</span>
                  <span data-testid="invoice-grand-total" className="tabular-nums">
                    {formatIndianRupees(toRupees(invoice.totalPaise))}
                  </span>
                </div>

                <div className="flex justify-between gap-2 font-bold text-slate-900 print:text-black pt-0.5">
                  <span>Paid Amount</span>
                  <span className="tabular-nums">
                    {formatIndianRupees(toRupees(invoice.paidPaise))}
                  </span>
                </div>

                <div
                  data-testid="invoice-amount-in-words"
                  className="text-[10px] font-bold text-slate-700 print:text-black leading-snug pt-0.5 break-words"
                >
                  In Words: {amountInWords}
                </div>
              </section>

              {/* E. Our Service (Left) and Signature (Right) on the SAME Horizontal Line */}
              <section
                data-testid="invoice-service-signature-row"
                className="pt-2 border-t border-dashed border-slate-300 print:border-black flex flex-row items-start justify-between gap-2"
              >
                <div
                  data-testid="invoice-our-service"
                  className="flex-1 min-w-0 text-left space-y-0.5"
                >
                  {servicesList.length > 0 && (
                    <>
                      <div
                        className={`font-bold text-slate-900 print:text-black uppercase tracking-wide ${
                          is58 ? 'text-[8.5px]' : 'text-[9.5px]'
                        }`}
                      >
                        Our Service
                      </div>
                      <div
                        className={`text-slate-700 print:text-black leading-tight break-words ${
                          is58 ? 'text-[8px]' : 'text-[9.5px]'
                        }`}
                      >
                        {servicesList.join(', ')}
                      </div>
                    </>
                  )}
                </div>

                <div
                  data-testid="invoice-signature-section"
                  className={`shrink-0 ml-auto text-right flex flex-col justify-end items-end ${
                    is58 ? 'w-28' : 'w-36'
                  }`}
                >
                  <div
                    className={`font-black uppercase tracking-wider text-orange-700 print:text-black mb-0.5 ${
                      is58 ? 'text-[8.5px]' : 'text-[9.5px]'
                    }`}
                  >
                    AUTHORISED SIGNATORY
                  </div>
                  {branding.signatureDataUrl ? (
                    <img
                      src={branding.signatureDataUrl}
                      alt="Authorised Signature"
                      className="h-9 w-auto max-w-[115px] object-contain ml-auto mb-0.5"
                    />
                  ) : (
                    <div className="h-8 w-full" aria-hidden="true" />
                  )}
                  <div
                    className={`w-full border-t border-slate-500 print:border-black pt-0.5 font-bold text-slate-950 print:text-black text-right break-words ${
                      is58 ? 'text-[9.5px]' : 'text-[10.5px]'
                    }`}
                  >
                    {companyName}
                  </div>
                </div>
              </section>

              {/* F. Single-Line Footer */}
              <footer
                data-testid="invoice-footer-message"
                className={`border-t border-dashed border-slate-300 pt-1.5 text-center font-semibold text-slate-700 print:border-black print:text-black whitespace-nowrap overflow-hidden text-ellipsis ${
                  is58 ? 'text-[8.5px]' : 'text-[10px]'
                }`}
              >
                {footerText}
              </footer>
            </article>
          )}
        </div>

        {/* Bottom Action Controls */}
        <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          {mode === 'site-entry-preview' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <button
                type="button"
                data-testid="site-preview-back-btn"
                onClick={() => setShowBackConfirm(true)}
                disabled={savingConfirm}
                className="px-3.5 py-2 rounded-xl bg-slate-200/80 hover:bg-slate-300/80 disabled:opacity-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <span>Back</span>
              </button>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onEditDetails || onClose}
                  disabled={savingConfirm}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Details</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onConfirmAndSave?.()}
                  disabled={savingConfirm || !onConfirmAndSave}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold shadow-md shadow-sky-600/20 inline-flex items-center gap-1.5"
                >
                  {savingConfirm ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Generating Service Bill...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Generate Service Bill</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenSiteRecord && (
                  <button
                    type="button"
                    onClick={() => onOpenSiteRecord(invoice)}
                    className="px-3 py-2 rounded-xl bg-slate-200/80 hover:bg-slate-300/80 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Open Site Record</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => void handlePrint()}
                  disabled={downloadingPdf || sharingPdf || printingReceipt}
                  className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {printingReceipt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Printer className="w-3.5 h-3.5" />
                  )}
                  <span>Print</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleWhatsAppShare()}
                  disabled={downloadingPdf || sharingPdf || printingReceipt}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={handleSharePdf}
                  disabled={downloadingPdf || sharingPdf || printingReceipt}
                  className="px-3 py-2 rounded-xl bg-white border border-sky-300 hover:bg-sky-50 disabled:opacity-50 text-sky-800 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {sharingPdf ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Preparing Share...</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share PDF</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={downloadingPdf || sharingPdf || printingReceipt}
                  className="px-3 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {downloadingPdf ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generating PDF...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </>
                  )}
                </button>

                {isDraftPreview && onGenerateInvoice && (
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={generating}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm inline-flex items-center gap-1.5"
                  >
                    {generating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving Bill...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Generate &amp; Save Bill</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {showBackConfirm && mode === 'site-entry-preview' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Leave Site Preview"
          data-testid="site-preview-back-confirm-dialog"
          className="fixed inset-0 z-[70] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                Save entered site details before leaving?
              </h3>
              <button
                type="button"
                onClick={() => setShowBackConfirm(false)}
                aria-label="Stay on Site Preview"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="site-preview-back-exit-btn"
                disabled={savingConfirm}
                onClick={() => {
                  setShowBackConfirm(false);
                  if (onExitPreview) {
                    onExitPreview();
                  } else {
                    onClose();
                  }
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
              >
                Exit
              </button>
              <button
                type="button"
                data-testid="site-preview-back-save-btn"
                disabled={savingConfirm}
                onClick={() => {
                  setShowBackConfirm(false);
                  if (onSaveSiteWithoutBill) {
                    void onSaveSiteWithoutBill();
                  } else {
                    onEditDetails?.();
                  }
                }}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
