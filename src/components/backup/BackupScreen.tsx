import React, { useCallback, useEffect, useState } from 'react';
import {
  BackupExportScope,
  DailyAccountsRecord,
  SiteRecord
} from '../../types/database';
import { downloadExcelWorkbook } from '../../services/excelService';
import { FileSaveResult, saveFileToDevice } from '../../utils/fileDownloader';
import {
  BACKUP_SCHEMA_VERSION,
  buildSelectedYearLocalCacheBackup,
  BuiltJsonBackupResult,
  dryRunValidateLocalBackup,
  executeConfirmedLocalRestore,
  exportCompleteDatabaseJson,
  listRecentBackupHistory
} from '../../services/backupExportService';
import {
  SqliteBackupRepository,
  type LocalBackupMetadataSummary,
  type RestoreDryRunSummary
} from '../../repositories';
import { AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION } from '../../repositories/sqlite/sqliteBackupRepository';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  Info,
  Loader2,
  RotateCcw,
  Share2,
  ShieldCheck,
  Upload
} from 'lucide-react';

interface BackupScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  onRestoreComplete?: () => Promise<void> | void;
}

function getBackupStatusBadge(localExportDone: boolean): {
  status: 'LOCAL_EXPORT' | 'READY';
  label: string;
  toneClass: string;
} {
  if (localExportDone) {
    return {
      status: 'LOCAL_EXPORT',
      label: 'Local Backup & SHA-256 Verified',
      toneClass: 'bg-emerald-50 border-emerald-200 text-emerald-800'
    };
  }
  return {
    status: 'READY',
    label: 'Offline Local Storage Active',
    toneClass: 'bg-sky-50 border-sky-200 text-sky-800'
  };
}

export const BackupScreen: React.FC<BackupScreenProps> = ({
  selectedYear,
  sites,
  accounts,
  onRestoreComplete
}) => {
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportingJson, setExportingJson] = useState<boolean>(false);
  const [lastExcelDownloadTime, setLastExcelDownloadTime] = useState<string | null>(null);
  const [lastJsonDumpTime, setLastJsonDumpTime] = useState<string | null>(null);
  const [lastSha256, setLastSha256] = useState<string | null>(null);
  const [lastFileSizeBytes, setLastFileSizeBytes] = useState<number | null>(null);
  const [lastScope, setLastScope] = useState<BackupExportScope | null>(null);
  const [lastTotalDocs, setLastTotalDocs] = useState<number | null>(null);
  const [lastJsonSaveDetail, setLastJsonSaveDetail] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [saveOutcomeNotice, setSaveOutcomeNotice] = useState<string | null>(null);
  const [recentBackups, setRecentBackups] = useState<LocalBackupMetadataSummary[]>([]);
  const [lastBuiltJson, setLastBuiltJson] = useState<BuiltJsonBackupResult | null>(null);

  const [restoreJsonText, setRestoreJsonText] = useState<string>('');
  const [restoreExpectedSha, setRestoreExpectedSha] = useState<string>('');
  const [dryRunResult, setDryRunResult] = useState<RestoreDryRunSummary | null>(null);
  const [restoreConfirmationText, setRestoreConfirmationText] = useState<string>('');
  const [validatingRestore, setValidatingRestore] = useState<boolean>(false);
  const [executingRestore, setExecutingRestore] = useState<boolean>(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);

  const loadBackupHistory = useCallback(async () => {
    try {
      const items = await listRecentBackupHistory(10);
      setRecentBackups(items);
    } catch {
      // SQLite may be uninitialized in standalone render unit tests
    }
  }, []);

  useEffect(() => {
    void loadBackupHistory();
  }, [loadBackupHistory]);

  const badge = getBackupStatusBadge(Boolean(lastJsonDumpTime));

  const describeSaveLocation = (res: FileSaveResult, label: string): string => {
    if (res.saveMethod === 'NATIVE_FILESYSTEM') {
      const base = `${label} saved natively to Android Documents (${res.path || 'VWS_Backups'})`;
      return res.shareCancelled ? `${base}; share sheet was cancelled.` : `${base}.`;
    }
    if (res.fallbackFromNative) {
      return `${label} saved via browser download fallback (native Android Documents save unavailable${res.nativeError ? `: ${res.nativeError}` : ''}).`;
    }
    return `${label} saved via browser download.`;
  };

  const handleDownloadExcel = async (shareAfterSave: boolean = false) => {
    setExportingExcel(true);
    setExportError(null);
    setExportNotice(null);
    setSaveOutcomeNotice(null);
    try {
      const excelRes = await downloadExcelWorkbook(
        {
          calendarYears: [selectedYear],
          sitesByYear: { [selectedYear]: sites },
          accountsByYear: { [selectedYear]: accounts }
        },
        {
          shareAfterSave,
          shareTitle: `VWS ${selectedYear} Annual Excel Workbook`,
          preventOverwrite: true
        }
      );
      setLastExcelDownloadTime(new Date().toLocaleTimeString('en-IN'));
      setSaveOutcomeNotice(describeSaveLocation(excelRes, 'Excel Workbook'));
    } catch (err: any) {
      console.error('Excel download failed:', err);
      setExportError(err?.message || 'Failed to generate Excel workbook.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleDownloadJsonDump = async (shareAfterSave: boolean = false) => {
    setExportingJson(true);
    setExportError(null);
    setExportNotice(null);
    setSaveOutcomeNotice(null);

    try {
      let built: BuiltJsonBackupResult;
      let partialCacheWarning: string | null = null;
      try {
        built = await exportCompleteDatabaseJson(new SqliteBackupRepository());
      } catch (fullErr: any) {
        built = await buildSelectedYearLocalCacheBackup({
          selectedYear,
          sites,
          accounts
        });
        partialCacheWarning = `Complete SQLite database export unavailable (${fullErr?.message || 'offline'}); saved selected-year (${selectedYear}) local cache only (NOT a full database backup).`;
      }

      const jsonRes = await saveFileToDevice(built.fileName, built.jsonString, 'application/json', {
        shareAfterSave,
        shareTitle: `VWS Backup ${built.fileName}`,
        preventOverwrite: true
      });
      if (!jsonRes.success) {
        throw new Error(jsonRes.error || 'Failed to save JSON backup file to device.');
      }

      const targetJsonName = jsonRes.fileName || built.fileName;
      const shaContent = `${built.sha256Hex}  ${targetJsonName}\n`;
      const shaRes = await saveFileToDevice(`${targetJsonName}.sha256`, shaContent, 'text/plain', {
        preventOverwrite: true
      });

      setLastBuiltJson(built);
      setLastSha256(built.sha256Hex);
      setLastFileSizeBytes(built.fileSizeBytes);
      setLastScope(built.payload.meta.scope);
      setLastTotalDocs(built.payload.manifest.totalDocuments);
      setLastJsonDumpTime(new Date().toLocaleTimeString('en-IN'));
      void loadBackupHistory();

      const jsonLoc = describeSaveLocation(jsonRes, 'Backup JSON');
      setLastJsonSaveDetail(jsonLoc);

      if (!shaRes.success) {
        const partialMsg = `${jsonLoc} However, saving companion checksum file (${targetJsonName}.sha256) failed: ${shaRes.error || 'Unknown write error'}.`;
        setExportNotice(partialCacheWarning ? `${partialCacheWarning} ${partialMsg}` : partialMsg);
        setSaveOutcomeNotice(partialMsg);
      } else {
        const shaLoc = describeSaveLocation(shaRes, 'Checksum (.sha256)');
        if (partialCacheWarning) {
          setExportNotice(partialCacheWarning);
        }
        setSaveOutcomeNotice(`${jsonLoc} ${shaLoc}`);
      }
    } catch (err: any) {
      console.error('JSON dump failed:', err);
      setExportError(err?.message || 'Failed to generate database JSON dump.');
    } finally {
      setExportingJson(false);
    }
  };

  const handleShareLastBackup = async () => {
    if (!lastBuiltJson) return;
    setExportError(null);
    setSaveOutcomeNotice(null);
    try {
      const shareRes = await saveFileToDevice(
        lastBuiltJson.fileName,
        lastBuiltJson.jsonString,
        'application/json',
        {
          shareAfterSave: true,
          shareTitle: `VWS Backup ${lastBuiltJson.fileName}`,
          preventOverwrite: true
        }
      );
      if (!shareRes.success) {
        throw new Error(shareRes.error || 'Failed to export backup copy for sharing.');
      }
      setSaveOutcomeNotice(describeSaveLocation(shareRes, 'Backup Share Copy'));
    } catch (err: any) {
      setExportError(err?.message || 'Failed to share backup file.');
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center font-bold">
              <Database className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Backup &amp; Local Export Center
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 break-words">
            Selected-year Excel workbooks &amp; verified complete database JSON exports (Schema v{BACKUP_SCHEMA_VERSION}).
          </p>
        </div>

        <div
          data-testid="backup-status-badge"
          className={`px-3 py-1.5 border rounded-xl text-xs font-bold flex items-center gap-2 shrink-0 ${badge.toneClass}`}
        >
          {badge.status === 'LOCAL_EXPORT' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <Info className="w-4 h-4 shrink-0" />
          )}
          <span>{badge.label}</span>
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-2xl text-xs font-medium flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{exportError}</span>
        </div>
      )}

      {exportNotice && (
        <div
          role="status"
          className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl text-xs font-medium flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{exportNotice}</span>
        </div>
      )}

      {saveOutcomeNotice && !exportNotice && (
        <div
          data-testid="backup-save-outcome"
          role="status"
          className="p-3.5 bg-sky-50 border border-sky-200 text-sky-900 rounded-2xl text-xs font-medium flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <span>{saveOutcomeNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm flex flex-col justify-between space-y-4 sm:space-y-5 min-w-0">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 shrink-0 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shadow-sm">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                  Type 1 • Selected-Year Spreadsheet ({selectedYear})
                </span>
                <h2 className="font-bold text-slate-900 text-sm sm:text-base break-all">
                  Vetri_Water_Solutions.xlsx
                </h2>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Local Excel (.xlsx) workbook containing partitioned sheets (<span className="font-mono">{selectedYear} - Site Details</span> &amp; <span className="font-mono">{selectedYear} - Accounts</span>) with Excel formulas and calculated totals.
            </p>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-[11px] text-slate-600 space-y-1">
              <div className="flex items-center justify-between">
                <span>Export Scope:</span>
                <strong className="text-slate-800">Calendar Year {selectedYear} Only</strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Active Customer Sites:</span>
                <strong className="text-slate-800">{sites.filter((s) => s.isLatestValidVersion && !s.isDeleted).length} records</strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Daily Account Days:</span>
                <strong className="text-slate-800">{accounts.length} days</strong>
              </div>
              {lastExcelDownloadTime && (
                <div className="flex items-center justify-between text-emerald-700 pt-1 font-semibold">
                  <span>Last Saved Locally:</span>
                  <span>{lastExcelDownloadTime}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleDownloadExcel(false)}
              disabled={exportingExcel}
              className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2"
            >
              {exportingExcel ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generating Excel Workbook...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download {selectedYear} Excel (.xlsx)</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleDownloadExcel(true)}
              disabled={exportingExcel}
              title="Export & Share Excel workbook"
              aria-label={`Share ${selectedYear} Excel workbook`}
              className="px-3.5 py-3 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 border border-emerald-200 font-bold rounded-xl text-xs inline-flex items-center gap-1.5 shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>
          </div>
        </div>

        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm flex flex-col justify-between space-y-4 sm:space-y-5 min-w-0">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 shrink-0 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center shadow-sm">
                <Database className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 block">
                  Type 2 • Complete Database JSON + Manifest
                </span>
                <h2 className="font-bold text-slate-900 text-sm sm:text-base">
                  Complete Database JSON Dump
                </h2>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Exports all years of sites (active, superseded corrections, soft-deleted), customers, daily accounts &amp; nested audit logs, invoices, branding, reminders, and recovery metadata with document IDs preserved (secrets excluded) and a companion SHA-256 file.
            </p>

            <div className="p-3 bg-sky-50/70 rounded-xl border border-sky-100 text-[11px] text-slate-600 space-y-1">
              <div className="flex items-center justify-between">
                <span>Selected-Year Site Cache:</span>
                <strong className="text-slate-800">{sites.length} loaded ({selectedYear})</strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Last Export Scope:</span>
                <strong className="text-slate-800">
                  {lastScope === 'COMPLETE_DATABASE'
                    ? 'Complete Database'
                    : lastScope === 'SELECTED_YEAR_LOCAL_CACHE'
                      ? `${selectedYear} Local Cache Only`
                      : 'Not yet exported'}
                </strong>
              </div>
              {lastTotalDocs !== null && (
                <div className="flex items-center justify-between">
                  <span>Exported Documents:</span>
                  <strong className="text-slate-800">{lastTotalDocs} documents ({lastFileSizeBytes} bytes)</strong>
                </div>
              )}
              {lastJsonDumpTime && (
                <div className="flex items-center justify-between text-sky-800 pt-1 font-semibold">
                  <span>Last Local Export Saved:</span>
                  <span>{lastJsonDumpTime}</span>
                </div>
              )}
              {lastJsonSaveDetail && (
                <div className="text-[10px] text-slate-600 pt-0.5 break-words">
                  {lastJsonSaveDetail}
                </div>
              )}
              {lastSha256 && (
                <div className="pt-1">
                  <span className="text-[10px] text-slate-400 block font-semibold">Exported File SHA-256:</span>
                  <span className="font-mono text-[9px] text-slate-700 break-all select-all">
                    {lastSha256}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleDownloadJsonDump(false)}
              disabled={exportingJson}
              className="flex-1 py-3 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 disabled:opacity-50 text-white font-bold rounded-xl text-xs sm:text-sm shadow-md shadow-sky-600/20 transition-all flex items-center justify-center gap-2"
            >
              {exportingJson ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Exporting Complete Database &amp; Hashing...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Export Complete JSON &amp; SHA-256</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => (lastBuiltJson ? handleShareLastBackup() : handleDownloadJsonDump(true))}
              disabled={exportingJson}
              title="Copy / Share JSON backup to external storage"
              aria-label="Share JSON backup copy"
              className="px-3.5 py-3 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-sky-800 border border-sky-200 font-bold rounded-xl text-xs inline-flex items-center gap-1.5 shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-slate-700 shrink-0" />
            <h3 className="font-bold text-slate-900 text-sm">
              Offline Device Backup Folder &amp; Integrity Summary
            </h3>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">
            100% Local Offline SQLite Mode
          </span>
        </div>

        <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-[11px] text-amber-950">
          <strong>Owner Responsibility:</strong> Local backups remain strictly on this phone (never automatically uploaded to cloud storage). Share or copy verified backups to external USB/computer storage regularly to protect against phone loss or uninstallation.
        </div>

        <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-slate-200 font-mono text-[11px] sm:text-xs text-slate-700 leading-relaxed space-y-1.5">
          <div className="font-bold text-slate-800">Local Android Export Folder: Documents / VWS_Backups /</div>
          <div className="pl-3 sm:pl-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5">
            <span className="font-semibold text-slate-800 break-all">├── Vetri_Water_Solutions.xlsx</span>
            <span className="text-slate-500 text-[10px] sm:text-xs">Selected-Year Spreadsheet</span>
          </div>
          <div className="pl-3 sm:pl-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5">
            <span className="font-semibold text-slate-800">├── VWS_Complete_Database_Dump_*.json</span>
            <span className="text-slate-500 text-[10px] sm:text-xs">Complete Offline SQLite JSON Snapshot</span>
          </div>
          <div className="pl-3 sm:pl-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5">
            <span className="font-semibold text-slate-800">└── *.json.sha256</span>
            <span className="text-slate-500 text-[10px] sm:text-xs">Companion SHA-256 Checksum Manifest</span>
          </div>
        </div>
      </div>

      <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-amber-700 shrink-0" />
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                Offline Restore &amp; Dry-Run Verification
              </h3>
              <p className="text-[11px] text-slate-500">
                Validates schema version, SHA-256 checksum, and record counts before touching SQLite.
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
            Explicit Confirmation Required
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Load Backup JSON File (.json)
            </label>
            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer">
              <Upload className="w-4 h-4 text-sky-600" />
              <span>Select .json Backup File</span>
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  const txt = await f.text();
                  setRestoreJsonText(txt);
                  setDryRunResult(null);
                  setRestoreError(null);
                  setRestoreSuccess(null);
                }}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Expected SHA-256 Checksum (Paste or Load .sha256)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="Paste 64-character SHA-256 hex (recommended)"
                value={restoreExpectedSha}
                onChange={(e) => {
                  setRestoreExpectedSha(e.target.value);
                  setDryRunResult(null);
                }}
                className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono outline-none focus:bg-white focus:border-sky-500"
              />
              <label className="px-2.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0">
                <span>.sha256</span>
                <input
                  type="file"
                  accept=".sha256,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    const txt = await f.text();
                    const firstToken = txt.trim().split(/\s+/)[0] || '';
                    setRestoreExpectedSha(firstToken);
                    setDryRunResult(null);
                  }}
                />
              </label>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Backup JSON Payload Preview / Paste
          </label>
          <textarea
            rows={4}
            placeholder="Loaded or pasted VWS offline JSON backup payload..."
            value={restoreJsonText}
            onChange={(e) => {
              setRestoreJsonText(e.target.value);
              setDryRunResult(null);
            }}
            className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-mono outline-none focus:bg-white focus:border-sky-500"
          />
        </div>

        {restoreError && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 font-medium">
            {restoreError}
          </div>
        )}
        {restoreSuccess && (
          <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-semibold">
            {restoreSuccess}
          </div>
        )}

        {dryRunResult && (
          <div
            data-testid="backup-dry-run-summary"
            className={`p-3.5 rounded-2xl border text-xs space-y-2.5 ${
              dryRunResult.valid
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-red-50/70 border-red-200 text-red-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Dry-Run Status: {dryRunResult.valid ? 'VALID FOR RESTORE' : 'INVALID / BLOCKED'}
              </span>
              <span className="font-mono text-[11px]">
                v{dryRunResult.schemaVersion} (SQLite v{dryRunResult.sqliteSchemaVersion ?? '?'}) • {dryRunResult.scope}
              </span>
            </div>

            <div className="flex flex-wrap gap-3 text-[11px]">
              <span>
                File SHA-256: <strong>{dryRunResult.checksumVerified ? 'VERIFIED' : 'NOT VERIFIED'}</strong>
              </span>
              <span>
                Canonical Payload Hash:{' '}
                <strong>{dryRunResult.canonicalChecksumVerified ? 'VERIFIED' : 'ABSENT / NOT VERIFIED'}</strong>
              </span>
              {dryRunResult.migratedFromVersion && (
                <span className="text-sky-900 font-semibold">
                  Explicit Schema Migration: v{dryRunResult.migratedFromVersion} → v{BACKUP_SCHEMA_VERSION}
                </span>
              )}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-bold">Backup Record Counts (to Restore):</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(dryRunResult.recordCounts).map(([tbl, count]) => (
                  <span key={tbl} className="px-2 py-0.5 rounded bg-white/80 border border-slate-200 font-mono text-[10px]">
                    {tbl}: {count}
                  </span>
                ))}
              </div>
            </div>

            {dryRunResult.existingRecordCounts && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold">Existing Live SQLite Counts (to be Replaced):</div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(dryRunResult.existingRecordCounts).map(([tbl, count]) => (
                    <span key={tbl} className="px-2 py-0.5 rounded bg-white/60 border border-slate-200 font-mono text-[10px]">
                      {tbl}: {count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {dryRunResult.unsupportedData && dryRunResult.unsupportedData.length > 0 && (
              <div className="text-[11px] font-semibold text-red-800">
                Unsupported Data Detected: {dryRunResult.unsupportedData.join(', ')}
              </div>
            )}

            {dryRunResult.warnings.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                {dryRunResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={validatingRestore || !restoreJsonText.trim()}
            onClick={async () => {
              setValidatingRestore(true);
              setRestoreError(null);
              setRestoreSuccess(null);
              try {
                const summary = await dryRunValidateLocalBackup(
                  restoreJsonText,
                  restoreExpectedSha.trim() || undefined
                );
                setDryRunResult(summary);
              } catch (err) {
                setRestoreError(err instanceof Error ? err.message : 'Dry-run validation failed.');
              } finally {
                setValidatingRestore(false);
              }
            }}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
          >
            {validatingRestore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            <span>Run Dry-Run Validation</span>
          </button>

          {dryRunResult?.valid && (
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <input
                type="text"
                placeholder={`Type "${AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION}" to confirm`}
                value={restoreConfirmationText}
                onChange={(e) => setRestoreConfirmationText(e.target.value)}
                className="flex-1 min-w-[180px] px-3 py-2 bg-amber-50 border border-amber-300 rounded-xl text-xs font-bold text-slate-900 outline-none"
              />
              <button
                type="button"
                disabled={
                  executingRestore ||
                  restoreConfirmationText.trim() !== AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION
                }
                onClick={async () => {
                  if (
                    !confirm(
                      'Replace current local SQLite records with this verified backup snapshot? Existing records will be overwritten inside an atomic transaction.'
                    )
                  ) {
                    return;
                  }
                  setExecutingRestore(true);
                  setRestoreError(null);
                  setRestoreSuccess(null);
                  try {
                    const outcome = await executeConfirmedLocalRestore({
                      rawJson: restoreJsonText,
                      expectedSha256Hex: restoreExpectedSha.trim() || undefined,
                      confirmationText: restoreConfirmationText
                    });

                    let emergencyMsg = '';
                    if (outcome.emergencyBackup) {
                      try {
                        const emRes = await saveFileToDevice(
                          outcome.emergencyBackup.fileName,
                          outcome.emergencyBackup.jsonString,
                          'application/json',
                          { preventOverwrite: true }
                        );
                        if (emRes.success) {
                          emergencyMsg = ` Pre-restore emergency snapshot saved (${emRes.fileName || outcome.emergencyBackup.fileName}).`;
                        }
                      } catch {
                        // Emergency file write is best-effort after atomic commit
                      }
                    }

                    setRestoreConfirmationText('');
                    setDryRunResult(null);
                    setRestoreSuccess(
                      `Database restored cleanly (Schema v${outcome.schemaVersion}${
                        outcome.migratedFromVersion ? `, migrated from v${outcome.migratedFromVersion}` : ''
                      }). Reloaded ${Object.values(outcome.restoredCounts).reduce((a, b) => a + b, 0)} rows.${emergencyMsg}`
                    );
                    await loadBackupHistory();
                    await onRestoreComplete?.();
                  } catch (err) {
                    setRestoreError(err instanceof Error ? err.message : 'Database restore failed.');
                  } finally {
                    setExecutingRestore(false);
                  }
                }}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
              >
                {executingRestore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>Confirm &amp; Restore Database</span>
              </button>
            </div>
          )}
        </div>

        {recentBackups.length > 0 && (
          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="text-xs font-bold text-slate-700">Recent Backup &amp; Restore History (Documents/VWS_Backups)</div>
            <div className="space-y-1.5">
              {recentBackups.slice(0, 8).map((item) => {
                const totalRows = Object.values(item.recordCounts || {}).reduce((s, c) => s + Number(c || 0), 0);
                const sizeKb = (item.fileSizeBytes / 1024).toFixed(1);
                return (
                  <div
                    key={item.backupId}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 px-3 py-2 rounded-lg border border-slate-100"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{item.fileName}</div>
                      <div className="text-[10px] text-slate-500">
                        {new Date(item.createdAt).toLocaleString('en-IN')} • v{item.schemaVersion} • {sizeKb} KB ({item.fileSizeBytes} B) • {totalRows} rows
                      </div>
                    </div>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 shrink-0">
                      {item.status} • SHA {item.sha256Checksum.slice(0, 10)}...
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
<<<<<<< HEAD
=======

      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <HardDrive className="w-5 h-5 text-slate-700" />
          <h3 className="font-bold text-slate-900 text-sm">
            Google Drive Storage Topology & Indefinite Retention
          </h3>
        </div>

        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 font-mono text-xs text-slate-700 leading-relaxed">
          <div>My Google Drive /</div>
          <div className="mt-1 ml-2 border-l border-slate-300 pl-3 space-y-1">
            <div className="break-words">└── Vetri Water Solutions /</div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-2 sm:pl-4">
              <span className="break-all">├── Vetri_Water_Solutions.xlsx</span>
              <span className="break-words">&lt;-- Master Live Workbook (Always latest)</span>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-2 sm:pl-4">
              <span className="break-all">├── Backups /</span>
              <span className="break-words">&lt;-- Type 1: Versioned Excel Snapshots</span>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-2 sm:pl-4">
              <span className="break-all">└── Database_Backups /</span>
              <span className="break-words">&lt;-- Type 2: Complete JSON Dumps (Retained Forever)</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <strong className="text-slate-800 block mb-0.5">Autonomous Cron:</strong>
            <span>Nightly at 23:00 IST via Cloud Scheduler (Firebase Blaze free tier).</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <strong className="text-slate-800 block mb-0.5">Quota Monitoring:</strong>
            <span>Alerts owner at 80% (12 GB) and 90% (13.5 GB) of 15 GB shared storage.</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <strong className="text-slate-800 block mb-0.5">Non-Blocking:</strong>
            <span>Drive token expiration never blocks core database operations or billing.</span>
          </div>
        </div>
      </div>

>>>>>>> origin/master
    </div>
  );
};
