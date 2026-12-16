import { css } from "hono/css";

/**
 * Global styles and colour tokens. hono/css inserts them once this object is used as a
 * class (the layout's root element does it).
 *
 * Components use only the semantic --color-* names, never the palette, so a theme is
 * just a different mapping. The theme is <html data-theme="light" | "dark">: set before
 * first paint by the inline script in index.html, then by features/theme.
 */
export const themeStyles = css`
  :-hono-global {
    :root {
      /* palette (Tailwind stone / orange / red) */
      --stone-50: #fafaf9;
      --stone-100: #f5f5f4;
      --stone-200: #e7e5e4;
      --stone-300: #d6d3d1;
      --stone-400: #a8a29e;
      --stone-500: #78716c;
      --stone-600: #57534e;
      --stone-700: #44403c;
      --stone-800: #292524;
      --stone-900: #1c1917;
      --stone-950: #0c0a09;
      --orange-400: #fb923c;
      --orange-500: #f97316;
      --orange-600: #ea580c;
      --orange-700: #c2410c;
      --red-500: #ef4444;
      --red-600: #dc2626;

      --ease: cubic-bezier(0.4, 0, 0.2, 1);
    }

    :root,
    :root[data-theme="dark"] {
      color-scheme: dark;
      --color-bg: var(--stone-950);
      --color-surface: var(--stone-900);
      --color-surface-hover: var(--stone-800);
      --color-raised: var(--stone-800);
      --color-divider: var(--stone-800);
      --color-border: var(--stone-700);
      --color-text: var(--stone-100);
      --color-text-muted: var(--stone-400);
      --color-text-subtle: var(--stone-500);
      --color-brand: var(--orange-400);
      --color-accent: var(--orange-500);
      --color-accent-hover: var(--orange-400);
      --color-on-accent: var(--stone-950);
      --color-danger: var(--red-500);
    }

    :root[data-theme="light"] {
      color-scheme: light;
      --color-bg: var(--stone-50);
      --color-surface: #fff;
      --color-surface-hover: var(--stone-100);
      --color-raised: #fff;
      --color-divider: var(--stone-200);
      --color-border: var(--stone-300);
      --color-text: var(--stone-900);
      --color-text-muted: var(--stone-600);
      --color-text-subtle: var(--stone-500);
      --color-brand: var(--orange-700);
      --color-accent: var(--orange-500);
      --color-accent-hover: var(--orange-600);
      --color-on-accent: var(--stone-950);
      --color-danger: var(--red-600);
    }

    body {
      margin: 0;
      background: var(--color-bg);
      color: var(--color-text);
      font-family: system-ui, sans-serif;
    }

    a {
      color: inherit;
    }
  }
`;
