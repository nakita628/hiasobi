import { css } from "hono/css";

export type ThemeToggleProps = {
  theme: "light" | "dark";
  onToggle: () => void;
};

/** Shows the theme a click switches to. */
export const ThemeToggle = ({ theme, onToggle }: ThemeToggleProps) => {
  const label = theme === "dark" ? "ライトモードに切り替え" : "ダークモードに切り替え";
  return (
    <button type="button" class={button} onClick={onToggle} aria-label={label} title={label}>
      {theme === "dark" ? <SunIcon /> : <MoonIcon />}
    </button>
  );
};

const SunIcon = () => (
  <svg {...iconProps}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
  </svg>
);

const MoonIcon = () => (
  <svg {...iconProps}>
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 2,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const;

const button = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: 0.5rem;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-muted);
  cursor: pointer;
  transition:
    color 150ms var(--ease),
    border-color 150ms var(--ease),
    transform 150ms var(--ease);
  &:hover {
    color: var(--color-brand);
    border-color: var(--color-accent);
  }
  &:active {
    transform: scale(0.95);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 1px;
  }
`;
