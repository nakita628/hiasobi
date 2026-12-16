import { css, cx } from "hono/css";
import type { Child } from "hono/jsx";

export const Heading = ({ level = 1, children }: { level?: 1 | 2; children: Child }) =>
  level === 1 ? <h1 class={h1}>{children}</h1> : <h2 class={h2}>{children}</h2>;

export type TextProps = {
  children: Child;
  size?: "xs" | "sm";
  tone?: "default" | "muted" | "subtle";
};

export const Text = ({ children, size = "sm", tone = "muted" }: TextProps) => (
  <p class={cx(sizes[size], tones[tone])}>{children}</p>
);

const h1 = css`
  font-size: 1.5rem;
  line-height: 2rem;
  font-weight: 700;
`;

const h2 = css`
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 600;
  color: var(--color-text-muted);
`;

const sizes = {
  xs: css`
    font-size: 0.75rem;
    line-height: 1rem;
  `,
  sm: css`
    font-size: 0.875rem;
    line-height: 1.25rem;
  `,
};

const tones = {
  default: css`
    color: var(--color-text);
  `,
  muted: css`
    color: var(--color-text-muted);
  `,
  subtle: css`
    color: var(--color-text-subtle);
  `,
};
