export interface CapabilityOption {
  id: string;
  label: string;
  selected: boolean;
  note?: string;
}

const ICON_WORDS = /\b(?:arrow_drop_down|crop_16_9|crop_9_16|crop_landscape|crop_portrait|crop_square|radio_button_unchecked|radio_button_checked|check_circle|info)\b/gi;

export function cleanCapabilityLabel(value: string): string {
  return value
    .replace(ICON_WORDS, " ")
    .replace(/[🍌]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCapabilityId(value: string): string {
  return cleanCapabilityLabel(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^gemini\s+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parseOutputCount(value: string): number | undefined {
  const match = cleanCapabilityLabel(value).match(/^(?:x\s*)?(\d+)(?:\s*x)?$/i);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

export function parseDurationSeconds(value: string): number | undefined {
  const match = value.match(/\b(4|6|8|10)\s*(?:s|sec|seconds?|seg|segundos?)\b/i);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

export interface ModelOptionText {
  label: string;
  /** Secondary line such as "Available until Dec 5". */
  note?: string;
}

/** Splits a model radio's text ("radio_button_checked\nVeo 3.1 - Fast\nDisponível até 5 de dez.") into label and note. */
export function parseModelOptionText(text: string, explicitLabel = ""): ModelOptionText {
  const lines = text.split(/\n+/).map(cleanCapabilityLabel).filter(Boolean);
  const label = cleanCapabilityLabel(explicitLabel) || lines[0] || "";
  const note = lines.filter((line) => line !== label).join(" ").trim();
  return { label, ...(note ? { note } : {}) };
}

export function parseAspectRatio(text: string): string | undefined {
  return cleanCapabilityLabel(text).match(/\b(\d{1,2}:\d{1,2})\b/)?.[1];
}

/** "1.050 créditos do Google Flow" / "1,050 credits" → 1050. */
export function parseCredits(text: string): number | undefined {
  const match = text.match(/(\d[\d.,\s\u00a0]*)\s*(?:cr[eé]ditos|credits)/i);
  if (!match?.[1]) return undefined;
  const digits = match[1].replace(/[^\d]/g, "");
  return digits ? Number.parseInt(digits, 10) : undefined;
}

/** Finds the requested model by normalized ID or visible label; undefined when the account does not offer it. */
export function matchModelOption<T extends CapabilityOption>(options: T[], requested: string): T | undefined {
  const id = normalizeCapabilityId(requested);
  return options.find((option) => option.id === id)
    ?? options.find((option) => normalizeCapabilityId(option.label) === id);
}

// Flow's agent UI has no duration control: the length is requested in the prompt and the agent refuses (by
// asking a question, without generating) what the model cannot do. These are the lengths observed to work.
// Veo 3.1 with a reference image only accepts 8 s (seen on 2026-11-28); text-to-video accepts 4, 6 or 8.
export function durationHintsForModel(modelId: string, withReference = false): number[] {
  if (/^veo/.test(modelId)) return withReference ? [8] : [4, 6, 8];
  if (/^omni/.test(modelId)) return [4, 5, 6, 7, 8, 9, 10];
  return [];
}
