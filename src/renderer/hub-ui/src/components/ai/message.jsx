import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

export function Message({ from = "assistant", className, ...props }) {
  return (
    <div
      className={cn("group flex w-full max-w-3xl flex-col gap-2", from === "user" && "ml-auto items-end", className)}
      {...props}
    />
  );
}

export function MessageContent({ className, ...props }) {
  return <div className={cn("max-w-full text-sm leading-relaxed", className)} {...props} />;
}

export function MessageActions({ className, ...props }) {
  return <div className={cn("flex items-center gap-1", className)} {...props} />;
}

export function MessageAction({ tooltip, label, children, ...props }) {
  const button = (
    <Button variant="ghost" size="icon-sm" aria-label={label || tooltip} {...props}>
      {children}
    </Button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
