import React, { useEffect, useState } from 'react';
import type { BusinessBrandingData } from '../../types/database';
import type { NextDueEntry } from '../../utils/nextDue';
import { describeFileSaveOutcome, saveFileToDevice } from '../../utils/fileDownloader';
import {
  buildServiceReminderCardContent,
  generateServiceReminderJpeg,
  type GeneratedServiceReminderJpeg
} from '../../utils/serviceReminderJpeg';
import {
  buildWhatsAppChatUrl,
  shareServiceReminderJpeg,
  type ReminderShareResult
} from '../../utils/whatsappReminderShare';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  Share2,
  UserCheck,
  X
} from 'lucide-react';

export interface ServiceReminderModalProps {
  isOpen: boolean;
  entry: NextDueEntry | null;
  branding?: Partial<BusinessBrandingData> | null;
  onClose: () => void;
  onConfirmReminderSent?: (entry: NextDueEntry) => void;
}

export const ServiceReminderModal: React.FC<ServiceReminderModalProps> = ({
  isOpen,
  entry,
  branding,
  onClose,
  onConfirmReminderSent
}) => {
  const [generating, setGenerating] = useState(false);
  const [jpeg, setJpeg] = useState<GeneratedServiceReminderJpeg | null>(null);
  const [messageText, setMessageText] = useState('');
  const [sharing, setSharing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [shareResult, setShareResult] = useState<ReminderShareResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);

  useEffect(() => {
    if (!isOpen || !entry) {
      setJpeg(null);
      setShareResult(null);
      setStatusMessage(null);
      setErrorMessage(null);
      return;
    }

    let active = true;
    setGenerating(true);
    setShareResult(null);
    setStatusMessage(null);
    setErrorMessage(null);

    const previewContent = buildServiceReminderCardContent(entry, branding);
    setMessageText(previewContent.whatsappPrefillMessage);

    generateServiceReminderJpeg(entry, branding)
      .then((generated) => {
        if (!active) return;
        setJpeg(generated);
        setMessageText(generated.content.whatsappPrefillMessage);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to generate Service Reminder JPEG.'
        );
      })
      .finally(() => {
        if (active) setGenerating(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, entry, branding]);

  if (!isOpen || !entry) return null;

  const content = jpeg?.content || buildServiceReminderCardContent(entry, branding);
  const fallbackChatUrl =
    shareResult?.fallbackWhatsAppUrl ||
    buildWhatsAppChatUrl(entry.contactNumber, messageText);

  const handleShare = async () => {
    if (!entry || sharing || downloading) return;
    setSharing(true);
    setErrorMessage(null);
    setStatusMessage('Preparing reminder JPEG and opening share options...');
    try {
      const targetJpeg = jpeg || (await generateServiceReminderJpeg(entry, branding));
      if (!jpeg) setJpeg(targetJpeg);

      const res = await shareServiceReminderJpeg({
        jpeg: targetJpeg,
        customerPhone: entry.contactNumber,
        shareMessage: messageText
      });
      setShareResult(res);
      if (res.status === 'SHARE_FAILED') {
        setErrorMessage(res.message);
        setStatusMessage(null);
      } else {
        setStatusMessage(res.message);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to share reminder JPEG.');
      setStatusMessage(null);
    } finally {
      setSharing(false);
    }
  };

  const handleDownloadJpeg = async () => {
    if (!entry || sharing || downloading) return;
    setDownloading(true);
    setErrorMessage(null);
    try {
      const targetJpeg = jpeg || (await generateServiceReminderJpeg(entry, branding));
      if (!jpeg) setJpeg(targetJpeg);
      const res = await saveFileToDevice(targetJpeg.fileName, targetJpeg.blob, 'image/jpeg');
      if (res.success) {
        setStatusMessage(describeFileSaveOutcome(res));
      } else {
        setErrorMessage(res.error || 'Failed to download JPEG reminder.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to download JPEG.');
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(messageText);
      }
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2000);
    } catch {
      // Ignore clipboard unavailability
    }
  };

  const handleOpenFallbackChat = () => {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(fallbackChatUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto">
      <div
        role="dialog"
        aria-label={`Service Reminder JPEG — ${content.customerDisplayName}`}
        data-testid="service-reminder-modal"
        className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-2xl max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
              Service Reminder JPEG &amp; WhatsApp Share
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              {content.customerDisplayName} • {content.siteLabel} • {content.serviceCycleShort}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close service reminder modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4">
          {shareResult && (
            <div
              data-testid="reminder-share-lifecycle-banner"
              className={`p-3 rounded-2xl border text-xs flex items-start gap-2.5 ${
                shareResult.status === 'SHARE_COMPLETED'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : shareResult.status === 'SHARE_CANCELLED'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : shareResult.status === 'WHATSAPP_UNAVAILABLE_FALLBACK'
                      ? 'bg-sky-50 border-sky-200 text-sky-900'
                      : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {shareResult.status === 'SHARE_COMPLETED' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0 flex-1">
                <div className="font-black uppercase tracking-wide text-[10px]">
                  {shareResult.status === 'SHARE_COMPLETED'
                    ? 'Share Sheet Completed — Awaiting Manual Confirmation'
                    : shareResult.status === 'SHARE_CANCELLED'
                      ? 'Sharing Cancelled'
                      : shareResult.status === 'WHATSAPP_UNAVAILABLE_FALLBACK'
                        ? 'WhatsApp Fallback Ready'
                        : 'Share Failed'}
                </div>
                <p className="font-medium leading-snug">{shareResult.message}</p>
              </div>
            </div>
          )}

          {!shareResult && statusMessage && (
            <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-medium">
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div role="alert" className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            <div className="md:col-span-6 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span>JPEG Preview ({jpeg?.width || 1080}×{jpeg?.height || 1350} px)</span>
                <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px]">
                  No Billing Info
                </span>
              </div>

              {generating ? (
                <div className="aspect-[4/5] w-full rounded-2xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
                  <span>Generating Service Reminder JPEG...</span>
                </div>
              ) : jpeg && !jpeg.usedFallbackEncoder ? (
                <div className="rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-white">
                  <img
                    src={jpeg.dataUrl}
                    alt={`Service Reminder for ${content.customerDisplayName}`}
                    data-testid="service-reminder-jpeg-img"
                    className="w-full h-auto block"
                  />
                </div>
              ) : (
                <div
                  data-testid="service-reminder-card-preview"
                  className="rounded-2xl border border-slate-200 shadow-sm overflow-hidden bg-white text-xs"
                >
                  <div className="bg-gradient-to-r from-sky-700 via-sky-600 to-teal-600 p-3.5 text-white border-b-4 border-orange-500 flex items-center gap-3">
                    {content.logoDataUrl ? (
                      <img
                        src={content.logoDataUrl}
                        alt={content.companyName}
                        className="w-11 h-11 rounded-xl bg-white object-contain p-1 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-white text-sky-600 flex items-center justify-center shrink-0">
                        <Droplets className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="font-black text-sm leading-tight truncate">{content.companyName}</div>
                      {content.franchiseLabel && (
                        <div className="text-[10px] font-bold text-amber-200 truncate">{content.franchiseLabel}</div>
                      )}
                      <div className="text-[10px] text-sky-100 truncate">{content.serviceAreas}</div>
                      <div className="text-[10px] font-bold">Helpline: {content.businessPhone}</div>
                    </div>
                  </div>

                  <div className="p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="px-2.5 py-0.5 rounded-full bg-orange-600 text-white font-black text-[10px]">
                        {content.headerBadge}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 font-bold text-[10px]">
                        {content.serviceCycleTitle}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[9px] font-bold uppercase text-sky-700">Upcoming Due Date</div>
                        <div className="text-base font-black text-slate-900 tabular-nums">{content.nextDueDateDisplay}</div>
                      </div>
                      <div className="text-right text-[10px] text-slate-600">
                        <div>Cycle: <strong>{content.serviceCycleShort}</strong></div>
                        <div>Previous: <strong>{content.lastCompletedDateDisplay}</strong></div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl border border-slate-200 space-y-1">
                      <div className="text-[9px] font-bold uppercase text-slate-400">Customer &amp; Site Details</div>
                      <div className="font-black text-slate-900 text-sm">{content.customerDisplayName}</div>
                      <div className="text-slate-700 font-semibold">
                        {content.siteLabel} • Mobile: {content.customerPhone}
                      </div>
                      <div className="text-slate-600 text-[11px]">{content.siteAddress}</div>
                      <div className="text-sky-700 font-semibold text-[11px]">
                        Last Completed Service: {content.lastCompletedDateDisplay}
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-orange-50 border border-orange-200 space-y-1">
                      <div className="text-[9px] font-bold uppercase text-orange-700">Service Reminder Message</div>
                      <p className="text-[11px] text-slate-800 leading-relaxed">{content.politeMessage}</p>
                    </div>

                    <div className="pt-1.5 border-t border-slate-100 text-center space-y-0.5 text-[10px] text-slate-600">
                      {content.servicesSummary && (
                        <div className="font-semibold text-sky-700">Services: {content.servicesSummary}</div>
                      )}
                      <div className="font-bold text-slate-800">{content.companyName} • Call {content.businessPhone}</div>
                      <div>{content.thankYouFooter}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="md:col-span-6 space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="whatsapp-reminder-message-input"
                    className="text-[11px] font-bold text-slate-700"
                  >
                    Prefilled Polite WhatsApp Caption
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCopyMessage()}
                    className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold inline-flex items-center gap-1"
                  >
                    {copiedMsg ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedMsg ? 'Copied' : 'Copy Text'}</span>
                  </button>
                </div>
                <textarea
                  id="whatsapp-reminder-message-input"
                  rows={8}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 leading-relaxed outline-none focus:bg-white focus:border-sky-500"
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="font-bold text-slate-800 flex items-center justify-between">
                  <span>Current Tracking Status</span>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-black">
                    {entry.statusLabel}
                  </span>
                </div>
                {entry.contactNumber && (
                  <div className="text-[11px] text-slate-600 inline-flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400" />
                    <span>Customer Mobile: {entry.contactNumber}</span>
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  data-testid="reminder-modal-share-btn"
                  disabled={generating || sharing || downloading}
                  onClick={() => void handleShare()}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
                >
                  {sharing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
                  <span>{sharing ? 'Opening Share Sheet...' : 'Share JPEG via WhatsApp / Android'}</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="reminder-modal-download-btn"
                    disabled={generating || sharing || downloading}
                    onClick={() => void handleDownloadJpeg()}
                    className="py-2 px-3 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 font-bold rounded-xl text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    <span>Download JPEG</span>
                  </button>

                  <button
                    type="button"
                    data-testid="reminder-modal-fallback-chat-btn"
                    onClick={handleOpenFallbackChat}
                    className="py-2 px-3 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 font-bold rounded-xl text-xs inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp Chat</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>

                {onConfirmReminderSent && (
                  <button
                    type="button"
                    data-testid="reminder-modal-confirm-sent-btn"
                    onClick={() => onConfirmReminderSent(entry)}
                    className={`w-full py-2 px-4 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                      entry.isReminderSent
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
                        : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                    }`}
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>
                      {entry.isReminderSent
                        ? 'Confirmed: Reminder Sent (Click to Reset)'
                        : 'Confirm & Mark Reminder Sent'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
