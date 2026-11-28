import assert from "node:assert/strict";
import test from "node:test";
import { chooseDismissAction, type DialogButton } from "../src/overlays.js";

const button = (text: string, extra: Partial<DialogButton> = {}): DialogButton => ({ text, ariaLabel: "", icon: "", disabled: false, ...extra });

test("close controls win, in any supported language", () => {
  assert.deepEqual(chooseDismissAction("Novidades", [button("Saiba mais"), button("", { ariaLabel: "Fechar" })]), { kind: "click", index: 1, reason: "close" });
  assert.deepEqual(chooseDismissAction("What's new", [button("", { icon: "close" }), button("Try it")]), { kind: "click", index: 0, reason: "close" });
  assert.deepEqual(chooseDismissAction("Novedades", [button("Cerrar")]), { kind: "click", index: 0, reason: "close" });
});

test("acknowledgements and carousel arrows dismiss onboarding dialogs", () => {
  assert.deepEqual(chooseDismissAction("A faster Flow Agent", [button("", { icon: "arrow_forward" }), button("Começar", { disabled: true })]), { kind: "click", index: 0, reason: "advance" });
  assert.deepEqual(chooseDismissAction("A faster Flow Agent", [button("Começar")]), { kind: "click", index: 0, reason: "acknowledge" });
  for (const label of ["Entendi", "Got it", "OK", "Agora não", "Not now", "Pular", "Skip", "Done"]) {
    assert.equal(chooseDismissAction("Dica", [button("Saiba mais"), button(label)]).kind, "click", label);
  }
});

test("consent, payment, sign-out and destructive buttons are never clicked", () => {
  for (const label of ["Concordo", "I agree", "Accept all", "Aceitar", "Fazer upgrade", "Subscribe", "Comprar créditos", "Sair de todas as contas", "Sign out", "Excluir projeto", "Mudar de conta", "Permitir", "Confirmar", "Iniciar geração", "Generate"]) {
    assert.deepEqual(chooseDismissAction("Aviso", [button(label)]), { kind: "escape" }, label);
  }
  // The account panel: only its close icon is eligible.
  const accountPanel = [button("", { icon: "close" }), button("Criar avatar", { icon: "person" }), button("Sair de todas as contas")];
  assert.deepEqual(chooseDismissAction("Pessoa Exemplo 1.050 créditos", accountPanel), { kind: "click", index: 0, reason: "close" });
});

test("terms and verification dialogs are handed to the account owner", () => {
  const terms = chooseDismissAction("Ao continuar você aceita os Termos de Serviço e a Política de Privacidade", [button("Cancelar"), button("Concordo")]);
  assert.equal(terms.kind, "user_action_required");
  assert.equal(chooseDismissAction("Verify it's you", [button("Next")]).kind, "user_action_required");
  assert.equal(chooseDismissAction("Confirme os direitos de uso do arquivo", [button("OK")]).kind, "user_action_required");
  // A terms dialog that offers a plain close button may be closed (closing is not accepting).
  assert.deepEqual(chooseDismissAction("Terms of Service update", [button("", { ariaLabel: "Close" }), button("Accept")]), { kind: "click", index: 0, reason: "close" });
});

test("disabled buttons are ignored and an unknown dialog falls back to Escape", () => {
  assert.deepEqual(chooseDismissAction("?", [button("Entendi", { disabled: true })]), { kind: "escape" });
  assert.deepEqual(chooseDismissAction("?", []), { kind: "escape" });
});
