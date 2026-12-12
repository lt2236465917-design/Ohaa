import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loading, Retry } from "@/components/load-state";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Empty,
  EmptyDescription,
  EmptyTitle,
} from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/shell";
import { limitDetail, limitText, matchTerms } from "../../../hub/vocabulary.mjs";
import { platformName } from "../../../shared/dom.mjs";

const PREVIEW = 24;

export function Vocabulary({ initial, say }) {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(initial?.term ?? "");
  const [source, setSource] = useState("all");
  const [adding, setAdding] = useState(false);
  const generation = useRef(0);
  const updating = useRef(null);
  const [addOpen, setAddOpen] = useState(Boolean(initial?.add));
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState(null);
  const [savingLearning, setSavingLearning] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const editingRef = useRef(null);
  const addInputRef = useRef(null);
  editingRef.current = editing;

  const reload = useCallback(async () => {
    const request = ++generation.current;
    if (editingRef.current) return;
    const result = await attempt(() => window.ohaa.getVocabulary());
    if (request !== generation.current || editingRef.current) return;
    if (!result.ok) {
      setError(t("vocabulary.loadError", { reason: problemText(result.problem) }));
      return;
    }
    setError("");
    setData(result.result);
    setSelected((current) => {
      const next = new Set();
      for (const term of current) if (result.result.terms.includes(term)) next.add(term);
      return next;
    });
  }, []);

  useEffect(() => {
    reload();
    const unsubscribe = window.ohaa.onHistoryChanged((scope) => {
      if (!scope || scope === "vocabulary") reload();
    });
    return () => {
      generation.current++;
      unsubscribe?.();
    };
  }, [reload]);

  if (!data && !error)
    return (
      <section aria-labelledby="vocabulary-title">
        <PageHeader id="vocabulary-title" title={t("vocabulary.title")} />
        <Loading />
      </section>
    );

  const blocked = !data || data.problem ? t("vocabulary.fixFileFirst") : null;
  const full = data ? data.terms.length >= data.limits.maxTerms : false;
  const learned = new Set(data?.learning?.learned);
  const matching = matchTerms(data?.terms ?? [], query);
  const counts = { all: matching.length, automatic: matching.filter((term) => learned.has(term)).length };
  counts.manual = counts.all - counts.automatic;
  const shown = source === "all" ? matching : matching.filter((term) => learned.has(term) === (source === "automatic"));
  const visibleSelection = new Set(shown.filter((term) => selected.has(term)));
  const first = data?.terms.length === 0;
  const leaves = data?.current?.hops?.some((hop) => hop.platform !== "local" && hop.kind !== null);
  const localText = data ? t(`vocabulary.local.${leaves ? "cloud" : "device"}`) : "";

  async function add() {
    if (adding || blocked || full) return;
    const value = draft;
    if (!value.trim()) {
      setProblem(t("vocabulary.problems.empty"));
      return;
    }
    setAdding(true);
    const result = await attempt(() => window.ohaa.addTerm(value));
    setAdding(false);
    if (!result.ok) {
      setProblem(problemText(result.problem));
      return;
    }
    setDraft("");
    setProblem("");
    setQuery("");
    setSource("all");
    setSelected(new Set());
    say(t("vocabulary.toast.added", { term: result.result ?? value.trim() }));
    await reload();
    // 弹窗不关、输入框继续要焦点：连着加好几个词
    addInputRef.current?.focus();
  }

  function closeAdd() {
    setAddOpen(false);
    setDraft("");
    setProblem("");
  }

  async function saveEdit(term, value) {
    if (updating.current || editingRef.current !== term) return;
    if (value.trim() === term) {
      editingRef.current = null;
      setEditing(null);
      return;
    }
    updating.current = term;
    const result = await attempt(() => window.ohaa.updateTerm(term, value));
    updating.current = null;
    if (!result.ok) {
      say(problemText(result.problem));
      return;
    }
    editingRef.current = null;
    setEditing(null);
    say(t("vocabulary.toast.updated", { term: result.result ?? value.trim() }));
    await reload();
  }

  async function remove(terms) {
    const result = await attempt(() => window.ohaa.removeTerms(terms, true));
    if (!result.ok) {
      say(problemText(result.problem), { tone: "error" });
      return;
    }
    setDialog(null);
    setSelected(new Set());
    await reload();
    const { removed, token } = result.result;
    if (!removed) {
      say(t("vocabulary.unchanged"));
      return;
    }
    say(
      terms.length === 1
        ? t("vocabulary.toast.removed", { term: terms[0] })
        : t("vocabulary.toast.removedMany", { count: removed }),
      {
        duration: 5000,
        action: {
          label: t("common.undo"),
          onClick: async () => {
            const restored = await attempt(() => window.ohaa.undoRemoveTerms(token));
            if (!restored.ok) {
              say(problemText(restored.problem), { tone: "error" });
              return;
            }
            if (!restored.result) {
              say(t("vocabulary.unchanged"));
              return;
            }
            say(
              terms.length === 1
                ? t("vocabulary.toast.restored", { term: terms[0] })
                : t("vocabulary.toast.restoredMany", { count: restored.result ?? terms.length }),
              { tone: "success" },
            );
          },
        },
      },
    );
  }

  async function startImport() {
    const result = await attempt(() => window.ohaa.previewImport());
    if (!result.ok) {
      say(problemText(result.problem));
      return;
    }
    if (result.result) setDialog({ kind: "import", preview: result.result });
  }

  async function confirmImport(preview) {
    const result = await attempt(() => window.ohaa.importTerms(preview.terms));
    if (!result.ok) {
      say(problemText(result.problem));
      return;
    }
    say(t("vocabulary.toast.imported", { count: result.result ?? preview.terms.length }));
    setDialog(null);
    await reload();
  }

  function toggle(term) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(term)) next.delete(term);
      else next.add(term);
      return next;
    });
  }

  return (
    <section aria-labelledby="vocabulary-title">
      <PageHeader
        id="vocabulary-title"
        title={t("vocabulary.title")}
        lede={
          <span className="inline-flex flex-wrap items-baseline gap-1.5">
            <span title={data ? t("vocabulary.localTip", { file: data.file }) : undefined}>{localText}</span>
            {data?.terms.length ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{t("vocabulary.count", { count: data.terms.length })}</span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <button
              type="button"
              className="rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setSupportOpen(true)}
            >
              {t("vocabulary.supportTrigger")}
            </button>
          </span>
        }
        tools={
          <>
            <Button variant="secondary" disabled={Boolean(blocked)} title={blocked ?? ""} onClick={startImport}>
              {t("vocabulary.import")}
            </Button>
            {first ? null : (
              <Button
                disabled={Boolean(blocked) || full}
                title={blocked ?? (full ? t("vocabulary.full", { max: data.limits.maxTerms }) : "")}
                onClick={() => setAddOpen(true)}
              >
                {t("vocabulary.add")}
              </Button>
            )}
          </>
        }
      />
      {error ? <Retry message={error} onRetry={reload} /> : null}
      {full && !blocked ? (
        <p className="mb-4 text-sm text-muted-foreground">{t("vocabulary.full", { max: data.limits.maxTerms })}</p>
      ) : null}
      {data?.problem ? <p className="mb-4 text-sm text-destructive">{t.text(data.problem)}</p> : null}
      {data?.learning ? (
        <div className="card mb-4 py-4!">
          <label className="flex cursor-pointer flex-row-reverse items-center justify-between gap-3 text-sm font-semibold">
            <input
              type="checkbox"
              className="learning-check"
              checked={data.learning.enabled}
              disabled={savingLearning}
              aria-describedby="learning-description"
              onChange={async (event) => {
                const enabled = event.currentTarget.checked;
                setSavingLearning(true);
                try {
                  const result = await attempt(() => window.ohaa.enableVocabularyLearning(enabled));
                  if (!result.ok) say(problemText(result.problem), { tone: "error" });
                  await reload();
                } finally {
                  setSavingLearning(false);
                }
              }}
            />
            {t("vocabulary.learning.enable")}
          </label>
          <p id="learning-description" className="mt-1 pr-12 text-sm leading-relaxed text-muted-foreground">
            {t("vocabulary.learning.description")}
          </p>
          {data?.corrections && !blocked ? (
            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium">
                {t("vocabulary.aliases.title")} · {data.corrections.aliases.length}
              </summary>
              <Corrections {...data.corrections} reload={reload} say={say} />
            </details>
          ) : null}
        </div>
      ) : null}
      {blocked ? null : first ? (
        <Empty>
          <EmptyTitle>{t("vocabulary.empty.title")}</EmptyTitle>
          <EmptyDescription>{t("vocabulary.empty.text")}</EmptyDescription>
          <Button className="mt-3" disabled={Boolean(blocked)} onClick={() => setAddOpen(true)}>
            {t("vocabulary.add")}
          </Button>
        </Empty>
      ) : (
        <>
          <div className="mb-3.5 flex flex-wrap items-center gap-3">
            <SearchField
              label={t("vocabulary.search")}
              value={query}
              onChange={(value) => {
                setQuery(value);
                setSelected(new Set());
              }}
            />
            <fieldset className="segmented m-0 border-0" aria-label={t("vocabulary.sources")}>
              {["all", "automatic", "manual"].map((id) => (
                <button
                  key={id}
                  type="button"
                  className="segment"
                  aria-pressed={source === id}
                  onClick={() => {
                    setSource(id);
                    setSelected(new Set());
                  }}
                >
                  {t(`vocabulary.${id}`)} <span className="ml-1 font-normal tabular-nums">{counts[id]}</span>
                </button>
              ))}
            </fieldset>
          </div>
          {visibleSelection.size > 0 ? (
            <div className="mb-3.5 flex items-center gap-3 text-sm">
              <span>{t("vocabulary.selection.count", { count: visibleSelection.size })}</span>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(shown))}>
                {t("vocabulary.selection.all")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                {t("vocabulary.selection.clear")}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setDialog({ kind: "remove", terms: [...visibleSelection] })}
              >
                {t("vocabulary.selection.delete")}
              </Button>
            </div>
          ) : null}
          {shown.length === 0 ? (
            <Empty>
              <EmptyTitle>{t("vocabulary.noResults")}</EmptyTitle>
            </Empty>
          ) : (
            <div className="card">
              <ul className="-mx-2" aria-label={t("vocabulary.title")}>
                {shown.map((term) => (
                  <li
                    key={term}
                    className="group flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2 transition-colors hover:bg-[var(--fill-hover)]"
                  >
                    <input
                      type="checkbox"
                      className={cn(
                        "transition-opacity",
                        visibleSelection.size > 0
                          ? "opacity-100"
                          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                      )}
                      aria-label={`${t("vocabulary.select")} ${term}`}
                      checked={visibleSelection.has(term)}
                      onChange={() => toggle(term)}
                    />
                    {editing === term ? (
                      <input
                        className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
                        defaultValue={term}
                        aria-label={`${t("vocabulary.edit")} ${term}`}
                        title={t("vocabulary.editHint")}
                        ref={(element) => {
                          if (!element || element.dataset.ready === "1") return;
                          element.dataset.ready = "1";
                          element.focus();
                          element.select();
                        }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return;
                          if (event.key === "Enter") saveEdit(term, event.currentTarget.value);
                          if (event.key === "Escape" && !updating.current) {
                            editingRef.current = null;
                            setEditing(null);
                            reload();
                          }
                        }}
                        onBlur={(event) => saveEdit(term, event.currentTarget.value)}
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-sm">{term}</span>
                    )}
                    {learned.has(term) ? <span className="tag">{t("vocabulary.learning.learned")}</span> : null}
                    <span
                      className={cn(
                        "flex items-center gap-1 transition-opacity",
                        editing === term
                          ? "opacity-100"
                          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                      )}
                    >
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`${t("vocabulary.edit")} ${term}`}
                        title={`${t("vocabulary.edit")} ${term}`}
                        onClick={() => {
                          if (!updating.current) setEditing(term);
                        }}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`${t("vocabulary.delete")} ${term}`}
                        title={`${t("vocabulary.delete")} ${term}`}
                        onClick={() => setDialog({ kind: "remove", terms: [term] })}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <Dialog
        open={addOpen && !blocked && !full}
        onOpenChange={(open) => {
          if (!open) closeAdd();
        }}
      >
        <DialogContent className="max-w-md" aria-labelledby="vocab-add-title">
          <DialogTitle id="vocab-add-title">{t("vocabulary.addDialog.title")}</DialogTitle>
          <DialogDescription>{t("vocabulary.addDialog.description")}</DialogDescription>
          <div className="mt-4">
            <Input
              ref={(element) => {
                addInputRef.current = element;
                if (!element || element.dataset.ready === "1") return;
                element.dataset.ready = "1";
                element.focus();
              }}
              disabled={adding}
              value={draft}
              placeholder={t("vocabulary.addDialog.placeholder")}
              aria-label={t("vocabulary.composer.placeholder")}
              onChange={(event) => {
                setDraft(event.target.value);
                if (problem) setProblem("");
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") add();
              }}
            />
            {initial?.term && draft === initial.term && !problem ? (
              <p className="mt-2 text-xs text-muted-foreground">{t("vocabulary.fromSelection")}</p>
            ) : null}
            {problem ? (
              <p className="mt-2 truncate text-sm text-destructive" title={problem}>
                {problem}
              </p>
            ) : null}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={closeAdd}>
              {t("vocabulary.dialogs.cancel")}
            </Button>
            <Button disabled={adding} onClick={add}>
              {t("vocabulary.add")}
            </Button>
          </div>
          <DialogClose label={t("common.close")} />
        </DialogContent>
      </Dialog>
      <SupportDialog open={supportOpen} data={data} onClose={() => setSupportOpen(false)} />
      <VocabDialog dialog={dialog} onClose={() => setDialog(null)} onRemove={remove} onImport={confirmImport} />
    </section>
  );
}

function Corrections({ aliases, enabled, reload, say }) {
  const [busy, setBusy] = useState(false);
  async function change(run) {
    setBusy(true);
    try {
      const result = await attempt(run);
      if (!result.ok) say(problemText(result.problem), { tone: "error" });
      await reload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="vocabulary-aliases-title">
      <h2 id="vocabulary-aliases-title" className="sr-only">
        {t("vocabulary.aliases.title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("vocabulary.aliases.description")}</p>
      <label className="my-3 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            change(() => window.ohaa.enableAliases(next));
          }}
        />
        {t("vocabulary.aliases.enable")}
      </label>
      {aliases.length === 0 ? <p className="text-sm text-muted-foreground">{t("vocabulary.aliases.empty")}</p> : null}
      <ul>
        {aliases.map((alias) => (
          <li
            className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm"
            key={`${alias.from}:${alias.to}`}
          >
            <span>
              {alias.from} → {alias.to}
            </span>
            <span className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => change(() => window.ohaa.changeAlias(alias.from, alias.to, !alias.enabled))}
              >
                {t(`vocabulary.aliases.${alias.enabled ? "disableOne" : "enableOne"}`)}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => change(() => window.ohaa.changeAlias(alias.from, alias.to, null))}
              >
                {t("vocabulary.delete")}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SupportDialog({ open, data, onClose }) {
  if (!data?.support) return null;
  const { native, transcribe, polish } = data.support;
  const platforms = [...new Set(transcribe.map((model) => model.platform))];
  const row = (name, support) => (
    <li key={name} className="flex items-center justify-between gap-3 border-t border-border/70 py-2 text-sm">
      <span>{name}</span>
      <span className="text-muted-foreground" title={limitDetail(support)}>
        {limitText(support) ?? t("vocabulary.kinds.none")}
      </span>
      <span>{t(`vocabulary.kinds.${support?.kind ?? "none"}`)}</span>
    </li>
  );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogTitle>{t("vocabulary.support.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("vocabulary.support.title")}</DialogDescription>
        <div className="mt-4 max-h-[60vh] space-y-4 overflow-y-auto">
          <section>
            <h3 className="mb-2 text-sm font-medium">{t("vocabulary.support.roles.native")}</h3>
            <ul>{row(t("vocabulary.support.all"), native)}</ul>
          </section>
          {platforms.map((platform) => (
            <section key={platform}>
              <h3 className="mb-2 text-sm font-medium">
                {t("vocabulary.support.roles.transcribe")} ·{" "}
                {platform === "local" ? t("plaza.via.local") : platformName({ id: platform, name: platform })}
              </h3>
              <ul>
                {transcribe
                  .filter((model) => model.platform === platform)
                  .map((model) => row(model.name, model.vocabulary))}
              </ul>
            </section>
          ))}
          <section>
            <h3 className="mb-2 text-sm font-medium">{t("vocabulary.support.roles.polish")}</h3>
            <ul>{row(t("vocabulary.support.all"), polish)}</ul>
          </section>
        </div>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}

function VocabDialog({ dialog, onClose, onRemove, onImport }) {
  if (!dialog) return null;
  const importing = dialog.kind === "import";
  const preview = dialog.preview;
  const title = importing
    ? t("vocabulary.dialogs.import.title")
    : dialog.terms.length === 1
      ? t("vocabulary.dialogs.remove.title")
      : t("vocabulary.dialogs.removeMany.title", { count: dialog.terms.length });
  const description = importing
    ? preview.terms.length
      ? t("vocabulary.dialogs.import.found", { file: preview.fileName, count: preview.terms.length })
      : t("vocabulary.dialogs.import.none", { file: preview.fileName })
    : dialog.terms.length === 1
      ? t("vocabulary.dialogs.remove.description", { term: dialog.terms[0] })
      : t("vocabulary.dialogs.removeMany.description");
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent aria-labelledby="vocab-dialog-title">
        <DialogTitle id="vocab-dialog-title">{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {importing && preview.terms.length > 0 ? (
          <ul className="mt-3 max-h-40 overflow-y-auto text-sm text-muted-foreground">
            {preview.terms.slice(0, PREVIEW).map((term) => (
              <li key={term}>{term}</li>
            ))}
            {preview.terms.length > PREVIEW ? (
              <li>{t("vocabulary.dialogs.import.more", { count: preview.terms.length - PREVIEW })}</li>
            ) : null}
          </ul>
        ) : null}
        {importing ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {[
              preview.existing ? t("vocabulary.dialogs.import.skipped.existing", { count: preview.existing }) : "",
              preview.duplicates
                ? t("vocabulary.dialogs.import.skipped.duplicates", { count: preview.duplicates })
                : "",
              preview.invalid ? t("vocabulary.dialogs.import.skipped.invalid", { count: preview.invalid }) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("vocabulary.dialogs.cancel")}
          </Button>
          {importing ? (
            <Button disabled={preview.terms.length === 0} onClick={() => onImport(preview)}>
              {t("vocabulary.dialogs.import.confirm", { count: preview.terms.length })}
            </Button>
          ) : (
            <Button variant="destructive" onClick={() => onRemove(dialog.terms)}>
              {dialog.terms.length === 1
                ? t("vocabulary.dialogs.remove.confirm")
                : t("vocabulary.dialogs.removeMany.confirm")}
            </Button>
          )}
        </div>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}
