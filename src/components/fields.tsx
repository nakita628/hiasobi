import type { Child, JSX } from "hono/jsx";
import { FormField } from "./ui/form-field";
import { Checkbox, Input, Select, Textarea } from "./ui/input";

type FieldMeta = {
  label: Child;
  error?: string | null;
  hint?: Child;
};

type Option = { value: string; label: string };

const invalid = (error?: string | null) => (error ? "true" : undefined);

export const TextField = ({
  label,
  error,
  hint,
  ...props
}: FieldMeta & Omit<JSX.IntrinsicElements["input"], "class">) => (
  <FormField label={label} error={error} hint={hint}>
    <Input {...props} aria-invalid={invalid(error)} />
  </FormField>
);

export const TextareaField = ({
  label,
  error,
  hint,
  ...props
}: FieldMeta & Omit<JSX.IntrinsicElements["textarea"], "class">) => (
  <FormField label={label} error={error} hint={hint}>
    <Textarea {...props} aria-invalid={invalid(error)} />
  </FormField>
);

export const SelectField = ({
  label,
  error,
  hint,
  options,
  placeholder,
  value,
  ...props
}: FieldMeta & {
  options: Option[];
  placeholder?: string;
  value?: string;
} & Omit<JSX.IntrinsicElements["select"], "class" | "value" | "children">) => (
  <FormField label={label} error={error} hint={hint}>
    <Select {...props} aria-invalid={invalid(error)}>
      {placeholder && (
        <option value="" selected={!value}>
          {placeholder}
        </option>
      )}
      {options.map((o) => (
        <option value={o.value} selected={o.value === value}>
          {o.label}
        </option>
      ))}
    </Select>
  </FormField>
);

export const CheckboxField = ({
  label,
  error,
  hint,
  ...props
}: FieldMeta & Omit<JSX.IntrinsicElements["input"], "class" | "type">) => (
  <FormField label={label} error={error} hint={hint} inline>
    <Checkbox {...props} aria-invalid={invalid(error)} />
  </FormField>
);
