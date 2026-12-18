// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web')
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(),
    stat: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    canShare: vi.fn(),
    share: vi.fn()
  }
}));
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteBackupRepository,
  SqliteReminderRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import type { BusinessBrandingConfig, SiteRecord } from '../../src/types/database';
import { buildNextDueTrackingData } from '../../src/utils/nextDue';
import {
  buildServiceReminderCardContent,
  generateServiceReminderJpeg,
  REMINDER_JPEG_HEIGHT,
  REMINDER_JPEG_WIDTH
} from '../../src/utils/serviceReminderJpeg';
import { shareServiceReminderJpeg } from '../../src/utils/whatsappReminderShare';

function makeCompletedSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_p5_1';
  return {
    id,
    sequenceNumber: 25,
    siteNumber: 25,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000025',
    workDate: '2026-06-05',
    originalServiceDate: '2026-06-05',
    customerPrefix: 'Mrs.',
    customerName: 'Revathi Balasubramanian',
    location: 'Perundurai Main Road, Erode',
    contactNumber: '9842144444',
    billNumber: 'INV-9988',
    paymentMode: 'GPay',
    totalTanks: 2,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, capacityLitres: 11327 }],
    billValuePaise: 450000,
    discountPaise: 0,
    finalValuePaise: 450000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-06-05T10:00:00Z'),
    updatedAt: new Date('2026-06-05T10:00:00Z'),
    ...overrides
  };
}

const CUSTOM_BRANDING: BusinessBrandingConfig = {
  ...DEFAULT_BUSINESS_BRANDING,
  businessName: 'Vetri Water Solutions',
  franchiseLabel: 'Erode Authorized Franchisee',
  serviceAreas: 'Erode, Perundurai & Tiruppur',
  phoneNumber: '9994233342',
  servicesList: ['Overhead Tank Cleaning', 'Underground Sump Cleaning'],
  thankYouMessage: 'Thank you for choosing Vetri Water Solutions.',
  logoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
};

describe('Phase 5 — JPEG Service Reminder Generation & WhatsApp Sharing', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Generates a valid 1080x1350 JPEG Service Reminder with VWS logo/branding, DD/MM/YYYY dates, and zero billing/payment fields', async () => {
    const site = makeCompletedSite({ nextDueCycle: '6_MONTH' });
    const summary = buildNextDueTrackingData({
      sites: [site],
      referenceDateIso: '2026-12-09'
    });
    const entry = summary.entries.find((e) => e.serviceCycle === '6_MONTH')!;

    const content = buildServiceReminderCardContent(entry, CUSTOM_BRANDING);
    expect(content.companyName).toBe('VETRI WATER SOLUTIONS');
    expect(content.franchiseLabel).toBe('Erode Authorized Franchisee');
    expect(content.logoDataUrl).toBe(CUSTOM_BRANDING.logoDataUrl);
    expect(content.headerBadge).toBe('SERVICE REMINDER');
    expect(content.customerDisplayName).toBe('Mrs. Revathi Balasubramanian');
    expect(content.customerPhone).toBe('9842144444');
    expect(content.siteLabel).toBe('Site #25');
    expect(content.siteAddress).toBe('Perundurai Main Road, Erode');
    expect(content.lastCompletedDateDisplay).toBe('05/06/2026');
    expect(content.nextDueDateDisplay).toBe('05/12/2026');
    expect(content.serviceCycleShort).toBe('Six Months');
    expect(content.businessPhone).toBe('9994233342');
    expect(content.politeMessage).toMatch(/no appointment has been booked automatically/i);

    // Must never leak invoice/receipt/bill amounts or payment demands
    const allStrings = JSON.stringify(content);
    expect(allStrings).not.toMatch(/INV-9988|Receipt No\.|Invoice No\.|4,500|4500|Due Amount|Balance Due|₹/i);

    const jpeg = await generateServiceReminderJpeg(entry, CUSTOM_BRANDING);
    expect(jpeg.mimeType).toBe('image/jpeg');
    expect(jpeg.width).toBe(REMINDER_JPEG_WIDTH);
    expect(jpeg.height).toBe(REMINDER_JPEG_HEIGHT);
    expect(jpeg.fileName).toMatch(/\.jpg$/);
    expect(jpeg.blob.type).toBe('image/jpeg');

    const rawBase64 = jpeg.dataUrl.split(',')[1] || '';
    const rawBin = atob(rawBase64);
    const bytes = Uint8Array.from(rawBin, (c) => c.charCodeAt(0));
    // Valid JPEG SOI (FF D8 FF) & EOI (FF D9)
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
    expect(bytes[2]).toBe(0xff);
    expect(bytes[bytes.length - 2]).toBe(0xff);
    expect(bytes[bytes.length - 1]).toBe(0xd9);
  });

  it('2. Supports Android native WhatsApp share, cancellation without marking sent, and fallback when WhatsApp share is unavailable', async () => {
    const site = makeCompletedSite({ nextDueCycle: '1_YEAR' });
    const summary = buildNextDueTrackingData({ sites: [site], referenceDateIso: '2026-12-09' });
    const entry = summary.entries.find((e) => e.serviceCycle === '1_YEAR')!;
    const jpeg = await generateServiceReminderJpeg(entry, CUSTOM_BRANDING);

    // Case A: Native Android share succeeds (returns SHARE_COMPLETED with package name)
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const writeSpy = vi.spyOn(Filesystem, 'writeFile').mockResolvedValue({
      uri: 'file:///data/user/0/com.vetri.watersolutions/cache/VWS_Reminders/reminder.jpg'
    });
    vi.spyOn(Share, 'canShare').mockResolvedValue({ value: true });
    const shareSpy = vi.spyOn(Share, 'share').mockResolvedValue({
      activityType: 'com.whatsapp'
    });

    const completed = await shareServiceReminderJpeg({
      jpeg,
      customerPhone: entry.contactNumber,
      shareMessage: jpeg.content.whatsappPrefillMessage
    });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        directory: Directory.Cache,
        path: `VWS_Reminders/${jpeg.fileName}`
      })
    );
    expect(shareSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('05/06/2027'),
        files: ['file:///data/user/0/com.vetri.watersolutions/cache/VWS_Reminders/reminder.jpg']
      })
    );
    expect(completed.status).toBe('SHARE_COMPLETED');
    expect(completed.shareInitiated).toBe(true);
    expect(completed.shareCompleted).toBe(true);
    expect(completed.shareCancelled).toBe(false);
    expect(completed.targetPackage).toBe('com.whatsapp');

    // Case B: Share sheet cancelled -> returns SHARE_CANCELLED
    shareSpy.mockRejectedValueOnce(new Error('Share canceled'));
    const cancelled = await shareServiceReminderJpeg({
      jpeg,
      customerPhone: entry.contactNumber,
      shareMessage: jpeg.content.whatsappPrefillMessage
    });
    expect(cancelled.status).toBe('SHARE_CANCELLED');
    expect(cancelled.shareCancelled).toBe(true);
    expect(cancelled.shareCompleted).toBe(false);

    // Case C: WhatsApp / native share unavailable -> downloads JPEG and returns fallback chat URL
    vi.spyOn(Share, 'canShare').mockResolvedValueOnce({ value: false });
    const fallbackRes = await shareServiceReminderJpeg({
      jpeg,
      customerPhone: entry.contactNumber,
      shareMessage: jpeg.content.whatsappPrefillMessage
    });
    expect(fallbackRes.status).toBe('WHATSAPP_UNAVAILABLE_FALLBACK');
    expect(fallbackRes.fallbackWhatsAppUrl).toContain('https://wa.me/919842144444?text=');
  });

  it('3. Integrates ServiceReminderModal in Next Due without auto-marking sent, and persists explicit confirmation with SQLite duplicate prevention & backup round-trip', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const remRepo = new SqliteReminderRepository(driver);
    const createdSite = await siteRepo.createSite({
      workDate: '2026-06-05',
      customerPrefix: 'Mrs.',
      customerName: 'Revathi Balasubramanian',
      location: 'Perundurai Main Road, Erode',
      contactNumber: '9842144444',
      billNumber: 'INV-9988',
      paymentMode: 'GPay',
      billValuePaise: 450000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5 }],
      nextDueCycle: '6_MONTH'
    });

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Filesystem, 'writeFile').mockResolvedValue({
      uri: 'file:///cache/VWS_Reminders/rem.jpg'
    });
    vi.spyOn(Share, 'canShare').mockResolvedValue({ value: true });
    vi.spyOn(Share, 'share').mockRejectedValueOnce(new Error('Share canceled')).mockResolvedValueOnce({
      activityType: 'com.whatsapp'
    });

    const statesMap: Record<string, { reminderStatus: 'PENDING' | 'REMINDER_SENT' }> = {};
    const confirmSentSpy = vi.fn(async (entry) => {
      await remRepo.upsertNextDueReminderState({
        dueEventKey: entry.dueEventKey,
        customerId: entry.customerId,
        siteId: entry.stableSiteId,
        serviceCycle: entry.serviceCycle,
        lastServiceDate: entry.lastCompletedServiceDate,
        nextDueDate: entry.nextDueDate,
        reminderStatus: 'REMINDER_SENT'
      });
      statesMap[entry.dueEventKey] = { reminderStatus: 'REMINDER_SENT' };
    });

    const sites = await siteRepo.listAllActiveSites();
    const { rerender } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={[]}
        branding={CUSTOM_BRANDING}
        referenceDateIso="2026-12-09"
        initialDashboardTab="next-due"
        nextDueReminderStates={statesMap}
        onToggleNextDueReminderSent={(e) => void confirmSentSpy(e)}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    const sixMonthEventKey = `nd_${createdSite.customerId}_6_MONTH_2026-06-05`;
    fireEvent.click(screen.getByTestId(`next-due-whatsapp-${sixMonthEventKey}`));

    const modal = await screen.findByTestId('service-reminder-modal');
    expect(modal).toHaveTextContent('Mrs. Revathi Balasubramanian');
    expect(modal).toHaveTextContent('05/06/2026');
    expect(modal).toHaveTextContent('05/12/2026');
    expect(modal).toHaveTextContent('Erode Authorized Franchisee');
    expect(modal).not.toHaveTextContent(/INV-9988|4,500/);

    // Share Attempt 1 (cancelled): must NOT mark reminder sent
    fireEvent.click(screen.getByTestId('reminder-modal-share-btn'));
    expect(await screen.findByTestId('reminder-share-lifecycle-banner')).toHaveTextContent(
      'Sharing Cancelled'
    );
    expect(confirmSentSpy).not.toHaveBeenCalled();

    // Share Attempt 2 (Android Share completed with com.whatsapp): still awaits manual confirmation
    fireEvent.click(screen.getByTestId('reminder-modal-share-btn'));
    expect(await screen.findByTestId('reminder-share-lifecycle-banner')).toHaveTextContent(
      'Share Sheet Completed — Awaiting Manual Confirmation'
    );
    expect(confirmSentSpy).not.toHaveBeenCalled();
    expect(await remRepo.listNextDueReminderStates()).toHaveLength(0);

    // Explicit user click on Confirm & Mark Reminder Sent persists idempotently
    fireEvent.click(screen.getByTestId('reminder-modal-confirm-sent-btn'));
    await waitFor(() => expect(confirmSentSpy).toHaveBeenCalledTimes(1));

    const savedStates = await remRepo.listNextDueReminderStates();
    expect(savedStates).toHaveLength(1);
    expect(savedStates[0].dueEventKey).toBe(sixMonthEventKey);
    expect(savedStates[0].reminderStatus).toBe('REMINDER_SENT');

    rerender(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={[]}
        branding={CUSTOM_BRANDING}
        referenceDateIso="2026-12-09"
        initialDashboardTab="next-due"
        nextDueReminderStates={statesMap}
        onToggleNextDueReminderSent={(e) => void confirmSentSpy(e)}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.getByTestId(`next-due-status-badge-${sixMonthEventKey}`)).toHaveTextContent(
      'Reminder Sent'
    );

    // Backup & Restore round-trip preserves Reminder Sent state without duplicates
    const backupRepo = new SqliteBackupRepository(driver);
    const exported = await backupRepo.exportCompleteDatabaseJson();
    expect(exported.recordCounts.next_due_reminder_states).toBe(1);
    const restored = await backupRepo.executeConfirmedRestore({
      rawJson: exported.jsonString,
      expectedSha256Hex: exported.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restored.restored).toBe(true);
    expect(restored.restoredCounts.next_due_reminder_states).toBe(1);
  });
});
