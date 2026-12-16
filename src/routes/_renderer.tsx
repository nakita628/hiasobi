import { css, Style } from "hono/css";
import { Link } from "hono-client-router";
import { jsxRenderer } from "hono-client-router/jsx-renderer";
import { Toaster } from "hono-hot-toast";
import { themeStyles } from "@/components/ui/theme";
import { ThemeSwitch } from "@/features/theme/theme-switch";

const nav = css`
  display: flex;
  align-items: center;
  gap: 1rem;
  border-bottom: 1px solid var(--color-divider);
  padding: 1rem 1.5rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
`;

const brand = css`
  font-weight: 700;
  color: var(--color-brand);
`;

const navEnd = css`
  margin-left: auto;
`;

const main = css`
  margin: 0 auto;
  max-width: 42rem;
  padding: 1.5rem;
`;

const toastBar = css`
  background: var(--color-raised);
  color: var(--color-text);
  border: 1px solid var(--color-border);
`;

export default jsxRenderer(({ children }) => (
  <div class={themeStyles}>
    <Style />
    <nav class={nav}>
      <span class={brand}>🔥 hiasobi</span>
      <Link to="/">Home</Link>
      <Link to="/form">フォーム</Link>
      <Link to="/about">About</Link>
      <span class={navEnd}>
        <ThemeSwitch />
      </span>
    </nav>
    <main class={main}>{children}</main>
    <Toaster position="bottom-center" toastOptions={{ className: String(toastBar) }} />
  </div>
));
