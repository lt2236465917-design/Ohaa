import { Toaster as SonnerToaster } from "sonner";

export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-center"
      // 只留一条：新的出来，旧的立刻让位，不叠在一起
      visibleToasts={1}
      // 对准内容区的中线，而不是整个窗口（左边还有一条导航栏）
      style={{ left: "calc(50% + var(--rail-width) / 2)", "--width": "28rem" }}
      closeButton={false}
      duration={3200}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "right-0! left-0! mx-auto! flex w-fit! max-w-md items-center gap-3 rounded-2xl border border-border bg-[var(--surface-solid)] px-4 py-3 text-sm text-foreground shadow-lg",
          title: "font-medium",
          description: "text-xs text-muted-foreground",
          actionButton:
            "shrink-0 cursor-pointer rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90",
          cancelButton:
            "shrink-0 cursor-pointer rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground",
        },
      }}
    />
  );
}
