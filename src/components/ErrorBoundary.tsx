import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  componentStack: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    componentStack: '',
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error.message || String(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[FSM Visual][ErrorBoundary] Uncaught runtime error:', {
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
    this.setState({
      componentStack: info.componentStack ?? '',
    });
  }

  private handleCopyDiagnostics = () => {
    const text = [
      `Time: ${new Date().toISOString()}`,
      `Error: ${this.state.errorMessage}`,
      this.state.componentStack ? `Component Stack:\n${this.state.componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    navigator.clipboard?.writeText(text).catch(() => {});
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetStorageAndReload = () => {
    try {
      localStorage.removeItem('fsm_visual_sensory_pipeline_v1');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#F5F5F5] p-6">
        <div className="max-w-[560px] w-full rounded-[6px] border border-[#E1DFDD] bg-white p-5 shadow-sm">
          <h1 className="text-[16px] font-semibold text-[#A4262C] mb-1">
            Terjadi Error Runtime di FSM Visual
          </h1>
          <p className="text-[12.5px] text-[#424242] mb-3">
            Aplikasi menangkap error agar tidak kehilangan riwayat versi Anda. Detail error sudah dicatat ke Console browser untuk memudahkan tracing.
          </p>
          <pre className="p-2.5 rounded-[4px] bg-[#FFF5F5] border border-[#F1BBBC] text-[11px] font-mono-code text-[#A4262C] overflow-x-auto max-h-[160px] mb-4 whitespace-pre-wrap">
            {this.state.errorMessage}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-3 py-1.5 rounded-[4px] bg-[#008272] text-white text-[12px] font-medium hover:bg-[#006B5E] cursor-pointer"
            >
              Muat Ulang Halaman
            </button>
            <button
              type="button"
              onClick={this.handleCopyDiagnostics}
              className="px-3 py-1.5 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] text-[12px] font-medium hover:bg-[#F5F5F5] cursor-pointer"
            >
              Salin Log Error
            </button>
            <button
              type="button"
              onClick={this.handleResetStorageAndReload}
              className="px-3 py-1.5 rounded-[4px] border border-[#F1BBBC] bg-[#FFF5F5] text-[#A4262C] text-[12px] font-medium hover:bg-[#FDE7E9] cursor-pointer"
            >
              Reset Active State &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
