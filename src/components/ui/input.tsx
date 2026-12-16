import { css, cx } from "hono/css";
import type { JSX } from "hono/jsx";

type InputProps = Omit<JSX.IntrinsicElements["input"], "class">;
type SelectProps = Omit<JSX.IntrinsicElements["select"], "class">;
type TextareaProps = Omit<JSX.IntrinsicElements["textarea"], "class">;

export const Input = (props: InputProps) => <input {...props} class={control} />;

export const Select = (props: SelectProps) => <select {...props} class={control} />;

export const Textarea = (props: TextareaProps) => (
  <textarea {...props} class={cx(control, textarea)} />
);

export const Checkbox = (props: Omit<InputProps, "type">) => (
  <input {...props} type="checkbox" class={checkbox} />
);

const control = css`
  width: 100%;
  border-radius: 0.5rem;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  padding: 0.5rem 0.75rem;
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-text);
  transition: border-color 150ms var(--ease);
  &:focus {
    outline: 2px solid var(--color-accent);
    outline-offset: 1px;
    border-color: transparent;
  }
  &[aria-invalid="true"] {
    border-color: var(--color-danger);
  }
`;

const textarea = css`
  min-height: 5rem;
  resize: vertical;
`;

const checkbox = css`
  width: 1rem;
  height: 1rem;
  accent-color: var(--color-accent);
`;
