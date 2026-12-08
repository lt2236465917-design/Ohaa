import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PromptSuggestion({ children, className, highlight, variant, size, ...props }) {
  const content = typeof children === "string" ? children : "";
  const needle = highlight?.trim() ?? "";
  if (!needle || !content) {
    return (
      <Button variant={variant || "outline"} size={size || "sm"} className={cn("rounded-full", className)} {...props}>
        {children}
      </Button>
    );
  }
  const index = content.toLowerCase().indexOf(needle.toLowerCase());
  if (index === -1) {
    return (
      <Button
        variant={variant || "ghost"}
        size={size || "sm"}
        className={cn("w-full justify-start rounded-xl", className)}
        {...props}
      >
        <span className="text-muted-foreground">{content}</span>
      </Button>
    );
  }
  const matched = content.slice(index, index + needle.length);
  return (
    <Button
      variant={variant || "ghost"}
      size={size || "sm"}
      className={cn("w-full justify-start rounded-xl", className)}
      {...props}
    >
      <span className="text-muted-foreground">{content.slice(0, index)}</span>
      <span className="font-medium text-primary">{matched}</span>
      <span className="text-muted-foreground">{content.slice(index + matched.length)}</span>
    </Button>
  );
}
