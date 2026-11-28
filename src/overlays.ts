// Generic handling of whatever Flow throws on top of the workspace: "what's new" dialogs, onboarding
// carousels, the account panel, menus. Unknown modals are dismissed through a strict allow-list of
// dismissal labels; anything that looks like consent, payment or sign-out is never clicked.
import type { Locator, Page } from "playwright";
import { FlowError } from "./errors.js";
import { ICON } from "./selectors.js";

export interface DialogButton {
  text: string;
  ariaLabel: string;
  icon: string;
  disabled: boolean;
}

export type DismissAction =
  | { kind: "click"; index: number; reason: "close" | "acknowledge" | "advance" }
  | { kind: "escape" }
  | { kind: "user_action_required"; reason: string };

const CLOSE_LABEL = /^(?:fechar|close|dismiss|dispensar|cerrar|descartar)\b/i;
const CLOSE_ICON = /^(?:close|close_small|cancel)$/;
const ACKNOWLEDGE_LABEL = /^(?:entendi|got it|ok(?:ay)?|começar|comecar|get started|start(?:ed)?|concluir|conclu[ií]do|done|pular|skip|agora n[aã]o|not now|maybe later|mais tarde|talvez depois|n[aã]o,? obrigad[oa]|no,? thanks|entendido|listo)[.!]?$/i;
const ADVANCE_ICON = /^(?:arrow_forward|arrow_forward_ios|chevron_right|navigate_next|east)$/;
// Never click these, whatever else is in the dialog.
const FORBIDDEN_LABEL = /concordo|agree|accept|aceit|upgrade|assinar|subscribe|comprar|buy|pagar|pay\b|purchase|sair|sign out|log ?out|excluir|delete|remover|remove|mudar de conta|switch account|permitir|allow|confirm|enviar|submit|gerar|generate|criar|create/i;
// Dialogs that need the account owner, not a robot.
const CONSENT_TEXT = /termos de (?:servi[cç]o|uso)|terms of (?:service|use)|pol[ií]tica de privacidade|privacy policy|direitos de uso|usage rights|verifique sua identidade|verify (?:it'?s you|your identity)|captcha|n[aã]o sou um rob[oô]|not a robot/i;

/** Pure decision: which button (if any) safely dismisses a modal with this text and these buttons. */
export function chooseDismissAction(dialogText: string, buttons: DialogButton[]): DismissAction {
  const label = (button: DialogButton): string => (button.ariaLabel || button.text).trim();
  const allowed = buttons.map((button, index) => ({ button, index })).filter(({ button }) =>
    !button.disabled && !FORBIDDEN_LABEL.test(`${button.ariaLabel} ${button.text}`));
  const close = allowed.find(({ button }) => CLOSE_LABEL.test(label(button)) || (CLOSE_ICON.test(button.icon) && !button.text.trim()));
  if (close) return { kind: "click", index: close.index, reason: "close" };
  if (CONSENT_TEXT.test(dialogText)) {
    return { kind: "user_action_required", reason: dialogText.replace(/\s+/g, " ").trim().slice(0, 240) };
  }
  const acknowledge = allowed.find(({ button }) => ACKNOWLEDGE_LABEL.test(label(button)));
  if (acknowledge) return { kind: "click", index: acknowledge.index, reason: "acknowledge" };
  const advance = allowed.find(({ button }) => ADVANCE_ICON.test(button.icon) && !button.text.trim());
  if (advance) return { kind: "click", index: advance.index, reason: "advance" };
  return { kind: "escape" };
}

function blockingDialogs(page: Page): Locator {
  // The media picker and menus are functional overlays, not blockers: they are handled by closeOverlays.
  return page.locator('[role="dialog"], [role="alertdialog"], mat-dialog-container')
    .filter({ hasNot: page.locator('flow-add-menu-popover-content, [role="option"]') });
}

async function firstVisibleDialog(page: Page): Promise<Locator | null> {
  const dialogs = blockingDialogs(page);
  const count = Math.min(await dialogs.count().catch(() => 0), 10);
  for (let index = count - 1; index >= 0; index -= 1) {
    const dialog = dialogs.nth(index);
    if (await dialog.isVisible().catch(() => false)) return dialog;
  }
  return null;
}

async function describeButtons(dialog: Locator): Promise<DialogButton[]> {
  return dialog.locator('button, [role="button"]').evaluateAll((nodes, iconSelector) => nodes.map((node) => {
    const element = node as HTMLElement;
    const icons = [...element.querySelectorAll(iconSelector)];
    const icon = icons.map((item) => item.textContent?.trim() ?? "").join(",");
    let text = element.innerText ?? "";
    for (const item of icons) text = text.replace(item.textContent ?? "", "");
    const box = element.getBoundingClientRect();
    return {
      text: text.replace(/\s+/g, " ").trim(),
      ariaLabel: element.getAttribute("aria-label") ?? "",
      icon,
      disabled: (element as HTMLButtonElement).disabled === true || element.getAttribute("aria-disabled") === "true" || box.width === 0 || box.height === 0,
    };
  }), ICON);
}

/**
 * Dismisses modal dialogs that cover the workspace (release notes, onboarding, account panel).
 * Returns the labels it clicked. Throws user_action_required for consent/verification dialogs.
 */
export async function dismissBlockingDialogs(page: Page): Promise<string[]> {
  const clicked: string[] = [];
  for (let round = 0; round < 12; round += 1) {
    const dialog = await firstVisibleDialog(page);
    if (!dialog) return clicked;
    const dialogText = await dialog.innerText().catch(() => "");
    const buttons = await describeButtons(dialog).catch(() => []);
    const action = chooseDismissAction(dialogText, buttons);
    if (action.kind === "user_action_required") {
      throw new FlowError(
        "user_action_required",
        `Flow is showing a dialog that only the account owner may answer: "${action.reason}"`,
        ["Open Flow in the account's own browser, answer the dialog, then retry. The MCP never accepts terms or solves verification prompts."],
      );
    }
    if (action.kind === "click") {
      const button = buttons[action.index]!;
      clicked.push(`${action.reason}:${button.ariaLabel || button.text || button.icon}`);
      await dialog.locator('button, [role="button"]').nth(action.index).click({ timeout: 5_000 }).catch(() => undefined);
    } else {
      clicked.push("escape");
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    await page.waitForTimeout(500);
  }
  return clicked;
}

// Closes Flow's open CDK overlays (menus, popovers) without side effects:
// - never a real mouse click on the backdrop: CDK closes on pointerdown and the click lands on whatever is
//   underneath (it opened /tools and could hit "Start generation");
// - never Escape when nothing is open: Escape closes the agent panel that holds the prompt box.
// Menus close on a synthetic backdrop click; the media picker dialog ignores it and closes on Escape.
export async function closeOverlays(page: Page): Promise<void> {
  await dismissBlockingDialogs(page);
  const showing = page.locator(".cdk-overlay-backdrop-showing");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const before = await showing.count().catch(() => 0);
    if (!before) return;
    await showing.last().dispatchEvent("click").catch(() => undefined);
    for (let wait = 0; wait < 6 && (await showing.count().catch(() => 0)) >= before; wait += 1) {
      await page.waitForTimeout(250);
    }
    if ((await showing.count().catch(() => 0)) >= before) {
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.waitForTimeout(300);
    }
  }
}
