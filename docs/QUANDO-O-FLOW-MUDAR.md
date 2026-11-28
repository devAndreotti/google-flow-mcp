# Quando o Flow mudar a tela

O Google muda a interface do Flow sem aviso. Este fork foi montado para que o conserto leve minutos:
todo elemento de tela que o MCP usa está num único arquivo, cada um com várias estratégias de busca, e
toda falha deixa um pacote de evidências.

## 1. Rode o doctor (não gasta crédito)

```bash
npm run doctor            # ou: node dist/cli.js doctor personal
```

Pelo agente, a ferramenta equivalente é `flow_doctor`. A saída é uma tabela:

| status | significado |
|---|---|
| `PASS` | achou pela estratégia principal |
| `FALLBACK` | a principal falhou, uma reserva achou: ainda funciona, mas a tela mudou; conserte com calma |
| `FAIL` | nenhuma estratégia achou: o fluxo que usa esse elemento está quebrado |
| `SKIP` | elemento opcional que não existe nesta tela (painel já aberto, projeto sem vídeo…) |

O doctor passa por: página inicial → painel da conta (saldo) → projeto → configurações do agente →
padrões de vídeo → seletor de mídia → editor/download. Ele nunca digita prompt nem clica em "Iniciar geração".

## 2. Abra o pacote de diagnóstico

Toda falha `ui_changed` (e todo `FAIL` do doctor) grava uma pasta em
`<dados>/diagnostics/ui-changed-<seletor>-<data>/`. A pasta de dados é `%LOCALAPPDATA%\flow-mcp` no Windows,
`~/.local/share/flow-mcp` no Linux e `~/Library/Application Support/flow-mcp` no macOS.

| arquivo | conteúdo |
|---|---|
| `screenshot.png` | a tela no momento da falha |
| `interactive.txt` | uma linha por controle visível: tag, role, aria-label, ícone, texto, classe, posição e em que painel está |
| `page.html` | o HTML da página sem scripts, estilos, URLs de mídia e e-mails |
| `report.json` | URL, idioma, versão do MCP, o seletor que falhou e cada estratégia tentada com quantos elementos casou |

A mensagem de erro já diz qual elemento faltou e o que foi tentado, por exemplo:

```text
Error (ui_changed): Flow UI element not found: Agent settings button in the agent panel header
[selector 'agentSettingsButton']. Tried 4 strategies: 1) role=button name~/…agent settings/i → 0 matched, 0 visible;
2) button with icon settings_2 → 0 matched, 0 visible; … Diagnostic bundle: …\ui-changed-agentSettingsButton-2026-…
```

## 3. Conserte a entrada em `src/selectors.ts`

Procure no `interactive.txt` o controle novo (pelo texto, ícone ou aria-label) e ajuste a entrada do
registro. Regras da casa:

1. **Acrescente** a estratégia nova no topo; não apague as antigas (elas viram reserva).
2. Prefira, nesta ordem: tag/classe própria do Flow → `aria-label`/role em pt-BR, en e es → ícone → estrutura.
3. Mantenha o `scope`: o botão de configurações do agente é procurado **dentro do painel do agente**, nunca
   "o primeiro da página". Foi exatamente isso que quebrou em 19/11/2026, quando a barra superior ganhou uma
   engrenagem com o mesmo ícone.
4. `hasText` do Playwright compara com `textContent`, onde o nome do ícone vem colado no rótulo
   (`crop_16_916:9`, `Nuncainfo`): não use `\b` nessas expressões.

## 4. Guarde a tela como teste

Copie o trecho relevante do `page.html` para `tests/fixtures/` (sem nome, e-mail, títulos de projeto ou
URLs de mídia) e acrescente a chave em `PRIMARY_BY_FIXTURE` de `tests/selectors.test.ts`. Depois:

```bash
npm test          # registro, fallbacks, pacote de diagnóstico, dispensa de diálogos
npm run doctor    # contra o Flow de verdade
```

## 5. Ensaie antes de gastar

`flow_generate_video` e `flow_generate_image` aceitam `dryRun: true`: o MCP escolhe modelo, proporção e
quantidade, anexa as referências, digita o prompt, tira uma captura (`diagnosticScreenshot`) e para antes
de enviar. Só depois de olhar a captura rode de verdade.

## Diálogos novos por cima da tela

Avisos de novidades e tutoriais são fechados sozinhos por `src/overlays.ts`, que só clica em rótulos de
dispensa conhecidos (Fechar, Entendi, Começar, Agora não, a seta do carrossel…). Ele **nunca** clica em
Concordo/Aceitar/Upgrade/Sair/Excluir; diálogos de termos, verificação ou CAPTCHA viram o erro
`user_action_required`, para o dono da conta resolver no navegador dele.
