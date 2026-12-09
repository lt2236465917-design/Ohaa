import { useId } from "react";

// 侧栏选中那一页用的实心图标：照 lucide 线条图标（House、Workflow、History、BookOpen）的轮廓填满，
// 门、书脊、表针这些细节用遮罩挖空，透出底下的选中底色。没选中时仍用 lucide 的线条版本。
function Solid({ className, children }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function HouseSolid({ className }) {
  const mask = useId();
  return (
    <Solid className={className}>
      <mask id={mask}>
        <rect width="24" height="24" fill="white" stroke="none" />
        <path d="M15 22v-9a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v9z" fill="black" stroke="none" />
      </mask>
      <path
        d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
        fill="currentColor"
        mask={`url(#${mask})`}
      />
    </Solid>
  );
}

export function WorkflowSolid({ className }) {
  return (
    <Solid className={className}>
      <rect width="8" height="8" x="3" y="3" rx="2" fill="currentColor" />
      <path d="M7 11v4a2 2 0 0 0 2 2h4" />
      <rect width="8" height="8" x="13" y="13" rx="2" fill="currentColor" />
    </Solid>
  );
}

export function HistorySolid({ className }) {
  const mask = useId();
  return (
    <Solid className={className}>
      <mask id={mask}>
        <rect width="24" height="24" fill="white" stroke="none" />
        <path d="M12 7v5l4 2" stroke="black" />
      </mask>
      <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" mask={`url(#${mask})`} />
      <path d="M3 12a9 9 0 0 1 2.26-6.26L3 8" />
      <path d="M3 3v5h5" />
    </Solid>
  );
}

export function BookOpenSolid({ className }) {
  const mask = useId();
  return (
    <Solid className={className}>
      <mask id={mask}>
        <rect width="24" height="24" fill="white" stroke="none" />
        <path d="M12 5v16" stroke="black" strokeWidth="1.75" />
      </mask>
      <path
        d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"
        fill="currentColor"
        mask={`url(#${mask})`}
      />
    </Solid>
  );
}

export function SettingsSolid({ className }) {
  return (
    <Solid className={className}>
      <path
        fill="currentColor"
        stroke="none"
        fillRule="evenodd"
        d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915z M12 8.75a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5z"
      />
    </Solid>
  );
}
