import { Search } from "lucide-react";
import { useEffect, useRef } from "react";
import { Input } from "@/components/ui/form";

// 跳页即卸载，页面内的查找快捷键不会覆盖命令菜单、弹窗或输入法选词。
export function SearchField({ label, value, onChange }) {
  const input = useRef(null);
  useEffect(() => {
    function find(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f")
        return;
      if (
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="listbox"], :popover-open')
      )
        return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  return (
    <div className="search-field">
      <Search
        className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={input}
        className="h-[var(--control-lg)] pl-10"
        type="search"
        aria-keyshortcuts="Meta+F Control+F"
        value={value}
        placeholder={label}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
      />
      {!value && <kbd>{window.ohaa.platform === "darwin" ? "⌘F" : "Ctrl+F"}</kbd>}
    </div>
  );
}
