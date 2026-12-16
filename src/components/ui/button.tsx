import { css, cx } from "hono/css";
import type { Child } from "hono/jsx";

export type ButtonProps = {
  children: Child;
  onClick?: () => void;
  type?: "button" | "submit" | "reset";
  variant?: "default" | "primary";
  disabled?: boolean;
};

export const Button = ({
  children,
  onClick,
  type = "button",
  variant = "default",
  disabled = false,
}: ButtonProps) => (
  <button
    type={type}
    class={cx(base, variants[variant], size)}
    onClick={onClick}
    disabled={disabled}
  >
    {children}
  </button>
);

const base = css`
  border-radius: 0.5rem;
  border: 1px solid transparent;
  transition:
    background-color 150ms var(--ease),
    border-color 150ms var(--ease),
    transform 150ms var(--ease);
  &:active:not(:disabled) {
    transform: scale(0.95);
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`;

const variants = {
  default: css`
    border-color: var(--color-border);
    background: var(--color-surface);
    color: var(--color-text);
    &:hover:not(:disabled) {
      border-color: var(--color-accent);
      background: var(--color-surface-hover);
    }
  `,
  primary: css`
    background: var(--color-accent);
    color: var(--color-on-accent);
    font-weight: 700;
    &:hover:not(:disabled) {
      background: var(--color-accent-hover);
    }
  `,
};

const size = css`
  padding: 0.5rem 0.75rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
`;
