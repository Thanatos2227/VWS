import React, { useCallback, useEffect, useState } from 'react';
import { OfflineSiteService } from '../../services/standalone/offlineSiteService';
import type { SiteRecord, TankType } from '../../types/database';
import { formatIndianRupees, calculateFinalValue, toRupees } from '../../utils/money';
import { calculateTankCapacityLitres } from '../../utils/tank';
import { getKolkataDateString, getKolkataYear } from '../../utils/kolkataDate';
import { Plus, Trash2, RotateCcw, Edit3, CheckCircle2, AlertTriangle, History } from 'lucide-react';

interface SiteDetailsVerticalSliceProps {
  siteService: OfflineSiteService;
}

interface TankFormRow {
  tankType: TankType;
  length: string;
  breadth: string;
  height: string;
}

export const SiteDetailsVerticalSlice: React.FC<SiteDetailsVerticalSliceProps> = ({ siteService }) => {
  const [selectedYear, setSelectedYear] = useState<number>(() => getKolkataYear());
  const [view, setView] = useState<'active' | 'recycle'>('active');
  const [activeSites, setActiveSites] = useState<SiteRecord[]>([]);
  const [deletedSites, setDeletedSites] = useState<SiteRecord[]>([]);
  const [historyRecords, setHistoryRecords] = useState<SiteRecord[] | null>(null);
  const [editingSite, setEditingSite] = useState<SiteRecord | null>(null);

  const [workDate, setWorkDate] = useState<string>(() => getKolkataDateString());
  const [customerName, setCustomerName] = useState('');
  const [location, setLocation] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [paymentMode, setPaymentMode] = useState<'Cash' | 'Online'>('Cash');
  const [billValue, setBillValue] = useState('');
  const [discount, setDiscount] = useState('0');
  const [correctionReason, setCorrectionReason] = useState('');
  const [tanks, setTanks] = useState<TankFormRow[]>([
    { tankType: 'OHT', length: '6', breadth: '4', height: '4' }
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const reloadSites = useCallback(async () => {
    try {
      const [active, deleted] = await Promise.all([
        siteService.listActiveSitesByYear(selectedYear),
        siteService.listRecycleBinSites()
      ]);
      setActiveSites(active);
      setDeletedSites(deleted);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load site records from SQLite.');
    }
  }, [selectedYear, siteService]);

  useEffect(() => {
    void reloadSites();
  }, [reloadSites]);

  const resetForm = () => {
    setEditingSite(null);
    setWorkDate(getKolkataDateString());
    setCustomerName('');
    setLocation('');
    setContactNumber('');
    setBillNumber('');
    setPaymentMode('Cash');
    setBillValue('');
    setDiscount('0');
    setCorrectionReason('');
    setTanks([{ tankType: 'OHT', length: '6', breadth: '4', height: '4' }]);
  };

  const startCorrection = (site: SiteRecord) => {
    setEditingSite(site);
    setWorkDate(site.workDate);
    setCustomerName(site.customerName);
    setLocation(site.location);
    setContactNumber(site.contactNumber);
    setBillNumber(site.billNumber);
    setPaymentMode(site.paymentMode);
    setBillValue(String(toRupees(site.billValuePaise)));
    setDiscount(String(toRupees(site.discountPaise)));
    setCorrectionReason('');
    setTanks(
      site.tanks.map((t) => ({
        tankType: t.tankType,
        length: String(t.length),
        breadth: String(t.breadth),
        height: String(t.height)
      }))
    );
    setView('active');
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const billNum = Number(billValue || 0);
  const discNum = Number(discount || 0);
  const previewCalc = calculateFinalValue(billNum, discNum);
  const totalPreviewLitres = tanks.reduce((sum, t) => {
    return (
      sum +
      calculateTankCapacityLitres({
        length: Number(t.length) || 0,
        breadth: Number(t.breadth) || 0,
        height: Number(t.height) || 0
      })
    );
  }, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    setSubmitting(true);

    try {
      const payload = {
        workDate,
        customerName,
        location,
        contactNumber,
        billNumber,
        paymentMode,
        billValueRupees: Number(billValue),
        discountRupees: Number(discount || 0),
        correctionReason: editingSite ? correctionReason : undefined,
        tanks: tanks.map((t) => ({
          tankType: t.tankType,
          length: Number(t.length),
          breadth: Number(t.breadth),
          height: Number(t.height)
        }))
      };

      if (editingSite) {
        const updated = await siteService.correctSiteEntry(editingSite, payload);
        setStatusMsg(`Saved correction v${updated.version} for ${updated.customerName}.`);
      } else {
        const created = await siteService.createSiteEntry(payload);
        setStatusMsg(`Saved site #${created.sequenceNumber} (${created.customerId}) offline in SQLite.`);
      }
      resetForm();
      await reloadSites();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save site in SQLite.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSoftDelete = async (siteId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await siteService.softDeleteSite(siteId);
      setStatusMsg('Moved site record to offline Recycle Bin (30-day retention).');
      await reloadSites();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete site.');
    }
  };

  const handleRestore = async (siteId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await siteService.restoreSite(siteId);
      setStatusMsg('Restored site record from Recycle Bin.');
      await reloadSites();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to restore site.');
    }
  };

  const handleShowHistory = async (siteId: string) => {
    try {
      const versions = await siteService.getSiteVersionHistory(siteId);
      setHistoryRecords(versions);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load site history.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-3.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setView('active')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              view === 'active' ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Active Sites ({activeSites.length})
          </button>
          <button
            type="button"
            onClick={() => setView('recycle')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              view === 'recycle' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Recycle Bin ({deletedSites.length})
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <span>Year:</span>
          <input
            aria-label="Filter year"
            type="number"
            min={2000}
            max={2100}
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value) || getKolkataYear())}
            className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs"
          />
        </label>
      </div>

      {errorMsg && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{statusMsg}</span>
        </div>
      )}

      {view === 'active' && (
        <>
          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {editingSite ? `Correct Site (v${editingSite.version} -> v${editingSite.version + 1})` : 'New Site Entry (SQLite Offline)'}
              </h2>
              {editingSite && (
                <button type="button" onClick={resetForm} className="text-xs text-slate-500 underline">
                  Cancel Correction
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Work Date</span>
                <input
                  type="date"
                  required
                  value={workDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Physical Bill Number</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. VWS-101"
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Customer Name</span>
                <input
                  type="text"
                  required
                  placeholder="Customer or company name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Contact Number</span>
                <input
                  type="text"
                  required
                  placeholder="Phone number"
                  value={contactNumber}
                  onChange={(e) => setContactNumber(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs sm:col-span-2">
                <span className="font-medium text-slate-700">Location</span>
                <input
                  type="text"
                  required
                  placeholder="Area / city"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Tanks ({tanks.length}) — Total {totalPreviewLitres.toLocaleString('en-IN')} L (× 28.317)
                </span>
                <button
                  type="button"
                  onClick={() => setTanks((prev) => [...prev, { tankType: 'UG', length: '8', breadth: '6', height: '5' }])}
                  className="px-2.5 py-1 bg-sky-50 text-sky-700 rounded-lg text-xs font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Tank
                </button>
              </div>
              {tanks.map((tank, idx) => (
                <div key={idx} className="grid grid-cols-5 gap-2 items-end bg-slate-50 p-2 rounded-xl">
                  <select
                    aria-label={`Tank ${idx + 1} type`}
                    value={tank.tankType}
                    onChange={(e) => {
                      const next = [...tanks];
                      next[idx] = { ...next[idx], tankType: e.target.value as TankType };
                      setTanks(next);
                    }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                  >
                    <option value="OHT">OHT</option>
                    <option value="UG">UG</option>
                  </select>
                  <input
                    aria-label={`Tank ${idx + 1} length`}
                    type="number"
                    step="0.1"
                    min="0.1"
                    placeholder="L ft"
                    value={tank.length}
                    onChange={(e) => {
                      const next = [...tanks];
                      next[idx] = { ...next[idx], length: e.target.value };
                      setTanks(next);
                    }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                  <input
                    aria-label={`Tank ${idx + 1} breadth`}
                    type="number"
                    step="0.1"
                    min="0.1"
                    placeholder="B ft"
                    value={tank.breadth}
                    onChange={(e) => {
                      const next = [...tanks];
                      next[idx] = { ...next[idx], breadth: e.target.value };
                      setTanks(next);
                    }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                  <input
                    aria-label={`Tank ${idx + 1} height`}
                    type="number"
                    step="0.1"
                    min="0.1"
                    placeholder="H ft"
                    value={tank.height}
                    onChange={(e) => {
                      const next = [...tanks];
                      next[idx] = { ...next[idx], height: e.target.value };
                      setTanks(next);
                    }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                  {tanks.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setTanks((prev) => prev.filter((_, i) => i !== idx))}
                      className="px-2 py-1.5 text-red-600 text-xs font-medium"
                    >
                      Remove
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500 text-right">
                      {calculateTankCapacityLitres({
                        length: Number(tank.length) || 0,
                        breadth: Number(tank.breadth) || 0,
                        height: Number(tank.height) || 0
                      }).toLocaleString('en-IN')}{' '}
                      L
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 pt-2">
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Bill Value (₹)</span>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={billValue}
                  onChange={(e) => setBillValue(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Discount (₹)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Payment Mode</span>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as 'Cash' | 'Online')}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="Online">Online</option>
                </select>
              </label>
            </div>

            {editingSite && (
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Correction Reason</span>
                <input
                  type="text"
                  placeholder="Why is this version being corrected?"
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </label>
            )}

            <div className="flex items-center justify-between pt-2">
              <div className="text-xs font-semibold text-slate-700">
                Final Value: {previewCalc.isValid ? formatIndianRupees(previewCalc.finalValue) : previewCalc.error}
              </div>
              <button
                type="submit"
                disabled={submitting || !previewCalc.isValid}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold rounded-xl"
              >
                {submitting ? 'Saving...' : editingSite ? 'Save Correction' : 'Save Site Entry'}
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {activeSites.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500">
                No active site records saved in SQLite for {selectedYear}.
              </div>
            ) : (
              activeSites.map((site) => (
                <div key={site.id} className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">{site.customerName}</span>
                      <span className="text-[11px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                        {site.customerId}
                      </span>
                      <span className="text-[11px] bg-sky-50 text-sky-700 px-2 py-0.5 rounded font-semibold">
                        v{site.version}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1">
                      {site.workDate} • {site.location} • Bill {site.billNumber} ({site.paymentMode}) •{' '}
                      {formatIndianRupees(toRupees(site.finalValuePaise))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleShowHistory(site.id)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-700 flex items-center gap-1"
                    >
                      <History className="w-3.5 h-3.5" /> History
                    </button>
                    <button
                      type="button"
                      onClick={() => startCorrection(site)}
                      className="px-2.5 py-1.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-medium flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Correct
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSoftDelete(site.id)}
                      className="px-2.5 py-1.5 bg-red-50 text-red-700 rounded-lg text-xs font-medium flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {view === 'recycle' && (
        <div className="space-y-2">
          {deletedSites.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500">
              Recycle Bin is empty.
            </div>
          ) : (
            deletedSites.map((site) => (
              <div key={site.id} className="bg-white border border-amber-200 rounded-2xl p-3.5 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-900">{site.customerName}</div>
                  <div className="text-[11px] text-slate-600">
                    {site.workDate} • Bill {site.billNumber} • {formatIndianRupees(toRupees(site.finalValuePaise))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRestore(site.id)}
                  className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {historyRecords && (
        <div className="bg-slate-900 text-slate-100 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold">Site Version History ({historyRecords.length})</h3>
            <button type="button" onClick={() => setHistoryRecords(null)} className="text-xs underline">
              Close
            </button>
          </div>
          {historyRecords.map((rev) => (
            <div key={`${rev.id}_v${rev.version}`} className="text-[11px] border-t border-slate-700 pt-1.5 flex justify-between">
              <span>
                v{rev.version} ({rev.status}) — Bill {rev.billNumber} — {rev.correctionReason || 'Initial entry'}
              </span>
              <span>{formatIndianRupees(toRupees(rev.finalValuePaise))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
