import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

export function Reasoning({ open, defaultOpen = false, onOpenChange, className, children }) {
  return (
    <Collapsible open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} className={cn("text-sm", className)}>
      {children}
    </Collapsible>
  );
}

export function ReasoningTrigger({ children, className, ...props }) {
  return (
    <CollapsibleTrigger className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)} {...props}>
      {children}
      <ChevronDown className="size-3.5" />
    </CollapsibleTrigger>
  );
}

export function ReasoningContent({ children, className }) {
  return (
    <CollapsibleContent className={cn("mt-2 whitespace-pre-wrap text-sm text-muted-foreground", className)}>
      {children}
    </CollapsibleContent>
  );
}
