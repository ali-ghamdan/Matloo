import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || null,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[AppErrorBoundary] Uncaught UI error:", error, info);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        dir="rtl"
        role="alert"
        className="flex h-svh flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground"
      >
        <div className="max-w-md space-y-2">
          <h1 className="text-base font-semibold">
            حدث خطأ غير متوقع في واجهة التطبيق
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            يمكنك إعادة تحميل الواجهة لاستعادة القراءة دون فقدان بياناتك المحفوظة.
          </p>
          {this.state.errorMessage && (
            <p
              dir="ltr"
              className="rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground [unicode-bidi:isolate]"
            >
              {this.state.errorMessage}
            </p>
          )}
        </div>
        <Button type="button" size="sm" onClick={this.handleReload}>
          إعادة تحميل الواجهة
        </Button>
      </div>
    );
  }
}
