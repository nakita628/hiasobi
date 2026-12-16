import { ThemeToggle } from "@/components/theme-toggle";
import { useTheme } from "./theme";

export const ThemeSwitch = () => {
  const { theme, toggle } = useTheme();
  return <ThemeToggle theme={theme} onToggle={toggle} />;
};
