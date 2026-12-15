#!/usr/bin/env node
// Cross-platform version consistency check for the three files that carry it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function readJson(relativePath) {
  const path = resolve(root, relativePath);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`Could not read ${relativePath}: ${error.message}`);
    process.exit(1);
  }
}

const cargoToml = (() => {
  try {
    return readFileSync(resolve(root, "src-tauri/Cargo.toml"), "utf8");
  } catch (error) {
    console.error(`Could not read src-tauri/Cargo.toml: ${error.message}`);
    process.exit(1);
  }
})();
const match = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
if (!match) {
  console.error("Could not find the package version in src-tauri/Cargo.toml");
  process.exit(1);
}

const versions = {
  "Cargo.toml": match[1],
  "tauri.conf.json": readJson("src-tauri/tauri.conf.json").version,
  "package.json": readJson("package.json").version,
};

const unique = new Set(Object.values(versions));
if (unique.size !== 1) {
  const summary = Object.entries(versions)
    .map(([file, version]) => `${file}=${version}`)
    .join(", ");
  console.error(`Version mismatch: ${summary}`);
  process.exit(1);
}

console.log(`All three report ${match[1]}`);
