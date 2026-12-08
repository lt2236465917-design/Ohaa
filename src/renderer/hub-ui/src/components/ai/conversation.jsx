import { Empty, EmptyDescription, EmptyTitle } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

export function Conversation({ className, ...props }) {
  return <div role="log" className={cn("flex flex-col gap-8", className)} {...props} />;
}

export function ConversationContent({ className, ...props }) {
  return <div className={cn("flex flex-col gap-6", className)} {...props} />;
}

export function ConversationEmptyState({ className, title, description, icon }) {
  return (
    <Empty className={className}>
      {icon ? <div className="text-muted-foreground">{icon}</div> : null}
      <EmptyTitle>{title}</EmptyTitle>
      {description ? <EmptyDescription>{description}</EmptyDescription> : null}
    </Empty>
  );
}
