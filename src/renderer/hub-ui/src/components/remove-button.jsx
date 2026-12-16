import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import { useSubmission } from "@/lib/use-submission";

// 只在真正删除模型文件或密钥前确认。默认焦点放在取消，Esc 可回到原来的按钮。
export function RemoveButton({ title, detail, onConfirm, disabled, label, size = "sm" }) {
  const [open, setOpen] = useState(false);
  const [busy, submit] = useSubmission();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size={size} className="remove-action" variant="ghost" title={title} disabled={disabled}>
          {label ?? t("plaza.actions.remove")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogTitle className="pr-0 wrap-anywhere">{title}</DialogTitle>
        <DialogDescription>{detail}</DialogDescription>
        <div className="dialog-actions">
          <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            aria-busy={busy}
            onClick={() =>
              submit(async () => {
                await onConfirm();
                setOpen(false);
              })
            }
          >
            {t("plaza.remove.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
