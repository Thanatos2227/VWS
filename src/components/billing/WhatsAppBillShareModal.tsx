import React, { useEffect, useState } from 'react';
import type { BusinessBrandingConfig, InvoiceRecord } from '../../types/database';
import { applyBrandingToInvoice } from '../../services/invoiceService';
import { downloadInvoicePdf } from '../../services/pdfService';
import { formatCustomerDisplayName } from '../../utils/customerPrefix';
import { describeFileSaveOutcome } from '../../utils/fileDownloader';
import { formatIsoDateToDisplayDDMMYYYY } from '../../utils/kolkataDate';
import { formatIndianRupees, toRupees } from '../../utils/money';
import { loadPreferredInvoiceLayout, loadPreferredThermalPaperSize } from '../../utils/thermalPrint';
import {
  buildInvoiceWhatsAppMessage,
  shareInvoicePdfViaWhatsApp,
  type BillWhatsAppShareResult
} from '../../utils/whatsappBillShare';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  X
} from 'lucide-react';

interface WhatsAppBillShareModalProps {
  isOpen: boolean;
  invoice: InvoiceRecord | null;
  branding?: BusinessBrandingConfig | null;
  onClose: () => void;
}

export const WhatsAppBillShareModal: React.FC<WhatsAppBillShareModalProps> = ({
  isOpen,
  invoice,
  branding,
  onClose
}) => {
  const [phoneInput, setPhoneInput] = useState<string>('');
  const [messageText, setMessageText] = useState<string>('');
  const [sharing, setSharing] = useState<boolean>(false);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [shareResult, setShareResult] = useState<BillWhatsAppShareResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !invoice) return;
    setPhoneInput(invoice.customerContact || '');
    setMessageText(buildInvoiceWhatsAppMessage(invoice, branding));
    setSharing(false);
    setDownloading(false);
    setShareResult(null);
    setErrorMsg(null);
    setStatusMsg(null);
  }, [isOpen, invoice, branding]);

  if (!isOpen || !invoice) return null;

  const effectiveInvoice = applyBrandingToInvoice(invoice, branding);
  const customerLabel = formatCustomerDisplayName(
    effectiveInvoice.customerName,
    effectiveInvoice.customerPrefix
  );
  const receiptDate = formatIsoDateToDisplayDDMMYYYY(effectiveInvoice.invoiceDate);
  const layout = loadPreferredInvoiceLayout();
  const paperSize = loadPreferredThermalPaperSize();

  const handleConfirmSend = async () => {
    if (sharing || downloading) return;
    setSharing(true);
    setErrorMsg(null);
    setStatusMsg('Preparing Service Bill PDF for WhatsApp...');
    try {
      const res = await shareInvoicePdfViaWhatsApp({
        invoice: effectiveInvoice,
        branding,
        customerPhone: phoneInput,
        shareMessage: messageText,
        layout,
        paperSize
      });
      setShareResult(res);
      if (res.status === 'SHARE_FAILED') {
        setErrorMsg(res.message);
        setStatusMsg(null);
      } else {
        setStatusMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to prepare Service Bill PDF.');
      setStatusMsg(null);
    } finally {
      setSharing(false);
    }
  };

  const handleDownloadPdfOnly = async () => {
    if (sharing || downloading) return;
    setDownloading(true);
    setErrorMsg(null);
    try {
      const saveRes = await downloadInvoicePdf(effectiveInvoice, { layout, paperSize });
      setStatusMsg(describeFileSaveOutcome(saveRes));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenFallbackWhatsAppChat = () => {
    if (!shareResult?.fallbackWhatsAppUrl) return;
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(shareResult.fallbackWhatsAppUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Send Bill on WhatsApp — ${customerLabel}`}
      data-testid="whatsapp-bill-share-modal"
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-emerald-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
                Send Bill on WhatsApp
              </h2>
              <p className="text-[11px] text-slate-600 truncate">
                Receipt #{effectiveInvoice.invoiceNumber} • {receiptDate}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close WhatsApp share modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-black text-slate-900 text-sm truncate">{customerLabel}</span>
              <span className="font-black text-emerald-700 text-sm tabular-nums shrink-0">
                {formatIndianRupees(toRupees(effectiveInvoice.totalPaise))}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
              <span>Mode: {effectiveInvoice.paymentMode}</span>
              <span>Paid: {formatIndianRupees(toRupees(effectiveInvoice.paidPaise))}</span>
              <span>PDF: {layout === 'minimal' ? 'Minimal A4' : `Thermal ${paperSize}`}</span>
            </div>
          </div>

          <div>
            <label
              htmlFor="whatsapp-bill-phone-input"
              className="block text-xs font-bold text-slate-700 mb-1"
            >
              Customer Mobile Number
            </label>
            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="whatsapp-bill-phone-input"
                type="tel"
                data-testid="whatsapp-bill-phone-input"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Customer mobile number"
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="whatsapp-bill-message-input"
              className="block text-xs font-bold text-slate-700 mb-1"
            >
              Bill Message Preview
            </label>
            <textarea
              id="whatsapp-bill-message-input"
              rows={5}
              data-testid="whatsapp-bill-message-input"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 outline-none focus:bg-white focus:border-emerald-500 resize-y"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!errorMsg && statusMsg && (
            <div
              role="status"
              data-testid="whatsapp-bill-share-status"
              className={`p-2.5 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                shareResult?.status === 'WHATSAPP_OPENED' ||
                shareResult?.status === 'ANDROID_SHARE_FALLBACK_OPENED'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0 flex-1">
                <p>{statusMsg}</p>
                {shareResult?.status === 'WHATSAPP_UNAVAILABLE_FALLBACK' && (
                  <button
                    type="button"
                    data-testid="whatsapp-bill-open-chat-fallback-btn"
                    onClick={handleOpenFallbackWhatsAppChat}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open WhatsApp Chat</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadPdfOnly()}
            disabled={sharing || downloading}
            className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>Download PDF</span>
          </button>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl text-slate-600 hover:bg-slate-200/70 text-xs font-bold"
            >
              Close
            </button>
            <button
              type="button"
              data-testid="whatsapp-bill-confirm-send-btn"
              onClick={() => void handleConfirmSend()}
              disabled={sharing || downloading}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              {sharing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageCircle className="w-3.5 h-3.5" />}
              <span>Confirm &amp; Send PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
