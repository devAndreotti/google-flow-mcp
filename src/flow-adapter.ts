import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { APIResponse, Download, Locator, Page } from "playwright";
import { preferredPersistentApprovalIndex } from "./approval.js";
import { BrowserManager } from "./browser-manager.js";
import {
  durationHintsForModel,
  matchModelOption,
  normalizeCapabilityId,
  parseAspectRatio,
  parseCredits,
  parseModelOptionText,
  parseOutputCount,
  type CapabilityOption,
} from "./capabilities.js";
import { CookieBridge } from "./cookie-bridge.js";
import { setDiagnosticsDirectory, writeDiagnosticBundle } from "./diagnostics.js";
import { FlowError, UiChangedError } from "./errors.js";
import { mediaExtension, probeMedia } from "./media.js";
import {
  flattenMediaKeys,
  identitiesFor,
  resolveMediaIdentities,
  selectNewMedia,
  type MediaSnapshot,
} from "./media-selection.js";
import { canonicalFlowProjectUrl } from "./navigation.js";
import { closeOverlays, dismissBlockingDialogs } from "./overlays.js";
import { safeFileStem } from "./paths.js";
import {
  ICON,
  IMAGE_MEDIA_CSS,
  SELECTOR_KEYS,
  VIDEO_MEDIA_CSS,
  drainFallbackEvents,
  find,
  selectorSpec,
  tryResolve,
  type DoctorStage,
  type SelectorKey,
} from "./selectors.js";
import { FlowStore } from "./store.js";
import { isOn, need, needResolution, readOptions } from "./ui.js";
import {
  chooseUpscaleOption,
  extractUpscaleOptions,
  normalizeUpscaleId,
  type AssetMenuEntry,
} from "./upscale.js";
import {
  FLOW_URL,
  type DoctorCheck,
  type DoctorReport,
  type FlowJob,
  type GenerationRequest,
  type MediaType,
  type UiCapabilities,
  type UpscaleFactor,
} from "./types.js";
import { VERSION } from "./version.js";

export { NEW_PROJECT_NAME } from "./selectors.js";

const LOGIN_TEXT = /sign in|choose an account|use your google account|fazer login|escolha uma conta|use sua conta do google/i;
const FAILURE_TEXT = /generation failed|couldn't generate|unable to generate|not enough (?:ai )?credits|blocked by policy|try again|no se (?:ha podido|pudo) generar|error al generar|puntos insuficientes|int[eé]ntalo de nuevo|falha na gera[cç][aã]o|n[aã]o foi poss[ií]vel gerar|cr[eé]ditos insuficientes|tente novamente|n[aã]o [eé] poss[ií]vel gerar|tente usar outro comando|tente de novo|algo deu errado|something went wrong|can(?:'|no)t generate/i;

/** What the generation-defaults view of one media type currently offers and has selected. */
interface GenerationDefaults {
  models: CapabilityOption[];
  ratios: Array<{ value: string; selected: boolean }>;
  outputs: Array<{ value: number; selected: boolean }>;
}

interface EffectiveSettings {
  model?: CapabilityOption;
  aspectRatio?: string;
  outputs?: number;
}

interface PageAccessState {
  signedIn: boolean;
  workspaceAvailable: boolean;
  pageKind: "workspace" | "signed_out" | "landing_or_unavailable";
}

export function classifyPageAccess(signedIn: boolean, workspaceAvailable: boolean): PageAccessState {
  if (workspaceAvailable) return { signedIn: true, workspaceAvailable: true, pageKind: "workspace" };
  return {
    signedIn,
    workspaceAvailable: false,
    pageKind: signedIn ? "landing_or_unavailable" : "signed_out",
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function firstVisible(locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < Math.min(count, 20); index += 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
  }
  return null;
}

// The agent acknowledges a queued generation in chat before any media card appears.
const STARTED_TEXT = /started generating|currently waiting in the queue|is (?:now )?generating|being generated|comecei a gerar|iniciei a gera|estou gerando|est[aá] sendo gerad|na fila/i;

// The agent panel keeps the whole chat history: only text shown after this job's prompt counts.
function textAfterPrompt(body: string, prompt?: string): string {
  const lines = (prompt ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!first || !last) return body.slice(-8_000);
  const start = body.lastIndexOf(first.slice(0, 80));
  if (start < 0) return body.slice(-8_000);
  const lastLine = last.slice(-60);
  const end = body.indexOf(lastLine, start);
  return body.slice(end >= 0 ? end + lastLine.length : start);
}

/** True when the agent's reply (text after the prompt) is a question waiting for the user. */
export function agentAskedQuestion(reply: string): boolean {
  const text = reply.replace(/Mostrar racioc[ií]nio|Show (?:thinking|reasoning)|arrow_forward_ios|thumb_up|thumb_down|content_copy|flag/gi, " ").trim();
  return text.length > 20 && /\?/.test(text) && !STARTED_TEXT.test(text);
}

export function startedAfterPrompt(body: string, prompt?: string): boolean {
  return STARTED_TEXT.test(textAfterPrompt(body, prompt));
}

// Returns Flow's own message (e.g. a policy refusal) so the caller can surface it.
export function failureAfterPrompt(body: string, prompt?: string): string | null {
  const tail = textAfterPrompt(body, prompt);
  const match = FAILURE_TEXT.exec(tail);
  if (!match) return null;
  const from = tail.lastIndexOf("\n", match.index) + 1;
  const to = tail.indexOf("\n", match.index);
  return tail.slice(from, to < 0 ? undefined : to).trim();
}

async function lastVisible(locator: Locator): Promise<Locator | null> {
  const count = await locator.count().catch(() => 0);
  for (let index = count - 1; index >= 0; index -= 1) {
    const candidate = locator.nth(index);
    if (await candidate.isVisible().catch(() => false)) return candidate;
  }
  return null;
}

async function visibleCount(locator: Locator): Promise<number> {
  let visible = 0;
  const count = await locator.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    if (await locator.nth(index).isVisible().catch(() => false)) visible += 1;
  }
  return visible;
}

export class FlowAdapter {
  constructor(
    private readonly store: FlowStore,
    private readonly browsers: BrowserManager,
    private readonly cookieBridge: CookieBridge,
  ) {
    setDiagnosticsDirectory(store.diagnosticsDir);
  }

  async connectAccount(
    accountId?: string,
    label?: string,
    options: {
      browserMode?: "extension" | "attach_cdp";
      cdpUrl?: string;
      chooseGoogleAccount?: boolean;
      waitForBridgeSeconds?: number;
      waitForAccountSelectionSeconds?: number;
    } = {},
  ): Promise<string> {
    const attached = options.browserMode === "attach_cdp";
    const bridgeWaitSeconds = options.waitForBridgeSeconds ?? 15;
    const selectionWaitSeconds = options.waitForAccountSelectionSeconds ?? 300;
    const transferred = attached ? undefined : await this.cookieBridge.waitForSession(bridgeWaitSeconds);
    const id = accountId ?? await this.store.availableAccountId(transferred?.profile || "flow-account");
    const accountAlreadyExisted = (await this.store.listAccounts()).accounts.some((item) => item.id === id);
    const account = await this.store.ensureAccount(id, label ?? transferred?.profile, {
      browserMode: attached ? "attach_cdp" : "extension",
      ...(options.cdpUrl ? { cdpUrl: options.cdpUrl } : {}),
    });
    if (!attached) await this.store.setHeadlessAfterLogin(account.id, false);
    try {
      return await this.browsers.runExclusive(account.id, async () => {
      await this.browsers.reset(account.id);
      const page = transferred
        ? await this.browsers.importCookies(account.id, transferred.cookies)
        : await this.browsers.pageFor(account.id);
      const startUrl = options.chooseGoogleAccount
        // Google rejects labs.google as a direct AccountChooser continuation
        // with HTTP 400. Use the supported Google Account destination, then
        // navigate to Flow after the user selects an existing account.
        ? `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent("https://myaccount.google.com/")}`
        : FLOW_URL;
      await page.goto(startUrl, { waitUntil: "domcontentloaded" });
      await this.store.touchAccount(account.id);
      const deadline = Date.now() + selectionWaitSeconds * 1_000;
      let chooserCompleted = !options.chooseGoogleAccount;
      let access = chooserCompleted
        ? await this.pageAccessState(page)
        : { signedIn: false, workspaceAvailable: false, pageKind: "signed_out" as const };
      let noWorkspaceSince: number | undefined;
      while (!access.workspaceAvailable && Date.now() < deadline) {
        await page.waitForTimeout(1_000);
        if (!chooserCompleted && /^https:\/\/myaccount\.google\.com(?:\/|$)/i.test(page.url())) {
          chooserCompleted = true;
          await page.goto(FLOW_URL, { waitUntil: "domcontentloaded" });
        }
        access = await this.pageAccessState(page);
        if (chooserCompleted && access.signedIn && !access.workspaceAvailable) {
          noWorkspaceSince ??= Date.now();
          if (Date.now() - noWorkspaceSince >= 5_000) break;
        } else {
          noWorkspaceSince = undefined;
        }
      }
      if (!access.workspaceAvailable && access.signedIn) {
        const message = `Google account '${account.id}' is signed in, but Flow opened its public landing page instead of the generation workspace.`;
        await this.store.markAccountAccessUnavailable(account.id, message);
        if (!attached) await this.browsers.reset(account.id);
        throw new FlowError(
          "flow_access_unavailable",
          message,
          [
            "Restart with flow_begin_account_connection, wait for the user's extension click, then call flow_complete_account_connection for an account that has Flow access.",
            "Do not open, scroll, or automate the landing page with generic browser/computer-use tools.",
          ],
        );
      }
      if (!access.workspaceAvailable && selectionWaitSeconds > 0) {
        const message = `The existing Google session received from Chromium was not accepted by Flow within ${selectionWaitSeconds} seconds.`;
        await this.store.markAccountNeedsReconnect(account.id, message);
        if (!attached) await this.browsers.reset(account.id);
        throw new FlowError(
          "login_required",
          message,
          ["Restart with flow_begin_account_connection and follow its user-confirmed two-step workflow."],
        );
      }
      const currentUrl = page.url();
      if (access.workspaceAvailable) {
        await this.openProject(page);
        await this.ensureAgentAutoApprove(page);
        await this.store.markAccountConnected(account.id);
      }
      // Keep the signed-in browser running and reuse it: on this Windows setup a closed Chrome can linger as a
      // zombie that keeps the profile locked, so closing and relaunching headless breaks the next operation.
      if (access.workspaceAvailable && !attached) {
        await this.store.setHeadlessAfterLogin(account.id, false);
      }
      return [
        `${access.workspaceAvailable ? "Connected" : "Opened"} Google Flow account '${account.id}' (${account.label}).`,
        account.browserMode === "attach_cdp"
          ? `Attached to Chromium CDP: ${account.cdpUrl}`
          : `Connected through Flow Login Bridge (${transferred?.cookies.length ?? 0} Google session cookies transferred locally).`,
        `Current URL: ${currentUrl}`,
        access.workspaceAvailable
          ? attached
            ? "The session is signed in and ready. The attached browser remains open."
            : "The session is signed in and ready. The Flow window stays open (minimize it); automation reuses it."
          : "The account chooser contains the accounts already signed into the normal browser; no credentials need to be entered.",
      ].join("\n");
      });
    } catch (error) {
      if (!accountAlreadyExisted) await this.store.removeAccountRecord(account.id);
      throw error;
    }
  }

  async inspect(accountId?: string): Promise<UiCapabilities> {
    const account = await this.store.requireAccount(accountId);
    return this.browsers.runExclusive(account.id, async () => {
      const page = await this.readyPage(account.id, false);
      const access = await this.waitForAccessState(page, 8_000);
      if (access.workspaceAvailable) await this.store.markAccountConnected(account.id, false);
      else if (access.signedIn) {
        await this.store.markAccountAccessUnavailable(account.id, "Flow opened its public landing page instead of the generation workspace.");
      } else {
        await this.store.markAccountNeedsReconnect(account.id, "The saved Flow session is signed out.");
      }
      const body = await page.locator("body").innerText().catch(() => "");
      if (!access.workspaceAvailable) {
        const screenshot = this.store.diagnosticPath(`inspect-${account.id}`);
        await page.screenshot({ path: screenshot, fullPage: false, timeout: 20_000 }).catch(() => undefined);
        return {
          url: page.url(),
          signedIn: access.signedIn,
          workspaceAvailable: false,
          pageKind: access.pageKind,
          agentInstruction: access.signedIn
            ? "Stop. This Google account does not expose the Flow generation workspace. Restart the begin/complete account connection workflow for another account; never browse or scroll the public Flow page."
            : "Stop. Restart the begin/complete account connection workflow; never use generic browser automation to log in or operate Flow.",
          language: await page.locator("html").getAttribute("lang").then((value) => value || "unknown").catch(() => "unknown"),
          visibleModels: [],
          visibleAspectRatios: [],
          visibleDurations: [],
          availableUpscales: [],
          unavailableUpscales: [],
          upscaleOptions: [],
          pageTextExcerpt: body.slice(0, 2_000),
          screenshot,
        };
      }
      drainFallbackEvents();
      await this.openProject(page);
      const creditBalance = await this.readCredits(page);
      // A broken settings selector must surface as ui_changed (with a diagnostic bundle), never as empty lists.
      await this.openAgentSettings(page);
      const image = await this.readDefaults(page, "image");
      const video = await this.readDefaults(page, "video");
      await this.closeAgentSettings(page);

      const videos = this.mediaLocator(page, "video");
      const upscaleOptions = (await page.locator("video").count()) > 0
        ? await this.readVideoDownloadOptions(page, videos.last()).catch(() => [])
        : [];
      await closeOverlays(page).catch(() => undefined);
      const screenshot = this.store.diagnosticPath(`inspect-${account.id}`);
      await page.screenshot({ path: screenshot, fullPage: false, timeout: 20_000 }).catch(() => undefined);
      const fallbacks = drainFallbackEvents().map((event) => `${event.key}: ${event.how}`);
      return {
        url: page.url(),
        signedIn: true,
        workspaceAvailable: true,
        pageKind: "workspace",
        agentInstruction: "Use only the returned live options with flow_generate_video or flow_generate_image. Pass model IDs exactly as listed (e.g. veo-3-1-fast); the project default may be an Omni model, so name the model explicitly when the user wants Veo. Do not operate Flow through generic browser/computer-use tools.",
        language: await page.locator("html").getAttribute("lang").then((value) => value || "unknown").catch(() => "unknown"),
        models: { image: image.models, video: video.models },
        aspectRatiosByMedia: { image: image.ratios.map((ratio) => ratio.value), video: video.ratios.map((ratio) => ratio.value) },
        outputCountsByMedia: { image: image.outputs.map((output) => output.value), video: video.outputs.map((output) => output.value) },
        visibleModels: unique([...image.models, ...video.models].map((option) => option.label)),
        visibleAspectRatios: unique([...image.ratios, ...video.ratios].map((ratio) => ratio.value)),
        visibleDurations: [],
        durationControl: "prompt",
        durationHintsByModel: Object.fromEntries(video.models.map((option) => [option.id, durationHintsForModel(option.id)])),
        ...(creditBalance !== undefined ? { creditBalance } : {}),
        ...(fallbacks.length ? { selectorFallbacks: fallbacks } : {}),
        availableUpscales: upscaleOptions
          .filter((option) => option.kind === "upscale" && option.available)
          .map((option) => option.id),
        unavailableUpscales: upscaleOptions
          .filter((option) => option.kind === "upscale" && !option.available)
          .map((option) => option.id),
        upscaleOptions,
        pageTextExcerpt: body.slice(0, 2_000),
        screenshot,
      };
    });
  }

  /** Composes what is typed to the agent: hard constraints first, the user's prompt last (failure detection reads what follows it). */
  static agentPrompt(request: GenerationRequest, effective: { modelLabel?: string; aspectRatio?: string }): string {
    const noun = request.mediaType === "video" ? "video" : "image";
    const count = request.outputs === 1 ? `exactly one ${noun}` : `exactly ${request.outputs} ${noun}s`;
    const constraints: string[] = [];
    if (effective.modelLabel) constraints.push(`model ${effective.modelLabel}`);
    if (effective.aspectRatio) constraints.push(`aspect ratio ${effective.aspectRatio}`);
    if (request.mediaType === "video" && request.durationSeconds) constraints.push(`duration ${request.durationSeconds} seconds`);
    const reference = request.referenceFiles.length && request.mediaType === "video"
      ? request.referenceMode === "first_frame"
        ? " Use the attached image as the first frame (image-to-video)."
        : request.referenceMode === "ingredient"
          ? " Use the attached media as ingredients/references."
          : ""
      : "";
    const settings = constraints.length ? ` Use ${constraints.join(", ")}.` : "";
    return `Create ${count} in a single generation, with no variations or extra outputs.${settings}${reference} Do not ask questions; generate now: ${request.prompt}`;
  }

  async generate(request: GenerationRequest): Promise<FlowJob> {
    if (request.outputs > 1 && !request.allowMultipleOutputs) {
      throw new FlowError(
        "validation_error",
        `outputs=${request.outputs} would spend credits ${request.outputs} times. Pass allowMultipleOutputs=true only when the user explicitly asked for more than one output.`,
      );
    }
    const account = await this.store.requireConnectedAccount(request.accountId);
    const job = await this.store.createJob({ ...request, accountId: account.id });
    return this.browsers.runExclusive(account.id, async () => {
      let page: Page | undefined;
      try {
        drainFallbackEvents();
        page = await this.readyPage(account.id, true);
        await this.store.updateJob(job, "configuring", { flowProjectUrl: page.url() });
        await this.openProject(page, request.flowProject);
        const creditsBefore = await this.readCredits(page);
        await this.ensureAgentAutoApprove(page);
        await this.store.updateJob(job, "configuring", {
          creditConfirmationMode: "auto_approve",
          ...(creditsBefore !== undefined ? { creditsBefore } : {}),
          ...(request.referenceFiles.length ? { referenceFiles: request.referenceFiles } : {}),
        });
        const effective = await this.configureGeneration(page, request);
        if (request.mediaType === "video" && request.durationSeconds && effective.model) {
          const withReference = request.referenceFiles.length > 0;
          const accepted = durationHintsForModel(effective.model.id, withReference);
          if (accepted.length && !accepted.includes(request.durationSeconds)) {
            // The agent would answer with a question instead of generating; fail now, before anything is sent.
            throw new FlowError(
              "unsupported_option",
              `${effective.model.label}${withReference ? " with a reference image" : ""} accepts ${accepted.join(", ")} seconds, not ${request.durationSeconds}. Nothing was submitted and no credits were spent.`,
              [`Use durationSeconds ${accepted.join(" or ")}, omit it for the model default, or pick another model (Omni models accept 4-10 s).`],
            );
          }
        }
        await this.store.updateJob(job, "configuring", {
          ...(effective.model ? { effectiveModel: effective.model.label, effectiveModelId: effective.model.id } : {}),
          ...(effective.aspectRatio ? { effectiveAspectRatio: effective.aspectRatio } : {}),
          ...(effective.outputs !== undefined ? { effectiveOutputs: effective.outputs } : {}),
          ...(request.mediaType === "video" ? { durationSource: request.durationSeconds ? "prompt_instruction" as const : "model_default" as const } : {}),
        });
        await this.attachReferences(page, request.referenceFiles);
        await this.fillPrompt(page, FlowAdapter.agentPrompt(request, {
          ...(effective.model ? { modelLabel: effective.model.label } : {}),
          ...(effective.aspectRatio ? { aspectRatio: effective.aspectRatio } : {}),
        }));
        await this.assertReferencesAttached(page, request.referenceFiles.length);

        const baselineSnapshots = await this.stableMediaBaseline(page, request.mediaType);
        const baseline = baselineSnapshots.length;
        const baselineMediaKeys = flattenMediaKeys(baselineSnapshots);
        const baselineChatCards = await this.chatCardCount(page, request.mediaType);
        await this.store.updateJob(job, "submitted", {
          baselineMediaCount: baseline,
          baselineMediaKeys,
          baselineChatCards,
          flowProjectUrl: page.url(),
        });
        if (request.dryRun) {
          // Everything is configured, attached and typed; stop right before the only step that costs credits.
          const screenshot = await this.captureDiagnostic(page, `dry-run-${job.id}`);
          await this.store.updateJob(job, "dry_run", {
            ...(screenshot ? { diagnosticScreenshot: screenshot } : {}),
            ...this.fallbackPatch(job),
          });
          // Reload so the typed prompt and the attached reference do not leak into the next request.
          await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
          return job;
        }
        await this.clickGenerate(page, request.mediaType, baseline, request.prompt);
        await this.store.updateJob(job, "processing", this.fallbackPatch(job));

        const generated = await this.waitForNewMedia(
          page,
          request.mediaType,
          baselineMediaKeys,
          request.outputs,
          Math.min(request.timeoutSeconds, 20),
          request.prompt,
        );
        if (!generated) return job;
        await this.store.updateJob(job, "ready", { generatedAssets: identitiesFor(generated) });
        return await this.finalizeReadyJob(page, job, Math.min(request.timeoutSeconds, 20));
      } catch (error) {
        const screenshot = page ? await this.captureDiagnostic(page, `job-${job.id}`) : undefined;
        const message = error instanceof Error ? error.message : String(error);
        const status = error instanceof FlowError && ["login_required", "flow_access_unavailable", "user_action_required"].includes(error.code) ? "needs_attention" : "failed";
        await this.store.updateJob(job, status, {
          error: message,
          ...(screenshot ? { diagnosticScreenshot: screenshot } : {}),
          ...(error instanceof UiChangedError && error.diagnosticBundle ? { diagnosticBundle: error.diagnosticBundle } : {}),
          ...this.fallbackPatch(job),
        });
        throw error;
      }
    });
  }

  private fallbackPatch(job: FlowJob): Partial<FlowJob> {
    const events = drainFallbackEvents().map((event) => `${event.key}: ${event.how}`);
    if (!events.length) return {};
    return { selectorFallbacks: [...new Set([...(job.selectorFallbacks ?? []), ...events])] };
  }

  /**
   * Self-diagnosis: walks home → project → agent settings → generation defaults → media picker → editor and
   * checks every entry of the selector registry. Never types a prompt and never clicks Start generation,
   * so it spends no credits.
   */
  async doctor(accountId?: string, otherServerInstances?: number[]): Promise<DoctorReport> {
    const account = await this.store.requireAccount(accountId);
    return this.browsers.runExclusive(account.id, async () => {
      const page = await this.readyPage(account.id, true);
      const checks: DoctorCheck[] = [];
      const dismissed: string[] = [];
      drainFallbackEvents();
      const record = async (key: SelectorKey, options: { within?: Locator; timeoutMs?: number; skipReason?: string } = {}): Promise<Locator | null> => {
        const spec = selectorSpec(key);
        if (checks.some((check) => check.key === key)) return find(page, key, options.within ? { within: options.within } : {});
        if (options.skipReason) {
          checks.push({ key, stage: spec.stage, purpose: spec.purpose, status: "skip", detail: options.skipReason });
          return null;
        }
        const result = await tryResolve(page, key, { timeoutMs: options.timeoutMs ?? 6_000, ...(options.within ? { within: options.within } : {}) });
        if ("locator" in result) {
          checks.push({
            key,
            stage: spec.stage,
            purpose: spec.purpose,
            status: result.strategyIndex === 0 ? "pass" : "fallback",
            detail: `${result.strategyIndex === 0 ? "primary" : `fallback #${result.strategyIndex + 1}`}: ${result.how}`,
          });
          return result.locator;
        }
        if (spec.optional) {
          checks.push({ key, stage: spec.stage, purpose: spec.purpose, status: "skip", detail: "not present on this screen/account (optional)" });
          return null;
        }
        const bundle = await writeDiagnosticBundle(page, {
          key,
          purpose: spec.purpose,
          attempts: result.attempts,
          ...(result.missingScope ? { missingScope: result.missingScope } : {}),
          note: "flow_doctor",
        });
        checks.push({
          key,
          stage: spec.stage,
          purpose: spec.purpose,
          status: "fail",
          detail: `${result.missingScope ? `container '${result.missingScope}' missing; ` : ""}${result.attempts.map((attempt) => `${attempt.how} → ${attempt.matched}/${attempt.visible}`).join("; ")}`,
          ...(bundle ? { diagnosticBundle: bundle } : {}),
        });
        return null;
      };
      const stage = async (name: DoctorStage, work: () => Promise<void>): Promise<void> => {
        try {
          await work();
        } catch (error) {
          if (error instanceof FlowError && error.code === "user_action_required") throw error;
          const reason = `stage '${name}' aborted: ${(error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 200)}`;
          for (const key of SELECTOR_KEYS) {
            const spec = selectorSpec(key);
            if (spec.stage === name && !checks.some((check) => check.key === key)) {
              checks.push({ key, stage: name, purpose: spec.purpose, status: spec.optional ? "skip" : "fail", detail: reason });
            }
          }
        }
      };

      let creditBalance: number | undefined;
      let videoModels: string[] | undefined;

      await stage("home", async () => {
        await page.goto(FLOW_URL, { waitUntil: "domcontentloaded" });
        await page.locator('a[href*="/project/"]').first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => undefined);
        dismissed.push(...await dismissBlockingDialogs(page));
        await record("projectLinks");
        await record("newProjectButton");
      });
      await stage("account", async () => {
        const chip = await record("accountChip");
        if (!chip) return;
        await chip.click();
        const count = await record("creditsCount");
        if (count) creditBalance = parseCredits(await count.innerText().catch(() => ""));
        const close = await record("accountPanelClose");
        if (close) await close.click().catch(() => undefined);
        await page.waitForTimeout(300);
        await closeOverlays(page);
      });
      await stage("project", async () => {
        await this.openProject(page);
        dismissed.push(...await dismissBlockingDialogs(page));
        const collapsed = !(await find(page, "agentPanel", { timeoutMs: 3_000 }));
        if (collapsed) {
          await record("agentModeSwitch");
          await record("agentPanelOpener");
        }
        await this.ensureAgentPanel(page);
        await record("agentPanel");
        if (!collapsed) {
          await record("agentModeSwitch", { skipReason: "agent panel already expanded (compact prompt box not shown)" });
          await record("agentPanelOpener", { skipReason: "agent panel already expanded" });
        }
        await record("composer");
        await record("promptEditor");
        await record("generateButton");
        await record("addMenuTrigger");
        await record("agentSettingsButton");
      });
      await stage("settings", async () => {
        await this.openAgentSettings(page);
        await record("settingsBack");
        await record("confirmNever");
        await record("videoDefaultsRow");
        await record("imageDefaultsRow");
      });
      await stage("defaults", async () => {
        const defaults = await this.openDefaults(page, "video").catch(() => undefined);
        await record("modelOptions");
        await record("aspectRatioOptions");
        await record("outputCountOptions");
        if (defaults) videoModels = defaults.models.map((option) => `${option.id}${option.selected ? " (selected)" : ""}`);
      });
      await this.closeAgentSettings(page).catch(() => undefined);
      await stage("picker", async () => {
        const trigger = await find(page, "addMenuTrigger");
        if (!trigger) throw new Error("the '+' button is missing");
        await trigger.click();
        await record("mediaPicker");
        await record("uploadButton");
        await record("includeInPrompt", { timeoutMs: 2_000 });
        await closeOverlays(page);
      });
      await stage("editor", async () => {
        const cards = await record("videoCards", { timeoutMs: 2_000 });
        const projectUrl = page.url();
        if (cards) {
          await record("galleryVideoTile", { skipReason: "not needed: the chat has a video card" });
          const open = await record("videoCardOpen", { within: cards });
          if (!open) return;
          await open.click();
        } else {
          await record("videoCardOpen", { skipReason: "no generated video card in the current agent session" });
          const tile = await record("galleryVideoTile", { timeoutMs: 2_000 });
          if (!tile) {
            for (const key of ["editorDownloadButton", "downloadOriginalItem", "editorBack"] as const) {
              await record(key, { skipReason: "the project has no video yet, so the editor cannot be opened" });
            }
            return;
          }
          await tile.click();
        }
        const download = await record("editorDownloadButton", { timeoutMs: 20_000 });
        await record("editorBack");
        if (download) {
          await download.click();
          await record("downloadOriginalItem");
          await closeOverlays(page);
        }
        if (page.url() !== projectUrl) await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => undefined);
      });

      const order = new Map(SELECTOR_KEYS.map((key, index) => [key as string, index]));
      checks.sort((left, right) => (order.get(left.key) ?? 0) - (order.get(right.key) ?? 0));
      const summary = { pass: 0, fallback: 0, fail: 0, skip: 0 };
      for (const check of checks) summary[check.status] += 1;
      const width = Math.max(...checks.map((check) => check.key.length));
      const table = [
        `${"selector".padEnd(width)}  status    stage     detail`,
        ...checks.map((check) => `${check.key.padEnd(width)}  ${check.status.toUpperCase().padEnd(8)}  ${check.stage.padEnd(8)}  ${check.detail}`),
        "",
        `pass ${summary.pass} · fallback ${summary.fallback} · fail ${summary.fail} · skip ${summary.skip}`,
      ].join("\n");
      drainFallbackEvents();
      return {
        ok: summary.fail === 0,
        mcpVersion: VERSION,
        accountId: account.id,
        url: page.url(),
        language: await page.locator("html").getAttribute("lang").then((value) => value || "unknown").catch(() => "unknown"),
        checkedAt: new Date().toISOString(),
        summary,
        ...(creditBalance !== undefined ? { creditBalance } : {}),
        ...(videoModels ? { videoModels } : {}),
        dialogsDismissed: dismissed,
        ...(otherServerInstances ? { otherServerInstances } : {}),
        checks,
        table,
      };
    });
  }

  async refreshJob(jobId: string, timeoutSeconds = 15): Promise<FlowJob> {
    const job = await this.store.getJob(jobId);
    if (["completed", "failed", "needs_attention", "dry_run"].includes(job.status)) return job;
    return this.browsers.runExclusive(job.accountId, async () => {
      const page = await this.readyPage(job.accountId, true, job.flowProjectUrl);
      if (job.status === "ready" && job.generatedAssets?.length) {
        return await this.finalizeReadyJob(page, job, timeoutSeconds);
      }
      if (job.upscaleSubmitted && job.upscaleBaselineMediaKeys?.length) {
        const upscaled = await this.waitForNewMedia(page, "video", job.upscaleBaselineMediaKeys, 1, timeoutSeconds);
        if (upscaled) {
          await this.store.updateJob(job, "ready", { generatedAssets: identitiesFor(upscaled) });
          return await this.finalizeReadyJob(page, job, timeoutSeconds);
        }
        return job;
      }
      if (!job.baselineMediaKeys) {
        throw new FlowError("job_asset_identity_missing", "This job predates exact asset tracking and cannot be refreshed safely. Generate it again with the current MCP version.");
      }
      const generated = await this.waitForNewMedia(page, job.mediaType, job.baselineMediaKeys, job.outputs, timeoutSeconds, job.prompt);
      if (generated && job.status === "processing") {
        await this.store.updateJob(job, "ready", { generatedAssets: identitiesFor(generated) });
        return await this.finalizeReadyJob(page, job, timeoutSeconds);
      }
      return job;
    });
  }

  async upscaleJob(jobId: string, factor: Exclude<UpscaleFactor, "none">, timeoutSeconds: number): Promise<FlowJob> {
    const job = await this.store.getJob(jobId);
    if (job.mediaType !== "video") throw new FlowError("validation_error", "Only video jobs can be upscaled.");
    return this.browsers.runExclusive(job.accountId, async () => {
      const page = await this.readyPage(job.accountId, true, job.flowProjectUrl);
      await this.store.updateJob(job, "upscaling", { upscale: factor });
      const ready = await this.upscaleLatest(page, job, factor, timeoutSeconds);
      if (ready && job.status !== "completed") await this.store.updateJob(job, "ready");
      return job;
    });
  }

  async downloadJob(jobId: string): Promise<FlowJob> {
    const job = await this.store.getJob(jobId);
    return this.browsers.runExclusive(job.accountId, async () => {
      const page = await this.readyPage(job.accountId, true, job.flowProjectUrl);
      await this.store.updateJob(job, "downloading");
      await this.downloadTracked(page, job);
      return job;
    });
  }

  private async finalizeReadyJob(page: Page, job: FlowJob, timeoutSeconds: number): Promise<FlowJob> {
    await this.recordSpend(page, job);
    if (job.mediaType === "video" && job.upscale !== "none" && !job.chosenUpscale) {
      await this.store.updateJob(job, "upscaling");
      const upscaled = await this.upscaleLatest(page, job, job.upscale, timeoutSeconds);
      if (!upscaled || job.status === "completed") return job;
    }
    if (job.downloadRequested) {
      await this.store.updateJob(job, "downloading");
      await this.downloadTracked(page, job);
    } else {
      await this.store.updateJob(job, "completed");
    }
    return job;
  }

  /** Records balance after the job and any output Flow produced beyond the request. Never throws. */
  private async recordSpend(page: Page, job: FlowJob): Promise<void> {
    try {
      const patch: Partial<FlowJob> = {};
      if (job.baselineChatCards !== undefined) {
        const produced = (await this.chatCardCount(page, job.mediaType)) - job.baselineChatCards;
        if (produced > job.outputs) {
          patch.extraOutputsDetected = produced - job.outputs;
          patch.warnings = [...new Set([...(job.warnings ?? []), `Flow produced ${produced} ${job.mediaType} card(s) for a request of ${job.outputs}.`])];
        }
      }
      if (job.creditsBefore !== undefined && job.creditsAfter === undefined) {
        const after = await this.readCredits(page);
        if (after !== undefined) {
          patch.creditsAfter = after;
          patch.creditsSpent = job.creditsBefore - after;
        }
      }
      if (Object.keys(patch).length) await this.store.updateJob(job, job.status, patch);
    } catch {
      // Reporting only.
    }
  }

  private async readyPage(accountId: string, requireLogin: boolean, url?: string): Promise<Page> {
    const page = await this.browsers.pageFor(accountId);
    if (!page.url().startsWith("https://labs.google/") && !page.url().startsWith("https://flow.google.com/")) {
      await page.goto(url || FLOW_URL, { waitUntil: "domcontentloaded" });
    } else if (url && page.url() !== url) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    }
    await page.waitForTimeout(1_000);
    if (requireLogin) {
      const access = await this.waitForAccessState(page, 8_000);
      if (!access.signedIn) {
        await this.store.markAccountNeedsReconnect(accountId, "The saved Flow session is signed out.");
        throw new FlowError(
          "login_required",
          `Google Flow account '${accountId}' is not signed in.`,
          [
            `Call flow_begin_account_connection, tell the user to click Connect Flow in the extension, then call flow_complete_account_connection with accountId '${accountId}'.`,
            "Never substitute generic browser/computer-use automation for the MCP login or generation tools.",
          ],
        );
      }
      if (!access.workspaceAvailable) {
        const message = `Google account '${accountId}' is signed in, but Flow opened its public landing page instead of the generation workspace.`;
        await this.store.markAccountAccessUnavailable(accountId, message);
        throw new FlowError(
          "flow_access_unavailable",
          message,
          [
            "Restart the flow_begin_account_connection and flow_complete_account_connection workflow and select an account that has Flow access.",
            "Do not open, scroll, click, or automate the public Flow page with browser/computer-use tools.",
          ],
        );
      }
      await this.store.markAccountConnected(accountId, false);
    }
    return page;
  }

  private async pageAccessState(page: Page): Promise<PageAccessState> {
    const workspaceAvailable = await this.hasWorkspace(page);
    const signedIn = await this.isSignedIn(page);
    return classifyPageAccess(signedIn, workspaceAvailable);
  }

  private async waitForAccessState(page: Page, timeoutMs: number): Promise<PageAccessState> {
    const deadline = Date.now() + timeoutMs;
    let state = await this.pageAccessState(page);
    while (!state.workspaceAvailable && Date.now() < deadline) {
      await page.waitForTimeout(500);
      state = await this.pageAccessState(page);
    }
    return state;
  }

  private async hasWorkspace(page: Page): Promise<boolean> {
    if (/(?:\/tools\/flow)?\/project\//i.test(page.url())) return true;
    if (await find(page, "promptEditor")) return true;
    if (await page.locator('a[href*="/project/"]').count().catch(() => 0)) return true;
    return Boolean(await find(page, "newProjectButton", { allowHidden: true }));
  }

  private async isSignedIn(page: Page): Promise<boolean> {
    if (/accounts\.google\.com/i.test(page.url())) return false;
    const signIn = await firstVisible([
      page.getByRole("button", { name: /^sign in$/i }),
      page.getByRole("link", { name: /^sign in$/i }),
    ]);
    if (signIn) return false;
    const body = (await page.locator("body").innerText().catch(() => "")).slice(0, 8_000);
    if (LOGIN_TEXT.test(body)) return false;
    if (await find(page, "promptEditor")) return true;
    const accountControl = await firstVisible([
      page.locator('button[aria-label*="Google Account" i], a[aria-label*="Google Account" i]'),
      page.locator('img[alt*="profile" i], img[alt*="account" i]'),
      page.locator('button img[src*="googleusercontent.com/a/"]'),
    ]);
    return Boolean(accountControl);
  }

  private async openProject(page: Page, projectName?: string): Promise<void> {
    const projectWorkspaceUrl = canonicalFlowProjectUrl(page.url());
    if (projectWorkspaceUrl !== page.url()) {
      await page.goto(projectWorkspaceUrl, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1_000);
    }
    // Inside a project the editor hydrates after domcontentloaded; a single check misses it.
    const insideProject = /\/project\//i.test(page.url());
    if (await this.waitForPrompt(page, insideProject ? 20_000 : 0)) {
      await dismissBlockingDialogs(page);
      return;
    }
    await dismissBlockingDialogs(page);
    if (insideProject) {
      // The agent panel (with the prompt box) may have been closed or the tab frozen: a reload restores both.
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
      if (await this.waitForPrompt(page, 20_000)) {
        await dismissBlockingDialogs(page);
        return;
      }
    }

    // Project cards render after the "New project" button: wait for them, otherwise a slow home page would be
    // mistaken for an empty account and a new project would be created on every call.
    const hasProjects = Boolean(await find(page, "projectLinks", { timeoutMs: 12_000 }));
    await dismissBlockingDialogs(page);

    if (projectName) {
      const project = await firstVisible([
        page.getByRole("link", { name: new RegExp(this.escapeRegex(projectName), "i") }),
        page.getByRole("button", { name: new RegExp(this.escapeRegex(projectName), "i") }),
        page.getByText(projectName, { exact: false }),
      ]);
      if (project) {
        await project.click();
        if (await this.waitForPrompt(page)) {
          await dismissBlockingDialogs(page);
          return;
        }
      }
    }

    const recentProject = hasProjects ? await find(page, "projectLinks", { timeoutMs: 3_000 }) : null;
    if (recentProject) {
      await recentProject.click();
      if (await this.waitForPrompt(page)) {
        await dismissBlockingDialogs(page);
        return;
      }
    }

    if (hasProjects) {
      // Projects exist but none opened: that is a UI change, not a reason to litter the account with new projects.
      await need(page, "promptEditor", { timeoutMs: 0, note: "a project card was clicked but the project workspace (prompt editor) did not open" });
      return;
    }
    const create = await need(page, "newProjectButton", { note: "no Flow project could be opened and the New project control was not found" });
    await create.click();
    if (!(await this.waitForPrompt(page))) {
      await need(page, "promptEditor", { note: "a Flow project opened, but the prompt editor could not be located" });
    }
    await dismissBlockingDialogs(page);
  }

  private async waitForPrompt(page: Page, timeoutMs = 30_000): Promise<boolean> {
    return Boolean(await find(page, "promptEditor", { timeoutMs }));
  }

  /** Makes sure the agent side panel (chat + settings + prompt box) is expanded and returns it. */
  private async ensureAgentPanel(page: Page): Promise<Locator> {
    await dismissBlockingDialogs(page);
    let panel = await find(page, "agentPanel", { timeoutMs: 3_000 });
    if (panel) return panel;
    for (let attempt = 0; attempt < 2 && !panel; attempt += 1) {
      // Compact layout: the agent lives in the bottom prompt box behind the spark switch.
      const agentSwitch = await find(page, "agentModeSwitch", { timeoutMs: 2_000 });
      if (agentSwitch && !(await isOn(agentSwitch))) {
        await agentSwitch.click();
        await page.waitForTimeout(600);
      }
      const opener = await find(page, "agentPanelOpener", { timeoutMs: 3_000 });
      if (opener) {
        await opener.click();
        panel = await find(page, "agentPanel", { timeoutMs: 8_000 });
      }
      if (!panel && attempt === 0) {
        await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
        await this.waitForPrompt(page, 20_000);
        await dismissBlockingDialogs(page);
        panel = await find(page, "agentPanel", { timeoutMs: 3_000 });
      }
    }
    return panel ?? need(page, "agentPanel", { timeoutMs: 0, note: "the Flow Agent side panel is collapsed and could not be expanded" });
  }

  private async settingsView(page: Page): Promise<"chat" | "root" | "defaults"> {
    if (await find(page, "videoDefaultsRow")) return "root";
    if (await find(page, "modelOptions")) return "defaults";
    return "chat";
  }

  /** Leaves the agent panel on the settings root view (confirm policy + defaults rows). */
  private async openAgentSettings(page: Page): Promise<void> {
    await this.ensureAgentPanel(page);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const view = await this.settingsView(page);
      if (view === "root") return;
      if (view === "defaults") {
        await (await need(page, "settingsBack")).click();
      } else {
        await closeOverlays(page);
        await (await need(page, "agentSettingsButton", { note: "opening Flow Agent settings" })).click();
      }
      if (await find(page, "videoDefaultsRow", { timeoutMs: 6_000 })) return;
    }
    await need(page, "videoDefaultsRow", { timeoutMs: 0, note: "the Agent settings button was clicked but the settings view did not appear" });
  }

  /** Returns from any settings view to the chat (where the prompt box is). */
  private async closeAgentSettings(page: Page): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (await this.settingsView(page) === "chat") break;
      const back = await find(page, "settingsBack");
      if (!back) break;
      await back.click();
      await page.waitForTimeout(500);
    }
    await need(page, "promptEditor", { note: "returning from Flow Agent settings to the chat" });
  }

  /** Opens one media type's defaults (from the settings root), reads them and stays on that view. */
  private async openDefaults(page: Page, media: MediaType): Promise<GenerationDefaults> {
    if (await this.settingsView(page) !== "root") await this.openAgentSettings(page);
    await (await need(page, media === "video" ? "videoDefaultsRow" : "imageDefaultsRow")).click();
    return this.readOpenDefaults(page, media);
  }

  private async readOpenDefaults(page: Page, media: MediaType): Promise<GenerationDefaults> {
    const note = `reading the ${media} generation defaults`;
    const models = (await readOptions((await needResolution(page, "modelOptions", { note })).all)).map((raw) => {
      const parsed = parseModelOptionText(raw.text, raw.label);
      return {
        id: normalizeCapabilityId(parsed.label),
        label: parsed.label,
        selected: raw.selected,
        ...(parsed.note ? { note: parsed.note } : {}),
      };
    }).filter((option) => option.id);
    const ratios = (await readOptions((await needResolution(page, "aspectRatioOptions", { note })).all)).flatMap((raw) => {
      const value = parseAspectRatio(raw.label || raw.text);
      return value ? [{ value, selected: raw.selected }] : [];
    });
    const outputs = (await readOptions((await needResolution(page, "outputCountOptions", { note })).all)).flatMap((raw) => {
      const value = parseOutputCount(raw.label || raw.text);
      return value !== undefined ? [{ value, selected: raw.selected }] : [];
    });
    return { models, ratios, outputs };
  }

  /** Reads one media type's defaults and returns to the settings root. */
  private async readDefaults(page: Page, media: MediaType): Promise<GenerationDefaults> {
    const defaults = await this.openDefaults(page, media);
    await (await need(page, "settingsBack")).click();
    await need(page, "videoDefaultsRow", { note: "returning from the generation defaults to the settings root" });
    return defaults;
  }

  private async clickOption(page: Page, key: SelectorKey, matches: (label: string) => boolean, what: string): Promise<void> {
    const resolution = await needResolution(page, key, { note: `selecting ${what}` });
    const options = await readOptions(resolution.all);
    const index = options.findIndex((raw) => matches(raw.label || raw.text));
    if (index < 0) throw new FlowError("ui_changed", `Flow listed ${what}, but the option disappeared before it could be selected.`);
    await resolution.all.nth(index).click();
    await page.waitForTimeout(500);
  }

  /**
   * Sets model / aspect ratio / output count in the agent's defaults for this media type, re-reads the
   * view to prove Flow kept them, and returns what is really selected (reported back in the job).
   */
  private async configureGeneration(page: Page, request: GenerationRequest): Promise<EffectiveSettings> {
    const media = request.mediaType;
    await this.openAgentSettings(page);
    let defaults = await this.openDefaults(page, media);

    let wantedModel: CapabilityOption | undefined;
    if (request.model && request.model !== "ui-default") {
      wantedModel = matchModelOption(defaults.models, request.model);
      if (!wantedModel) {
        await this.closeAgentSettings(page).catch(() => undefined);
        throw new FlowError(
          "unsupported_option",
          `Model '${request.model}' is not offered for ${media} generation on this account. Available: ${defaults.models.map((option) => option.id).join(", ") || "none"}.`,
          defaults.models.map((option) => `${option.id} (${option.label}${option.note ? ` – ${option.note}` : ""})`),
        );
      }
      if (!wantedModel.selected) {
        const id = wantedModel.id;
        await this.clickOption(page, "modelOptions", (label) => normalizeCapabilityId(parseModelOptionText(label).label) === id, `model '${wantedModel.label}'`);
      }
    }
    if (request.aspectRatio && request.aspectRatio !== "ui-default") {
      const ratio = defaults.ratios.find((option) => option.value === request.aspectRatio);
      if (!ratio) {
        await this.closeAgentSettings(page).catch(() => undefined);
        throw new FlowError(
          "unsupported_option",
          `Aspect ratio '${request.aspectRatio}' is not offered for ${media}. Available: ${defaults.ratios.map((option) => option.value).join(", ") || "none"}.`,
        );
      }
      if (!ratio.selected) await this.clickOption(page, "aspectRatioOptions", (label) => parseAspectRatio(label) === request.aspectRatio, `aspect ratio ${request.aspectRatio}`);
    }
    // Always pinned, even at 1: a leftover "x4" default would multiply the credit cost.
    const output = defaults.outputs.find((option) => option.value === request.outputs);
    if (!output) {
      await this.closeAgentSettings(page).catch(() => undefined);
      throw new FlowError(
        "unsupported_option",
        `Output count ${request.outputs} is not offered for ${media}. Available: ${defaults.outputs.map((option) => option.value).join(", ") || "none"}.`,
      );
    }
    if (!output.selected) await this.clickOption(page, "outputCountOptions", (label) => parseOutputCount(label) === request.outputs, `output count ${request.outputs}`);

    defaults = await this.readOpenDefaults(page, media);
    const selectedModel = defaults.models.find((option) => option.selected);
    const selectedRatio = defaults.ratios.find((option) => option.selected)?.value;
    const selectedOutputs = defaults.outputs.find((option) => option.selected)?.value;
    const mismatches: string[] = [];
    if (wantedModel && selectedModel?.id !== wantedModel.id) mismatches.push(`model is '${selectedModel?.label ?? "unknown"}' instead of '${wantedModel.label}'`);
    if (request.aspectRatio && request.aspectRatio !== "ui-default" && selectedRatio !== request.aspectRatio) mismatches.push(`aspect ratio is '${selectedRatio ?? "unknown"}' instead of '${request.aspectRatio}'`);
    if (selectedOutputs !== request.outputs) mismatches.push(`output count is '${selectedOutputs ?? "unknown"}' instead of ${request.outputs}`);
    await this.closeAgentSettings(page);
    if (mismatches.length) {
      throw new FlowError("generation_failed", `Flow did not keep the requested generation settings (${mismatches.join("; ")}). Nothing was submitted and no credits were spent.`);
    }
    return {
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(selectedRatio ? { aspectRatio: selectedRatio } : {}),
      ...(selectedOutputs !== undefined ? { outputs: selectedOutputs } : {}),
    };
  }

  /** Credit balance from the account panel; undefined when Flow does not show it. Never throws. */
  private async readCredits(page: Page): Promise<number | undefined> {
    try {
      await dismissBlockingDialogs(page);
      const chip = await find(page, "accountChip");
      if (!chip) return undefined;
      await chip.click();
      const count = await find(page, "creditsCount", { timeoutMs: 5_000 });
      const text = count ? await count.innerText().catch(() => "") : "";
      const close = await find(page, "accountPanelClose");
      if (close) await close.click().catch(() => undefined);
      await page.waitForTimeout(300);
      await closeOverlays(page);
      return parseCredits(text);
    } catch (error) {
      if (error instanceof FlowError && error.code === "user_action_required") throw error;
      await closeOverlays(page).catch(() => undefined);
      return undefined;
    }
  }

  private async chatCardCount(page: Page, type: MediaType): Promise<number> {
    const selector = type === "video" ? "flow-a2ui-video-option" : "flow-a2ui-image-option";
    return page.locator(selector).count().catch(() => 0);
  }

  private async attachReferences(page: Page, files: string[]): Promise<void> {
    if (!files.length) return;
    for (const file of files) await access(file);
    await this.ensureAgentPanel(page);
    // The composer "+" opens a media picker whose upload button opens a native file chooser.
    await (await need(page, "addMenuTrigger", { note: "attaching reference files" })).click();
    await need(page, "mediaPicker", { note: "the '+' button was clicked but the media picker did not open" });
    const upload = await need(page, "uploadButton", { note: "attaching reference files" });
    const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 15_000 }), upload.click()]);
    await chooser.setFiles(files);
    await page.waitForTimeout(1_500);
    // First upload per account shows a usage-rights notice (Cancel / Agree). That is the owner's decision:
    // it is only clicked when FLOW_MCP_ACCEPT_UPLOAD_NOTICE=1. Hover tooltips are overlay panes too, so
    // panes are picked by content, never just "the last one".
    const notice = page.locator(".cdk-overlay-pane").filter({ hasNot: page.locator('[role="option"]') }).filter({ has: page.locator("button") }).last();
    if ((await notice.count()) && (await notice.locator("button").count()) === 2) {
      if (process.env.FLOW_MCP_ACCEPT_UPLOAD_NOTICE !== "1") {
        const text = (await notice.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
        throw new FlowError(
          "user_action_required",
          `Flow is asking the account owner to accept a notice before uploading: "${text}"`,
          ["Upload any file once in Flow with the account's own browser and answer the notice, or set FLOW_MCP_ACCEPT_UPLOAD_NOTICE=1 to let the MCP accept it."],
        );
      }
      await notice.locator("button").last().click();
      await page.waitForTimeout(2_000);
    }
    // Uploads land in the picker; each must be selected and then "included in the prompt".
    const picker = await need(page, "mediaPicker", { note: "selecting the uploaded reference" });
    for (const file of files) {
      // Flow truncates long names in the list, so match on a prefix.
      const option = picker.locator('[role="option"]').filter({ hasText: path.basename(file).slice(0, 24) }).first();
      await option.waitFor({ state: "visible", timeout: 30_000 });
      // Selection is a CSS class (aria-selected stays "false"); clicking an active item would toggle it off.
      const selected = (await option.getAttribute("aria-selected")) === "true" || /\basset-item-active\b/.test((await option.getAttribute("class")) ?? "");
      if (!selected) await option.click();
    }
    const include = await need(page, "includeInPrompt", { note: "the reference was uploaded but the include-in-prompt control was not found" });
    // Stays disabled until the upload finishes processing.
    await include.click({ timeout: 90_000 });
    await page.waitForTimeout(1_000);
    await closeOverlays(page);
  }

  /** Credit guard: never submit a prompt that silently lost its reference image. */
  private async assertReferencesAttached(page: Page, expected: number): Promise<void> {
    if (!expected) return;
    const composer = await need(page, "composer");
    const attached = await composer.locator('[class*="ingredient"], [class*="chip"], [class*="attachment"], img').count().catch(() => 0);
    if (attached >= 1) return;
    const bundle = await writeDiagnosticBundle(page, {
      key: "composer",
      purpose: "reference chip inside the prompt box",
      attempts: [{ how: 'composer [class*="ingredient"], [class*="chip"], [class*="attachment"], img', matched: attached, visible: attached }],
      note: `${expected} reference file(s) were uploaded but no chip is visible in the prompt box`,
    });
    throw new UiChangedError(
      `The reference file was uploaded, but the prompt box shows no attached reference. Nothing was submitted and no credits were spent.${bundle ? ` Diagnostic bundle: ${bundle}` : ""}`,
      "composer",
      [],
      bundle,
    );
  }

  private async fillPrompt(page: Page, prompt: string): Promise<void> {
    await this.ensureAgentPanel(page);
    const editor = await need(page, "promptEditor", { note: "typing the prompt" });
    const tag = await editor.evaluate((element) => element.tagName.toLowerCase());
    if (tag === "textarea" || tag === "input") await editor.fill(prompt);
    else {
      await editor.click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.insertText(prompt);
    }
    await page.waitForTimeout(300);
    const typed = tag === "textarea" || tag === "input" ? await editor.inputValue().catch(() => "") : await editor.innerText().catch(() => "");
    if (!typed.replace(/\s+/g, " ").includes(prompt.replace(/\s+/g, " ").slice(0, 40))) {
      throw new FlowError("ui_changed", "The prompt editor did not keep the typed prompt. Nothing was submitted and no credits were spent.");
    }
  }

  /** Per-project agent setting "Confirm before generating: Never" (the 2026-11 UI saves it on click). */
  private async ensureAgentAutoApprove(page: Page): Promise<void> {
    await this.openAgentSettings(page);
    let never = await need(page, "confirmNever", { note: "disabling repeated credit confirmations" });
    if (!(await isOn(never))) {
      await never.click();
      await page.waitForTimeout(800);
      // Leave and come back to prove Flow persisted it.
      await this.closeAgentSettings(page);
      await this.openAgentSettings(page);
      never = await need(page, "confirmNever", { note: "verifying the credit-confirmation setting" });
      if (!(await isOn(never))) {
        throw new FlowError("generation_failed", "Flow did not persist 'Confirm before generating: Never' after it was selected.");
      }
    }
    await this.closeAgentSettings(page);
  }

  private async clickGenerate(page: Page, mediaType: MediaType, mediaBaseline: number, prompt: string): Promise<void> {
    const checkIcons = page.locator(ICON).filter({ hasText: /^check$/ });
    const approvalBaseline = await visibleCount(checkIcons);
    const button = await need(page, "generateButton", { note: "submitting the prompt" });
    const enabledBy = Date.now() + 10_000;
    while (!(await button.isEnabled().catch(() => true)) && Date.now() < enabledBy) await page.waitForTimeout(250);
    if (!(await button.isEnabled().catch(() => true))) {
      throw new FlowError("generation_failed", "Flow's Start generation control stayed disabled after the prompt was typed. Nothing was submitted.");
    }
    await button.click();
    await page.waitForTimeout(500);
    // Veo videos often take longer than two minutes before the first media element appears.
    const waitSeconds = mediaType === "video" ? 300 : 120;
    const deadline = Date.now() + waitSeconds * 1_000;
    let lastBody = "";
    let stableAnswer = "";
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      const checks = await visibleCount(checkIcons);
      const preferredApproval = preferredPersistentApprovalIndex(approvalBaseline, checks);
      if (preferredApproval !== null) {
        const persistentCheck = await lastVisible(checkIcons);
        if (persistentCheck) {
          await persistentCheck.locator("xpath=ancestor::button[1]").click();
          await page.waitForTimeout(500);
          return;
        }
      }
      if (await this.mediaLocator(page, mediaType).count() > mediaBaseline) return;
      lastBody = await page.locator("body").innerText().catch(() => "");
      const failure = failureAfterPrompt(lastBody, prompt);
      if (failure) throw new FlowError("generation_failed", `Flow reported that generation could not start: ${failure}`);
      if (startedAfterPrompt(lastBody, prompt)) return;
      // The agent may answer with a question (e.g. an unsupported duration) and wait forever: once its reply
      // has been stable for a while and is a question, report it instead of burning the whole timeout.
      const answer = textAfterPrompt(lastBody, prompt).replace(/\s+/g, " ").trim();
      if (answer !== stableAnswer) {
        stableAnswer = answer;
        stableSince = Date.now();
      } else if (agentAskedQuestion(answer) && Date.now() - stableSince > 25_000) {
        throw new FlowError(
          "generation_failed",
          `Flow Agent asked a question instead of generating, so nothing was generated: "${answer.slice(0, 400)}"`,
          ["Adjust the request to what the agent says the model supports and call the generation tool again."],
        );
      }
      await page.waitForTimeout(1_000);
    }
    const reply = textAfterPrompt(lastBody, prompt).replace(/\s+/g, " ").trim().slice(0, 300);
    throw new FlowError(
      "generation_failed",
      `The prompt was sent, but Flow Agent neither confirmed nor started a generation within ${waitSeconds} seconds.${reply ? ` Agent's last text: "${reply}"` : ""}`,
      ["Check the job with flow_job_status before retrying; do not resubmit blindly (credits may already have been spent)."],
    );
  }

  private mediaLocator(page: Page, type: MediaType): Locator {
    return page.locator(type === "video" ? VIDEO_MEDIA_CSS : IMAGE_MEDIA_CSS);
  }

  private async mediaSnapshots(page: Page, type: MediaType): Promise<MediaSnapshot[]> {
    return this.mediaLocator(page, type).evaluateAll((elements) => elements.map((element, index) => {
      const keys: string[] = [];
      let sourceUrl: string | undefined;
      const addUrl = (raw: string | null | undefined) => {
        if (!raw) return;
        try {
          sourceUrl ??= new URL(raw, window.location.href).href;
        } catch {
          // Identity fallback below still applies.
        }
        keys.push(`url:${raw}`);
        if (!raw.startsWith("blob:")) {
          try {
            const parsed = new URL(raw, window.location.href);
            const originalParameterCount = [...parsed.searchParams].length;
            for (const name of [...parsed.searchParams.keys()]) {
              if (/^(?:x-goog-|signature$|sig$|expire$|expires$|token$|key-pair-id$)/i.test(name)) {
                parsed.searchParams.delete(name);
              }
            }
            parsed.hash = "";
            parsed.searchParams.sort();
            if (parsed.searchParams.size > 0 || originalParameterCount === 0) {
              keys.push(`url-stable:${parsed.toString()}`);
            }
          } catch {
            // The exact value above remains a usable identity.
          }
        }
      };

      if (element instanceof HTMLVideoElement) {
        addUrl(element.currentSrc);
        addUrl(element.getAttribute("src"));
        addUrl(element.poster);
        for (const source of element.querySelectorAll("source")) addUrl(source.src || source.getAttribute("src"));
      } else if (element instanceof HTMLImageElement) {
        addUrl(element.currentSrc);
        addUrl(element.getAttribute("src"));
      }

      let current: Element | null = element;
      for (let depth = 0; current && depth < 6; depth += 1, current = current.parentElement) {
        for (const attribute of ["data-asset-id", "data-generation-id", "data-media-id"]) {
          const value = current.getAttribute(attribute);
          if (value) keys.push(`${attribute}:${value}`);
        }
      }

      if (!keys.length) {
        const html = element as HTMLElement;
        html.dataset.flowMcpAssetKey ||= `dom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        keys.push(html.dataset.flowMcpAssetKey);
      }

      const ready = element instanceof HTMLVideoElement
        ? element.readyState >= 1 && Number.isFinite(element.duration) && element.duration > 0
        : element instanceof HTMLImageElement && element.complete && element.naturalWidth >= 256;
      return { index, keys: [...new Set(keys)], ready, ...(sourceUrl ? { sourceUrl } : {}) };
    }));
  }

  private async stableMediaBaseline(page: Page, type: MediaType): Promise<MediaSnapshot[]> {
    const deadline = Date.now() + 3_000;
    let previous = "";
    let stableRounds = 0;
    let snapshots: MediaSnapshot[] = [];
    while (Date.now() < deadline && stableRounds < 2) {
      snapshots = await this.mediaSnapshots(page, type);
      const signature = JSON.stringify(snapshots.map((snapshot) => snapshot.keys).sort());
      stableRounds = signature === previous ? stableRounds + 1 : 0;
      previous = signature;
      if (stableRounds < 2) await page.waitForTimeout(400);
    }
    return snapshots;
  }

  private async waitForNewMedia(
    page: Page,
    type: MediaType,
    baselineKeys: string[],
    expectedCount: number,
    timeoutSeconds: number,
    prompt?: string,
  ): Promise<MediaSnapshot[] | null> {
    const deadline = Date.now() + timeoutSeconds * 1_000;
    while (Date.now() < deadline) {
      const failure = failureAfterPrompt(await page.locator("body").innerText().catch(() => ""), prompt);
      if (failure) {
        throw new FlowError("generation_failed", `Flow reported that the generation failed or requires attention: ${failure}`);
      }
      const media = this.mediaLocator(page, type);
      await media.evaluateAll((elements) => {
        for (const element of elements) {
          if (element instanceof HTMLVideoElement && element.readyState < 1 && (element.networkState === 0 || element.networkState === 3)) {
            element.preload = "metadata";
            element.load();
          }
        }
      }).catch(() => undefined);
      const candidates = selectNewMedia(await this.mediaSnapshots(page, type), baselineKeys);
      const readiness = await Promise.all(candidates.map(async (candidate) => ({
        candidate,
        ready: candidate.ready || await this.isMediaSourceReady(page, candidate, type),
      })));
      const ready = readiness.filter((entry) => entry.ready).map((entry) => entry.candidate);
      if (ready.length >= expectedCount) {
        return ready.slice(0, expectedCount);
      }
      await page.waitForTimeout(2_000);
    }
    return null;
  }

  private async isMediaSourceReady(page: Page, candidate: MediaSnapshot, type: MediaType): Promise<boolean> {
    if (!candidate.sourceUrl || candidate.sourceUrl.startsWith("blob:")) return false;
    try {
      const response = await page.context().request.head(candidate.sourceUrl, { timeout: 8_000 });
      const contentType = response.headers()["content-type"]?.toLowerCase() ?? "";
      const ready = response.ok() && contentType.startsWith(`${type}/`);
      await response.dispose();
      return ready;
    } catch {
      return false;
    }
  }

  private async openAssetMenu(page: Page, media: Locator): Promise<void> {
    await closeOverlays(page);
    let surface = media;
    if (!await surface.isVisible().catch(() => false)) {
      const parentButton = media.locator("xpath=ancestor::button[1]");
      if (await parentButton.isVisible().catch(() => false)) surface = parentButton;
    }
    if (!await surface.isVisible().catch(() => false)) {
      throw new FlowError("ui_changed", "The generated asset exists, but Flow did not expose a visible asset card.");
    }
    await surface.scrollIntoViewIfNeeded();
    await surface.dispatchEvent("contextmenu", { button: 2 });
    await page.waitForTimeout(300);
    const menuVisible = await firstVisible([
      page.locator('[role="menuitem"]').filter({ has: page.locator(ICON, { hasText: /^download$/ }) }),
      page.locator('[role="menu"]'),
    ]);
    if (menuVisible) return;

    await closeOverlays(page);
    await surface.hover();
    const more = await firstVisible([
      surface.locator("xpath=ancestor-or-self::*[position() <= 4]//button").filter({ has: page.locator(ICON, { hasText: /^more_vert$/ }) }).last(),
      page.getByRole("button", { name: /more|menu|options/i }).last(),
      page.locator('button[aria-label*="more" i], button[aria-label*="menu" i]').last(),
    ]);
    if (!more) throw new FlowError("ui_changed", "Could not open the generated asset's context menu.");
    await more.click();
    await page.waitForTimeout(300);
  }

  private async readVideoDownloadOptions(page: Page, media: Locator): Promise<import("./types.js").UpscaleOption[]> {
    await media.evaluate((element) => {
      if (!(element instanceof HTMLVideoElement)) return;
      if (element.readyState < 1) {
        element.preload = "metadata";
        element.load();
      }
    }).catch(() => undefined);
    await page.waitForTimeout(500);
    const originalHeight = await media.evaluate((element) => element instanceof HTMLVideoElement ? element.videoHeight : 0)
      .catch(() => 0);
    await this.openAssetMenu(page, media);
    const download = await firstVisible([
      page.locator('[role="menuitem"]').filter({ has: page.locator(ICON, { hasText: /^download$/ }) }),
    ]);
    if (download) {
      if (await download.getAttribute("aria-haspopup")) await download.hover({ force: true });
      else await download.click().catch(() => undefined);
      await page.waitForTimeout(400);
    }
    const entries: AssetMenuEntry[] = [];
    const items = page.locator('[role="menuitem"], [role="option"]');
    const itemCount = await items.count();
    for (let index = 0; index < itemCount; index += 1) {
      const item = items.nth(index);
      if (!await item.isVisible().catch(() => false)) continue;
      const text = await item.innerText().catch(() => "");
      if (!text.trim()) continue;
      const disabled = await item.evaluate((element) =>
        element.getAttribute("aria-disabled") === "true"
          || element.hasAttribute("data-disabled")
          || (element instanceof HTMLButtonElement && element.disabled),
      ).catch(() => false);
      entries.push({ text, disabled });
    }
    return extractUpscaleOptions(entries, originalHeight || undefined);
  }

  private async findVisibleMenuOption(page: Page, id: string): Promise<Locator | null> {
    const items = page.locator('[role="menuitem"], [role="option"]');
    const itemCount = await items.count();
    for (let index = 0; index < itemCount; index += 1) {
      const item = items.nth(index);
      if (!await item.isVisible().catch(() => false)) continue;
      if (normalizeUpscaleId(await item.innerText().catch(() => "")) === normalizeUpscaleId(id)) return item;
    }
    return null;
  }

  private async upscaleLatest(
    page: Page,
    job: FlowJob,
    requested: Exclude<UpscaleFactor, "none">,
    timeoutSeconds: number,
  ): Promise<boolean> {
    const media = this.mediaLocator(page, "video");
    const before = await this.mediaSnapshots(page, "video");
    const tracked = this.resolveTrackedMedia(before, job);
    const targetSnapshot = tracked.at(-1);
    if (!targetSnapshot) throw new FlowError("unsupported_option", "No generated video is visible to upscale.");
    const target = media.nth(targetSnapshot.index);
    const discovered = await this.readVideoDownloadOptions(page, target);
    const options = discovered
      .filter((option) => option.kind === "upscale" && option.available)
      .map((option) => option.id);

    const chosen = chooseUpscaleOption(options, requested);
    await this.store.updateJob(job, "upscaling", {
      availableUpscales: options,
      chosenUpscale: chosen,
      upscaleSubmitted: true,
      upscaleBaselineMediaKeys: flattenMediaKeys(before),
    });
    const choice = await this.findVisibleMenuOption(page, chosen);
    if (!choice) throw new FlowError("ui_changed", `Flow offered '${chosen}', but its control disappeared before selection.`);
    const downloadWait = page.waitForEvent("download", { timeout: timeoutSeconds * 1_000 })
      .then((download) => ({ kind: "download" as const, download }))
      .catch(() => ({ kind: "download_timeout" as const }));
    const mediaWait = this.waitForNewMedia(page, "video", flattenMediaKeys(before), 1, timeoutSeconds)
      .then((generated) => ({ kind: "media" as const, generated }));
    await choice.click();
    const result = await Promise.race([downloadWait, mediaWait]);
    if (result.kind === "download") {
      await this.saveCapturedDownload(job, result.download, chosen);
      return true;
    }
    const generated = result.kind === "media" ? result.generated : (await mediaWait).generated;
    if (!generated) {
      await this.store.updateJob(job, "processing");
      return false;
    }
    await this.store.updateJob(job, "ready", { generatedAssets: identitiesFor(generated) });
    return true;
  }

  private resolveTrackedMedia(snapshots: MediaSnapshot[], job: FlowJob): MediaSnapshot[] {
    if (!job.generatedAssets?.length) {
      throw new FlowError(
        "job_asset_identity_missing",
        "This job has no exact generated-asset identity. Refusing to guess from gallery order; generate it again with the current MCP version.",
      );
    }
    const resolved = resolveMediaIdentities(snapshots, job.generatedAssets);
    if (!resolved) {
      throw new FlowError(
        "generated_asset_not_found",
        "Flow no longer exposes a unique match for this job's generated asset. Refusing to download a different gallery item.",
      );
    }
    return resolved;
  }

  /** A freshly opened project hydrates its chat after load: give the job's card time to render before giving up. */
  private async waitForTrackedMedia(page: Page, job: FlowJob, timeoutMs = 25_000): Promise<MediaSnapshot[]> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        return this.resolveTrackedMedia(await this.mediaSnapshots(page, job.mediaType), job);
      } catch (error) {
        if (!(error instanceof FlowError) || error.code !== "generated_asset_not_found" || Date.now() >= deadline) throw error;
        await page.waitForTimeout(1_000);
      }
    }
  }

  private async downloadTracked(page: Page, job: FlowJob): Promise<void> {
    await mkdir(job.outputDirectory, { recursive: true });
    const tracked = await this.waitForTrackedMedia(page, job);
    const assetCount = tracked.length;
    const downloaded: string[] = [];

    for (let offset = 0; offset < assetCount; offset += 1) {
      const targetSnapshot = tracked[offset]!;
      if (!targetSnapshot.sourceUrl) {
        throw new FlowError("download_failed", "The tracked Flow asset has no downloadable source URL.");
      }
      const element = this.mediaLocator(page, job.mediaType).nth(targetSnapshot.index);
      const isPosterCard = job.mediaType === "video"
        && await element.evaluate((node) => !(node instanceof HTMLVideoElement)).catch(() => false);
      if (isPosterCard) {
        // Poster card (an <img>, whatever its URL looks like): the signed video URL is only issued by the
        // editor's download menu.
        // ponytail: indices assume the gallery is unchanged after returning from the editor; re-snapshot if multi-output breaks.
        const stem = safeFileStem(job.fileName || job.prompt.slice(0, 60));
        const suffix = assetCount > 1 ? `-${offset + 1}` : "";
        const destination = path.join(job.outputDirectory, `${stem}-${job.id.slice(0, 8)}${suffix}.mp4`);
        await this.downloadViaEditor(page, this.mediaLocator(page, "video").nth(targetSnapshot.index), destination);
        downloaded.push(destination);
        continue;
      }
      let response: APIResponse | undefined;
      try {
        let contentType: string;
        let body: Buffer;
        if (targetSnapshot.sourceUrl.startsWith("blob:")) {
          const captured = await page.evaluate(async (url) => {
            const result = await fetch(url);
            if (!result.ok) throw new Error(`HTTP ${result.status}`);
            const bytes = new Uint8Array(await result.arrayBuffer());
            let binary = "";
            for (let index = 0; index < bytes.length; index += 32_768) {
              binary += String.fromCharCode(...bytes.subarray(index, index + 32_768));
            }
            return { base64: btoa(binary), contentType: result.headers.get("content-type") ?? "" };
          }, targetSnapshot.sourceUrl);
          contentType = captured.contentType.toLowerCase();
          body = Buffer.from(captured.base64, "base64");
        } else {
          response = await page.context().request.get(targetSnapshot.sourceUrl, { timeout: 120_000 });
          contentType = response.headers()["content-type"]?.toLowerCase() ?? "";
          if (!response.ok()) {
            throw new FlowError("download_failed", `Flow returned HTTP ${response.status()} for the tracked asset.`);
          }
          body = await response.body();
        }
        if (!contentType.startsWith(`${job.mediaType}/`)) {
          throw new FlowError("download_failed", `Flow returned ${contentType || "an unknown content type"} for the tracked asset.`);
        }
        const extension = mediaExtension(contentType, job.mediaType);
        const stem = safeFileStem(job.fileName || job.prompt.slice(0, 60));
        const suffix = assetCount > 1 ? `-${offset + 1}` : "";
        const destination = path.join(job.outputDirectory, `${stem}-${job.id.slice(0, 8)}${suffix}${extension}`);
        await writeFile(destination, body);
        downloaded.push(destination);
      } catch (error) {
        if (error instanceof FlowError) throw error;
        throw new FlowError("download_failed", `Could not download the tracked Flow asset: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await response?.dispose().catch(() => undefined);
      }
    }

    const probes = await Promise.all(downloaded.map((file) => probeMedia(file)));
    const completed = await this.store.updateJob(job, "completed", {
      downloadedFiles: downloaded,
      mediaProbe: probes,
    });
    await this.writeManifest(completed);
  }

  private async downloadViaEditor(page: Page, thumbnail: Locator, destination: string): Promise<void> {
    const projectUrl = page.url();
    await closeOverlays(page);
    await (await need(page, "videoCardOpen", { within: thumbnail, timeoutMs: 5_000, note: "opening the generated video card in the editor" })).click();
    const button = await need(page, "editorDownloadButton", { timeoutMs: 30_000, note: "downloading the generated video" });
    const downloadWait = page.waitForEvent("download", { timeout: 120_000 })
      .then((download) => ({ download, error: undefined }), (error: unknown) => ({ download: undefined, error }));
    await button.click();
    // Menu: 270p GIF / 720p original size / 1080p and 4K upscaled.
    await (await need(page, "downloadOriginalItem", { timeoutMs: 10_000, note: "choosing the original-size download" })).click({ timeout: 10_000 });
    const result = await downloadWait;
    if (!result.download) {
      throw new FlowError("download_failed", `Flow did not start the download: ${result.error instanceof Error ? result.error.message.split("\n")[0] : String(result.error)}`);
    }
    await result.download.saveAs(destination);
    if (page.url() !== projectUrl) await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => undefined);
  }

  private async saveCapturedDownload(job: FlowJob, download: Download, suffix: string): Promise<void> {
    await mkdir(job.outputDirectory, { recursive: true });
    const suggested = download.suggestedFilename();
    const extension = path.extname(suggested) || ".mp4";
    const stem = safeFileStem(job.fileName || job.prompt.slice(0, 60));
    const normalizedSuffix = safeFileStem(normalizeUpscaleId(suffix));
    const destination = path.join(
      job.outputDirectory,
      `${stem}-${job.id.slice(0, 8)}-${normalizedSuffix}${extension}`,
    );
    await download.saveAs(destination);
    const probe = await probeMedia(destination);
    const completed = await this.store.updateJob(job, "completed", {
      downloadedFiles: [...(job.downloadedFiles ?? []), destination],
      mediaProbe: [...(job.mediaProbe ?? []), probe],
    });
    await this.writeManifest(completed);
  }

  private async writeManifest(job: FlowJob): Promise<void> {
    if (!job.downloadedFiles?.length) return;
    const first = job.downloadedFiles[0]!;
    const manifest = `${first.slice(0, first.length - path.extname(first).length)}.flow.json`;
    await writeFile(manifest, `${JSON.stringify(job, null, 2)}\n`, "utf8");
  }

  private async captureDiagnostic(page: Page, prefix: string): Promise<string | undefined> {
    try {
      const file = this.store.diagnosticPath(prefix);
      await page.screenshot({ path: file, fullPage: false, timeout: 20_000 }).catch(() => undefined);
      return file;
    } catch {
      return undefined;
    }
  }

  private escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
}
