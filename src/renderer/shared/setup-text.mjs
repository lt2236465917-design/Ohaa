// 主窗口的设置和首次引导都要说的几句话：权限是什么状态、还差不差 key、主进程报的错怎么给人看。
// 纯函数，不碰页面。要说的话按调用方给的翻译函数写（src/i18n）。

/** 主进程抛的错经过 IPC 会带上一截"Error invoking remote method 'xx': Error: "，给人看时去掉 */
export const describeError = (error) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    "",
  );

// 主窗口和浮条优先给出能采取的下一步。保留原有错误对象，便于历史记录显示完整原因。
export function userProblem(problem, t) {
  const params = problem?.params;
  switch (problem?.key) {
    case "local.modelMissing":
      return t("help.downloadModel", params);
    case "chat.paramsNotJson":
    case "chat.paramsNotObject":
      return t("help.extraParams");
    case "setup.blocker.noKey":
      return t("help.missingKey", params);
    case "setup.blocker.keyRejected":
      return params?.problem?.key ? userProblem(params.problem, t) : t.text(problem);
    case "setup.blocker.checking":
      return t("help.checkingKey");
    case "key.empty":
      return t("help.enterKey");
    case "key.badCharacters":
    case "key.whitespace":
    case "key.tooLong":
    case "model.keyInvalid":
      return t("help.invalidKey");
    case "key.unreadable":
    case "key.unreadableFor":
      return t("help.unreadableKey");
    case "model.noQuota":
      return t("help.noCredit");
    case "model.unavailable":
      return t("help.unavailable", params);
    case "voice.unreachable":
    case "voice.connectTimeout":
    case "voice.disconnected":
      return t("help.disconnected");
    case "voice.timeout":
      return t("help.timeout", params);
    default:
      return t.text(problem);
  }
}

/** key 还不能用（没有、读不出来、被拒了）。正在验证的不算 */
export const keyMissing = ({ key }) => key.state !== "ready" && key.state !== "checking";

/** 三项权限里有没给的（还没报上来的不算） */
export const permissionDenied = ({ permissions }) =>
  permissions.microphone !== "granted" || permissions.listen === false || permissions.trusted === false;

/** 这一项权限给了没有：true 给了、false 没给、null 还在查 */
export function permissionGranted(name, value) {
  if (name === "microphone") return value === "granted";
  return value;
}

/**
 * 一项权限的状态写成什么、什么语气、按钮上写什么。
 * @param {Function} t 界面语言的翻译函数
 * @returns {[label: string, tone: "ok" | "problem" | "pending", action: string]}
 */
export function permissionText(name, value, t) {
  const granted = [t("permissions.granted"), "ok", t("permissions.openSettings")];
  const denied = [t("permissions.denied"), "problem", t("permissions.openSettings")];
  if (name === "microphone") {
    if (value === "granted") return granted;
    // 从没问过时系统设置的列表里还没有这个应用，要先让系统弹一次授权框
    if (value === "not-determined") return [t("permissions.denied"), "problem", t("permissions.request")];
    return denied;
  }
  if (value === null) return [t("permissions.checking"), "pending", t("permissions.openSettings")];
  return value ? granted : denied;
}

/**
 * 数据目录给人看的写法：家目录写成 ~（~/.ohaa），悬停再看完整路径。
 * userHome 由主进程给，只有 Mac 给：Windows 上没有 ~ 这个说法，照写 C:\\Users\\…
 * @param {{ home: string, userHome: string | null }} setup
 */
export function homeText({ home, userHome }) {
  if (!userHome) return home;
  if (home === userHome) return "~";
  return home.startsWith(`${userHome}/`) ? `~${home.slice(userHome.length)}` : home;
}
