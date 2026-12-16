import { css, cx } from "hono/css";
import type { Child } from "hono/jsx";

export type FormFieldProps = {
  label: Child;
  children: Child;
  error?: string | null;
  hint?: Child;
  /** Put the label after the control, on one line (checkboxes). */
  inline?: boolean;
};

/** A label around one control, with a hint or an error message below it. */
export const FormField = ({ label, children, error, hint, inline = false }: FormFieldProps) => (
  <div class={field}>
    <label class={cx(labelBase, inline && inlineLabel)}>
      {inline ? (
        <>
          {children}
          <span>{label}</span>
        </>
      ) : (
        <>
          <span class={labelText}>{label}</span>
          {children}
        </>
      )}
    </label>
    {error ? (
      <p class={errorText} role="alert">
        {error}
      </p>
    ) : (
      hint && <p class={hintText}>{hint}</p>
    )}
  </div>
);

const field = css`
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  text-align: left;
`;

const labelBase = css`
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
`;

const inlineLabel = css`
  flex-direction: row;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
`;

const labelText = css`
  font-weight: 600;
  color: var(--color-text-muted);
`;

const errorText = css`
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-danger);
`;

const hintText = css`
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-text-subtle);
`;
