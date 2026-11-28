import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BrowserManager } from "../src/browser-manager.js";
import { durationHintsForModel, matchModelOption, parseAspectRatio, parseCredits, parseModelOptionText, parseOutputCount } from "../src/capabilities.js";
import { CookieBridge } from "../src/cookie-bridge.js";
import { redact } from "../src/diagnostics.js";
import { FlowError } from "../src/errors.js";
import { agentAskedQuestion, FlowAdapter } from "../src/flow-adapter.js";
import { FlowStore } from "../src/store.js";
import type { GenerationRequest } from "../src/types.js";

const request = (overrides: Partial<GenerationRequest> = {}): GenerationRequest => ({
  accountId: "personal",
  mediaType: "video",
  prompt: "A boy runs across a bridge at sunset.",
  outputs: 1,
  referenceFiles: [],
  upscale: "none",
  outputDirectory: os.tmpdir(),
  download: true,
  timeoutSeconds: 600,
  ...overrides,
});

test("more than one output is refused unless explicitly allowed, before any browser work", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "flow-mcp-guard-"));
  try {
    const store = new FlowStore(dataDir);
    await store.initialize();
    const adapter = new FlowAdapter(store, new BrowserManager(store), new CookieBridge([0]));
    await assert.rejects(adapter.generate(request({ outputs: 2 })), (error: unknown) => {
      assert.ok(error instanceof FlowError);
      assert.equal(error.code, "validation_error");
      assert.match(error.message, /allowMultipleOutputs=true/);
      return true;
    });
    // With the flag the guard passes and the next check (no connected account) is what fails.
    await assert.rejects(adapter.generate(request({ outputs: 2, allowMultipleOutputs: true })), (error: unknown) =>
      error instanceof FlowError && error.code !== "validation_error" || /account/i.test(String(error)));
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the agent prompt pins count, model, ratio and duration and ends with the user's prompt", () => {
  const prompt = FlowAdapter.agentPrompt(
    request({ durationSeconds: 4, referenceFiles: ["/tmp/a.png"], referenceMode: "first_frame" }),
    { modelLabel: "Veo 3.1 - Fast", aspectRatio: "16:9" },
  );
  assert.match(prompt, /^Create exactly one video in a single generation, with no variations or extra outputs\./);
  assert.match(prompt, /Use model Veo 3\.1 - Fast, aspect ratio 16:9, duration 4 seconds\./);
  assert.match(prompt, /first frame \(image-to-video\)/);
  assert.ok(prompt.endsWith("A boy runs across a bridge at sunset."));
  const image = FlowAdapter.agentPrompt(request({ mediaType: "image", outputs: 3, allowMultipleOutputs: true, durationSeconds: 4 }), {});
  assert.match(image, /^Create exactly 3 images /);
  assert.doesNotMatch(image, /duration|Use model/);
});

test("model options are parsed and matched by normalized ID or label", () => {
  assert.deepEqual(parseModelOptionText("radio_button_unchecked\nOmni 1.1 Flash\n Disponível até 5 de dez. "), { label: "Omni 1.1 Flash", note: "Disponível até 5 de dez." });
  assert.deepEqual(parseModelOptionText("radio_button_checked\nVeo 3.1 - Fast", "Veo 3.1 - Fast"), { label: "Veo 3.1 - Fast" });
  assert.deepEqual(parseModelOptionText("🍌 Nano Banana Pro"), { label: "Nano Banana Pro" });
  const options = [
    { id: "omni-1-2-flash", label: "Omni 1.2 Flash", selected: true },
    { id: "veo-3-1-fast", label: "Veo 3.1 - Fast", selected: false },
  ];
  assert.equal(matchModelOption(options, "veo-3-1-fast")?.label, "Veo 3.1 - Fast");
  assert.equal(matchModelOption(options, "Veo 3.1 - Fast")?.id, "veo-3-1-fast");
  assert.equal(matchModelOption(options, "VEO 3.1 fast")?.id, "veo-3-1-fast");
  assert.equal(matchModelOption(options, "veo-4"), undefined);
});

test("ratios, output counts, credits and duration hints", () => {
  assert.equal(parseAspectRatio("crop_16_9 16:9"), "16:9");
  assert.equal(parseAspectRatio("Paisagem"), undefined);
  assert.equal(parseOutputCount("x1"), 1);
  assert.equal(parseOutputCount("x4"), 4);
  assert.equal(parseCredits("1.050 créditos do Google Flow"), 1050);
  assert.equal(parseCredits("1,050 credits"), 1050);
  assert.equal(parseCredits("80 créditos"), 80);
  assert.equal(parseCredits("PRO"), undefined);
  assert.deepEqual(durationHintsForModel("veo-3-1-fast"), [4, 6, 8]);
  assert.deepEqual(durationHintsForModel("veo-3-1-fast", true), [8]);
  assert.deepEqual(durationHintsForModel("nano-banana-pro"), []);
});

test("diagnostic text never keeps e-mail addresses", () => {
  assert.equal(redact("Conta do Google: Pessoa (pessoa.teste@example.com)"), "Conta do Google: Pessoa (<email>)");
  assert.equal(redact("https://accounts.example/?Email=pessoa%40example.com&x=1"), "https://accounts.example/?Email=<email>&x=1");
});

test("an agent reply that is a question is told apart from a started generation", () => {
  const question = "Mostrar raciocínio arrow_forward_ios O modelo Veo 3.1 - Fast suporta apenas a duração de 8 segundos (não suporta 4 segundos). Para podermos gerar o vídeo, como prefere prosseguir? Gerar um vídeo de 8 segundos usando o Veo 3.1 - Fast. thumb_up thumb_down";
  assert.equal(agentAskedQuestion(question), true);
  assert.equal(agentAskedQuestion("I've started generating the video. Want anything else?"), false);
  assert.equal(agentAskedQuestion("Mostrar raciocínio arrow_forward_ios"), false);
  assert.equal(agentAskedQuestion(""), false);
});
