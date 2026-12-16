import honoClientRouter from "hono-client-router/vite";
import { defineConfig } from "vite-plus";

/**
 * Layers, from the bottom up. Each may import only from the layers below it.
 *
 * - components/ui/*.tsx  pure primitives: props in, markup out
 * - components/*.tsx     pure components composed from ui
 * - features/<name>/*    state, effects, toasts, forms, I/O
 * - routes/*             wire a feature to a URL
 */

/** Anything that runs side effects or holds state. */
const effectfulPackages = [
  { name: "hono-hot-toast", message: "Toasts are side effects. Call them from features/." },
  { name: "@formisch/honox", message: "Keep form state in features/." },
  { name: "valibot", message: "Put schemas in features/." },
  { name: "hono-client-router", message: "Handle routing in routes/ or features/." },
];

/** hooks: pure components take everything through props. */
const hookImports = [
  {
    group: ["hono/jsx", "hono/jsx/dom"],
    importNamePattern: "^use",
    message: "Pure components cannot use hooks. Keep state in features/ and pass it down as props.",
  },
];

/** Globals that reach outside the component. */
const effectfulGlobals = [
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "fetch",
  "setTimeout",
  "setInterval",
  "requestAnimationFrame",
].map((name) => ({
  name,
  message: "Pure components cannot have side effects. Move this to features/.",
}));

/** Parent directories go through the `@/` alias, so layer rules can see the target. */
const noParentRelative = {
  regex: "^\\.\\./",
  message: "Import parent directories through @/, not a relative path.",
};

/** `no-restricted-imports` for a layer. Overrides replace a rule, so each repeats the base. */
type ImportPattern = {
  regex?: string;
  group?: string[];
  importNamePattern?: string;
  message: string;
};

const restrictImports = (
  patterns: ImportPattern[],
  paths: { name: string; message: string }[] = [],
): ["error", { paths: typeof paths; patterns: ImportPattern[] }] => [
  "error",
  { paths, patterns: [noParentRelative, ...patterns] },
];

export default defineConfig({
  // Relative paths, so the build works under https://<user>.github.io/<repo>/
  base: "./",
  plugins: [honoClientRouter()],
  /**
   * hono-client-router is excluded from pre-bundling, so its hono imports would be
   * served raw while ours come from the pre-bundle: two copies of hono's DOM runtime,
   * and the dev page renders nothing ("style sheet not found"). Pre-bundle them too.
   */
  optimizeDeps: {
    include: ["hono/jsx/dom", "hono/jsx/dom/jsx-runtime", "hono/http-exception", "hono/tiny"],
  },
  resolve: {
    tsconfigPaths: true,
  },
  lint: {
    ignorePatterns: ["dist/**", "src/routes.gen.d.ts"],
    rules: {
      "no-restricted-imports": restrictImports([]),
    },
    overrides: [
      {
        files: ["src/components/**"],
        rules: {
          "no-restricted-globals": ["error", ...effectfulGlobals],
          "no-restricted-imports": restrictImports(
            [
              ...hookImports,
              {
                regex: "^@/(features|routes)/",
                message: "components cannot depend on features or routes.",
              },
            ],
            effectfulPackages,
          ),
        },
      },
      {
        // ui is the bottom layer: siblings (./) and packages only
        files: ["src/components/ui/**"],
        rules: {
          "no-restricted-imports": restrictImports(
            [
              ...hookImports,
              {
                regex: "^@/",
                message: "components/ui can depend only on ui itself (./) and external packages.",
              },
            ],
            effectfulPackages,
          ),
        },
      },
      {
        // Inside a feature use ./ ; other features and routes are off limits
        files: ["src/features/**"],
        rules: {
          "no-restricted-imports": restrictImports([
            { regex: "^@/routes/", message: "features cannot depend on routes." },
            {
              regex: "^@/features/",
              message:
                "Features cannot depend on each other directly. Use ./ within a feature, and move shared parts to components/.",
            },
          ]),
        },
      },
    ],
  },
});
