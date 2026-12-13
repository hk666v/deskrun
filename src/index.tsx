/* @refresh reload */
import { render } from "solid-js/web";
import App from "./App";
import { locale } from "./lib/i18n";
import "./index.css";

// Tells assistive tech and the webview's own text rendering which language the
// interface came up in.
document.documentElement.lang = locale;

const root = document.getElementById("root") as HTMLElement;

// The browser-only IPC shim is a development tool: under plain Vite the tree
// throws without it, and inside a real Tauri window it does nothing. Loading it
// behind `import.meta.env.DEV` keeps it — and the fixtures it serves — out of
// the production bundle rather than merely guarding them at runtime, and the
// import is awaited first because the app reads the bridge during setup.
if (import.meta.env.DEV) {
  void import("./tauri-shim").then(() => render(() => <App />, root));
} else {
  render(() => <App />, root);
}
