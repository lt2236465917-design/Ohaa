import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Suggestions({ className, children }) {
  return <div className={cn("flex gap-2 overflow-x-auto pb-1", className)}>{children}</div>;
}

export function Suggestion({ suggestion, onClick, children, className, variant = "outline", size = "sm" }) {
  return (
    <Button
      variant={variant}
      size={size}
      className={cn("shrink-0 rounded-full", className)}
      onClick={() => onClick?.(suggestion)}
    >
      {children || suggestion}
    </Button>
  );
}
