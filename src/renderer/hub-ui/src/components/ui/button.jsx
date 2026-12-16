import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "action inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] text-sm font-medium select-none",
  {
    variants: {
      variant: {
        default: "action-primary bg-primary text-primary-foreground",
        secondary: "control-face text-foreground",
        outline: "action-outline",
        ghost: "action-ghost",
        destructive: "action-danger",
      },
      size: {
        default: "h-[var(--control-md)] px-4",
        sm: "h-[var(--control-sm)] px-3 text-xs",
        lg: "h-[var(--control-lg)] px-5",
        icon: "size-[var(--control-md)]",
        "icon-sm": "size-[var(--control-sm)]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({ className, variant, size, asChild = false, type = "button", ...props }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp className={cn(buttonVariants({ variant, size }), className)} type={asChild ? undefined : type} {...props} />
  );
}

export { buttonVariants };
