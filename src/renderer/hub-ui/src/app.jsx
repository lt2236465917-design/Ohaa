import { MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CommandMenu } from "@/components/command-menu";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/overlay";
import { Toaster } from "@/components/ui/toaster";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Engine } from "@/pages/engine";
import { History } from "@/pages/history";
import { Home } from "@/pages/home";
import { SettingsDialog } from "@/pages/settings";
import { Vocabulary } from "@/pages/vocabulary";
import { Shell } from "@/shell";
import { fixTarget, updateFlagged } from "../../hub/settings.mjs";
import { describeError } from "../../shared/setup-text.mjs";

const ROUTES = ["home", "models", "history", "vocabulary"];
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
  const [insights, setInsights] = useState(null);
  const [usage, setUsage] = useState(null);
  const [appInfo, setAppInfo] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [pane, setPane] = useState("general");
  const [engineCue, setEngineCue] = useState(null);
  const [tick, setTick] = useState(0);
  const [dataError, setDataError] = useState("");
  const [hotkeyEvent, setHotkeyEvent] = useState(null);
  const setupRef = useRef(null);
  setupRef.current = setup;

  // 普通提示和带动作的提示（如撤销）各占一个槽，互不冲掉；同槽内新的顶掉旧的
  const plainToast = useRef(null);
  const actionToast = useRef(null);

  const say = useCallback((text, options = {}) => {
    if (!text) return undefined;
    const { tone = "default", action, id, duration } = options;
    // 同槽换了一条就收掉上一条，不留着排队（带 id 的是同一件事的后续，原地更新）
    const slot = action ? actionToast : plainToast;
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

  const navigate = useCallback((next) => {
    const name = ROUTES.includes(next) ? next : "home";
    setRoute(name);
    const url = new URL(location.href);
    url.searchParams.set("route", name);
    url.searchParams.delete("pane");
    history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, []);

  const openSettings = useCallback((next = "last") => {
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
    const next = await window.ohaa.getSetup();
    setSetup(next);
    return next;
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const [nextUsage, nextInsights, nextApp] = await Promise.all([
        window.ohaa.usageReport(),
        window.ohaa.insights(),
        window.ohaa.appInfo(),
      ]);
      setUsage(nextUsage);
      setInsights(nextInsights);
      setAppInfo(nextApp);
      setDataError("");
    } catch (error) {
      console.error("刷新失败", error);
      setDataError(describeError(error));
    }
  }, []);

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
      if (target.route) openEngine({ section: "voice", keys: target.tab === "keys" });
      else openSettings(target.pane);
    },
    [openEngine, openSettings],
  );

  const applyTarget = useCallback(
    (target, current) => {
      if (!target) return;
      if (target.route) navigate(target.route);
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
    (async () => {
      try {
        const next = await refreshSetup();
        await refreshData();
        if (gone) return;
        const params = new URLSearchParams(location.search);
        applyTarget(
          {
            route: params.get("route"),
            pane: params.get("pane"),
            engine: params.get("engine"),
            presets: params.get("presets"),
          },
          next,
        );
      } catch (error) {
        console.error(error);
        if (!gone) setDataError(describeError(error));
      }
    })();
    window.ohaa.onHistoryChanged(() => {
      refreshData();
      setTick((value) => value + 1);
    });
    window.ohaa.onSetupChanged(() => {
      refreshSetup().catch((error) => {
        console.error(error);
        setDataError(describeError(error));
      });
    });
    window.ohaa.onNavigate((target) => applyTarget(target, setupRef.current));
    window.ohaa.onHotkeyRecording((payload) => setHotkeyEvent(payload));
    return () => {
      gone = true;
    };
  }, [applyTarget, refreshData, refreshSetup]);

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <Shell
          route={route}
          onNavigate={navigate}
          onSettings={() => openSettings("last")}
          settingsOpen={settingsOpen}
          flagged={updateFlagged(setup?.update)}
        >
          {dataError ? <p className="mb-4 text-sm text-destructive">{dataError}</p> : null}
          <Banner
            setup={setup}
            onFix={() => setup && openFix(setup)}
            onSwitch={() => openEngine({ section: "voice" })}
          />
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.25, 1, 0.5, 1] }}
          >
            {route === "home" ? <Home insights={insights} usage={usage} appInfo={appInfo} /> : null}
            {route === "models" ? (
              <Engine setup={setup} say={say} refresh={refreshSetup} engineCue={engineCue} />
            ) : null}
            {route === "history" ? <History active={route === "history"} tick={tick} setup={setup} say={say} /> : null}
            {route === "vocabulary" ? <Vocabulary active={route === "vocabulary"} tick={tick} say={say} /> : null}
          </motion.div>
        </Shell>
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
        <CommandMenu
          open={commandOpen}
          onOpenChange={setCommandOpen}
          route={route}
          onNavigate={navigate}
          onOpenSettings={openSettings}
          setup={setup}
          refreshSetup={refreshSetup}
          say={say}
          hotkeyEvent={hotkeyEvent}
        />
        <Toaster />
      </TooltipProvider>
    </MotionConfig>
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
