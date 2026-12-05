/* @refresh reload */
import "./tauri-shim";
import { render } from "solid-js/web";
import App from "./App";
import { locale } from "./lib/i18n";
import "./index.css";

// Tells assistive tech and the webview's own text rendering which language the
// interface came up in.
document.documentElement.lang = locale;

render(() => <App />, document.getElementById("root") as HTMLElement);
