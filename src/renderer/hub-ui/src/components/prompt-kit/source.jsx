import { createContext, useContext } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

// prompt-kit 的引用。主进程会拦住窗口跳转，所以这里用按钮展开，不放链接。
const SourceContext = createContext(null);

function useSourceContext() {
  const value = useContext(SourceContext);
  if (!value) throw new Error("Source 的子组件要放在 Source 里");
  return value;
}

export function Source({ children, title, description }) {
  return (
    <SourceContext.Provider value={{ title, description }}>
      <HoverCard openDelay={150} closeDelay={0}>
        {children}
      </HoverCard>
    </SourceContext.Provider>
  );
}

export function SourceTrigger({ label, className }) {
  return (
    <HoverCardTrigger asChild>
      <button
        type="button"
        className={cn(
          "inline-flex h-5 max-w-40 items-center truncate rounded-full bg-muted px-2 text-xs text-muted-foreground",
          className,
        )}
      >
        {label}
      </button>
    </HoverCardTrigger>
  );
}

export function SourceContent({ title, description, className }) {
  const context = useSourceContext();
  return (
    <HoverCardContent className={cn("w-72", className)}>
      <p className="text-sm font-medium">{title ?? context.title}</p>
      <p className="mt-1 line-clamp-4 text-sm text-muted-foreground">{description ?? context.description}</p>
    </HoverCardContent>
  );
}
