import * as LabelPrimitive from "@radix-ui/react-label";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Check, ChevronDown } from "lucide-react";
import { forwardRef } from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }) {
  return <LabelPrimitive.Root className={cn("text-sm font-medium", className)} {...props} />;
}

export function Input({ className, ...props }) {
  return (
    <input
      className={cn(
        "text-field h-[var(--control-md)] w-full rounded-[var(--radius-control)] bg-[var(--surface-solid)] px-3 text-sm placeholder:text-muted-foreground disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export const Textarea = forwardRef(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "min-h-11 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
});

export function Switch({ className, ...props }) {
  return (
    <SwitchPrimitive.Root
      className={cn("toggle-track inline-flex shrink-0 items-center disabled:opacity-40", className)}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block" />
    </SwitchPrimitive.Root>
  );
}

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({ className, children, ...props }) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "control-face menu-trigger flex h-[var(--control-md)] min-w-36 items-center justify-between gap-2 rounded-[var(--radius-control)] px-3 text-sm font-medium",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown aria-hidden="true" className="menu-arrow size-3.5 shrink-0 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

// Radix 将背景从辅助技术树隐藏。弹层打开期间也让原页面和父弹窗退出键盘导航。
// 关闭时同步解除，触发按钮才可以接回焦点。未打开时的离屏选项不能影响页面。
function isolateMenu(node) {
  if (!node?.isConnected) return;
  const background = [...document.querySelectorAll('.workspace, [role="dialog"]')].filter(
    (element) => !element.inert && !element.contains(node),
  );
  for (const element of background) element.inert = true;
  return () => {
    for (const element of background) element.inert = false;
  };
}

export function SelectContent({ className, children, ...props }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={isolateMenu}
        className={cn(
          "choice-menu z-[80] overflow-hidden rounded-[var(--radius-block)] bg-popover text-popover-foreground",
          className,
        )}
        position="popper"
        sideOffset={6}
        collisionPadding={12}
        {...props}
      >
        <SelectPrimitive.Viewport className="choice-viewport p-1.5">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ className, children, ...props }) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "choice-item relative flex cursor-pointer items-center rounded-[var(--radius-control)] py-1.5 pr-9 pl-3 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="menu-check absolute right-3 text-primary">
        <Check className="size-4" aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

/** 设置里的下拉：选项是 [值, 文案]。当前值不在列表里时补一行，免得控件空着。 */
export function ChoiceSelect({ id, value, onValueChange, options, label, disabled, className, ...trigger }) {
  const list = options.some(([optionValue]) => optionValue === value) ? options : [[value, value], ...options];
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={className} {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent aria-label={label}>
        {list.map(([optionValue, optionLabel]) => (
          <SelectItem key={optionValue} value={optionValue}>
            {optionLabel}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
