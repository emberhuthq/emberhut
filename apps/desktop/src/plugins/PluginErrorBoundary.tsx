import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";

export interface PluginErrorBoundaryProps {
  pluginId: string;
  pluginName: string;
  slotId: string;
  inline?: boolean;
  onError?: (error: Error, info: ErrorInfo) => void;
  children: ReactNode;
}

interface PluginErrorBoundaryState {
  error: Error | null;
  retryCount: number;
}

/** Fault-isolating React error boundary wrapping each mounted plugin UI component. */
export class PluginErrorBoundary extends Component<PluginErrorBoundaryProps, PluginErrorBoundaryState> {
  override state: PluginErrorBoundaryState = { error: null, retryCount: 0 };

  static getDerivedStateFromError(error: Error): Partial<PluginErrorBoundaryState> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({ error: null, retryCount: prev.retryCount + 1 }));
  };

  override render(): ReactNode {
    const { error, retryCount } = this.state;
    if (error === null) {
      return <Fragment key={retryCount}>{this.props.children}</Fragment>;
    }

    const { pluginId, pluginName, slotId, inline } = this.props;
    if (inline) {
      return (
        <span
          role="alert"
          data-testid={`plugin-slot-error-${pluginId}-${slotId}`}
          className="inline-flex items-center gap-1 rounded-[var(--eh-radius-sm)] border border-[var(--eh-danger)]/40 bg-[var(--eh-danger-soft)] px-1.5 py-0.5 text-micro font-medium text-[var(--eh-danger-text)]"
        >
          <span>{pluginName} error</span>
          <button type="button" onClick={this.handleRetry} className="underline hover:opacity-80">
            Retry
          </button>
        </span>
      );
    }

    return (
      <div
        role="alert"
        data-testid={`plugin-slot-error-${pluginId}-${slotId}`}
        className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--eh-danger)]/40 bg-[var(--eh-danger-soft)] px-3 py-2 text-caption text-[var(--eh-danger-text)]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{pluginName} failed to render</span>
          <button type="button" onClick={this.handleRetry} className="text-micro font-medium underline hover:opacity-80">
            Retry
          </button>
        </div>
        <span className="truncate text-micro opacity-85">{error.message || "Unexpected plugin error"}</span>
      </div>
    );
  }
}
