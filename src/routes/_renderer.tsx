import { css, Style } from "hono/css";
import { Link } from "hono-client-router";
import { jsxRenderer } from "hono-client-router/jsx-renderer";
import { Toaster } from "hono-hot-toast";
import { themeStyles } from "@/components/ui/theme";
import { ThemeSwitch } from "@/features/theme/theme-switch";

declare module "hono" {
  interface ContextRenderer {
    (
      content: string | Promise<string>,
      props?: {
        title?: string;
        /** The page fills everything below the nav, edge to edge. */
        fullBleed?: boolean;
      },
    ): Response | Promise<Response>;
  }
}

const page = css`
  display: flex;
  flex-direction: column;
  min-height: 100svh;
`;

const nav = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem;
  border-bottom: 1px solid var(--color-divider);
  padding: 1rem 1.5rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  white-space: nowrap;
  /* tighter on phones, so five links and the switch still fit on one line at 375px */
  @media (max-width: 30rem) {
    gap: 0.5rem;
    padding: 0.75rem;
    font-size: 0.8125rem;
  }
`;

const brand = css`
  font-weight: 700;
  color: var(--color-brand);
`;

const navEnd = css`
  margin-left: auto;
`;

const main = css`
  box-sizing: border-box;
  width: 100%;
  /* 42rem of content, as before the page became a flex column */
  max-width: 45rem;
  margin: 0 auto;
  padding: 1.5rem;
`;

const fullBleedMain = css`
  position: relative;
  flex: 1;
  min-height: 24rem;
`;

const toastBar = css`
  background: var(--color-raised);
  color: var(--color-text);
  border: 1px solid var(--color-border);
`;

export default jsxRenderer(({ children, fullBleed }) => (
  <div class={themeStyles}>
    <Style />
    <div class={page}>
      <nav class={nav}>
        <span class={brand}>🔥 hiasobi</span>
        <Link to="/">Home</Link>
        <Link to="/form">フォーム</Link>
        <Link to="/takibi">焚き火</Link>
        <Link to="/hekireki">霹靂</Link>
        <Link to="/about">About</Link>
        <span class={navEnd}>
          <ThemeSwitch />
        </span>
      </nav>
      <main class={fullBleed ? fullBleedMain : main}>{children}</main>
    </div>
    <Toaster position="bottom-center" toastOptions={{ className: String(toastBar) }} />
  </div>
));
