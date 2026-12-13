import path from "node:path";
import js from "@eslint/js";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { importX } from "eslint-plugin-import-x";
import globals from "globals";
import tseslint from "typescript-eslint";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const SCOPE = "@slipstream";
const APPS = ["api", "worker", "web"];

/** Package-name bans for `no-restricted-imports`. Nothing may import an apps/* package. */
const appPackagePatterns = [
  {
    group: [...APPS.map((a) => `${SCOPE}/${a}`), ...APPS.map((a) => `${SCOPE}/${a}/*`)],
    message: "Nothing may import an apps/* package.",
  },
];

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
    target: "./apps/web",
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
      "no-restricted-imports": ["error", { patterns: appPackagePatterns }],
      "import-x/no-restricted-paths": ["error", { basePath: REPO_ROOT, zones }],
    },
  },
  {
    // web imports only @slipstream/shared.
    files: ["apps/web/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...appPackagePatterns,
            {
              group: [`${SCOPE}/db`, `${SCOPE}/db/*`],
              message: "web may import only @slipstream/shared.",
            },
          ],
        },
      ],
    },
  },
  {
    // Plain JS/config files are not part of any TS project.
    files: ["**/*.{js,mjs,cjs}"],
    ...tseslint.configs.disableTypeChecked,
  },
);
