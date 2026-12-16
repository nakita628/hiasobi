import { useEffect, useState } from "hono/jsx";

export type Theme = "light" | "dark";

/** Also read by the inline script in index.html. */
const STORAGE_KEY = "theme";

const isTheme = (value: unknown): value is Theme => value === "light" || value === "dark";

const stored = (): Theme | null => {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isTheme(value) ? value : null;
  } catch {
    return null; // storage blocked (private mode, sandboxed iframe)
  }
};

const store = (theme: Theme) => {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // not saved: the choice lasts until reload
  }
};

const darkQuery = () => matchMedia("(prefers-color-scheme: dark)");

/** index.html has already applied the starting theme. */
const current = (): Theme => {
  const value = document.documentElement.dataset.theme;
  return isTheme(value) ? value : "dark";
};

/**
 * The page theme. Starts from the saved choice, else the OS setting, and follows the
 * OS until the user picks one.
 */
export const useTheme = () => {
  const [theme, setTheme] = useState<Theme>(current);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    // index.html set this inline too, and inline wins over the stylesheet
    root.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const query = darkQuery();
    const follow = (e: MediaQueryListEvent) => {
      if (!stored()) setTheme(e.matches ? "dark" : "light");
    };
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    store(next);
    setTheme(next);
  };

  return { theme, toggle };
};
