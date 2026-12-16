import { Toaster as SonnerToaster } from "sonner";

export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-center"
      // 最多两条：撤销这类带动作的一条 + 普通提示一条，同槽内新的顶替旧的，不叠在一起
      visibleToasts={2}
      expand
      // 对准内容区的中线，而不是整个窗口（左边还有一条导航栏）
      style={{
        left: "calc(50% + var(--rail-width) / 2)",
        "--width": "min(28rem, calc(100vw - var(--rail-width) - 2rem))",
      }}
      closeButton={false}
      duration={3200}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "notice-surface right-0! left-0! mx-auto! flex w-fit! max-w-full flex-wrap items-center gap-3 rounded-[var(--radius-block)] border border-border bg-[var(--surface-solid)] px-4 py-3 text-sm text-foreground shadow-[var(--lift)]",
          title: "font-medium wrap-anywhere",
          description: "text-xs text-muted-foreground",
          actionButton:
            "action action-primary h-[var(--control-sm)] shrink-0 rounded-[var(--radius-control)] bg-primary px-3 text-xs font-medium text-primary-foreground",
          cancelButton:
            "action action-ghost h-[var(--control-sm)] shrink-0 rounded-[var(--radius-control)] px-3 text-xs font-medium text-muted-foreground",
        },
      }}
    />
  );
}
