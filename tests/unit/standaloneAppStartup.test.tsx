import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import StandaloneAppShell from '../../src/components/standalone/StandaloneAppShell';
import { resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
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
      expect(screen.getByTestId('standalone-db-badge')).toHaveTextContent('SQLite v2 (node-sqlite)');
    });
    expect(firebaseInitSpy).not.toHaveBeenCalled();

    // Dashboard starts cleanly with operational metrics
    expect(screen.getByText(/VWS Operations Cockpit/i)).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-operational-metrics')).toBeInTheDocument();

    // Open New Site Entry modal directly from Dashboard
    fireEvent.click(screen.getByRole('button', { name: /New Site Entry/i }));
    await waitFor(() => {
      expect(screen.getByText(/New Customer Site Entry/i)).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Payment mode selection is mandatory/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    // Navigate to Site Details and verify persisted record
    await waitFor(() => {
      expect(screen.queryByText(/New Customer Site Entry/i)).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /View Sites Table/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/Kaveri Dyeing/).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByText('VWS-CUS-000001').length).toBeGreaterThanOrEqual(1);

    // Navigate to Customers module and verify auto-created customer appears
    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const drawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Customers' }));
    await waitFor(() => {
      expect(screen.getByText(/Customer Directory & History/i)).toBeInTheDocument();
      expect(screen.getByText(/Kaveri Dyeing/)).toBeInTheDocument();
    });

    // Navigate to Billing, Reports, Reminders, Accounts, Branding Settings, Backup, Trash
    for (const label of ['Billing', 'Accounts', 'Reports', 'Reminders', 'Backup', 'Trash', 'Logo & Signature Settings']) {
      fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
      const navDrawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
      fireEvent.click(within(navDrawer).getByRole('button', { name: label }));
    }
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
