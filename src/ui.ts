// Thin layer between the adapter and the selector registry: "find it or fail loudly with evidence".
import type { Locator, Page } from "playwright";
import { writeDiagnosticBundle } from "./diagnostics.js";
import { UiChangedError } from "./errors.js";
import {
  describeFailure,
  tryResolve,
  type Resolution,
  type ResolutionFailure,
  type ResolveOptions,
  type SelectorKey,
} from "./selectors.js";

export interface NeedOptions extends ResolveOptions {
  /** What the adapter was doing, added to the error and to report.json. */
  note?: string;
}

export async function uiChanged(page: Page, failure: ResolutionFailure, note?: string): Promise<UiChangedError> {
  const bundle = await writeDiagnosticBundle(page, {
    key: failure.key,
    purpose: failure.purpose,
    attempts: failure.attempts,
    ...(failure.missingScope ? { missingScope: failure.missingScope } : {}),
    ...(note ? { note } : {}),
  });
  const message = `${describeFailure(failure)}${note ? ` Context: ${note}.` : ""}${bundle ? ` Diagnostic bundle: ${bundle}` : ""}`;
  return new UiChangedError(message, failure.key, failure.attempts, bundle);
}

/** Resolves a registered element (waiting up to 8 s by default) or throws UiChangedError with a diagnostic bundle. */
export async function needResolution(page: Page, key: SelectorKey, options: NeedOptions = {}): Promise<Resolution> {
  const { note, ...resolveOptions } = options;
  const result = await tryResolve(page, key, { timeoutMs: 8_000, ...resolveOptions });
  if ("locator" in result) return result;
  throw await uiChanged(page, result, note);
}

export async function need(page: Page, key: SelectorKey, options: NeedOptions = {}): Promise<Locator> {
  return (await needResolution(page, key, options)).locator;
}

/** aria-checked / aria-pressed / checked class / inner radio input. */
export async function isOn(control: Locator): Promise<boolean> {
  return control.evaluate((element) => {
    if (element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true") return true;
    if (/(?:^|[\s-])(?:checked|selected)(?:\s|$)/.test(element.getAttribute("class") ?? "")) return true;
    const input = element.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]');
    return Boolean(input?.checked);
  }).catch(() => false);
}

export interface RawOption {
  text: string;
  label: string;
  selected: boolean;
}

/** Reads every option of a list-like registry entry (model radios, ratio toggles, output toggles). */
export async function readOptions(all: Locator): Promise<RawOption[]> {
  return all.evaluateAll((elements) => elements.map((element) => {
    const input = element.querySelector<HTMLInputElement>('input[type="radio"]');
    const labelNode = element.querySelector(".radio-option-label, .toggle-text");
    return {
      text: (element as HTMLElement).innerText ?? "",
      label: labelNode?.textContent ?? "",
      selected: element.getAttribute("aria-checked") === "true"
        || /(?:^|[\s-])(?:checked|selected)(?:\s|$)/.test(element.getAttribute("class") ?? "")
        || Boolean(input?.checked),
    };
  }));
}
