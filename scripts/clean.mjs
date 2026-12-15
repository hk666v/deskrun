#!/usr/bin/env node
// Cross-platform replacement for the old PowerShell clean script.
import { existsSync, rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dryRun = process.argv.includes("--dry-run");
const targets = ["src-tauri/target", "dist", "node_modules/.vite"];

for (const relative of targets) {
  const target = resolve(root, relative);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    console.error(`Refusing to remove a path outside the repository: ${target}`);
    process.exit(1);
  }
  if (!existsSync(target)) {
    console.log(`skip ${relative} (not present)`);
    continue;
  }
  if (dryRun) {
    console.log(`would remove ${relative}`);
    continue;
  }
  rmSync(target, { recursive: true, force: true });
  console.log(`removed ${relative}`);
}
