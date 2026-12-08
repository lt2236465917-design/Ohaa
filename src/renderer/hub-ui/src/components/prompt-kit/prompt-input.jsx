import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { Textarea } from "@/components/ui/form";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

// prompt-kit 的提示输入（MIT）。回车提交；中文输入法组字时的回车上屏，不提交。
const PromptInputContext = createContext(null);

export function usePromptInput() {
  const value = useContext(PromptInputContext);
  if (!value) throw new Error("PromptInput 的子组件要放在 PromptInput 里");
  return value;
}

export function PromptInput({
  className,
  isLoading = false,
  maxHeight = 240,
  value,
  onValueChange,
  onSubmit,
  children,
  disabled = false,
  ...props
}) {
  const [internalValue, setInternalValue] = useState(value || "");
  const textareaRef = useRef(null);
  const handleChange = (next) => {
    setInternalValue(next);
    onValueChange?.(next);
  };
  return (
    <TooltipProvider>
      <PromptInputContext.Provider
        value={{
          isLoading,
          value: value ?? internalValue,
          setValue: onValueChange ?? handleChange,
          maxHeight,
          onSubmit,
          disabled,
          textareaRef,
        }}
      >
        <div
          className={cn(
            "cursor-text rounded-3xl border border-border bg-background p-2",
            disabled && "cursor-not-allowed opacity-60",
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </PromptInputContext.Provider>
    </TooltipProvider>
  );
}

export function PromptInputTextarea({ className, onKeyDown, disableAutosize = false, ...props }) {
  const { value, setValue, maxHeight, onSubmit, disabled, textareaRef } = usePromptInput();
  const fit = (element) => {
    if (!element || disableAutosize) return;
    element.style.height = "auto";
    const limit = typeof maxHeight === "number" ? maxHeight : Number.POSITIVE_INFINITY;
    element.style.height = `${Math.min(element.scrollHeight, limit)}px`;
  };
  // 文字变了才重量高度。textarea 的 ref 不会触发渲染，不能放进依赖。
  // biome-ignore lint/correctness/useExhaustiveDependencies: value 的长度决定要不要重量，ref 本身不是依赖
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.dataset.chars = String(value.length);
    fit(element);
  }, [value, maxHeight, disableAutosize]);
  return (
    <Textarea
      ref={(element) => {
        textareaRef.current = element;
        fit(element);
      }}
      value={value}
      rows={1}
      disabled={disabled}
      onChange={(event) => {
        fit(event.target);
        setValue(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onSubmit?.();
        }
        onKeyDown?.(event);
      }}
      className={cn("min-h-11 border-none shadow-none focus-visible:ring-0", className)}
      {...props}
    />
  );
}

export function PromptInputActions({ className, ...props }) {
  return <div className={cn("flex items-center gap-2", className)} {...props} />;
}

export function PromptInputAction({ tooltip, children, className, side = "top" }) {
  const { disabled } = usePromptInput();
  return (
    <Tooltip>
      <TooltipTrigger asChild disabled={disabled} onClick={(event) => event.stopPropagation()}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} className={className}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}
