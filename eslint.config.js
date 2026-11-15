import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "coverage/**", "secrets/**"] },
  ...tseslint.configs.recommended,
  {
    // Rules that matter for a security tool: no dynamic code, no loose equality, no stray debugging.
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-throw-literal": "error",
      "prefer-const": "error",
      "no-var": "error",
      "no-debugger": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Tests may contain "javascript:" strings as attack samples.
    files: ["**/test/**", "tests/**"],
    rules: { "no-script-url": "off" },
  },
  {
    // Servers log on purpose; the browser code and the engine must not.
    files: ["packages/web/src/**", "packages/engine/src/**"],
    rules: { "no-console": "error" },
  },
);
