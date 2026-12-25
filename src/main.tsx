import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import App from './App';
import { getDbClient } from './db/dbClient';
import { Card, ValoraLogo, ValoraWordmark } from './components/ui';

// Pre-warm SQLite Web Worker boot in parallel with initial React mount
if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
  void getDbClient().init().catch(() => {
    // Error handling is surfaced by App.tsx when it awaits init()
  });
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  exporting: boolean;
  exportStatus: string | null;
}

class ValoraErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    exporting: false,
    exportStatus: null,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Valora ErrorBoundary]', error, info.componentStack);
  }

  private handleExportEmergencyDb = async () => {
    if (this.state.exporting) return;
    this.setState({ exporting: true, exportStatus: null });
    try {
      const bytes = await getDbClient().exportDatabaseBytes({ vacuum: false });
      const blob = new Blob([new Uint8Array(bytes)], {
        type: 'application/x-sqlite3',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `valora-emergency-backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setState({
        exporting: false,
        exportStatus: 'Emergency SQLite database exported.',
      });
    } catch (err) {
      this.setState({
        exporting: false,
        exportStatus:
          err instanceof Error
            ? `Export failed: ${err.message}`
            : 'Failed to export database.',
      });
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-dark text-ink-light dark:text-ink-dark flex items-center justify-center p-6">
        <Card padding="lg" className="max-w-md w-full text-center space-y-4">
          <ValoraLogo size={48} variant="tile" className="mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold">
              <ValoraWordmark /> hit an unexpected issue
            </h1>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark leading-relaxed">
              Your local SQLite vault is stored safely on this device and was not
              affected. You can export an emergency copy of your database or
              reload the app.
            </p>
          </div>
          {this.state.errorMessage && (
            <div className="rounded-xl px-3 py-2 text-left text-[11px] font-mono bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark break-words max-h-28 overflow-y-auto">
              {this.state.errorMessage}
            </div>
          )}
          {this.state.exportStatus && (
            <p className="text-xs font-medium text-pine dark:text-[#4EB889]">
              {this.state.exportStatus}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 rounded-full px-5 py-2.5 text-sm font-semibold bg-pine text-white hover:opacity-90 cursor-pointer"
            >
              Reload App
            </button>
            <button
              type="button"
              disabled={this.state.exporting}
              onClick={() => void this.handleExportEmergencyDb()}
              className="flex-1 rounded-full px-5 py-2.5 text-sm font-semibold bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
            >
              {this.state.exporting ? 'Exporting…' : 'Export Emergency DB'}
            </button>
          </div>
        </Card>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ValoraErrorBoundary>
      <App />
    </ValoraErrorBoundary>
  </StrictMode>,
);
