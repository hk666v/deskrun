import { For, Show } from "solid-js";
import { buildCommandPreview } from "../lib/command-preview";
import { t } from "../lib/i18n";
import type { HoverPreviewDisplay } from "../hooks/useOverlays";
import type { LaunchItem, PlatformInfo } from "../types";

/// The short tag the cards use for an item whose icon is missing, repeated here
/// so the preview's header matches what the row it describes showed.
const PREVIEW_KIND_TAG: Record<LaunchItem["kind"], string> = {
  exe: "EXE",
  link: "LNK",
  folder: "DIR",
  url: "URL",
  command: "CMD",
  scenario: "SCN",
};

function previewKindTag(kind: LaunchItem["kind"]) {
  return PREVIEW_KIND_TAG[kind];
}

function previewKindLabel(kind: LaunchItem["kind"]) {
  return kind === "exe" || kind === "link"
    ? t("preview.kindApp")
    : kind === "folder"
      ? t("preview.kindFolder")
      : kind === "url"
        ? t("preview.kindUrl")
        : kind === "scenario"
          ? t("preview.kindScenario")
          : t("preview.kindCommand");
}

/// The panel that describes the row the pointer is resting on. It is drawn from
/// the display `useOverlays` works out, and it never takes the pointer — the
/// row underneath has to stay hoverable while the panel is up.
export function HoverPreview(props: {
  preview: HoverPreviewDisplay;
  platform: PlatformInfo;
}) {
  return (
    <div
      class="overlay-glass pointer-events-none fixed z-float animate-pop-in overflow-hidden rounded-panel"
      style={{
        width: `${props.preview.width}px`,
        left: `${props.preview.left}px`,
        top: `${props.preview.top}px`,
      }}
    >
      <div class="relative flex max-h-[240px] min-h-0 flex-col gap-3 overflow-y-auto p-3">
        <div class="flex items-center gap-2.5 border-b border-line pb-2.5">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-sharp border border-line bg-fill font-mono text-micro text-fg-subtle">
            {previewKindTag(props.preview.item.kind)}
          </span>
          <div class="min-w-0 flex-1">
            <div class="truncate text-label font-medium text-fg">
              {props.preview.item.name}
            </div>
            <div class="mt-0.5 text-meta text-fg-faint">
              {previewKindLabel(props.preview.item.kind)}
            </div>
          </div>
        </div>

        <Show when={props.preview.item.kind === "command"}>
          <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
            <div class="text-micro text-fg-subtle">{t("preview.command")}</div>
            <div class="mt-1 font-mono text-data break-all whitespace-pre-wrap text-fg-muted">
              {buildCommandPreview(props.preview.item, props.platform)}
            </div>
          </div>
        </Show>

        <Show when={props.preview.item.alias?.trim()}>
          <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
            <div class="text-micro text-fg-subtle">{t("preview.alias")}</div>
            <div class="mt-1 text-label break-words whitespace-pre-wrap text-fg-muted">
              {props.preview.item.alias}
            </div>
          </div>
        </Show>

        <Show when={props.preview.item.kind === "scenario"}>
          <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
            <div class="text-micro text-fg-subtle">{t("preview.steps")}</div>
            <ol class="mt-1 flex flex-col gap-1">
              <For each={props.preview.item.steps ?? []}>
                {(step, index) => (
                  <li class="flex gap-2 text-data text-fg-muted">
                    <span class="shrink-0 font-mono text-fg-faint">
                      {index() + 1}.
                    </span>
                    <span class="min-w-0 truncate">{step.target}</span>
                  </li>
                )}
              </For>
            </ol>
          </div>
        </Show>

        <Show when={props.preview.item.note?.trim()}>
          <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
            <div class="text-micro text-fg-subtle">{t("preview.note")}</div>
            <div class="mt-1 text-label break-words whitespace-pre-wrap text-fg-muted">
              {props.preview.item.note}
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
