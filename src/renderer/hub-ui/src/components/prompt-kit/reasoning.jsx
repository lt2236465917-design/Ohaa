import { ChevronDown } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const ReasoningContext = createContext(null);

function useReasoningContext() {
  const value = useContext(ReasoningContext);
  if (!value) throw new Error("Reasoning 的子组件要放在 Reasoning 里");
  return value;
}

export function Reasoning({ children, className, open, onOpenChange, isStreaming }) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [wasAutoOpened, setWasAutoOpened] = useState(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;
  const handleOpenChange = (next) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };
  useEffect(() => {
    if (isStreaming && !wasAutoOpened) {
      if (!isControlled) setInternalOpen(true);
      setWasAutoOpened(true);
    }
    if (!isStreaming && wasAutoOpened) {
      if (!isControlled) setInternalOpen(false);
      setWasAutoOpened(false);
    }
  }, [isStreaming, wasAutoOpened, isControlled]);
  return (
    <ReasoningContext.Provider value={{ isOpen, onOpenChange: handleOpenChange }}>
      <div className={className}>{children}</div>
    </ReasoningContext.Provider>
  );
}

export function ReasoningTrigger({ children, className, ...props }) {
  const { isOpen, onOpenChange } = useReasoningContext();
  return (
    <button
      type="button"
      className={cn("flex items-center gap-2 text-sm", className)}
      onClick={() => onOpenChange(!isOpen)}
      {...props}
    >
      <span>{children}</span>
      <ChevronDown className={cn("size-4 transition-transform", isOpen && "rotate-180")} />
    </button>
  );
}

export function ReasoningContent({ children, className, ...props }) {
  const contentRef = useRef(null);
  const innerRef = useRef(null);
  const { isOpen } = useReasoningContext();
  useEffect(() => {
    const content = contentRef.current;
    const inner = innerRef.current;
    if (!content || !inner) return undefined;
    void children;
    const observer = new ResizeObserver(() => {
      if (isOpen) content.style.maxHeight = `${inner.scrollHeight}px`;
    });
    observer.observe(inner);
    content.style.maxHeight = isOpen ? `${inner.scrollHeight}px` : "0px";
    return () => observer.disconnect();
  }, [isOpen, children]);
  return (
    <div ref={contentRef} className={cn("overflow-hidden transition-[max-height] duration-150", className)} {...props}>
      <div ref={innerRef} className="pt-2 text-sm text-muted-foreground">
        {children}
      </div>
    </div>
  );
}
