import { For } from "solid-js";
import type { LaunchStep } from "../types";
import { t } from "../lib/i18n";

interface ScenarioStepsEditorProps {
  steps: LaunchStep[];
  onChange: (steps: LaunchStep[]) => void;
}

/// The ordered steps of a scenario. Kept out of the item dialog because the
/// rest of that form is a flat list of fields; this is a small editing surface
/// of its own, and the launch order is the one thing that matters about it.
export function ScenarioStepsEditor(props: ScenarioStepsEditorProps) {
  const updateStep = (index: number, patch: Partial<LaunchStep>) =>
    props.onChange(
      props.steps.map((step, position) =>
        position === index ? { ...step, ...patch } : step,
      ),
    );

  const addStep = () =>
    props.onChange([...props.steps, { kind: "exe", target: "" }]);

  const removeStep = (index: number) =>
    props.onChange(props.steps.filter((_, position) => position !== index));

  const stepPlaceholder = (kind: LaunchStep["kind"]) =>
    kind === "folder"
      ? t("editor.stepFolderPlaceholder")
      : kind === "url"
        ? t("editor.urlPlaceholder")
        : kind === "command"
          ? t("editor.commandPlaceholder")
          : t("editor.stepAppPlaceholder");

  return (
    <div class="flex flex-col gap-2">
      <For each={props.steps}>
        {(step, index) => (
          <div class="flex items-start gap-2">
            <select
              value={step.kind}
              onChange={(event) =>
                updateStep(index(), {
                  kind: event.currentTarget.value as LaunchStep["kind"],
                })
              }
              class="field-input field-select w-24 shrink-0"
              aria-label={t("editor.stepKind")}
            >
              <option value="exe">{t("editor.stepApp")}</option>
              <option value="link">{t("editor.stepLink")}</option>
              <option value="folder">{t("editor.stepFolder")}</option>
              <option value="url">{t("editor.stepUrl")}</option>
              <option value="command">{t("editor.stepCommand")}</option>
            </select>
            <input
              value={step.target}
              onInput={(event) =>
                updateStep(index(), { target: event.currentTarget.value })
              }
              class="field-input"
              placeholder={stepPlaceholder(step.kind)}
            />
            <button
              type="button"
              onClick={() => removeStep(index())}
              aria-label={t("editor.removeStep")}
              title={t("editor.removeStep")}
              class="mt-0.5 shrink-0 rounded-sharp px-2 py-1.5 text-label text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-danger"
            >
              ✕
            </button>
          </div>
        )}
      </For>
      <button
        type="button"
        onClick={addStep}
        class="self-start rounded-sharp border border-line px-2.5 py-1 text-meta text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg"
      >
        {t("editor.addStep")}
      </button>
    </div>
  );
}
