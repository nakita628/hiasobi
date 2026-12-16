import * as v from "valibot";

export const TOPICS = [
  { value: "question", label: "ご質問" },
  { value: "request", label: "ご要望" },
  { value: "other", label: "その他" },
];

export const ContactSchema = v.object({
  name: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("お名前を入力してください"),
    v.maxLength(30, "お名前は 30 文字以内で入力してください"),
  ),
  email: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("メールアドレスを入力してください"),
    v.email("メールアドレスの形式が正しくありません"),
  ),
  topic: v.picklist(
    TOPICS.map((t) => t.value),
    "種別を選んでください",
  ),
  message: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("お問い合わせ内容を入力してください"),
    v.maxLength(500, "500 文字以内で入力してください"),
  ),
  agree: v.pipe(
    v.boolean(),
    v.check((agreed) => agreed, "プライバシーポリシーへの同意が必要です"),
  ),
});

export type Contact = v.InferOutput<typeof ContactSchema>;
