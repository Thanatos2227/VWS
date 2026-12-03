import React, { useCallback, useEffect, useState } from 'react';
import { initializeStandaloneDatabase, type DatabaseInitState } from '../../db/sqliteConnection';
import type { SqliteDriver } from '../../db/types';
import { AlertTriangle, Database, Droplets, Loader2, RefreshCw } from 'lucide-react';

interface StandaloneDatabaseGuardProps {
  children: (initState: DatabaseInitState) => React.ReactNode;
  driverOverride?: SqliteDriver;
  initializerOverride?: () => Promise<DatabaseInitState>;
}

/**
 * Initializes local SQLite before mounting any business workflows.
 * Explicitly blocks writes and displays diagnostic recovery options if SQLite fails to initialize.
 */
export const StandaloneDatabaseGuard: React.FC<StandaloneDatabaseGuardProps> = ({
  children,
  driverOverride,
  initializerOverride
}) => {
  const [initState, setInitState] = useState<DatabaseInitState | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState<boolean>(true);

  const runInit = useCallback(async () => {
    setInitializing(true);
    setInitError(null);
    try {
      const state = initializerOverride
        ? await initializerOverride()
        : await initializeStandaloneDatabase(driverOverride ? { driver: driverOverride } : {});
      if (!state.initialized) {
        throw new Error(state.error || 'SQLite database did not report initialized state.');
      }
      setInitState(state);
    } catch (err) {
      setInitState(null);
      setInitError(err instanceof Error ? err.message : 'Unable to initialize local SQLite database.');
    } finally {
      setInitializing(false);
    }
  }, [driverOverride, initializerOverride]);

  useEffect(() => {
    void runInit();
  }, [runInit]);

  if (initializing) {
    return (
      <div
        data-testid="standalone-db-loading"
        className="min-h-dvh flex flex-col items-center justify-center bg-slate-50 p-6 text-center"
      >
        <div className="w-14 h-14 bg-sky-600 rounded-2xl flex items-center justify-center shadow-lg mb-4">
          <Droplets className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Vetri Water Solutions</h1>
        <p className="text-xs text-slate-500 mt-1">Initializing offline SQLite storage...</p>
        <Loader2 className="w-5 h-5 text-sky-600 animate-spin mt-4" />
      </div>
    );
  }

  if (initError || !initState) {
    return (
      <div
        data-testid="standalone-db-error"
        role="alert"
        className="min-h-dvh flex flex-col items-center justify-center bg-slate-50 p-4"
      >
        <div className="w-full max-w-md bg-white border border-red-200 rounded-2xl p-6 shadow-xl">
          <div className="w-12 h-12 rounded-xl bg-red-100 text-red-600 flex items-center justify-center mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 mb-1">Local Database Unavailable</h2>
          <p className="text-xs text-slate-600 leading-relaxed mb-3">
            Vetri Water Solutions could not open its local SQLite database. Business writes are disabled to prevent data loss.
          </p>
          <div className="bg-red-50 border border-red-100 rounded-xl p-3 text-xs text-red-800 font-mono break-words mb-5">
            {initError || 'Unknown SQLite initialization error.'}
          </div>
          <button
            type="button"
            onClick={() => void runInit()}
            className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry Database Initialization</span>
          </button>
          <div className="mt-4 flex items-center gap-2 text-[11px] text-slate-500">
            <Database className="w-3.5 h-3.5 shrink-0" />
            <span>Requires Android Capacitor SQLite plugin or injected SQLite driver.</span>
          </div>
        </div>
      </div>
    );
  }

  return <>{children(initState)}</>;
};
