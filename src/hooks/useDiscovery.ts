import { createSignal } from "solid-js";
import type { Setter } from "solid-js";
import {
  importDiscoveryCandidates,
  scanDiscoveryCandidates,
} from "../lib/commands";
import { t } from "../lib/i18n";
import { DISCOVERY_VIEW_ID } from "../lib/views";
import type {
  DiscoveryCandidate,
  DiscoveryScanOptions,
  LaunchItem,
} from "../types";

const DEFAULT_SCAN_OPTIONS: DiscoveryScanOptions = {
  startMenu: true,
  desktop: true,
  registry: true,
};

interface DiscoveryOptions {
  notify: (message: string) => void;
  currentGroupId: () => string | null;
  setCurrentGroupId: (id: string | null) => void;
  setItems: Setter<LaunchItem[]>;
}

/// The "find installed apps" panel: scanning, the candidate list, what is
/// selected, and importing the checked rows.
export function useDiscovery(options: DiscoveryOptions) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [candidates, setCandidates] = createSignal<DiscoveryCandidate[]>([]);
  const [selectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [hideExisting, setHideExisting] = createSignal(true);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [scanOptions, setScanOptions] =
    createSignal<DiscoveryScanOptions>(DEFAULT_SCAN_OPTIONS);

  const scan = async () => {
    setBusy(true);
    setError("");
    try {
      const found = await scanDiscoveryCandidates(scanOptions());
      setCandidates(found);
      // Only what Windows itself presents as a program is pre-selected. Every
      // registry entry is either declared by the vendor or inferred from a
      // folder listing, and an inferred one can just as easily be a helper tool
      // as the app — pre-selecting those is how a curated launcher becomes three
      // hundred rows nobody asked for.
      setSelectedIds(
        found
          .filter(
            (candidate) => !candidate.alreadyExists && candidate.confidence === "high",
          )
          .map((candidate) => candidate.id),
      );
      if (options.currentGroupId() !== DISCOVERY_VIEW_ID) {
        options.setCurrentGroupId(DISCOVERY_VIEW_ID);
      }
      options.notify(t("app.discoveredCount", { count: found.length }));
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : t("app.scanFailed");
      setError(message);
      options.notify(message);
    } finally {
      setBusy(false);
    }
  };

  const importPayload = async (
    payload: Array<Pick<DiscoveryCandidate, "name" | "kind" | "target">>,
    importedIds?: string[],
  ) => {
    setBusy(true);
    setError("");
    try {
      const created = await importDiscoveryCandidates(payload);
      if (created.length > 0) {
        options.setItems((current) => [...current, ...created]);
        if (importedIds && importedIds.length > 0) {
          const selected = new Set(importedIds);
          setCandidates((current) =>
            current.map((candidate) =>
              selected.has(candidate.id)
                ? { ...candidate, alreadyExists: true }
                : candidate,
            ),
          );
          // The boxes would otherwise stay ticked on rows that are now disabled.
          setSelectedIds([]);
        }
        options.notify(t("app.importedDiscovered", { count: created.length }));
      } else {
        options.notify(t("app.noDiscoveredImported"));
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : t("app.importFailed");
      setError(message);
      options.notify(message);
    } finally {
      setBusy(false);
    }
  };

  const importSelected = async () => {
    const selected = new Set(selectedIds());
    const payload = candidates()
      .filter(
        (candidate) => selected.has(candidate.id) && !candidate.alreadyExists,
      )
      .map(({ name, kind, target }) => ({ name, kind, target }));

    if (payload.length === 0) {
      options.notify(t("app.noDiscoveredSelected"));
      return;
    }

    await importPayload(payload, [...selected]);
  };

  const toggleAllVisible = (candidateIds: string[], checked: boolean) => {
    setSelectedIds((current) => {
      if (checked) {
        return [...new Set([...current, ...candidateIds])];
      }
      const hidden = new Set(candidateIds);
      return current.filter((id) => !hidden.has(id));
    });
  };

  const toggleSelected = (candidateId: string, checked: boolean) => {
    setSelectedIds((current) =>
      checked
        ? current.includes(candidateId)
          ? current
          : [...current, candidateId]
        : current.filter((id) => id !== candidateId),
    );
  };

  return {
    busy,
    error,
    candidates,
    selectedIds,
    hideExisting,
    searchQuery,
    scanOptions,
    setSearchQuery,
    setHideExisting,
    setScanOptions,
    scan,
    importSelected,
    toggleAllVisible,
    toggleSelected,
  };
}
