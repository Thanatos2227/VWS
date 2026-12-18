import React, { useState } from 'react';
import { Calendar, FileSpreadsheet, FileText, AlertTriangle, Loader2 } from 'lucide-react';
import { validateDateRange } from '../../services/excelService';

interface DateRangeExportBarProps {
  title: string;
  subtitle?: string;
  defaultStartDate: string;
  defaultEndDate: string;
  matchingCount: (startDate: string, endDate: string) => number;
  onExportExcel: (startDate: string, endDate: string) => Promise<void>;
  onExportPdf: (startDate: string, endDate: string) => Promise<void>;
}

export const DateRangeExportBar: React.FC<DateRangeExportBarProps> = ({
  title,
  subtitle,
  defaultStartDate,
  defaultEndDate,
  matchingCount,
  onExportExcel,
  onExportPdf
}) => {
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [endDate, setEndDate] = useState(defaultEndDate);
  const [exportingType, setExportingType] = useState<'excel' | 'pdf' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  let validCount = 0;
  let rangeError: string | null = null;
  try {
    validateDateRange(startDate, endDate);
    validCount = matchingCount(startDate, endDate);
  } catch (err) {
    rangeError = err instanceof Error ? err.message : 'Invalid date range.';
  }

  const handleExcel = async () => {
    setErrorMsg(null);
    try {
      validateDateRange(startDate, endDate);
      setExportingType('excel');
      await onExportExcel(startDate, endDate);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExportingType(null);
    }
  };

  const handlePdf = async () => {
    setErrorMsg(null);
    try {
      validateDateRange(startDate, endDate);
      setExportingType('pdf');
      await onExportPdf(startDate, endDate);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportingType(null);
    }
  };

  return (
    <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
        <div>
          <h2 className="text-xs sm:text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
            <span>{title}</span>
          </h2>
          {subtitle && <p className="text-[11px] text-slate-500">{subtitle}</p>}
        </div>
        {!rangeError && (
          <span className="text-[11px] font-bold text-sky-700 bg-sky-50 px-2.5 py-0.5 rounded-full border border-sky-200 self-start sm:self-auto">
            {validCount} {validCount === 1 ? 'record' : 'records'} in range
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
        <div>
          <label className="block text-[11px] font-bold text-slate-700 mb-1">
            Start Date
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setErrorMsg(null);
            }}
            aria-label="Export Start Date"
            className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:border-sky-500"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-700 mb-1">
            End Date
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setErrorMsg(null);
            }}
            aria-label="Export End Date"
            className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:border-sky-500"
          />
        </div>

        <button
          type="button"
          onClick={handleExcel}
          disabled={Boolean(rangeError) || exportingType !== null}
          className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          {exportingType === 'excel' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileSpreadsheet className="w-3.5 h-3.5" />
          )}
          <span>Export as Excel</span>
        </button>

        <button
          type="button"
          onClick={handlePdf}
          disabled={Boolean(rangeError) || exportingType !== null}
          className="w-full py-2 px-3 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          {exportingType === 'pdf' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileText className="w-3.5 h-3.5" />
          )}
          <span>Export as PDF</span>
        </button>
      </div>

      {(rangeError || errorMsg) && (
        <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-600" />
          <span>{errorMsg || rangeError}</span>
        </div>
      )}
    </div>
  );
};
