import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { findBrowserExecutable } from "../src/browser-manager.js";
import { normalizeCapabilityId, parseAspectRatio, parseCredits, parseModelOptionText, parseOutputCount } from "../src/capabilities.js";
import { setDiagnosticsDirectory } from "../src/diagnostics.js";
import { UiChangedError } from "../src/errors.js";
import { dismissBlockingDialogs } from "../src/overlays.js";
import {
  SELECTORS,
  SELECTOR_KEYS,
  describeFailure,
  drainFallbackEvents,
  selectorSpec,
  tryResolve,
  type SelectorKey,
} from "../src/selectors.js";
import { isOn, need, readOptions } from "../src/ui.js";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const fixture = (name: string): Promise<string> => readFile(path.join(fixtures, name), "utf8");

const executablePath = (() => {
  try {
    return findBrowserExecutable();
  } catch {
    return undefined;
  }
})();
const skip = executablePath ? false : "no Chromium/Chrome executable found on this machine";

let browser: Browser | undefined;
let page: Page;
let diagnostics: string;

before(async () => {
  diagnostics = await mkdtemp(path.join(os.tmpdir(), "flow-mcp-diag-"));
  setDiagnosticsDirectory(diagnostics);
  if (!executablePath) return;
  browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-extensions"] });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
});

after(async () => {
  await browser?.close();
  await rm(diagnostics, { recursive: true, force: true });
});

async function load(name: string, transform: (html: string) => string = (html) => html): Promise<void> {
  await page.setContent(transform(await fixture(name)));
  drainFallbackEvents();
}

async function strategyIndex(key: SelectorKey): Promise<number | null> {
  const result = await tryResolve(page, key);
  return "locator" in result ? result.strategyIndex : null;
}

test("registry is well formed: scopes exist and every entry has a fallback", () => {
  for (const key of SELECTOR_KEYS) {
    const spec = selectorSpec(key);
    assert.ok(spec.strategies.length >= 2, `${key} needs at least two strategies`);
    assert.equal(new Set(spec.strategies.map((strategy) => strategy.how)).size, spec.strategies.length, `${key} has duplicated strategies`);
    if (spec.scope) assert.ok(spec.scope in SELECTORS, `${key} is scoped to unknown '${spec.scope}'`);
  }
});

const PRIMARY_BY_FIXTURE: Record<string, SelectorKey[]> = {
  "home.html": ["projectLinks", "newProjectButton", "accountChip"],
  "account-panel.html": ["accountChip", "creditsCount", "accountPanelClose"],
  "agent-panel-chat.html": ["agentPanel", "composer", "promptEditor", "generateButton", "addMenuTrigger", "agentSettingsButton"],
  "agent-panel-settings.html": ["agentPanel", "settingsBack", "confirmNever", "videoDefaultsRow", "imageDefaultsRow"],
  "agent-panel-video-defaults.html": ["settingsBack", "modelOptions", "aspectRatioOptions", "outputCountOptions"],
  "media-picker.html": ["mediaPicker", "uploadButton", "includeInPrompt"],
  "compact-composer.html": ["composer", "agentModeSwitch", "agentPanelOpener", "promptEditor", "generateButton", "addMenuTrigger"],
  "chat-video-card.html": ["agentPanel", "videoCards"],
  "editor-download.html": ["editorDownloadButton", "downloadOriginalItem", "editorBack"],
};

for (const [name, keys] of Object.entries(PRIMARY_BY_FIXTURE)) {
  test(`current Flow screen '${name}' resolves through the primary strategies`, { skip }, async () => {
    await load(name);
    for (const key of keys) assert.equal(await strategyIndex(key), 0, `${key} in ${name}`);
    assert.deepEqual(drainFallbackEvents(), []);
  });
}

test("settings and collapsed views hide what is not there", { skip }, async () => {
  await load("agent-panel-settings.html");
  assert.equal(await strategyIndex("promptEditor"), null, "the prompt box is hidden while settings are open");
  assert.equal(await strategyIndex("modelOptions"), null);
  await load("compact-composer.html");
  assert.equal(await strategyIndex("agentPanel"), null, "collapsed layout has no side panel");
  const spark = await tryResolve(page, "agentModeSwitch");
  assert.ok("locator" in spark && await isOn(spark.locator), "spark switch reports the agent as on");
});

test("agent settings button is scoped to the agent panel, not the first settings_2 on the page", { skip }, async () => {
  // The 2026-11-19 regression: a new top-bar gear with the same icon appears earlier in the DOM.
  const topBar = '<header><button aria-label="Ver configurações" id="top-bar-gear"><mat-icon role="img" class="mat-icon google-symbols" aria-hidden="true">settings_2</mat-icon></button></header>';
  await load("agent-panel-chat.html", (html) => html.replace("<body>", `<body>${topBar}`).replace(' aria-label="Configurações do agente"', ' aria-label="Agent settings" data-probe="panel-gear"'));
  const result = await tryResolve(page, "agentSettingsButton");
  assert.ok("locator" in result);
  assert.equal(await result.locator.getAttribute("data-probe"), "panel-gear");
  // Even with the label gone, the icon fallback must still stay inside the panel.
  await load("agent-panel-chat.html", (html) => html.replace("<body>", `<body>${topBar}`).replace(' aria-label="Configurações do agente"', ' data-probe="panel-gear"'));
  const byIcon = await tryResolve(page, "agentSettingsButton");
  assert.ok("locator" in byIcon);
  assert.equal(byIcon.strategyIndex, 1);
  assert.equal(await byIcon.locator.getAttribute("data-probe"), "panel-gear");
  assert.deepEqual(drainFallbackEvents().map((event) => event.key), ["agentSettingsButton"]);
});

test("fallback strategies survive renamed tags, classes and labels", { skip }, async () => {
  await load("agent-panel-chat.html", (html) => html.replaceAll("flow-agent-panel", "flow-agent-side-panel"));
  assert.equal(await strategyIndex("agentPanel"), 1);
  await load("agent-panel-chat.html", (html) => html.replaceAll("flow-agent-panel", "flow-sidekick"));
  assert.equal(await strategyIndex("agentPanel"), 2);
  assert.equal(await strategyIndex("agentSettingsButton"), 0, "children still resolve inside the structurally-found panel");

  await load("agent-panel-chat.html", (html) => html.replaceAll("flow-generate-icon-button", "flow-send").replaceAll("flow-creative-agent-prompt-box", "flow-composer"));
  assert.equal(await strategyIndex("composer"), 1);
  assert.equal(await strategyIndex("generateButton"), 1);
  await load("agent-panel-chat.html", (html) => html.replaceAll("add-menu-trigger", "plus-trigger").replaceAll("flow-add-menu", "flow-plus"));
  assert.equal(await strategyIndex("addMenuTrigger"), 2);

  await load("agent-panel-settings.html", (html) => html.replace('<flow-toggles aria-label="Confirmar antes de gerar">', "<flow-toggles>"));
  assert.equal(await strategyIndex("confirmNever"), 1);
  await load("agent-panel-settings.html", (html) => html.replace('<flow-toggles aria-label="Confirmar antes de gerar">', "<flow-toggles>").replace(">Nunca<", ">Jamais<").replace(">Sempre<", ">Toujours<"));
  const structural = await tryResolve(page, "confirmNever");
  assert.ok("locator" in structural);
  assert.equal(structural.strategyIndex, 2);
  assert.match(await structural.locator.innerText(), /Jamais/);
  assert.equal(await isOn(structural.locator), true);

  await load("agent-panel-settings.html", (html) => html.replaceAll("video-defaults-row", "row-b").replaceAll("image-defaults-row", "row-a"));
  assert.equal(await strategyIndex("videoDefaultsRow"), 1);
  assert.equal(await strategyIndex("imageDefaultsRow"), 1);
  await load("agent-panel-video-defaults.html", (html) => html.replaceAll("model-radio-group", "mrg").replaceAll("radio-option", "ro").replaceAll("aspect-ratio-toggles", "art"));
  assert.equal(await strategyIndex("modelOptions"), 1);
  assert.equal(await strategyIndex("aspectRatioOptions"), 1);
});

test("generation defaults are read from the current screen", { skip }, async () => {
  await load("agent-panel-video-defaults.html");
  const models = (await readOptions((await tryResolve(page, "modelOptions") as { all: import("playwright").Locator }).all)).map((raw) => ({
    ...parseModelOptionText(raw.text, raw.label),
    selected: raw.selected,
  }));
  assert.deepEqual(models.map((model) => normalizeCapabilityId(model.label)), ["omni-1-2-flash", "omni-1-1-flash", "veo-3-1-lite", "veo-3-1-fast", "veo-3-1-quality"]);
  assert.deepEqual(models.filter((model) => model.selected).map((model) => model.label), ["Veo 3.1 - Fast"]);
  assert.match(models[1]!.note ?? "", /Disponível até/);
  const ratios = await readOptions((await tryResolve(page, "aspectRatioOptions") as { all: import("playwright").Locator }).all);
  assert.deepEqual(ratios.map((raw) => [parseAspectRatio(raw.label || raw.text), raw.selected]), [["16:9", true], ["9:16", false]]);
  const outputs = await readOptions((await tryResolve(page, "outputCountOptions") as { all: import("playwright").Locator }).all);
  assert.deepEqual(outputs.map((raw) => [parseOutputCount(raw.label || raw.text), raw.selected]), [[1, true], [2, false], [3, false], [4, false]]);
});

test("credit balance is read from the account panel", { skip }, async () => {
  await load("account-panel.html");
  const count = await tryResolve(page, "creditsCount");
  assert.ok("locator" in count);
  assert.equal(parseCredits(await count.locator.innerText()), 1050);
});

test("a video card resolves its clickable area from the thumbnail", { skip }, async () => {
  await load("chat-video-card.html");
  const cards = await tryResolve(page, "videoCards");
  assert.ok("locator" in cards);
  const open = await tryResolve(page, "videoCardOpen", { within: cards.locator });
  assert.ok("locator" in open);
  assert.equal(open.strategyIndex, 0);
  assert.equal(await open.locator.getAttribute("role"), "button");
});

test("a missing element fails with what was tried and writes a diagnostic bundle", { skip }, async () => {
  await load("agent-panel-chat.html", (html) => html
    .replace(/<button[^>]*aria-label="Configurações do agente"[\s\S]*?<\/button>/, "")
    .replace("<body>", '<body><p id="leak">contact someone@example.com</p>'));
  const failure = await tryResolve(page, "agentSettingsButton");
  assert.ok(!("locator" in failure));
  assert.equal(failure.attempts.length, selectorSpec("agentSettingsButton").strategies.length);
  assert.match(describeFailure(failure), /Agent settings button.*\[selector 'agentSettingsButton'\].*Tried 4 strategies.*settings_2.*0 matched/s);

  await assert.rejects(need(page, "agentSettingsButton", { timeoutMs: 0, note: "unit test" }), (error: unknown) => {
    assert.ok(error instanceof UiChangedError);
    assert.equal(error.code, "ui_changed");
    assert.equal(error.selectorKey, "agentSettingsButton");
    assert.match(error.message, /Context: unit test\. Diagnostic bundle: /);
    assert.ok(error.suggestions.some((suggestion) => /flow_doctor/.test(suggestion)));
    assert.ok(error.diagnosticBundle && existsSync(error.diagnosticBundle));
    return true;
  });
  const [bundle] = (await readdir(diagnostics)).filter((name) => name.startsWith("ui-changed-agentSettingsButton-"));
  assert.ok(bundle);
  const files = await readdir(path.join(diagnostics, bundle));
  assert.deepEqual(files.sort(), ["interactive.txt", "page.html", "report.json", "screenshot.png"]);
  const report = JSON.parse(await readFile(path.join(diagnostics, bundle, "report.json"), "utf8")) as { selector: string; strategiesTried: unknown[]; mcpVersion: string; note: string };
  assert.equal(report.selector, "agentSettingsButton");
  assert.equal(report.strategiesTried.length, 4);
  assert.equal(report.note, "unit test");
  assert.match(report.mcpVersion, /^\d+\.\d+\.\d+$/);
  const html = await readFile(path.join(diagnostics, bundle, "page.html"), "utf8");
  assert.doesNotMatch(html, /someone@example\.com/);
  assert.match(html, /&lt;email&gt;|<email>/);
  assert.match(await readFile(path.join(diagnostics, bundle, "interactive.txt"), "utf8"), /aria-label=Iniciar geração/);
});

test("a missing container is reported as the cause", { skip }, async () => {
  await load("home.html");
  const failure = await tryResolve(page, "promptEditor");
  assert.ok(!("locator" in failure));
  assert.equal(failure.missingScope, "composer");
  assert.match(describeFailure(failure), /container 'composer'/);
});

test("unknown release-notes dialogs are dismissed without touching the workspace", { skip }, async () => {
  await load("whats-new-dialog.html");
  assert.equal(await page.locator('[role="dialog"]').count(), 1);
  const clicked = await dismissBlockingDialogs(page);
  assert.deepEqual(clicked, ["advance:arrow_forward", "acknowledge:Começar"]);
  assert.equal(await page.locator('[role="dialog"]').count(), 0);
  assert.equal(await strategyIndex("agentPanel"), 0);
  assert.deepEqual(await dismissBlockingDialogs(page), [], "nothing open: no Escape is sent");
});
