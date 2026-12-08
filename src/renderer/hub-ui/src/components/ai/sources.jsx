import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

export function Sources({ className, ...props }) {
  return <Collapsible className={cn("text-xs text-muted-foreground", className)} {...props} />;
}

export function SourcesTrigger({ count, children, className, ...props }) {
  return (
    <CollapsibleTrigger className={cn("flex items-center gap-2", className)} {...props}>
      {children ?? <span>{count}</span>}
      <ChevronDown className="size-3.5" />
    </CollapsibleTrigger>
  );
}

export function SourcesContent({ className, ...props }) {
  return <CollapsibleContent className={cn("mt-2 flex flex-col gap-1", className)} {...props} />;
}

export function Source({ children, className }) {
  return <div className={cn("text-sm text-foreground", className)}>{children}</div>;
}
