import { Show, createEffect, createSignal } from "solid-js";
import { open } from "@tauri-apps/plugin-dialog";
import type { Group, LaunchItem, LaunchStep } from "../types";
import { flattenGroups } from "../lib/group-tree";
import { t } from "../lib/i18n";
import { ScenarioStepsEditor } from "./ScenarioStepsEditor";
import { Switch } from "./Switch";

/// What the editor hands back when it is saved. One shape for every mode:
/// which fields are filled in is what tells the modes apart.
export interface ItemEditorPayload {
  name: string;
  target: string;
  command?: string;
  note?: string | null;
  alias?: string | null;
  steps?: LaunchStep[];
  tags?: string[];
  fixedArgs?: string | null;
  runtimeArgs?: string | null;
  workingDir?: string | null;
  keepOpen?: boolean;
  runAsAdmin?: boolean;
  promptForArgs?: boolean;
  groupId: string | null;
  customIconPath?: string;
  clearCustomIcon?: boolean;
}

interface ItemEditorDialogProps {
  open: boolean;
  mode: "create-url" | "create-command" | "create-scenario" | "edit";
  item: LaunchItem | null;
  groups: Group[];
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onDelete?: (item: LaunchItem) => void;
  onSave: (payload: ItemEditorPayload) => void | Promise<void>;
}

export function ItemEditorDialog(props: ItemEditorDialogProps) {
  const [name, setName] = createSignal("");
  const [target, setTarget] = createSignal("");
  const [note, setNote] = createSignal("");
  const [alias, setAlias] = createSignal("");
  /// Kept as the text the user typed; the split happens on save, so a comma
  /// being typed does not make a tag appear and disappear mid-word.
  const [tagsText, setTagsText] = createSignal("");
  const [steps, setSteps] = createSignal<LaunchStep[]>([]);
  const [fixedArgs, setFixedArgs] = createSignal("");
  const [runtimeArgs, setRuntimeArgs] = createSignal("");
  const [workingDir, setWorkingDir] = createSignal("");
  const [keepOpen, setKeepOpen] = createSignal(false);
  const [runAsAdmin, setRunAsAdmin] = createSignal(false);
  const [promptForArgs, setPromptForArgs] = createSignal(false);
  const [groupId, setGroupId] = createSignal<string | null>(null);
  const [iconMode, setIconMode] = createSignal<"auto" | "custom">("auto");
  const [customIconPath, setCustomIconPath] = createSignal<string>();
  const [clearCustomIcon, setClearCustomIcon] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal("");
  let nameInput: HTMLInputElement | undefined;

  const isCommandMode = () =>
    props.mode === "create-command" || props.item?.kind === "command";

  const isScenarioMode = () =>
    props.mode === "create-scenario" || props.item?.kind === "scenario";

  const usableSteps = () => steps().filter((step) => step.target.trim().length > 0);

  createEffect(() => {
    if (!props.open) {
      return;
    }

    const item = props.item;
    setName(item?.name ?? "");
    setTarget(
      props.mode === "create-url"
        ? item?.target ?? "https://"
        : isCommandMode()
          ? item?.command ?? item?.target ?? ""
          : item?.target ?? "",
    );
    setNote(item?.note ?? "");
    setAlias(item?.alias ?? "");
    setTagsText((item?.tags ?? []).join(", "));
    setSteps(
      item?.steps && item.steps.length > 0
        ? item.steps.map((step) => ({ ...step }))
        : props.mode === "create-scenario"
          ? [{ kind: "exe", target: "" }]
          : [],
    );
    setFixedArgs(item?.fixedArgs ?? "");
    setRuntimeArgs(item?.runtimeArgs ?? "");
    setWorkingDir(item?.workingDir ?? "");
    setKeepOpen(item?.keepOpen ?? false);
    setRunAsAdmin(item?.runAsAdmin ?? false);
    setPromptForArgs(item?.promptForArgs ?? false);
    setGroupId(item?.groupId ?? null);
    setIconMode(item?.iconSource === "custom" ? "custom" : "auto");
    setCustomIconPath(undefined);
    setClearCustomIcon(false);
    setSaveError("");
    setSaving(false);

    // Put the caret where the user is most likely to start typing, so the first
    // keystroke lands in the dialog rather than on the launcher behind it.
    window.setTimeout(() => nameInput?.focus(), 0);
  });

  const submit = async () => {
    if (name().trim().length === 0 || saving()) {
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      await props.onSave({
        name: name().trim(),
        target: isScenarioMode() ? "" : target().trim(),
        command: isCommandMode() ? target().trim() : undefined,
        note: note().trim() || null,
        alias: alias().trim() || null,
        tags: tagsText()
          .split(",")
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0),
        steps: isScenarioMode()
          ? usableSteps().map((step) => ({ kind: step.kind, target: step.target.trim() }))
          : undefined,
        fixedArgs: isCommandMode() ? fixedArgs().trim() || null : undefined,
        runtimeArgs: isCommandMode() ? runtimeArgs().trim() || null : undefined,
        workingDir: isCommandMode() ? workingDir().trim() || null : undefined,
        keepOpen: isCommandMode() ? keepOpen() : undefined,
        runAsAdmin: runAsAdmin(),
        promptForArgs: promptForArgs(),
        groupId: groupId(),
        customIconPath: iconMode() === "custom" ? customIconPath() : undefined,
        clearCustomIcon:
          iconMode() === "auto"
            ? clearCustomIcon() || props.item?.iconSource === "custom"
            : false,
      });
    } catch (error) {
      // Stay open and say what went wrong. This used to fail silently — the
      // button appeared to do nothing at all, so the user just kept clicking.
      setSaveError(
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      setSaving(false);
    }
  };

  const pickIcon = async () => {
    props.onBusyChange(true);
    try {
      const file = await open({
        multiple: false,
        filters: [
          {
            name: t("editor.image"),
            extensions: ["png", "jpg", "jpeg", "ico", "bmp", "webp"],
          },
        ],
      });

      if (typeof file === "string") {
        setIconMode("custom");
        setCustomIconPath(file);
        setClearCustomIcon(false);
      }
    } finally {
      props.onBusyChange(false);
    }
  };

  const iconModeButtonClass = (active: boolean) =>
    `rounded-sharp border px-3 py-1.5 text-label surface-transition ${
      active
        ? "border-signal-line bg-signal-soft text-signal"
        : "border-line text-fg-muted hover:bg-fill hover:text-fg"
    }`;

  return (
    <Show when={props.open}>
      <div class="fixed inset-0 z-scrim flex animate-fade-in items-center justify-center rounded-window bg-scrim backdrop-blur-[6px]">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="item-editor-title"
          class="overlay-glass flex max-h-[calc(100vh-32px)] w-[min(520px,calc(100vw-32px))] animate-rise flex-col overflow-hidden rounded-panel"
        >
          <div class="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div class="min-w-0">
              <h2 id="item-editor-title" class="text-title font-semibold text-fg">
                {props.mode === "create-url"
                  ? t("editor.addUrl")
                  : props.mode === "create-command"
                    ? t("editor.addCommand")
                    : props.mode === "create-scenario"
                      ? t("editor.addScenario")
                      : t("editor.edit")}
              </h2>
              <p class="mt-1 text-label text-fg-subtle">
                {props.mode === "create-url"
                  ? t("editor.addUrlHint")
                  : isScenarioMode()
                    ? t("editor.scenarioHint")
                    : isCommandMode()
                      ? t("editor.commandHint")
                      : t("editor.editHint")}
              </p>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              aria-label={t("common.close")}
              title={t("common.close")}
              class="shrink-0 rounded-sharp px-2 py-1 text-label text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-fg"
            >
              ✕
            </button>
          </div>

          <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            <Field label={t("editor.name")}>
              <input
                ref={nameInput}
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
                class="field-input"
                placeholder={t("editor.namePlaceholder")}
              />
            </Field>

            <Field label={t("editor.alias")}>
              <input
                value={alias()}
                onInput={(event) => setAlias(event.currentTarget.value)}
                class="field-input"
                placeholder={t("editor.aliasPlaceholder")}
              />
              <p class="text-meta text-fg-subtle">{t("editor.aliasHint")}</p>
            </Field>

            <Show when={!isScenarioMode()}>
              <Field
                label={
                  props.mode === "create-url"
                    ? t("editor.url")
                    : isCommandMode()
                      ? t("editor.command")
                      : t("editor.target")
                }
              >
                <input
                  value={target()}
                  onInput={(event) => setTarget(event.currentTarget.value)}
                  class="field-input"
                  placeholder={
                    props.mode === "create-url"
                      ? t("editor.urlPlaceholder")
                      : isCommandMode()
                        ? t("editor.commandPlaceholder")
                        : t("editor.targetPlaceholder")
                  }
                />
              </Field>
            </Show>

            <Show when={isScenarioMode()}>
              <Field label={t("editor.steps")}>
                <ScenarioStepsEditor steps={steps()} onChange={setSteps} />
                <p class="text-meta text-fg-subtle">{t("editor.stepsHint")}</p>
              </Field>
            </Show>

            <Field label={t("editor.note")}>
              <textarea
                value={note()}
                onInput={(event) => setNote(event.currentTarget.value)}
                class="field-input min-h-[80px] resize-y leading-6"
                placeholder={t("editor.notePlaceholder")}
              />
            </Field>

            <Show when={isCommandMode()}>
              <>
                <Field label={t("editor.fixedArgs")}>
                  <input
                    value={fixedArgs()}
                    onInput={(event) => setFixedArgs(event.currentTarget.value)}
                    class="field-input"
                    placeholder={t("editor.fixedArgsPlaceholder")}
                  />
                </Field>

                <Field label={t("editor.runtimeArgs")}>
                  <input
                    value={runtimeArgs()}
                    onInput={(event) => setRuntimeArgs(event.currentTarget.value)}
                    class="field-input"
                    placeholder={t("editor.runtimeArgsPlaceholder")}
                  />
                  <p class="text-meta text-fg-subtle">
                    {t("editor.runtimeArgsHint")}
                  </p>
                </Field>

                <Field label={t("editor.workingDir")}>
                  <input
                    value={workingDir()}
                    onInput={(event) => setWorkingDir(event.currentTarget.value)}
                    class="field-input"
                    placeholder={t("editor.workingDirPlaceholder")}
                  />
                </Field>

                <div class="flex items-center justify-between gap-3 rounded-sharp border border-line px-3 py-2 text-label text-fg-muted">
                  <span>{t("editor.keepOpen")}</span>
                  <Switch
                    checked={keepOpen()}
                    onChange={setKeepOpen}
                    label={t("editor.keepOpen")}
                  />
                </div>
              </>
            </Show>

            {/* A command or a URL can ask for a value: it fills the q
                placeholder, or becomes the runtime arguments. */}
            <Show when={isCommandMode() || props.mode === "create-url" || props.item?.kind === "url"}>
              <div class="flex items-center justify-between gap-3 rounded-sharp border border-line px-3 py-2 text-label text-fg-muted">
                <span class="min-w-0">
                  {t("editor.promptForArgs")}
                  <span class="mt-0.5 block text-meta text-fg-subtle">
                    {t("editor.promptForArgsHint")}
                  </span>
                </span>
                <Switch
                  checked={promptForArgs()}
                  onChange={setPromptForArgs}
                  label={t("editor.promptForArgs")}
                />
              </div>
            </Show>

            {/* Elevating a browser is meaningless, so URL items are left out. */}
            <Show
              when={
                props.mode !== "create-url" &&
                props.item?.kind !== "url" &&
                !isScenarioMode()
              }
            >
              <div class="flex items-center justify-between gap-3 rounded-sharp border border-line px-3 py-2 text-label text-fg-muted">
                <span class="min-w-0">
                  {t("editor.runAsAdmin")}
                  <span class="mt-0.5 block text-meta text-fg-subtle">
                    {t("editor.runAsAdminHint")}
                  </span>
                </span>
                <Switch
                  checked={runAsAdmin()}
                  onChange={setRunAsAdmin}
                  label={t("editor.runAsAdmin")}
                />
              </div>
            </Show>

            <Field label={t("editor.tags")}>
              <input
                value={tagsText()}
                onInput={(event) => setTagsText(event.currentTarget.value)}
                class="field-input"
                placeholder={t("editor.tagsPlaceholder")}
              />
              <p class="text-meta text-fg-subtle">{t("editor.tagsHint")}</p>
            </Field>

            <Field label={t("editor.group")}>
              <select
                value={groupId() ?? ""}
                onChange={(event) => setGroupId(event.currentTarget.value || null)}
                class="field-input field-select"
              >
                <option value="">{t("editor.ungrouped")}</option>
                {/* Indented rather than sorted flat: a group inside another one
                    has to look like it, or the two levels read as one long list
                    of names that happen to be in a strange order. */}
                {flattenGroups(props.groups, () => true).map((row) => (
                  <option value={row.group.id}>
                    {`${"　".repeat(row.depth)}${row.group.name}`}
                  </option>
                ))}
              </select>
            </Field>

            <Show when={props.mode === "edit" && props.item?.kind !== "command"}>
              <div class="flex flex-wrap items-center gap-2 rounded-sharp border border-line p-3">
                <button
                  type="button"
                  onClick={() => {
                    setIconMode("auto");
                    setClearCustomIcon(true);
                    setCustomIconPath(undefined);
                  }}
                  class={iconModeButtonClass(iconMode() === "auto")}
                >
                  {t("editor.useAutoIcon")}
                </button>
                <button
                  type="button"
                  onClick={pickIcon}
                  class={iconModeButtonClass(iconMode() === "custom")}
                >
                  {t("editor.chooseCustomIcon")}
                </button>
                <Show when={iconMode() === "custom"}>
                  <span class="min-w-0 truncate font-mono text-meta text-fg-subtle">
                    {customIconPath()
                      ? customIconPath()
                      : props.item?.iconSource === "custom"
                        ? t("editor.usingCurrentIcon")
                        : t("editor.chooseImage")}
                  </span>
                </Show>
              </div>
            </Show>
          </div>

          <Show when={saveError()}>
            <div
              role="alert"
              class="border-t border-danger-soft px-4 py-2 text-label text-danger"
            >
              {saveError()}
            </div>
          </Show>

          <div class="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
            <Show when={props.mode === "edit" && props.item && props.onDelete}>
              <button
                type="button"
                onClick={() => props.item && props.onDelete?.(props.item)}
                class="rounded-sharp border border-danger-soft px-3 py-1.5 text-label text-danger transition-colors duration-100 hover:bg-danger-soft"
              >
                {t("editor.deleteItem")}
              </button>
            </Show>
            <div class="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={props.onClose}
                class="rounded-sharp border border-line px-3 py-1.5 text-label text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={
                  name().trim().length === 0 ||
                  saving() ||
                  (isScenarioMode() && usableSteps().length === 0)
                }
                onClick={submit}
                class="rounded-sharp bg-signal px-4 py-1.5 text-label font-semibold text-canvas transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {saving() ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}

interface FieldProps {
  label: string;
  children: any;
}

function Field(props: FieldProps) {
  return (
    <label class="flex flex-col gap-1.5">
      <span class="text-meta text-fg-subtle">{props.label}</span>
      {props.children}
    </label>
  );
}
