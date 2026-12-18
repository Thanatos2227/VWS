import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import StandaloneAppShell from '../../src/components/standalone/StandaloneAppShell';
import { resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { CURRENT_SQLITE_SCHEMA_VERSION } from '../../src/db/migrations';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';

const firebaseInitSpy = vi.fn();
vi.mock('firebase/app', () => ({
  initializeApp: (...args: unknown[]) => {
    firebaseInitSpy(...args);
    throw new Error('Firebase must never be initialized in standalone offline mode.');
  },
  getApps: () => [],
  getApp: () => {
    throw new Error('Firebase must never be loaded.');
  }
}));

describe('Task 23 & 24 — Complete Standalone App Startup Without Firebase & End-to-End Integration', () => {
  afterEach(async () => {
    await resetSqliteConnectionForTesting();
    firebaseInitSpy.mockClear();
  });

  it('boots cleanly into integrated Dashboard/Navigation shell, creates & restores a Site in SQLite with no default payment mode', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(React.createElement(StandaloneAppShell, { driverOverride: driver }));

    await waitFor(() => {
      expect(screen.getByTestId('standalone-db-badge')).toHaveTextContent(
        `SQLite v${CURRENT_SQLITE_SCHEMA_VERSION} (node-sqlite)`
      );
    });
    expect(firebaseInitSpy).not.toHaveBeenCalled();

    // Dashboard starts cleanly with operational metrics and no download button inside main Dashboard content
    expect(screen.getByRole('heading', { name: /^Dashboard$/i })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryByRole('button', { name: /Download/i })).toBeNull();
    expect(screen.getByTestId('dashboard-operational-metrics')).toBeInTheDocument();

    // Open New Site Entry modal directly from Dashboard
    fireEvent.click(screen.getByRole('button', { name: /New Site Entry/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^New Site Entry$/i })).toBeInTheDocument();
    });

    // Verify Payment Mode has NO preselected default before choosing Cash
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Kaveri Dyeing' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Tiruppur' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842211000' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 1042/i), { target: { value: 'OFF-101' } });

    const spins = screen.getAllByRole('spinbutton');
    fireEvent.change(spins[0], { target: { value: '6' } });
    fireEvent.change(spins[1], { target: { value: '4' } });
    fireEvent.change(spins[2], { target: { value: '4' } });
    fireEvent.change(spins[3], { target: { value: '5000' } });
    fireEvent.change(spins[4], { target: { value: '500' } });

    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Payment mode selection is mandatory/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    await waitFor(() => {
      expect(screen.getByTestId('site-entry-saved-icon')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));

    // Navigate to Site Details via Recent Customer Site Visits (ledger cards removed from Dashboard)
    await waitFor(() => {
      expect(screen.queryByTestId('site-entry-save-btn')).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('dashboard-card-sites')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-accounts')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /View All \(1\)/i })[0]);

    await waitFor(() => {
      expect(screen.getAllByText(/Kaveri Dyeing/).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText('VWS-CUS-000001')).toBeNull();

    // Verify all 10 Menu navigation entries (including moved Customers, Reminders, Backup, Recycle Bin)
    for (const label of ['Accounts', 'Report', 'Bill', 'Download', 'Dashboard']) {
      fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
      const navDrawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
      const navButtons = within(within(navDrawer).getByRole('navigation', { name: 'Menu Navigation' })).getAllByRole('button');
      expect(navButtons.map((b) => b.textContent?.trim())).toEqual([
        'Dashboard',
        'Site Details',
        'Accounts',
        'Report',
        'Bill',
        'Download',
        'Customers',
        'Reminders',
        'Backup',
        'Recycle Bin'
      ]);
      fireEvent.click(within(navDrawer).getByRole('button', { name: label }));
    }

    // Verify preserved screens are accessible from Menu navigation (and Reminders from Dashboard shortcut)
    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const customerDrawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(customerDrawer).getByRole('button', { name: 'Customers' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Customers$/i })).toBeInTheDocument();
      expect(screen.getByText(/Kaveri Dyeing/)).toBeInTheDocument();
    });

    for (const preservedLabel of ['Bill', 'Reminders', 'Backup', 'Recycle Bin']) {
      fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
      const d = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
      fireEvent.click(within(d).getByRole('button', { name: preservedLabel }));
    }

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    fireEvent.click(within(screen.getByRole('dialog', { name: /VWS Navigation Menu/i })).getByRole('button', { name: 'Dashboard' }));
    fireEvent.click(screen.getByTestId('dashboard-reminders-button'));
    expect(firebaseInitSpy).not.toHaveBeenCalled();
  });

  it('shows explicit database error screen and blocks business writes if SQLite fails to initialize', async () => {
    render(React.createElement(StandaloneAppShell));

    await waitFor(() => {
      expect(screen.getByTestId('standalone-db-error')).toBeInTheDocument();
    });
    expect(screen.getByText(/Local Database Unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Site Entry/i })).not.toBeInTheDocument();
    expect(firebaseInitSpy).not.toHaveBeenCalled();
  });
});
