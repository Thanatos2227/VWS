import React, { useEffect, useState } from 'react';
import { InvoiceRecord } from '../../types/database';
import { formatIndianRupees, toRupees } from '../../utils/money';
import { describeFileSaveOutcome } from '../../utils/fileDownloader';
import { downloadInvoicePdf } from '../../services/pdfService';
import { normalizeBusinessBranding } from '../../services/brandingService';
import {
  X,
  Download,
  Share2,
  Printer,
  CheckCircle2,
  Loader2,
  Droplets,
  Building2,
  AlertTriangle
} from 'lucide-react';

interface InvoicePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: InvoiceRecord | null;
  isDraftPreview: boolean;
  onGenerateInvoice?: () => Promise<void>;
  onOpenSiteRecord?: (invoice: InvoiceRecord) => void;
}

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  isOpen,
  onClose,
  invoice,
  isDraftPreview,
  onGenerateInvoice,
  onOpenSiteRecord
}) => {
  const [generating, setGenerating] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setStatusMsg(null);
    setGenerating(false);
    setDownloadingPdf(false);
    setSharingPdf(false);
  }, [isOpen, invoice?.invoiceId]);

  if (!isOpen || !invoice) return null;

  const branding = normalizeBusinessBranding(invoice.brandingSnapshot);
  const parsedDate = new Date(invoice.invoiceDateTimeIso || invoice.invoiceDate);
  const formattedDateTime = !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : invoice.invoiceDate || 'N/A';

  const handleGenerate = async () => {
    if (!onGenerateInvoice || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onGenerateInvoice();
      setStatusMsg(`Invoice #${invoice.invoiceNumber} generated and saved locally.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate invoice.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf || sharingPdf) return;
    setDownloadingPdf(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saveRes = await downloadInvoicePdf(invoice);
      setStatusMsg(describeFileSaveOutcome(saveRes));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSharePdf = async () => {
    if (downloadingPdf || sharingPdf) return;
    setSharingPdf(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saveRes = await downloadInvoicePdf(invoice, {
        shareAfterSave: true,
        shareTitle: `VWS Invoice #${invoice.invoiceNumber}`
      });
      setStatusMsg(describeFileSaveOutcome(saveRes));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to share PDF.');
    } finally {
      setSharingPdf(false);
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto print:static print:bg-white print:p-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-3xl max-h-[94dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden print:max-h-none print:shadow-none print:border-0 print:rounded-none">
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50 print:hidden">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
              {isDraftPreview
                ? `Invoice Preview — Bill #${invoice.invoiceNumber}`
                : `Generated Invoice — #${invoice.invoiceNumber}`}
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              {isDraftPreview
                ? 'Review customer, tanks, rates, and branding before saving invoice.'
                : 'Saved invoice retains its original branding and signature snapshot.'}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice preview"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-slate-100/70 print:bg-white print:p-0 print:overflow-visible">
          {errorMsg && (
            <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2 print:hidden">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusMsg && (
            <div className="mb-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2 print:hidden">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="font-semibold">{statusMsg}</span>
            </div>
          )}

          <article
            id="vws-printable-invoice"
            className="bg-white rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-7 space-y-5 font-sans text-slate-900 print:border-0 print:shadow-none print:p-2"
          >
            <div className="h-1.5 w-full bg-gradient-to-r from-sky-600 to-cyan-500 rounded-full" />

            {/* A. Business Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div className="flex items-start gap-3 min-w-0">
                {branding.logoDataUrl ? (
                  <img
                    src={branding.logoDataUrl}
                    alt={`${branding.businessName} Logo`}
                    className="h-12 sm:h-14 w-auto max-w-[110px] object-contain rounded-lg shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 shrink-0 bg-gradient-to-tr from-sky-600 to-cyan-500 rounded-xl flex items-center justify-center shadow-sm">
                    <Droplets className="w-7 h-7 text-white" />
                  </div>
                )}

                <div className="min-w-0">
                  <div className="text-base sm:text-xl font-black text-slate-900 leading-tight break-words">
                    {branding.brandTagline || branding.businessName}
                  </div>
                  <div className="text-xs font-bold text-sky-700 mt-0.5">
                    {branding.franchiseLabel}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">{branding.serviceAreas}</div>
                  <div className="text-xs font-semibold text-slate-700">
                    Phone: {branding.phoneNumber}
                  </div>
                </div>
              </div>

              <div className="sm:text-right shrink-0">
                <div className="text-xl sm:text-2xl font-black tracking-tight text-sky-700">
                  INVOICE
                </div>
                <div className="text-xs text-slate-700 mt-1 space-y-0.5">
                  <div>
                    <span className="text-slate-500">Invoice No: </span>
                    <strong className="font-mono">{invoice.invoiceNumber}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Date &amp; Time: </span>
                    <strong>{formattedDateTime}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Service Date: </span>
                    <strong>{invoice.invoiceDate}</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* B. Invoice / Customer Information */}
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700">
                    Bill To
                  </span>
                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800 border border-sky-200">
                    Customer ID: {invoice.customerId || 'Pending Assignment'}
                  </span>
                </div>
                <div className="text-sm sm:text-base font-black text-slate-900 break-words">
                  {invoice.customerName}
                </div>
                <div className="text-xs text-slate-600 break-words">
                  {invoice.customerLocation}
                </div>
                <div className="text-xs text-slate-700 font-semibold">
                  Mobile: {invoice.customerContact || 'N/A'}
                </div>
              </div>

              <div className="sm:text-right text-xs space-y-1 shrink-0">
                <div>
                  <span className="text-slate-500">Payment Mode: </span>
                  <span className="font-bold text-slate-900">{invoice.paymentMode}</span>
                </div>
                <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Paid in Full
                </span>
              </div>
            </div>

            {/* C. Itemized Billing Table */}
            <div>
              <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-sky-600 text-white font-bold">
                      <th className="py-2.5 px-3">Item</th>
                      <th className="py-2.5 px-3 text-center w-16">Qty</th>
                      <th className="py-2.5 px-3 text-right w-28">Rate</th>
                      <th className="py-2.5 px-3 text-right w-28">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoice.items.map((item) => (
                      <tr key={item.tankIndex} className="even:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-medium text-slate-800">
                          {item.description}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                          {item.qty}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {formatIndianRupees(toRupees(item.ratePaise))}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                          {formatIndianRupees(toRupees(item.amountPaise))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile card representation for table */}
              <div className="sm:hidden border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                <div className="bg-sky-600 text-white px-3 py-2 text-xs font-bold flex items-center justify-between">
                  <span>Itemized Tank Services</span>
                  <span>Amount</span>
                </div>
                {invoice.items.map((item) => (
                  <div key={item.tankIndex} className="p-3 space-y-1 text-xs">
                    <div className="font-bold text-slate-900 break-words">{item.description}</div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span>
                        Qty: <strong>{item.qty}</strong> • Rate:{' '}
                        <strong>{formatIndianRupees(toRupees(item.ratePaise))}</strong>
                      </span>
                      <span className="font-black text-slate-900">
                        {formatIndianRupees(toRupees(item.amountPaise))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* D. Totals */}
            <div className="flex justify-end">
              <div className="w-full sm:w-72 bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-bold text-slate-900">
                    {formatIndianRupees(toRupees(invoice.subtotalPaise))}
                  </span>
                </div>
                {invoice.discountPaise > 0 && (
                  <div className="flex items-center justify-between text-amber-700">
                    <span>Discount</span>
                    <span className="font-bold">
                      - {formatIndianRupees(toRupees(invoice.discountPaise))}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 text-sm font-black text-sky-800">
                  <span>Total</span>
                  <span>{formatIndianRupees(toRupees(invoice.totalPaise))}</span>
                </div>
                <div className="flex items-center justify-between text-emerald-700 font-bold">
                  <span>Paid</span>
                  <span>{formatIndianRupees(toRupees(invoice.paidPaise))}</span>
                </div>
                <div className="flex items-center justify-between text-slate-800 font-bold">
                  <span>Due</span>
                  <span>{formatIndianRupees(toRupees(invoice.duePaise))}</span>
                </div>
              </div>
            </div>

            {/* E. Footer */}
            <div className="border-t border-slate-200 pt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-black text-slate-900">Our Services:</div>
                <ul className="text-xs text-slate-600 space-y-0.5 list-disc list-inside">
                  {branding.servicesList.map((srv, i) => (
                    <li key={i}>{srv}</li>
                  ))}
                </ul>
              </div>

              <div className="sm:text-right flex flex-col sm:items-end">
                {branding.signatureDataUrl ? (
                  <img
                    src={branding.signatureDataUrl}
                    alt="Authorized Signature"
                    className="h-12 w-auto max-w-[160px] object-contain mb-1"
                  />
                ) : (
                  <div className="h-10" />
                )}
                <div className="w-40 border-t border-slate-400 pt-1 text-xs font-bold text-slate-800 sm:text-right">
                  {branding.authorizedSignatoryLabel || 'Authorized Signatory'}
                </div>
              </div>
            </div>

            <div className="text-center pt-2 border-t border-slate-100 space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-sky-700">
                {branding.thankYouMessage || 'Thank you for your business!'}
              </div>
              <div className="text-[11px] text-slate-500">
                {branding.businessName} • {branding.serviceAreas} • Ph: {branding.phoneNumber}
              </div>
            </div>
          </article>
        </div>

        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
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

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={handleSharePdf}
              disabled={downloadingPdf || sharingPdf}
              className="px-3.5 py-2 rounded-xl bg-white border border-sky-300 hover:bg-sky-50 disabled:opacity-50 text-sky-800 text-xs font-bold inline-flex items-center gap-1.5"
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
              disabled={downloadingPdf || sharingPdf}
              className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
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
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm inline-flex items-center gap-1.5"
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
        </div>
      </div>
    </div>
  );
};
