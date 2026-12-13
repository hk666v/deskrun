import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/// Kept separate from `vite.config.ts` so the app build never pulls in the test
/// runner's config. Everything under test here is logic — no DOM and no
/// rendering — so no plugins are needed.
///
/// `solid-js` is aliased to its client build on purpose. Vitest leaves
/// dependencies to Node, and Node's export conditions resolve the package to
/// its server build, where a memo computes once and never updates: a hook test
/// would read stale values and pass for the wrong reason. The client build
/// needs no DOM for signals and memos.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^solid-js$/,
        replacement: fileURLToPath(
          new URL("./node_modules/solid-js/dist/solid.js", import.meta.url),
        ),
      },
    ],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
