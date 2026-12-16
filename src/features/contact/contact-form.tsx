import { Field, Form, reset, useForm } from "@formisch/honox";
import { css } from "hono/css";
import toast from "hono-hot-toast";
import { CheckboxField, SelectField, TextareaField, TextField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/text";
import { type Contact, ContactSchema, TOPICS } from "./schema";

/** Pretend to send the message to a server. */
const send = (_contact: Contact) => new Promise<void>((resolve) => setTimeout(resolve, 800));

export const ContactForm = () => {
  const form = useForm({
    schema: ContactSchema,
    initialInput: { message: "", agree: false },
    validate: "blur",
    revalidate: "input",
  });

  // 触った欄と、送信を試みた後だけエラーを出す
  const errorOf = (field: { isEdited: boolean; errors: [string, ...string[]] | null }) =>
    field.isEdited || form.isSubmitted ? field.errors?.[0] : null;

  const submit = async (output: Contact) => {
    await toast.promise(send(output), {
      loading: "送信しています…",
      success: "送信しました",
      error: "送信に失敗しました",
    });
    reset(form);
  };

  return (
    <section class={section}>
      <Heading>お問い合わせ</Heading>
      <Text>
        <span class={phrase}>これはデモ用のフォームです。</span>
        <span class={phrase}>入力内容はどこにも送信・保存されません。</span>
      </Text>

      <Form of={form} onSubmit={submit} class={grid}>
        <Field of={form} path={["name"]}>
          {(field) => (
            <TextField
              {...field.props}
              value={field.input ?? ""}
              label="お名前"
              autocomplete="name"
              error={errorOf(field)}
            />
          )}
        </Field>

        <Field of={form} path={["email"]}>
          {(field) => (
            <TextField
              {...field.props}
              value={field.input ?? ""}
              type="email"
              label="メールアドレス"
              autocomplete="email"
              error={errorOf(field)}
            />
          )}
        </Field>

        <Field of={form} path={["topic"]}>
          {(field) => (
            <SelectField
              {...field.props}
              value={field.input}
              label="種別"
              placeholder="選んでください"
              options={TOPICS}
              error={errorOf(field)}
            />
          )}
        </Field>

        <Field of={form} path={["message"]}>
          {(field) => (
            <TextareaField
              {...field.props}
              value={field.input ?? ""}
              label="お問い合わせ内容"
              hint={`${field.input?.length ?? 0} / 500 文字`}
              error={errorOf(field)}
            />
          )}
        </Field>

        <Field of={form} path={["agree"]}>
          {(field) => (
            <CheckboxField
              {...field.props}
              checked={field.input ?? false}
              label="プライバシーポリシーに同意する"
              error={errorOf(field)}
            />
          )}
        </Field>

        <Button type="submit" variant="primary" disabled={form.isSubmitting}>
          {form.isSubmitting ? "送信中…" : "送信する"}
        </Button>
      </Form>
    </section>
  );
};

const section = css`
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
`;

const grid = css`
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
`;

// 狭い画面では文ごとに改行し、広い画面では1行に並べる
const phrase = css`
  display: inline-block;
`;
