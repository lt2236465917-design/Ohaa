import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loading, PageBoundary, Retry } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/overlay";
import { Toaster } from "@/components/ui/toaster";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Home } from "@/pages/home";
import { ROUTES, Shell } from "@/shell";
import { fixTarget, updateFlagged } from "../../hub/settings.mjs";
import { describeError } from "../../shared/setup-text.mjs";

const Engine = lazy(() => import("@/pages/engine").then(({ Engine }) => ({ default: Engine })));
const History = lazy(() => import("@/pages/history").then(({ History }) => ({ default: History })));
const Vocabulary = lazy(() => import("@/pages/vocabulary").then(({ Vocabulary }) => ({ default: Vocabulary })));
const SettingsDialog = lazy(() =>
  import("@/pages/settings").then(({ SettingsDialog }) => ({ default: SettingsDialog })),
);
const CommandMenu = lazy(() =>
  import("@/components/command-menu").then(({ CommandMenu }) => ({ default: CommandMenu })),
);
const PANES = ["general", "hotkeys", "translation", "permissions", "advanced"];
/** 重排前的分页名归到新分页：本机模型并进了高级。localStorage、?pane= 里可能还存着旧名 */
const PANE_MOVED = { "local-models": "advanced" };

function paneName(name) {
  const mapped = PANE_MOVED[name] ?? name;
  return PANES.includes(mapped) ? mapped : "general";
}

export function App() {
  const initial = new URLSearchParams(location.search).get("route");
  const [route, setRoute] = useState(ROUTES.includes(initial) ? initial : "home");
  const [setup, setSetup] = useState(null);
  const [cue, setCue] = useState(null);
  const setupRequest = useRef(0);
  const navigation = useRef(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [pane, setPane] = useState("general");
  const [engineCue, setEngineCue] = useState(null);
  const [dataError, setDataError] = useState("");
  const [hotkeyEvent, setHotkeyEvent] = useState(null);
  const setupRef = useRef(null);
  setupRef.current = setup;

  // 普通提示和带动作的提示（如撤销）各占一个槽，互不冲掉；同槽内新的顶掉旧的
  const plainToast = useRef(null);
  const actionToast = useRef(null);
  const rerunToast = useRef(null);

  const say = useCallback((text, options = {}) => {
    if (!text) return undefined;
    const { tone = "default", action, id, duration } = options;
    // 同槽换了一条就收掉上一条，不留着排队（带 id 的是同一件事的后续，原地更新）
    // 重跑时保留取消操作，不让普通提示或撤销将它替换。
    const slot = options.rerun ? rerunToast : action ? actionToast : plainToast;
    // 重跑完成后同一条提示从等待变成带“查看结果”的操作，旧槽不能再关掉它。
    const other = action ? plainToast : actionToast;
    if (id != null && other.current === id) other.current = null;
    if (slot.current != null && slot.current !== id) toast.dismiss(slot.current);
    const fn =
      tone === "success" ? toast.success : tone === "error" ? toast.error : tone === "loading" ? toast.loading : toast;
    const nextId = fn(text, {
      id,
      duration,
      action: action ? { label: action.label, onClick: action.onClick } : undefined,
    });
    slot.current = nextId;
    return nextId;
  }, []);

  const navigate = useCallback((next, action = null) => {
    navigation.current++;
    setEngineCue(null);
    setCue(action ? { ...action, key: navigation.current } : null);
    setSettingsOpen(false);
    setCommandOpen(false);
    const name = ROUTES.includes(next) ? next : "home";
    setRoute(name);
    const url = new URL(location.href);
    url.searchParams.set("route", name);
    for (const key of ["pane", "engine", "presets", "practice"]) url.searchParams.delete(key);
    history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, []);

  const openSettings = useCallback((next = "last") => {
    navigation.current++;
    setCommandOpen(false);
    let stored = "general";
    try {
      stored = localStorage.getItem("settings.pane") || "general";
    } catch (error) {
      console.error(error);
    }
    const name = !next || next === "last" ? stored : next;
    const chosen = paneName(name);
    setPane(chosen);
    try {
      localStorage.setItem("settings.pane", chosen);
    } catch (error) {
      console.error(error);
    }
    setSettingsOpen(true);
  }, []);

  const refreshSetup = useCallback(async () => {
    const request = ++setupRequest.current;
    try {
      const next = await window.ohaa.getSetup();
      if (setupRequest.current === request) {
        setSetup(next);
        setDataError("");
      }
      return next;
    } catch (error) {
      if (setupRequest.current === request) setDataError(describeError(error));
      return null;
    }
  }, []);

  const copyLatest = useCallback(async () => {
    try {
      const copied = await window.ohaa.copyLatestDictation();
      say(t(copied ? "history.copied" : "home.noDictation"), { tone: copied ? "success" : "default" });
    } catch {
      say(t("history.copyFailed"), { tone: "error" });
    }
  }, [say]);

  const openEngine = useCallback(
    (cue) => {
      navigate("models");
      setEngineCue({ ...cue, nonce: Date.now() });
    },
    [navigate],
  );

  const openFix = useCallback(
    (current) => {
      const target = fixTarget(current);
      if (target.route) {
        const { mode, ways } = current.plaza;
        const platform =
          current.key?.vendor?.id ??
          ways[mode]?.needs?.find((need) => need.kind === "key")?.platform ??
          ways[mode]?.hops?.find((hop) => hop.platform !== "local")?.platform;
        openEngine({ section: "voice", keys: target.tab === "keys", platform });
      } else openSettings(target.pane);
    },
    [openEngine, openSettings],
  );

  const applyTarget = useCallback(
    (target, current) => {
      if (!target) return;
      if (target.route) navigate(target.route, target.practice ? { practice: true } : null);
      if (target.engine || target.presets) {
        if (!target.route) navigate("models");
        setEngineCue({
          section: target.engine,
          presets: Boolean(target.presets),
          keys: false,
          nonce: Date.now(),
        });
      }
      if (target.pane === "auto") {
        const now = current ?? setupRef.current;
        if (now) openFix(now);
      } else if (target.pane) openSettings(target.pane);
    },
    [navigate, openFix, openSettings],
  );

  useEffect(() => {
    let gone = false;
    const before = navigation.current;
    const params = new URLSearchParams(location.search);
    refreshSetup().then((next) => {
      if (gone || before !== navigation.current) return;
      applyTarget(
        {
          route: params.get("route"),
          pane: params.get("pane"),
          engine: params.get("engine"),
          presets: params.get("presets"),
          practice: params.get("practice") === "true",
        },
        next,
      );
    });
    const disposers = [
      window.ohaa.onSetupChanged(refreshSetup),
      window.ohaa.onNavigate((target) => applyTarget(target, setupRef.current)),
      window.ohaa.onHotkeyRecording((payload) => setHotkeyEvent(payload)),
    ];
    return () => {
      gone = true;
      for (const dispose of disposers) dispose?.();
    };
  }, [applyTarget, refreshSetup]);

  useEffect(() => {
    function shortcut(event) {
      if (event.isComposing || event.repeat || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey))
        return;
      if (!commandOpen && (settingsOpen || document.querySelector('[role="dialog"], [role="listbox"]'))) return;
      const key = event.key.toLowerCase();
      if (key === "," && !commandOpen) {
        event.preventDefault();
        openSettings("last");
      } else if (key === "k") {
        event.preventDefault();
        setCommandOpen((value) => !value);
      } else if (!commandOpen && /^[1-4]$/.test(key)) {
        event.preventDefault();
        navigate(ROUTES[Number(key) - 1]);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [navigate, commandOpen, settingsOpen, openSettings]);

  return (
    <TooltipProvider>
      <Shell
        route={route}
        onNavigate={navigate}
        onSettings={() => openSettings("last")}
        onCommand={() => setCommandOpen(true)}
        settingsOpen={settingsOpen}
        flagged={updateFlagged(setup?.update)}
      >
        {dataError ? <Retry message={dataError} onRetry={refreshSetup} /> : null}
        {route !== "home" && (
          <Banner
            setup={setup}
            onFix={() => setup && openFix(setup)}
            onSwitch={() => openEngine({ section: "voice" })}
          />
        )}
        <PageBoundary key={route}>
          <Suspense fallback={<Loading />}>
            <div key={route} className="page-enter">
              {route === "home" ? (
                <Home
                  practice={cue?.practice ? cue.key : null}
                  setup={setup}
                  onNavigate={navigate}
                  onSettings={openSettings}
                  onEngine={openEngine}
                  onFix={() => openFix(setup)}
                />
              ) : null}
              {route === "models" ? (
                <Engine setup={setup} say={say} refresh={refreshSetup} engineCue={engineCue} />
              ) : null}
              {route === "history" ? (
                <History
                  key={cue?.key}
                  initial={cue}
                  setup={setup}
                  say={say}
                  onNavigate={navigate}
                  onEngine={openEngine}
                />
              ) : null}
              {route === "vocabulary" ? <Vocabulary key={cue?.key} initial={cue} say={say} /> : null}
            </div>
          </Suspense>
        </PageBoundary>
      </Shell>
      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsDialog
            open={settingsOpen}
            pane={pane}
            onPane={(next) => {
              setPane(next);
              try {
                localStorage.setItem("settings.pane", next);
              } catch (error) {
                console.error(error);
              }
            }}
            onOpenChange={setSettingsOpen}
            setup={setup}
            refresh={refreshSetup}
            hotkeyEvent={hotkeyEvent}
          />
        )}
        {commandOpen && (
          <CommandMenu
            open={commandOpen}
            onOpenChange={setCommandOpen}
            route={route}
            onNavigate={navigate}
            onOpenSettings={openSettings}
            setup={setup}
            refreshSetup={refreshSetup}
            say={say}
            onCopy={copyLatest}
          />
        )}
      </Suspense>
      <Toaster />
    </TooltipProvider>
  );
}

function Banner({ setup, onFix, onSwitch }) {
  if (!setup?.summary) return null;
  const { summary } = setup;
  const wayIncomplete =
    ["missing", "unreadable", "rejected"].includes(setup.key?.state) ||
    ["missing", "failed"].includes(setup.localModel?.state);
  let text = "";
  let tone = "";
  if (summary.missing?.length > 0) {
    text = t("hub.missing", { items: t.list(summary.missing) });
    tone = "problem";
  } else if (summary.degraded != null) {
    text = t.text(summary.degraded);
  } else return null;
  return (
    <div
      className={cn(
        "mb-6 flex items-center gap-3 rounded-2xl px-4 py-3 text-sm",
        tone === "problem" ? "bg-destructive/10" : "bg-muted",
      )}
    >
      <p className="min-w-0 flex-1">{text}</p>
      {summary.missing?.length > 0 && wayIncomplete && setup.switchable ? (
        <Button size="sm" variant="secondary" onClick={onSwitch}>
          {t("hub.switchWay")}
        </Button>
      ) : null}
      <Button size="sm" onClick={onFix}>
        {t("hub.fix")}
      </Button>
    </div>
  );
}
