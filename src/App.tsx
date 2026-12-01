import { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';

export function App() {
  const [engineReady, setEngineReady] = useState(false);

  useEffect(() => {
    let active = true;
    import('@sqlite.org/sqlite-wasm')
      .then(() => {
        if (active) setEngineReady(true);
      })
      .catch(() => {
        // Handled by worker layer in M1
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-canvas-light text-ink-light dark:bg-canvas-dark dark:text-ink-dark flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-3xl bg-surface-light dark:bg-surface-dark p-8 shadow-sm border border-black/5 dark:border-white/10 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-sage-mint/15 text-sage-mint flex items-center justify-center">
          <Wallet className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Valora</h1>
        <p className="text-sm opacity-70">
          Offline-first personal finance &amp; Google Drive SQLite vault.
        </p>
        <p className="text-xs opacity-50" data-testid="engine-status">
          {engineReady ? 'SQLite-WASM module ready' : 'Initializing…'}
        </p>
      </div>
    </div>
  );
}

export default App;
