import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { StandaloneAppShell } from '../../src/components/standalone/StandaloneAppShell';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { CURRENT_SQLITE_SCHEMA_VERSION } from '../../src/db/migrations';
import { SqliteInvoiceRepository, SqliteSiteRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { formatIndianRupees } from '../../src/utils/money';

describe('Task 30 — New Site Entry Billing Preview, Edit Details & Confirm & Save', () => {
  afterEach(async () => {
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1-6, 9, 10. Previews new site repeatedly without saving, supports Edit Details with recalculation, preserves entered data on save failure & reuses idempotency key on retry', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error('SQLite disk busy during save'))
      .mockResolvedValueOnce(undefined);
    const onClose = vi.fn();

    render(
      <SiteEntryModal
        isOpen={true}
        onClose={onClose}
        onSubmit={onSubmit}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // 1. Enter customer, tank, billing details & GPay
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), {
      target: { value: 'Meenakshi Hospitals' }
    });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), {
      target: { value: 'Erode Central' }
    });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), {
      target: { value: '9842155555' }
    });
    fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\. 1042/i), {
      target: { value: 'VWS-910' }
    });

    let spins = screen.getAllByRole('spinbutton');
    fireEvent.change(spins[0], { target: { value: '10' } }); // L
    fireEvent.change(spins[1], { target: { value: '8' } });  // B
    fireEvent.change(spins[2], { target: { value: '6' } });  // H -> 13,592 L
    fireEvent.change(spins[3], { target: { value: '5000' } }); // Gross Bill
    fireEvent.change(spins[4], { target: { value: '200' } });  // Discount -> Grand Total 4,800

    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));

    // 9. Open preview repeatedly before saving -> ZERO onSubmit calls
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
      const article = screen.getByRole('article');
      expect(within(article).getByText('Meenakshi Hospitals')).toBeInTheDocument();
      expect(within(article).getByText(/Mobile:\s*9842155555/)).toBeInTheDocument();
      expect(within(article).getByText('VWS-910')).toBeInTheDocument();
      expect(within(article).getByText('OHT')).toBeInTheDocument();
      expect(within(article).getByText(/13,592 L/)).toBeInTheDocument();
      expect(within(article).getByText('GPay')).toBeInTheDocument();
      expect(within(article).getByTestId('invoice-grand-total')).toHaveTextContent(formatIndianRupees(4800));
      expect(within(article).getByTestId('invoice-signature-section')).toHaveTextContent('AUTHORISED SIGNATORY');
      if (i < 2) {
        fireEvent.click(screen.getByRole('button', { name: /Edit Details/i }));
      }
    }
    expect(onSubmit).not.toHaveBeenCalled();

    // 2-5. Edit Details directly from preview: update customer, add 2nd UG tank, change dimensions/rate/discount/payment mode
    fireEvent.click(screen.getByRole('button', { name: /Edit Details/i }));
    expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Meenakshi Hospitals');

    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), {
      target: { value: 'Meenakshi Multi-Specialty' }
    });
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    const ugButtons = screen.getAllByRole('button', { name: /UG \(Underground\)/i });
    fireEvent.click(ugButtons[1]);

    spins = screen.getAllByRole('spinbutton');
    // Tank #2 dimensions at [3,4,5], Gross at [6], Discount at [7]
    fireEvent.change(spins[3], { target: { value: '12' } });
    fireEvent.change(spins[4], { target: { value: '10' } });
    fireEvent.change(spins[5], { target: { value: '6' } }); // 20,388 L
    fireEvent.change(spins[6], { target: { value: '8500' } }); // Updated rate/total
    fireEvent.change(spins[7], { target: { value: '500' } });  // Updated discount -> 8,000 paid
    fireEvent.click(screen.getByRole('button', { name: /^Transfer$/i }));

    // 6. Preview again and verify updated values & automatic recalculations
    fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
    const updatedArticle = screen.getByRole('article');
    expect(within(updatedArticle).getByText('Meenakshi Multi-Specialty')).toBeInTheDocument();
    expect(within(updatedArticle).getByText('Transfer')).toBeInTheDocument();
    expect(within(updatedArticle).getByText(/13,592 L/)).toBeInTheDocument();
    expect(within(updatedArticle).getByText(/20,388 L/)).toBeInTheDocument();
    expect(within(updatedArticle).getByText(formatIndianRupees(8500))).toBeInTheDocument();
    expect(within(updatedArticle).getByTestId('invoice-grand-total')).toHaveTextContent(formatIndianRupees(8000));
    expect(within(updatedArticle).getByTestId('invoice-amount-in-words')).toHaveTextContent(
      'Rupees Eight Thousand Only'
    );

    // 10. Simulate save failure on Generate Service Bill -> form data retained & error displayed
    fireEvent.click(screen.getByRole('button', { name: /Generate Service Bill/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/SQLite disk busy during save/i);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Meenakshi Multi-Specialty');

    // Retry from preview -> reuses exact same idempotencyKey & succeeds cleanly
    fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
    fireEvent.click(screen.getByRole('button', { name: /Generate Service Bill/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1][0].idempotencyKey).toBe(onSubmit.mock.calls[0][0].idempotencyKey);
    expect(onSubmit.mock.calls[1][0].paymentMode).toBe('Transfer');
    expect(onSubmit.mock.calls[1][0].tanks).toHaveLength(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('7-9. Saves real SQLite Site + matching Invoice inside StandaloneAppShell only after Confirm & Save, with zero DB writes during repeated previews', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    render(React.createElement(StandaloneAppShell, { driverOverride: driver }));
    await waitFor(() => {
      expect(screen.getByTestId('standalone-db-badge')).toHaveTextContent(
        `SQLite v${CURRENT_SQLITE_SCHEMA_VERSION} (node-sqlite)`
      );
    });

    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    fireEvent.click(screen.getByRole('button', { name: /New Site Entry/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^New Site Entry$/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Bharani Knitwear' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Tiruppur' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842188888' } });
    fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\. 1042/i), { target: { value: 'VWS-301' } });

    const spins = screen.getAllByRole('spinbutton');
    fireEvent.change(spins[0], { target: { value: '10' } });
    fireEvent.change(spins[1], { target: { value: '8' } });
    fireEvent.change(spins[2], { target: { value: '6' } });
    fireEvent.change(spins[3], { target: { value: '6500' } });
    fireEvent.change(spins[4], { target: { value: '500' } });
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));

    // Open & edit from preview twice before generating Service Bill
    fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
    expect(screen.getByTestId('invoice-grand-total')).toHaveTextContent(formatIndianRupees(6000));
    expect(await siteRepo.listAllActiveSites()).toHaveLength(0);
    expect(await invRepo.listInvoices()).toHaveLength(0);
    const locksBefore = await driver.query<{ lock_id: string }>('SELECT lock_id FROM invoice_number_locks;');
    expect(locksBefore).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Edit Details/i }));
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
    expect(within(screen.getByRole('article')).getByText('GPay')).toBeInTheDocument();

    // Still zero DB writes before Generate Service Bill
    expect(await siteRepo.listAllActiveSites()).toHaveLength(0);
    expect(await invRepo.listInvoices()).toHaveLength(0);

    // Generate Service Bill persists Site + Invoice atomically and opens View Bill
    fireEvent.click(screen.getByRole('button', { name: /Generate Service Bill/i }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: /^New Site Entry$/i })).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Service Bill — #VWS-301/i)).toBeInTheDocument();

    const savedSites = await siteRepo.listAllActiveSites();
    const savedInvoices = await invRepo.listInvoices();
    expect(savedSites).toHaveLength(1);
    expect(savedInvoices).toHaveLength(1);
    expect(savedSites[0].customerName).toBe('Bharani Knitwear');
    expect(savedSites[0].paymentMode).toBe('GPay');
    expect(savedInvoices[0].invoiceNumber).toBe('VWS-301');
    expect(savedInvoices[0].customerName).toBe('Bharani Knitwear');
    expect(savedInvoices[0].customerContact).toBe('9842188888');
    expect(savedInvoices[0].paymentMode).toBe('GPay');
    expect(savedInvoices[0].subtotalPaise).toBe(650000);
    expect(savedInvoices[0].discountPaise).toBe(50000);
    expect(savedInvoices[0].totalPaise).toBe(600000);
    expect(savedInvoices[0].paidPaise).toBe(600000);
    expect(savedInvoices[0].duePaise).toBe(0);
  });
});
