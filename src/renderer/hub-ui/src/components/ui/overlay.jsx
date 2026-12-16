import * as CollapsiblePrimitive from "@radix-ui/react-collapsible";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as HoverCardPrimitive from "@radix-ui/react-hover-card";
import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cva } from "class-variance-authority";
import { X } from "lucide-react";
import { useRef } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export function DialogTitle({ className, ...props }) {
  return (
    <DialogPrimitive.Title
      className={cn("dialog-title pr-8 text-lg font-semibold tracking-tight", className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }) {
  return (
    <DialogPrimitive.Description
      className={cn("dialog-description mt-1 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export function DialogContent({ className, children, fallbackFocusId, initialFocusId, ...props }) {
  // 受控弹窗不一定有 DialogTrigger。只在焦点落回页面时归还，避免抢走下一个弹窗的焦点。
  const opener = useRef(null);
  function restoreFocus(event) {
    if (document.activeElement !== document.body || document.querySelector('[role="dialog"][data-state="open"]'))
      return;
    const trigger = opener.current;
    const target =
      trigger?.isConnected && trigger !== document.body
        ? trigger
        : fallbackFocusId && document.getElementById(fallbackFocusId);
    if (!target) return;
    event.preventDefault();
    target.focus();
  }
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-shade fixed inset-0 z-50 bg-[var(--scrim)] backdrop-blur-[5px]" />
      <DialogPrimitive.Content
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          const field = initialFocusId && document.getElementById(initialFocusId);
          if (field && !field.disabled) {
            event.preventDefault();
            field.focus();
          }
        }}
        onCloseAutoFocus={restoreFocus}
        className={cn(
          "dialog-panel fixed top-1/2 left-1/2 z-50 w-[min(100%-2rem,40rem)] -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-card)] bg-popover p-6",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogClose({ label, className }) {
  return (
    <DialogPrimitive.Close
      className={cn(
        "dialog-close absolute top-6 right-5 grid size-[var(--control-sm)] place-items-center rounded-[var(--radius-control)] text-muted-foreground",
        className,
      )}
      aria-label={label}
    >
      <X className="size-4" aria-hidden="true" />
    </DialogPrimitive.Close>
  );
}

export function TooltipProvider({ children }) {
  return <TooltipPrimitive.Provider delayDuration={280}>{children}</TooltipPrimitive.Provider>;
}

export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({ className, ...props }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        className={cn("z-[80] max-w-xs rounded-xl bg-foreground px-2.5 py-1.5 text-xs text-background", className)}
        sideOffset={6}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

export const HoverCard = HoverCardPrimitive.Root;
export const HoverCardTrigger = HoverCardPrimitive.Trigger;

export function HoverCardContent({ className, ...props }) {
  return (
    <HoverCardPrimitive.Portal>
      <HoverCardPrimitive.Content
        className={cn(
          "z-[80] rounded-[var(--radius-block)] border border-border bg-popover p-3 text-popover-foreground shadow-[var(--shadow-popover)]",
          className,
        )}
        sideOffset={8}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  );
}

export const Collapsible = CollapsiblePrimitive.Root;
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;
export const CollapsibleContent = CollapsiblePrimitive.Content;

export const Tabs = TabsPrimitive.Root;
export const TabsList = ({ className, ...props }) => (
  <TabsPrimitive.List className={cn("flex gap-1", className)} {...props} />
);
export const TabsTrigger = ({ className, ...props }) => (
  <TabsPrimitive.Trigger
    className={cn("rounded-[var(--radius-block)] px-3 py-2 text-left text-sm text-muted-foreground", className)}
    {...props}
  />
);
export const TabsContent = TabsPrimitive.Content;

export function ScrollArea({ className, children }) {
  return (
    <ScrollAreaPrimitive.Root className={cn("overflow-hidden", className)}>
      <ScrollAreaPrimitive.Viewport className="h-full w-full">{children}</ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar orientation="vertical" className="flex w-2 touch-none p-0.5">
        <ScrollAreaPrimitive.Thumb className="relative flex-1 rounded-full bg-border" />
      </ScrollAreaPrimitive.Scrollbar>
    </ScrollAreaPrimitive.Root>
  );
}

const badgeVariants = cva("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", {
  variants: {
    variant: {
      default: "bg-muted text-muted-foreground",
      outline: "border border-border bg-transparent text-muted-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({ className, variant, ...props }) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export function Separator({ className }) {
  return <div className={cn("h-px w-full bg-border", className)} />;
}

export function Empty({ className, ...props }) {
  return (
    <div
      className={cn("flex flex-col items-center justify-center gap-2 px-6 py-16 text-center", className)}
      {...props}
    />
  );
}

export function EmptyTitle({ className, ...props }) {
  return <h2 className={cn("text-lg font-semibold", className)} {...props} />;
}

export function EmptyDescription({ className, ...props }) {
  return <p className={cn("max-w-sm text-sm text-muted-foreground", className)} {...props} />;
}
