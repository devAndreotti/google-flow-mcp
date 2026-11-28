// Single registry of every Flow UI element the adapter touches.
//
// Each entry has an ORDERED list of strategies (tag/class, aria-label in pt-BR/en/es, icon ligature,
// structure) and, when it matters, a scope: the strategies only run inside that panel instead of
// grabbing "the first one on the page". When Flow changes its screen, this is the only file to edit;
// `flow_doctor` / `npm run doctor` tells which entry broke.
import type { Locator, Page } from "playwright";

export type Scope = Page | Locator;

// Flow moved its icons from <i class="google-symbols"> to <mat-icon>; ligature names stayed the same.
export const ICON = "i, mat-icon, .google-symbols";
export const OPTION_GROUP = '[role="tablist"], [role="radiogroup"]';
export const OPTION_ITEM = '[role="tab"], [role="radio"]';
export const MENU_ITEM = '[role="menuitem"], [role="menuitemradio"], [role="option"]';
// Finished videos show up in the agent chat as poster cards, not <video> elements.
export const VIDEO_MEDIA_CSS = "video, flow-a2ui-video-option img.video-thumbnail";
export const IMAGE_MEDIA_CSS = 'img[src^="blob:"], img[src*="flow-content.google"], img[src*="googleusercontent"], img[src*="ggpht"]';
export const NEW_PROJECT_NAME = /new project|create project|start.*project|nuevo proyecto|crear proyecto|novo projeto|criar projeto|iniciar.*projeto/i;

export type DoctorStage = "home" | "account" | "project" | "settings" | "defaults" | "picker" | "editor";

export interface Strategy {
  /** Human-readable description, printed by the doctor and in ui_changed errors. */
  how: string;
  find: (scope: Scope) => Locator;
}

export interface SelectorSpec {
  purpose: string;
  stage: DoctorStage;
  /** Registry key of the container the strategies run inside. */
  scope?: string;
  pick?: "first" | "last";
  /** Not present on every screen/account: the doctor reports "skip" instead of "fail". */
  optional?: boolean;
  strategies: Strategy[];
}

function pageOf(scope: Scope): Page {
  return "page" in scope && typeof scope.page === "function" ? scope.page() : scope as Page;
}

function iconPattern(names: string[]): RegExp {
  return new RegExp(`^\\s*(?:${names.join("|")})\\s*$`);
}

/** `base` elements that contain an icon whose ligature is one of `names`. */
function withIcon(scope: Scope, base: string, ...names: string[]): Locator {
  return scope.locator(base).filter({ has: pageOf(scope).locator(ICON, { hasText: iconPattern(names) }) });
}

const css = (selector: string, how = `css ${selector}`): Strategy => ({ how, find: (scope) => scope.locator(selector) });
const icon = (base: string, ...names: string[]): Strategy => ({
  how: `${base} with icon ${names.join("|")}`,
  find: (scope) => withIcon(scope, base, ...names),
});
const role = (roleName: "button" | "radio" | "menuitem" | "link" | "textbox" | "switch", name: RegExp): Strategy => ({
  how: `role=${roleName} name~${name}`,
  find: (scope) => scope.getByRole(roleName, { name }),
});
const text = (base: string, pattern: RegExp): Strategy => ({
  how: `${base} with text~${pattern}`,
  find: (scope) => scope.locator(base).filter({ hasText: pattern }),
});
const xpath = (expression: string, how: string): Strategy => ({ how, find: (scope) => scope.locator(`xpath=${expression}`) });

const AGENT_SETTINGS_NAME = /configura(?:ções|ción|ciones)\s+d[oe]l?\s+agente|agent settings/i;
const BACK_NAME = /^(?:voltar|back|atr[aá]s|volver)\b/i;
// No trailing \b: Playwright matches hasText against textContent, where "Nunca" is glued to the icon ligature.
const NEVER_NAME = /^\s*(?:nunca|never)/i;
const MODEL_FAMILY = /veo|omni|banana|imagen/i;

export const SELECTORS = {
  // ── home ────────────────────────────────────────────────────────────────
  projectLinks: {
    purpose: "project cards on the Flow home page",
    stage: "home",
    optional: true,
    strategies: [
      css('a[href*="/project/"]'),
      role("link", /abrir projeto|open project|abrir proyecto/i),
    ],
  },
  newProjectButton: {
    purpose: "New project button",
    stage: "home",
    pick: "last",
    strategies: [
      css('button[class*="new-project"]'),
      role("button", NEW_PROJECT_NAME),
      icon("button", "add_2"),
      text("button", NEW_PROJECT_NAME),
    ],
  },
  accountChip: {
    purpose: "account chip (plan + avatar) that opens the credits panel",
    stage: "account",
    optional: true,
    strategies: [
      css(".header-user-button"),
      role("button", /detalhes da conta|account details|detalles de la cuenta/i),
      css('[class*="user-button"]'),
    ],
  },
  creditsCount: {
    purpose: "credit balance inside the account panel",
    stage: "account",
    optional: true,
    strategies: [
      css(".credits-count"),
      css('[aria-label*="crédito" i] [class*="count"], [aria-label*="credit" i] [class*="count"]'),
      text("span, div", /^\s*\d[\d.,\s]*\s*(?:cr[eé]ditos|credits)\b/i),
    ],
  },
  accountPanelClose: {
    purpose: "close button of the account panel",
    stage: "account",
    optional: true,
    strategies: [
      css("flow-account-panel button.close-btn"),
      icon('flow-account-panel button, [role="dialog"] button', "close"),
    ],
  },

  // ── project: agent side panel and composer ──────────────────────────────
  agentPanel: {
    purpose: "Flow Agent side panel (chat, settings and prompt box)",
    stage: "project",
    strategies: [
      css("flow-agent-panel"),
      xpath('//*[contains(local-name(), "agent") and contains(local-name(), "panel")]', "custom element named *agent*panel*"),
      xpath(
        '//*[@contenteditable="true"]/ancestor::*[.//h2 and .//button[.//*[normalize-space(text())="settings_2" or normalize-space(text())="tune"]]][1]',
        "closest container holding a heading, a settings icon button and the prompt editor",
      ),
    ],
  },
  agentPanelOpener: {
    purpose: "'Use side panel' button shown when the agent panel is collapsed",
    stage: "project",
    optional: true,
    strategies: [
      icon("button", "right_panel_open"),
      role("button", /painel lateral|side panel|panel lateral/i),
      css('button[class*="open-conversation"]'),
    ],
  },
  composer: {
    purpose: "agent prompt box (composer)",
    stage: "project",
    pick: "last",
    strategies: [
      css("flow-creative-agent-prompt-box"),
      css("flow-base-prompt-box"),
      xpath(
        '//*[@contenteditable="true"]/ancestor::*[.//button[@type="submit"]][1]',
        "closest container holding the prompt editor and a submit button",
      ),
    ],
  },
  agentModeSwitch: {
    purpose: "spark switch that turns the Flow Agent on in the compact prompt box",
    stage: "project",
    scope: "composer",
    optional: true,
    strategies: [
      css("flow-agent-mode-switch button"),
      role("button", /agente do flow|flow agent|agente de flow/i),
      icon("button", "spark"),
    ],
  },
  promptEditor: {
    purpose: "prompt editor",
    stage: "project",
    scope: "composer",
    strategies: [
      css('.ProseMirror[contenteditable="true"]'),
      css('[contenteditable="true"][role="textbox"]'),
      css('textarea[placeholder], [contenteditable="true"]'),
    ],
  },
  generateButton: {
    purpose: "Start generation (send) button",
    stage: "project",
    scope: "composer",
    pick: "last",
    strategies: [
      css("flow-generate-icon-button button"),
      css('button[type="submit"]'),
      role("button", /iniciar gera[cç][aã]o|start generation|^generate|^generar|^crear$/i),
      icon("button", "arrow_forward"),
    ],
  },
  addMenuTrigger: {
    purpose: "'+' button that opens the media picker for references",
    stage: "project",
    scope: "composer",
    strategies: [
      css("button.add-menu-trigger"),
      css("flow-add-menu button[aria-haspopup]"),
      role("button", /adicionar elementos|add (?:elements|items|media)|a[nñ]adir elementos/i),
      icon("button[aria-haspopup]", "add", "add_2"),
    ],
  },
  agentSettingsButton: {
    purpose: "Agent settings button in the agent panel header",
    stage: "project",
    scope: "agentPanel",
    strategies: [
      role("button", AGENT_SETTINGS_NAME),
      icon("button", "settings_2"),
      icon("button", "tune"),
      icon("button", "settings"),
    ],
  },

  // ── agent settings ──────────────────────────────────────────────────────
  settingsBack: {
    purpose: "Back arrow of the agent settings views",
    stage: "settings",
    scope: "agentPanel",
    strategies: [
      icon("button", "arrow_back"),
      role("button", BACK_NAME),
    ],
  },
  confirmNever: {
    purpose: "'Confirm before generating: Never' option",
    stage: "settings",
    scope: "agentPanel",
    strategies: [
      {
        how: "flow-toggles[aria-label~confirm] radio named Nunca/Never",
        find: (scope) => scope.locator('flow-toggles[aria-label*="onfirm" i] [role="radio"]').filter({ hasText: NEVER_NAME }),
      },
      role("radio", NEVER_NAME),
      {
        how: "last radio of the first radiogroup whose options carry an info icon",
        find: (scope) => withIcon(scope, '[role="radiogroup"]', "info").first().locator('[role="radio"]').last(),
      },
      css(
        '[role="radio"][value="AUTO_APPROVE"], [aria-labelledby*="confirm-policy"] mat-radio-button:has(input[type="radio"][value="2"])',
        "legacy AUTO_APPROVE radio",
      ),
    ],
  },
  videoDefaultsRow: {
    purpose: "'Video defaults' row in the agent settings",
    stage: "settings",
    scope: "agentPanel",
    strategies: [
      css("button.video-defaults-row"),
      icon("button", "videocam"),
      role("button", /padr[oõ]es de v[ií]deo|video defaults|valores predeterminados de v[ií]deo/i),
    ],
  },
  imageDefaultsRow: {
    purpose: "'Image defaults' row in the agent settings",
    stage: "settings",
    scope: "agentPanel",
    strategies: [
      css("button.image-defaults-row"),
      icon("button", "image"),
      role("button", /padr[oõ]es de imagem|image defaults|valores predeterminados de imagen/i),
    ],
  },

  // ── generation defaults (model / aspect ratio / outputs) ────────────────
  modelOptions: {
    purpose: "model options of the generation defaults view",
    stage: "defaults",
    scope: "agentPanel",
    strategies: [
      css("flow-radio-group.model-radio-group label.radio-option"),
      css('[role="radiogroup"] label:has(input[type="radio"])'),
      text('[role="radiogroup"] [role="radio"], [role="radiogroup"] label', MODEL_FAMILY),
    ],
  },
  aspectRatioOptions: {
    purpose: "aspect-ratio options of the generation defaults view",
    stage: "defaults",
    scope: "agentPanel",
    strategies: [
      css('flow-toggles.aspect-ratio-toggles [role="radio"]'),
      // hasText is matched against textContent, where the icon ligature is glued to the label: no \b anchors.
      text('[role="radio"], [role="tab"]', /\d{1,2}:\d{1,2}/),
    ],
  },
  outputCountOptions: {
    purpose: "number-of-outputs options of the generation defaults view",
    stage: "defaults",
    scope: "agentPanel",
    strategies: [
      text('[role="radio"], [role="tab"]', /^\s*x\s*[1-9]\s*$/i),
      text('[role="radio"], [role="tab"]', /^\s*[1-9]\s*x?\s*$/i),
    ],
  },

  // ── media picker (references) ───────────────────────────────────────────
  mediaPicker: {
    purpose: "media picker popover opened by the '+' button",
    stage: "picker",
    pick: "last",
    strategies: [
      {
        how: ".cdk-overlay-pane containing flow-add-menu-popover-content",
        find: (scope) => scope.locator(".cdk-overlay-pane").filter({ has: pageOf(scope).locator("flow-add-menu-popover-content") }),
      },
      {
        how: ".cdk-overlay-pane containing role=option items",
        find: (scope) => scope.locator(".cdk-overlay-pane").filter({ has: pageOf(scope).locator('[role="option"]') }),
      },
      {
        how: ".cdk-overlay-pane containing an upload icon button",
        find: (scope) => scope.locator(".cdk-overlay-pane").filter({ has: withIcon(pageOf(scope), "button", "upload", "upload_file", "file_upload") }),
      },
    ],
  },
  uploadButton: {
    purpose: "Upload media button of the media picker",
    stage: "picker",
    scope: "mediaPicker",
    strategies: [
      icon('button, [role="menuitem"]', "upload", "upload_file", "file_upload"),
      css('button[class*="upload"]'),
      role("button", /upload|enviar m[ií]dia|subir/i),
    ],
  },
  includeInPrompt: {
    purpose: "'Include in prompt' button of the media picker",
    stage: "picker",
    scope: "mediaPicker",
    optional: true,
    strategies: [
      css("button.detail-add-to-prompt-btn"),
      role("button", /incluir no comando|add to prompt|include in prompt|incluir en/i),
      css('flow-add-menu-detail-pane button, [class*="detail-pane"] button'),
    ],
  },

  // ── generated video: card, editor, download ─────────────────────────────
  videoCards: {
    purpose: "generated video cards in the agent chat",
    stage: "editor",
    optional: true,
    strategies: [
      css("flow-a2ui-video-option img.video-thumbnail"),
      css('[class*="video-option"] img, [class*="video-container"] img'),
      css("flow-agent-panel video"),
    ],
  },
  galleryVideoTile: {
    purpose: "video tile in the project gallery (the doctor uses it to reach the editor when the chat has no card)",
    stage: "editor",
    optional: true,
    strategies: [
      css("flow-video-tile"),
      xpath('//*[contains(local-name(), "video-tile")]', "custom element named *video-tile*"),
      {
        how: "gallery tile containing a play_circle icon",
        find: (scope) => withIcon(scope, '[class*="tile"]', "play_circle"),
      },
    ],
  },
  videoCardOpen: {
    purpose: "clickable area of a video card that opens it in the editor (resolved from the thumbnail)",
    stage: "editor",
    optional: true,
    strategies: [
      xpath("ancestor::*[contains(@class, 'video-container')][1]", "closest ancestor with class video-container"),
      xpath('ancestor::*[@role="button"][1]', "closest ancestor with role=button"),
      xpath('ancestor::*[contains(local-name(), "video-option")][1]', "closest *video-option* custom element"),
    ],
  },
  editorDownloadButton: {
    purpose: "Download media button in the editor header",
    stage: "editor",
    optional: true,
    strategies: [
      icon("flow-editor-header button", "download"),
      role("button", /baixar m[ií]dia|download media|^download|descargar/i),
      icon("button", "download"),
    ],
  },
  downloadOriginalItem: {
    purpose: "'720p original size' item of the download menu",
    stage: "editor",
    optional: true,
    strategies: [
      text('.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button', /original/i),
      text('.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button', /720p/i),
    ],
  },
  editorBack: {
    purpose: "Back arrow of the editor header",
    stage: "editor",
    optional: true,
    strategies: [
      icon("flow-editor-header button", "arrow_back"),
      role("button", /voltar|back|p[aá]gina anterior|previous page/i),
    ],
  },
} as const satisfies Record<string, SelectorSpec>;

export type SelectorKey = keyof typeof SELECTORS;
export const SELECTOR_KEYS = Object.keys(SELECTORS) as SelectorKey[];

export function selectorSpec(key: SelectorKey): SelectorSpec {
  return SELECTORS[key];
}

export interface StrategyAttempt {
  how: string;
  matched: number;
  visible: number;
  error?: string;
}

export interface Resolution {
  key: SelectorKey;
  locator: Locator;
  /** All matches of the winning strategy (for list-like entries). */
  all: Locator;
  strategyIndex: number;
  how: string;
  attempts: StrategyAttempt[];
}

export interface ResolutionFailure {
  key: SelectorKey;
  purpose: string;
  attempts: StrategyAttempt[];
  /** Set when the entry's scope container itself could not be found. */
  missingScope?: SelectorKey;
}

export interface ResolveOptions {
  timeoutMs?: number;
  /** Run the strategies inside this element instead of the entry's registered scope. */
  within?: Scope;
  /** Accept attached-but-invisible matches (default: visible only). */
  allowHidden?: boolean;
}

export interface FallbackEvent {
  key: SelectorKey;
  how: string;
  strategyIndex: number;
  at: string;
}

const fallbackEvents: FallbackEvent[] = [];

/** Selectors that only resolved through a non-primary strategy: an early warning that Flow changed. */
export function drainFallbackEvents(): FallbackEvent[] {
  return fallbackEvents.splice(0);
}

export function peekFallbackEvents(): FallbackEvent[] {
  return [...fallbackEvents];
}

async function pickVisible(locator: Locator, pick: "first" | "last", allowHidden: boolean): Promise<{ chosen: Locator | null; matched: number; visible: number }> {
  const matched = await locator.count();
  const limit = Math.min(matched, 40);
  let visible = 0;
  let chosen: Locator | null = null;
  for (let step = 0; step < limit; step += 1) {
    const index = pick === "last" ? matched - 1 - step : step;
    const candidate = locator.nth(index);
    if (allowHidden || await candidate.isVisible().catch(() => false)) {
      visible += 1;
      chosen ??= candidate;
      if (allowHidden) break;
    }
  }
  return { chosen, matched, visible };
}

async function attemptOnce(page: Page, key: SelectorKey, options: ResolveOptions): Promise<Resolution | ResolutionFailure> {
  const spec = selectorSpec(key);
  let scope: Scope = options.within ?? page;
  if (!options.within && spec.scope) {
    const scopeKey = spec.scope as SelectorKey;
    const container = await attemptOnce(page, scopeKey, {});
    if (!("locator" in container)) {
      return { key, purpose: spec.purpose, attempts: container.attempts, missingScope: container.missingScope ?? scopeKey };
    }
    scope = container.locator;
  }
  const attempts: StrategyAttempt[] = [];
  for (let index = 0; index < spec.strategies.length; index += 1) {
    const strategy = spec.strategies[index]!;
    try {
      const all = strategy.find(scope);
      const { chosen, matched, visible } = await pickVisible(all, spec.pick ?? "first", options.allowHidden ?? false);
      attempts.push({ how: strategy.how, matched, visible });
      if (chosen) return { key, locator: chosen, all, strategyIndex: index, how: strategy.how, attempts };
    } catch (error) {
      attempts.push({ how: strategy.how, matched: 0, visible: 0, error: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
    }
  }
  return { key, purpose: spec.purpose, attempts };
}

/** Tries every strategy of `key` in order (polling until `timeoutMs`); never throws. */
export async function tryResolve(page: Page, key: SelectorKey, options: ResolveOptions = {}): Promise<Resolution | ResolutionFailure> {
  const deadline = Date.now() + (options.timeoutMs ?? 0);
  for (;;) {
    let result = await attemptOnce(page, key, options);
    if ("locator" in result && result.strategyIndex > 0) {
      // Mid-transition a primary match can be momentarily invisible; confirm before calling it a fallback.
      await page.waitForTimeout(200);
      const confirmed = await attemptOnce(page, key, options);
      if ("locator" in confirmed) result = confirmed;
    }
    if ("locator" in result) {
      if (result.strategyIndex > 0 && !fallbackEvents.some((event) => event.key === key && event.strategyIndex === result.strategyIndex)) {
        fallbackEvents.push({ key, how: result.how, strategyIndex: result.strategyIndex, at: new Date().toISOString() });
        console.error(`[flow-mcp] selector '${key}' matched only through fallback #${result.strategyIndex + 1} (${result.how}); Flow's UI probably changed. Run flow_doctor.`);
      }
      return result;
    }
    if (Date.now() >= deadline) return result;
    await page.waitForTimeout(250);
  }
}

export async function find(page: Page, key: SelectorKey, options: ResolveOptions = {}): Promise<Locator | null> {
  const result = await tryResolve(page, key, options);
  return "locator" in result ? result.locator : null;
}

export function describeFailure(failure: ResolutionFailure): string {
  const tried = failure.attempts
    .map((attempt, index) => `${index + 1}) ${attempt.how} → ${attempt.error ? `error: ${attempt.error}` : `${attempt.matched} matched, ${attempt.visible} visible`}`)
    .join("; ");
  const scope = failure.missingScope
    ? ` Its container '${failure.missingScope}' (${selectorSpec(failure.missingScope).purpose}) was not found, so the strategies below are the container's.`
    : "";
  return `Flow UI element not found: ${failure.purpose} [selector '${failure.key}'].${scope} Tried ${failure.attempts.length} strategies: ${tried}.`;
}
