import { For, Show, createMemo } from "solid-js";
import type { DiscoveryCandidate, DiscoveryScanOptions, PlatformInfo } from "../types";
import { compactPath } from "../lib/paths";
import { t } from "../lib/i18n";
import { CheckBox } from "./CheckBox";

interface DiscoveryPanelProps {
  platform: PlatformInfo;
  busy: boolean;
  error: string;
  candidates: DiscoveryCandidate[];
  selectedIds: string[];
  searchQuery: string;
  hideExisting: boolean;
  scanOptions: DiscoveryScanOptions;
  onSearchQueryChange: (value: string) => void;
  onSetHideExisting: (value: boolean) => void;
  onSetScanOptions: (next: DiscoveryScanOptions) => void;
  onToggleAllVisible: (candidateIds: string[], checked: boolean) => void;
  onToggleSelected: (candidateId: string, checked: boolean) => void;
  onScan: () => void;
  onImportSelected: () => void;
}

/// What the value means. It describes how the target was found, not how
/// desirable the app is — the column used to read "Priority", which invited
/// exactly the wrong reading.
const MATCH_LABEL: Record<
  DiscoveryCandidate["confidence"],
  { text: string; hint: string }
> = {
  high: {
    text: t("discovery.high"),
    hint: t("discovery.highHint"),
  },
  medium: {
    text: t("discovery.medium"),
    hint: t("discovery.mediumHint"),
  },
  low: {
    text: t("discovery.low"),
    hint: t("discovery.lowHint"),
  },
};

export function DiscoveryPanel(props: DiscoveryPanelProps) {
  // Source is gone as a column: it was two near-empty cells taking the width the
  // path needed, and `match` already says how much to trust a row.
  const rowColumns = "grid-cols-[16px_minmax(0,1fr)_72px]";
  const isLinux = () => props.platform.os === "linux";

  const filteredCandidates = createMemo(() => {
    const term = props.searchQuery.trim().toLowerCase();
    return props.candidates.filter((candidate) => {
      if (props.hideExisting && candidate.alreadyExists) {
        return false;
      }

      if (!term) {
        return true;
      }

      const haystack = [candidate.name, candidate.target]
        .join(" ")
        .toLowerCase();

      return haystack.includes(term);
    });
  });

  const importableCount = createMemo(
    () =>
      props.candidates.filter(
        (candidate) => props.selectedIds.includes(candidate.id) && !candidate.alreadyExists,
      ).length,
  );

  const selectableCandidateIds = createMemo(() =>
    filteredCandidates()
      .filter((candidate) => !candidate.alreadyExists)
      .map((candidate) => candidate.id),
  );

  const allVisibleSelected = createMemo(() => {
    const selectableIds = selectableCandidateIds();
    return (
      selectableIds.length > 0 &&
      selectableIds.every((candidateId) => props.selectedIds.includes(candidateId))
    );
  });

  const someVisibleSelected = createMemo(() => {
    const selectableIds = selectableCandidateIds();
    return selectableIds.some((candidateId) => props.selectedIds.includes(candidateId));
  });

  const selectedVisibleCount = createMemo(() => {
    const selectableIds = selectableCandidateIds();
    return selectableIds.filter((candidateId) =>
      props.selectedIds.includes(candidateId),
    ).length;
  });

  const emptyMessage = () => {
    if (props.candidates.length === 0) {
      return isLinux()
        ? t("discovery.emptyScanLinux")
        : t("discovery.emptyScan");
    }

    const term = props.searchQuery.trim();
    if (term.length > 0) {
      return t("discovery.noMatch", { query: term });
    }

    return t("discovery.allExisting");
  };

  return (
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface p-3 inner-highlight">
      <div class="flex shrink-0 items-center justify-between gap-3 px-1">
        <h2 class="text-title font-semibold text-fg">{t("discovery.title")}</h2>

        <div class="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={props.busy}
            onClick={props.onScan}
            class="rounded-sharp border border-line px-3 py-1.5 text-label text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
          >
            {props.busy ? t("discovery.scanning") : t("discovery.scan")}
          </button>

          <button
            type="button"
            disabled={props.busy || importableCount() === 0}
            onClick={props.onImportSelected}
            class="rounded-sharp bg-signal px-3 py-1.5 text-label font-semibold text-canvas transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {t("discovery.importSelected", { count: importableCount() })}
          </button>
        </div>
      </div>

      <div class="mt-3 flex shrink-0 flex-wrap items-center gap-2">
        {/* Plain toggles, not the accent: amber is reserved for selection and the
            one primary action, and three lit-up chips drowned out the button. */}
        <SourceChip
          label={
            isLinux() ? t("discovery.applications") : t("discovery.startMenu")
          }
          checked={props.scanOptions.startMenu}
          onChange={(checked) =>
            props.onSetScanOptions({ ...props.scanOptions, startMenu: checked })
          }
        />
        <SourceChip
          label={t("discovery.desktop")}
          checked={props.scanOptions.desktop}
          onChange={(checked) =>
            props.onSetScanOptions({ ...props.scanOptions, desktop: checked })
          }
        />
        <Show when={!isLinux()}>
          <SourceChip
            label={t("discovery.registry")}
            checked={props.scanOptions.registry}
            onChange={(checked) =>
              props.onSetScanOptions({ ...props.scanOptions, registry: checked })
            }
          />
        </Show>

        {/* Groups the row into three: what to scan, how to filter, and what is
            selected. Without the dividers those read as one long control strip. */}
        <div class="mx-1 h-4 w-px shrink-0 bg-line" />

        <input
          value={props.searchQuery}
          onInput={(event) => props.onSearchQueryChange(event.currentTarget.value)}
          aria-label={t("discovery.filterPlaceholder")}
          placeholder={t("discovery.filterPlaceholder")}
          class="field-input min-w-[160px] flex-1"
        />

        <ToggleChip
          label={t("discovery.hideExisting")}
          checked={props.hideExisting}
          onChange={props.onSetHideExisting}
        />

        <div class="mx-1 h-4 w-px shrink-0 bg-line" />

        <label class="flex shrink-0 cursor-pointer items-center gap-2 text-label text-fg-muted">
          <CheckBox
            checked={allVisibleSelected()}
            indeterminate={!allVisibleSelected() && someVisibleSelected()}
            onChange={(checked) =>
              props.onToggleAllVisible(selectableCandidateIds(), checked)
            }
            label={t("discovery.selectAll")}
          />
          <span>{t("discovery.selectAll")}</span>
        </label>

        <div
          class="shrink-0 font-mono text-meta text-fg-faint"
          title={t("discovery.selectedOfVisible", {
            selected: selectedVisibleCount(),
            visible: filteredCandidates().length,
          })}
        >
          {selectedVisibleCount()}/{filteredCandidates().length}
        </div>
      </div>

      <Show when={props.error}>
        <div
          role="alert"
          class="mt-3 shrink-0 rounded-sharp border border-danger-soft px-3 py-2 text-label text-danger"
        >
          {props.error}
        </div>
      </Show>

      <div class="mt-3 min-h-0 flex-1 overflow-y-auto">
        <Show
          when={filteredCandidates().length > 0}
          fallback={
            <div class="relative flex min-h-full items-center justify-center rounded-panel px-6 text-center text-label text-fg-subtle">
              <div class="pointer-events-none absolute inset-0 empty-halo" />
              <span class="relative">{emptyMessage()}</span>
            </div>
          }
        >
          <div class="flex min-h-0 flex-col">
            <div
              class={`sticky top-0 z-sticky grid ${rowColumns} items-center gap-3 border-b border-line bg-surface/95 px-2 py-1.5 text-micro font-medium uppercase tracking-[0.08em] text-fg-subtle backdrop-blur-[2px]`}
            >
              <div />
              <div>{t("discovery.name")}</div>
              <div>{t("discovery.match")}</div>
            </div>
            <For each={filteredCandidates()}>
              {(candidate) => (
                <label
                  class={`grid ${rowColumns} items-center gap-3 border-b border-line px-2 py-1.5 transition-colors duration-100 last:border-b-0 ${
                    candidate.alreadyExists ? "opacity-45" : "hover:bg-fill"
                  }`}
                >
                  <CheckBox
                    checked={props.selectedIds.includes(candidate.id)}
                    disabled={candidate.alreadyExists}
                    onChange={(checked) => props.onToggleSelected(candidate.id, checked)}
                    label={candidate.name}
                  />

                  <div class="min-w-0">
                    <div class="flex min-w-0 items-center gap-2">
                      <div class="truncate text-label font-medium text-fg">
                        {candidate.name}
                      </div>
                      <span class="shrink-0 font-mono text-micro text-fg-faint">
                        {candidate.kind}
                      </span>
                      <Show when={candidate.alreadyExists}>
                        <span class="shrink-0 text-micro text-fg-faint">
                          {t("discovery.alreadyAdded")}
                        </span>
                      </Show>
                    </div>
                    <div
                      class="truncate font-mono text-data text-fg-subtle"
                      title={candidate.target}
                    >
                      {compactPath(candidate.target)}
                    </div>
                  </div>

                  <ConfidenceMeta
                    confidence={candidate.confidence}
                    platform={props.platform}
                  />
                </label>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

interface ChipProps {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function SourceChip(props: ChipProps) {
  return (
    <label
      class={`inline-flex shrink-0 cursor-pointer items-center rounded-full border px-2.5 py-1 text-label surface-transition ${
        props.checked
          ? "border-line-strong bg-fill text-fg"
          : "border-line text-fg-subtle hover:bg-fill hover:text-fg-muted"
      }`}
    >
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        class="sr-only"
      />
      {props.label}
    </label>
  );
}

function ToggleChip(props: ChipProps) {
  return (
    <label
      class={`inline-flex shrink-0 cursor-pointer items-center rounded-full border px-2.5 py-1 text-label surface-transition ${
        props.checked
          ? "border-line-strong bg-fill text-fg"
          : "border-line text-fg-subtle hover:bg-fill hover:text-fg-muted"
      }`}
    >
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        class="sr-only"
      />
      {props.label}
    </label>
  );
}

interface ConfidenceMetaProps {
  confidence: DiscoveryCandidate["confidence"];
  platform: PlatformInfo;
}

function ConfidenceMeta(props: ConfidenceMetaProps) {
  const label =
    props.platform.os === "linux" && props.confidence === "high"
      ? { text: t("discovery.high"), hint: t("discovery.highHintLinux") }
      : MATCH_LABEL[props.confidence];
  const tone =
    props.confidence === "high"
      ? "border-signal-line bg-signal-soft text-signal"
      : props.confidence === "medium"
        ? "border-line bg-fill text-fg-muted"
        : "border-line bg-inset text-fg-faint";
  const dot =
    props.confidence === "high"
      ? "bg-signal shadow-[0_0_6px_var(--color-signal-glow)]"
      : props.confidence === "medium"
        ? "bg-fg-muted"
        : "bg-fg-faint";

  return (
    <span
      class={`inline-flex w-fit items-center gap-1.5 rounded-full border px-1.5 py-0.5 text-micro ${tone}`}
      title={label.hint}
    >
      <span class={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      <span class="truncate">{label.text}</span>
    </span>
  );
}
