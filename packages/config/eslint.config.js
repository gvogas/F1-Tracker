import path from "node:path";
import js from "@eslint/js";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { importX } from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
/** The package being linted, e.g. "apps/web". ESLint runs, and resolves `files`, from there. */
const PACKAGE = path.relative(REPO_ROOT, process.cwd()).split(path.sep).join("/");
const inPackage = (name, config) => (PACKAGE === name ? [config] : []);

const SCOPE = "@slipstream";
const APPS = ["api", "worker", "web"];

/** Package-name bans for `no-restricted-imports`. Nothing may import an apps/* package. */
const appPackagePatterns = [
  {
    group: [...APPS.map((a) => `${SCOPE}/${a}`), ...APPS.map((a) => `${SCOPE}/${a}/*`)],
    message: "Nothing may import an apps/* package.",
  },
];

const MESSAGES = {
  "web-only": "web may import only @slipstream/shared.",
  leaf: "shared must not import any other @slipstream package.",
  "db-only": "db may import only @slipstream/shared.",
};

/** App bans plus bans on the given internal packages, with the message keyed by `kind`. */
function banned(...args) {
  const kind = args.pop();
  return [
    ...appPackagePatterns,
    {
      group: args.flatMap((n) => [`${SCOPE}/${n}`, `${SCOPE}/${n}/*`]),
      message: MESSAGES[kind],
    },
  ];
}

/** Relative-path zones for `import-x/no-restricted-paths` (paths relative to the repo root). */
const zones = [
  // Nothing imports apps/*.
  ...APPS.map((app) => ({
    target: ["./packages", "./apps/!(" + app + ")"],
    from: `./apps/${app}`,
    message: "Nothing may import an apps/* package.",
  })),
  // web imports only shared.
  {
    target: "./apps/web/src",
    from: ["./packages/db", "./packages/config", "./apps/api", "./apps/worker"],
    message: "web may import only @slipstream/shared.",
  },
  // shared and db are leaf-ish: shared imports nothing internal; db imports only shared.
  {
    target: "./packages/shared",
    from: ["./packages/db", "./apps"],
    message: "shared must not import db or apps.",
  },
  {
    target: "./packages/db",
    from: "./apps",
    message: "db must not import apps.",
  },
];

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/.turbo/**", "**/coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: process.cwd(),
      },
    },
    settings: { "import-x/resolver-next": [createTypeScriptImportResolver()] },
    plugins: { "import-x": importX },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      // Destructuring to leave a key out of the rest is deliberate.
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
      "no-restricted-imports": ["error", { patterns: appPackagePatterns }],
      "import-x/no-restricted-paths": ["error", { basePath: REPO_ROOT, zones }],
    },
  },
  // web src imports only @slipstream/shared (config is tooling-only, allowed in config files).
  ...inPackage("apps/web", {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "no-restricted-imports": ["error", { patterns: banned("db", "config", "web-only") }],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  }),
  // shared imports no other internal package.
  ...inPackage("packages/shared", {
    files: ["**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: banned("db", "config", "leaf") }] },
  }),
  // db imports only shared.
  ...inPackage("packages/db", {
    files: ["**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: banned("config", "db-only") }] },
  }),
  {
    // Plain JS/config files are not part of any TS project.
    files: ["**/*.{js,mjs,cjs}"],
    ...tseslint.configs.disableTypeChecked,
  },
);
