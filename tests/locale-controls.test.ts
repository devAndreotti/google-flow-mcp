import assert from "node:assert/strict";
import test from "node:test";
import { failureAfterPrompt, NEW_PROJECT_NAME, startedAfterPrompt } from "../src/flow-adapter.js";

test("New project control is recognized in English, Spanish and Portuguese", () => {
  for (const name of ["New project", "add_2 Create project", "Nuevo proyecto", "addNovo projeto", "Criar projeto"]) {
    assert.match(name, NEW_PROJECT_NAME, name);
  }
  assert.doesNotMatch("Create a character", NEW_PROJECT_NAME);
});

test("only failures after the current prompt count, and Flow's message is returned", () => {
  const refusal = "Não é possível gerar vídeos que possam causar risco à reputação ou deturpar eventos atuais. Tente usar outro comando ou envie feedback.";
  const prompt = "Medium shot of a TV host at a desk.\n\nAVOID: try again later, glitch.";
  const old = `Create exactly one image: old prompt\nwarning\nFalha\n${refusal}\n`;
  const submitted = "Create exactly one video: Medium shot of a TV host at a desk.\nAVOID: try again later, glitch.\n";
  assert.equal(failureAfterPrompt(`${old}${submitted}Generating…`, prompt), null);
  assert.equal(failureAfterPrompt(`${old}${submitted}warning\nFalha\n${refusal}\nI've started generating`, prompt), refusal);
});

test("a queued generation counts as started only after the current prompt", () => {
  const prompt = "A scene from a fictional period drama.";
  const queued = "I've started generating the video for your period drama scene. It's been scheduled and is currently waiting in the queue.";
  assert.equal(startedAfterPrompt(`old prompt\n${queued}\nCreate exactly one video: ${prompt}\n`, prompt), false);
  assert.equal(startedAfterPrompt(`Create exactly one video: ${prompt}\nplay_circle\n${queued}`, prompt), true);
});
