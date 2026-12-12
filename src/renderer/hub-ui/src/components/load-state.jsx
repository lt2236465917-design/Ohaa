import { LoaderCircle, RefreshCw } from "lucide-react";
import { Component } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

export function Loading() {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
      <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
      {t("hub.loading")}
    </div>
  );
}

export function Retry({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm"
    >
      <span className="min-w-0 wrap-anywhere">{message}</span>
      <Button size="sm" variant="secondary" onClick={onRetry}>
        <RefreshCw className="size-3.5" aria-hidden="true" />
        {t("hub.retry")}
      </Button>
    </div>
  );
}

export class PageBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <Retry message={t("hub.pageFailed")} onRetry={() => this.setState({ failed: false })} />
    ) : (
      this.props.children
    );
  }
}
