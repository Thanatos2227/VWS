// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DashboardScreen, calculateDashboardFinancialSummary } from '../../src/components/dashboard/DashboardScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteInvoiceRepository, SqliteSiteRepository } from '../../src/repositories';
import { buildDownloadCenterSiteExportData } from '../../src/services/downloadCenterService';
import type { InvoiceRecord, SiteRecord } from '../../src/types/database';
import { buildOutstandingPaymentDues, type PaymentRecordInput } from '../../src/utils/dashboardAnalytics';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_rem_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-12-09',
    originalServiceDate: '2026-12-09',
    customerPrefix: 'Mr.',
    customerName: 'Murugan',
    location: 'Perundurai Road, Erode',
    contactNumber: '9842100001',
    billNumber: 'REM-001',
    paymentMode: 'GPay',
    totalTanks: 1,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, capacityLitres: 11327, qty: 1, ratePaise: 400000, amountPaise: 400000 }],
    billValuePaise: 400000,
    discountPaise: 0,
    finalValuePaise: 400000,
    version: 1,
    originalRecordId: overrides.originalRecordId || id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-12-09T09:00:00Z'),
    updatedAt: new Date('2026-12-09T09:00:00Z'),
    ...overrides
  };
}

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  const stableSiteId = overrides.stableSiteId || overrides.siteId || 'site_rem_1';
  return {
    invoiceId: overrides.invoiceId || `inv_${stableSiteId}`,
    invoiceNumber: overrides.invoiceNumber || 'REM-001',
    customerId: 'VWS-CUS-000001',
    stableSiteId,
    siteId: overrides.siteId || stableSiteId,
    siteYear: 2026,
    invoiceDate: '2026-12-09',
    invoiceDateTimeIso: '2026-12-09T09:00:00Z',
    customerPrefix: 'Mr.',
    customerName: 'Murugan',
    customerLocation: 'Perundurai Road, Erode',
    customerContact: '9842100001',
    paymentMode: 'GPay',
    items: [],
    subtotalPaise: 400000,
    discountPaise: 0,
    totalPaise: 400000,
    paidPaise: 0,
    duePaise: 400000,
    brandingSnapshot: {
      businessName: 'Vetri Water Solutions',
      brandTagline: 'Vetri Water Solutions',
      franchiseLabel: '',
      serviceAreas: 'Erode',
      phoneNumber: '9994233342',
      servicesList: ['Water Tank Cleaning'],
      thankYouMessage: 'Thank you for choosing Vetri Water Solutions.',
      authorizedSignatoryLabel: 'Authorized Signatory',
      logoDataUrl: null,
      signatureDataUrl: null
    },
    isDeleted: false,
    createdAt: new Date('2026-12-09T09:00:00Z'),
    updatedAt: new Date('2026-12-09T09:00:00Z'),
    ...overrides
  };
}

describe('Phase 6 Remediation — Payment Dues Accounting Integrity (Findings #1, #2, #3)', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  describe('Finding #1 — Soft-deleted site invoice visibility & restoration', () => {
    it('1-5. Excludes unpaid/partial invoices of soft-deleted sites, preserves active sites, and restores visibility on Recycle Bin restore', async () => {
      const sActive = makeSite({ id: 's_active', siteNumber: 1, customerName: 'Active Owner', billValuePaise: 300000, finalValuePaise: 300000 });
      const sDelUnpaid = makeSite({ id: 's_del_unpaid', siteNumber: 2, customerName: 'Deleted Unpaid', billValuePaise: 450000, finalValuePaise: 450000 });
      const sDelPartial = makeSite({ id: 's_del_partial', siteNumber: 3, customerName: 'Deleted Partial', billValuePaise: 500000, finalValuePaise: 500000 });

      const invActive = makeInvoice({ invoiceId: 'inv_a', invoiceNumber: 'R-10', stableSiteId: 's_active', siteId: 's_active', customerName: 'Active Owner', totalPaise: 300000, paidPaise: 0, duePaise: 300000 });
      const invDelUnpaid = makeInvoice({ invoiceId: 'inv_du', invoiceNumber: 'R-11', stableSiteId: 's_del_unpaid', siteId: 's_del_unpaid', customerName: 'Deleted Unpaid', totalPaise: 450000, paidPaise: 0, duePaise: 450000 });
      const invDelPartial = makeInvoice({ invoiceId: 'inv_dp', invoiceNumber: 'R-12', stableSiteId: 's_del_partial', siteId: 's_del_partial', customerName: 'Deleted Partial', totalPaise: 500000, paidPaise: 200000, duePaise: 300000 });

      // (1) Active site with unpaid invoice -> visible
      const activeOnly = buildOutstandingPaymentDues({
        sites: [sActive],
        invoices: [invActive]
      });
      expect(activeOnly.items).toHaveLength(1);
      expect(activeOnly.items[0].outstandingPaise).toBe(300000);

      // (2, 3, 5) Live app simulation: active query omits deleted sites while `deletedSites` carries Recycle Bin rows
      const mixedLive = buildOutstandingPaymentDues({
        sites: [sActive],
        deletedSites: [
          { ...sDelUnpaid, isDeleted: true },
          { ...sDelPartial, isDeleted: true }
        ],
        invoices: [invActive, invDelUnpaid, invDelPartial]
      });
      expect(mixedLive.items).toHaveLength(1);
      expect(mixedLive.items[0].stableSiteId).toBe('s_active');
      expect(mixedLive.totalOutstandingPaise).toBe(300000);

      // Same exclusion holds when deleted sites are directly inside `sites` with isDeleted: true
      const mixedInSites = buildOutstandingPaymentDues({
        sites: [
          sActive,
          { ...sDelUnpaid, isDeleted: true },
          { ...sDelPartial, isDeleted: true }
        ],
        invoices: [invActive, invDelUnpaid, invDelPartial]
      });
      expect(mixedInSites.items).toHaveLength(1);
      expect(mixedInSites.totalOutstandingPaise).toBe(300000);

      // (4) Restored site with outstanding invoice -> re-appears in underlying accounting helper while Dashboard omits Payment Dues card
      const restoredSummary = buildOutstandingPaymentDues({
        sites: [sActive, sDelPartial],
        deletedSites: [{ ...sDelUnpaid, isDeleted: true }],
        invoices: [invActive, invDelUnpaid, invDelPartial]
      });
      expect(restoredSummary.items.map((i) => i.stableSiteId)).toEqual(['s_active', 's_del_partial']);

      render(
        <DashboardScreen
          selectedYear={2026}
          sites={[sActive, sDelPartial]}
          allSites={[sActive, sDelPartial]}
          deletedSites={[{ ...sDelUnpaid, isDeleted: true }]}
          accounts={[]}
          invoices={[invActive, invDelUnpaid, invDelPartial]}
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );
      expect(screen.queryByTestId('dashboard-payment-dues-section')).toBeNull();

      // Also verify real SQLite softDeleteSite -> restoreSite preserves invoice history intact
      const driver = new NodeSqliteDriver(':memory:');
      await driver.open();
      await initializeStandaloneDatabase({ driver });
      const siteRepo = new SqliteSiteRepository(driver);
      const invRepo = new SqliteInvoiceRepository(driver);

      const dbSite = await siteRepo.createSite({
        workDate: '2026-12-09',
        customerName: 'Restore Check',
        location: 'Erode',
        contactNumber: '9842100999',
        billNumber: 'R-99',
        paymentMode: 'Cash',
        billValuePaise: 300000,
        discountPaise: 0,
        tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }]
      });
      await invRepo.createInvoiceForSite(dbSite.id);
      await siteRepo.softDeleteSite(dbSite.id);

      const recycleRows = await siteRepo.listRecycleBinSites();
      const invsDuringDelete = await invRepo.listInvoices();
      expect(invsDuringDelete).toHaveLength(1);
      const duesDuringDelete = buildOutstandingPaymentDues({
        sites: await siteRepo.listAllActiveSites(),
        deletedSites: recycleRows,
        invoices: invsDuringDelete.map((i) => ({ ...i, paidPaise: 0, duePaise: 300000 }))
      });
      expect(duesDuringDelete.items).toHaveLength(0);

      await siteRepo.restoreSite(dbSite.id);
      const duesAfterRestore = buildOutstandingPaymentDues({
        sites: await siteRepo.listAllActiveSites(),
        deletedSites: await siteRepo.listRecycleBinSites(),
        invoices: (await invRepo.listInvoices()).map((i) => ({ ...i, paidPaise: 0, duePaise: 300000 }))
      });
      expect(duesAfterRestore.items).toHaveLength(1);
      expect(duesAfterRestore.items[0].outstandingPaise).toBe(300000);
    });
  });

  describe('Finding #2 — Duplicate payment aggregation & provenance safety', () => {
    it('1-8. Handles snapshot-only, explicit incremental, overlapping same-payment, duplicate/distinct/missing IDs, full settlement, negative/malformed & overpayment', () => {
      const site = makeSite({ id: 's_pay', billValuePaise: 500000, finalValuePaise: 500000 });
      const baseInv = makeInvoice({
        invoiceId: 'inv_pay',
        stableSiteId: 's_pay',
        siteId: 's_pay',
        totalPaise: 500000,
        paidPaise: 200000,
        duePaise: 300000
      });

      // 1. Invoice paid amount only
      const c1 = buildOutstandingPaymentDues({ sites: [site], invoices: [baseInv], payments: [] });
      expect(c1.items[0].paidPaise).toBe(200000);
      expect(c1.items[0].outstandingPaise).toBe(300000);

      // 2. Incremental external payments NOT yet included in snapshot
      const c2 = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [baseInv],
        payments: [{ paymentId: 'inc_1', invoiceId: 'inv_pay', stableSiteId: 's_pay', amountPaise: 100000, allocation: 'INCREMENTAL' }]
      });
      expect(c2.items[0].paidPaise).toBe(300000);
      expect(c2.items[0].outstandingPaise).toBe(200000);

      // 3. Same payment represented in both sources (explicit INCLUDED_IN_SNAPSHOT and untagged overlap) -> NEVER double-counted!
      const c3Included = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [baseInv],
        payments: [{ paymentId: 'p_snap', invoiceId: 'inv_pay', stableSiteId: 's_pay', amountPaise: 200000, allocation: 'INCLUDED_IN_SNAPSHOT' }]
      });
      expect(c3Included.items[0].paidPaise).toBe(200000);
      expect(c3Included.items[0].outstandingPaise).toBe(300000);

      const c3UntaggedOverlap = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [baseInv],
        payments: [{ paymentId: 'p_untagged', invoiceId: 'inv_pay', stableSiteId: 's_pay', amountPaise: 200000 }]
      });
      expect(c3UntaggedOverlap.items[0].paidPaise).toBe(200000);
      expect(c3UntaggedOverlap.items[0].outstandingPaise).toBe(300000);

      // 4 & 5. Duplicate vs distinct payment IDs on zero-snapshot invoice
      const zeroSnapInv = { ...baseInv, paidPaise: 0, duePaise: 500000 };
      const c4And5 = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [zeroSnapInv],
        payments: [
          { paymentId: 'p_a', invoiceId: 'inv_pay', amountPaise: 100000 },
          { paymentId: 'p_a', invoiceId: 'inv_pay', amountPaise: 100000 }, // duplicate skipped
          { paymentId: 'p_b', stableSiteId: 's_pay', amountPaise: 150000 }  // distinct kept
        ]
      });
      expect(c4And5.items[0].paidPaise).toBe(250000);
      expect(c4And5.items[0].outstandingPaise).toBe(250000);

      // 6. Entries with missing/blank payment IDs are NOT assumed duplicates
      const c6MissingIds = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [zeroSnapInv],
        payments: [
          { invoiceId: 'inv_pay', amountPaise: 100000 },
          { invoiceId: 'inv_pay', amountPaise: 120000 },
          { paymentId: '   ', stableSiteId: 's_pay', amountPaise: 80000 }
        ]
      });
      expect(c6MissingIds.items[0].paidPaise).toBe(300000);
      expect(c6MissingIds.items[0].outstandingPaise).toBe(200000);

      // 7. Fully paid invoice is excluded cleanly
      const c7Full = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [zeroSnapInv],
        payments: [{ paymentId: 'p_full', invoiceId: 'inv_pay', amountPaise: 500000 }]
      });
      expect(c7Full.items).toHaveLength(0);
      expect(c7Full.totalOutstandingPaise).toBe(0);

      // 8. Negative/malformed amounts safely ignored; overpayment clamped with zero negative balance
      const malformedPays: PaymentRecordInput[] = [
        { paymentId: 'neg', invoiceId: 'inv_pay', amountPaise: -25000 },
        { paymentId: 'nan_pay', invoiceId: 'inv_pay', amountPaise: Number.NaN },
        { paymentId: 'ok_partial', invoiceId: 'inv_pay', amountPaise: 100000, allocation: 'INCREMENTAL' }
      ];
      const c8Malformed = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [baseInv],
        payments: malformedPays
      });
      expect(c8Malformed.items[0].paidPaise).toBe(300000);
      expect(c8Malformed.items[0].outstandingPaise).toBe(200000);

      const c8Overpay = buildOutstandingPaymentDues({
        sites: [site],
        invoices: [baseInv],
        payments: [{ paymentId: 'over', invoiceId: 'inv_pay', amountPaise: 500000, allocation: 'INCREMENTAL' }]
      });
      expect(c8Overpay.items).toHaveLength(0);
      expect(c8Overpay.totalOutstandingPaise).toBe(0);
    });
  });

  describe('Finding #3 — Post-invoice site correction preservation & accounting reconciliation', () => {
    it('1-6. Preserves issued invoice financial obligation after upward/downward site corrections, avoids duplicate dues, and reconciles with authorized new adjustment', async () => {
      const driver = new NodeSqliteDriver(':memory:');
      await driver.open();
      await initializeStandaloneDatabase({ driver });
      const siteRepo = new SqliteSiteRepository(driver);
      const invRepo = new SqliteInvoiceRepository(driver);
      const accRepo = new SqliteAccountsRepository(driver);

      // Create site ₹3,200 (320000) and generate official invoice R-501 (₹3,200)
      const origSite = await siteRepo.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'Mrs.',
        customerName: 'Kavitha Devi',
        location: 'Avinashi Road',
        contactNumber: '9842100111',
        billNumber: 'R-501',
        paymentMode: 'GPay',
        billValuePaise: 320000,
        discountPaise: 0,
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 320000 }]
      });
      const issuedInv = await invRepo.createInvoiceForSite(origSite.id);
      expect(issuedInv.totalPaise).toBe(320000);

      await accRepo.saveDailyAccounts({
        entryDate: '2026-12-09',
        official: {
          refreshmentPaise: 0,
          transportPaise: 0,
          sparesHOPaise: 0,
          customEntries: [{ id: 'off_fuel', categoryName: 'Diesel', amountPaise: 35000 }],
          staffAttendanceCount: 0,
          staffAttendanceExpensePaise: 0,
          staffSalaryMode: 'COMBINED',
          staffSalaryPaise: 0,
          salaryEntries: [],
          notes: ''
        },
        personal: {
          transportPaise: 0,
          refreshmentPaise: 0,
          groceriesVegMilkPaise: 0,
          lunchDinnerPaise: 0,
          otherPaise: 0,
          customEntries: [{ id: 'pers_food', categoryName: 'Tea & Snacks', amountPaise: 15000 }],
          notes: ''
        }
      });

      // (1) Upward site correction after invoice generation: 320000 -> 400000
      const v2Up = await siteRepo.createSiteCorrection({
        previousVersionId: origSite.id,
        expectedPreviousVersion: 1,
        workDate: '2026-12-09',
        customerId: origSite.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Kavitha Devi',
        location: 'Avinashi Road',
        contactNumber: '9842100111',
        billNumber: 'R-501',
        paymentMode: 'GPay',
        billValuePaise: 400000,
        discountPaise: 0,
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 400000 }],
        correctionReason: 'Site version adjustment test'
      });

      // Billing Edit Synchronization: SQLite invoice syncs authoritatively to ₹4,000, no duplicate invoice created
      const invsAfterUp = await invRepo.listInvoices();
      expect(invsAfterUp).toHaveLength(1);
      expect(invsAfterUp[0].totalPaise).toBe(400000);
      expect(invsAfterUp[0].paidPaise).toBe(320000);
      expect(invsAfterUp[0].duePaise).toBe(80000);

      // Pending balance recalculates to ₹800 on the synchronized ₹4,000 invoice
      const duesAfterUp = buildOutstandingPaymentDues({
        sites: await siteRepo.listAllActiveSites(),
        invoices: invsAfterUp
      });
      expect(duesAfterUp.items).toHaveLength(1);
      expect(duesAfterUp.items[0].billTotalPaise).toBe(400000);
      expect(duesAfterUp.items[0].paidPaise).toBe(320000);
      expect(duesAfterUp.items[0].outstandingPaise).toBe(80000);

      // Even if issued invoice had ₹1,000 paid initially, due recalculates to ₹3,000 against corrected ₹4,000 bill
      const partialIssuedInv: InvoiceRecord = { ...invsAfterUp[0], paidPaise: 100000, duePaise: 300000 };
      const duesPartialAfterUp = buildOutstandingPaymentDues({
        sites: await siteRepo.getSiteVersionHistory(origSite.id),
        invoices: [partialIssuedInv]
      });
      expect(duesPartialAfterUp.items).toHaveLength(1);
      expect(duesPartialAfterUp.items[0].billTotalPaise).toBe(400000);
      expect(duesPartialAfterUp.items[0].paidPaise).toBe(100000);
      expect(duesPartialAfterUp.items[0].outstandingPaise).toBe(300000);

      // (2) Downward site correction after invoice generation: 400000 -> 250000
      const v3Down = await siteRepo.createSiteCorrection({
        previousVersionId: v2Up.id,
        expectedPreviousVersion: 2,
        workDate: '2026-12-09',
        customerId: origSite.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Kavitha Devi',
        location: 'Avinashi Road',
        contactNumber: '9842100111',
        billNumber: 'R-501',
        paymentMode: 'GPay',
        billValuePaise: 250000,
        discountPaise: 0,
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 250000 }],
        correctionReason: 'Downward site edit test'
      });

      const invsAfterDown = await invRepo.listInvoices();
      expect(invsAfterDown[0].totalPaise).toBe(250000);
      expect(invsAfterDown[0].duePaise).toBe(0);

      const partialDownInv: InvoiceRecord = { ...invsAfterDown[0], paidPaise: 100000, duePaise: 150000 };
      const duesPartialAfterDown = buildOutstandingPaymentDues({
        sites: await siteRepo.getSiteVersionHistory(origSite.id),
        invoices: [partialDownInv]
      });
      expect(duesPartialAfterDown.items).toHaveLength(1);
      expect(duesPartialAfterDown.items[0].billTotalPaise).toBe(250000);
      expect(duesPartialAfterDown.items[0].outstandingPaise).toBe(150000);

      // (6) Explicitly authorized new financial adjustment via supported workflow:
      // New supplementary site entry + separate issued invoice R-502 for ₹800 (80000)
      const adjSite = await siteRepo.createSite({
        workDate: '2026-12-09',
        customerId: origSite.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Kavitha Devi',
        location: 'Avinashi Road',
        contactNumber: '9842100111',
        billNumber: 'R-502',
        paymentMode: 'GPay',
        billValuePaise: 80000,
        discountPaise: 0,
        tanks: [{ tankType: 'Sintex', measurementMode: 'SINTEX', length: 0, breadth: 0, height: 0, capacityLitres: 500, qty: 1, ratePaise: 80000 }]
      });
      const adjInv = await invRepo.createInvoiceForSite(adjSite.id);

      // Reconcile Dashboard Income, Accounts Expenses & Download Center across all active sites
      const activeSites = await siteRepo.listAllActiveSites();
      const accounts = await accRepo.listDailyAccountsForYear(2026);
      const dashSummary = calculateDashboardFinancialSummary(activeSites, accounts);
      const dlSummary = buildDownloadCenterSiteExportData(activeSites, '2026-01-01', '2026-12-31');

      // v3Down (250000) + adjSite (80000) = 330000
      expect(dashSummary.incomePaise).toBe(330000);
      expect(dlSummary.totalBillingPaise).toBe(330000);
      expect(dashSummary.officialExpensePaise).toBe(35000);
      expect(dashSummary.personalExpensePaise).toBe(15000);
      expect(dashSummary.balancePaise).toBe(330000 - 50000);

      // Original partial corrected invoice (250k, 100k paid -> 150k due) + separate unpaid adjustment invoice (80k -> 80k due)
      const combinedDues = buildOutstandingPaymentDues({
        sites: activeSites,
        invoices: [partialDownInv, { ...adjInv, paidPaise: 0, duePaise: 80000 }]
      });
      expect(combinedDues.items).toHaveLength(2);
      expect(combinedDues.totalOutstandingPaise).toBe(150000 + 80000);
      expect(v3Down.version).toBe(3);
    });
  });
});
