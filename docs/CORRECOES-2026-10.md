# Correções de outubro de 2026 (UI do Flow com agente, pt-BR)

> Registro histórico das correções feitas neste fork em 01–02/10/2026, antes do registro de seletores da v0.3.0.
> Os nomes de função citados são os daquela época; hoje os seletores vivem em `src/selectors.ts`.
> O estado atual de cada pendência está no fim do arquivo e no [CHANGELOG](../CHANGELOG.md).

Contexto: interface do Flow em português (pt-BR), Chrome 154 no Windows, Flow com "agente" (UI de 2026).
Validado ao vivo chamando os métodos do `FlowAdapter` compilado contra o Flow logado. Suíte: 39/39 (dist recompilado em 02/10).

## Corrigido

| # | Problema | Correção |
|---|---|---|
| 1 | O `chrome.exe` lançado se relança e sai com código 0; `waitForCdp` tratava como falha e deixava um Chrome órfão segurando o perfil | código 0 = continuar esperando o CDP; erro explica "perfil preso" (`browser-manager.ts`, `tests/wait-for-cdp.test.ts`) |
| 2 | Ícones migraram de `<i class="google-symbols">` para `<mat-icon>`: 16 seletores quebrados (tune, arrow_forward, more_vert, download, close, add_2…) | constante `ICON = "i, mat-icon, .google-symbols"` |
| 3 | Botão "Novo projeto" só reconhecido em inglês/espanhol | `NEW_PROJECT_NAME` com pt-BR (`tests/locale-controls.test.ts`) |
| 4 | Textos de login e de falha de geração sem pt-BR (erro em pt-BR não era detectado) | `LOGIN_TEXT` e `FAILURE_TEXT` com pt-BR |
| 5 | Editor de prompt virou ProseMirror sem role/placeholder; `textarea` existente fica oculto | `.ProseMirror[contenteditable="true"]` no `promptLocator` |
| 6 | `openProject` checava o editor uma vez só, 1 s após navegar | espera até 20 s dentro de projeto; se falhar, recarrega uma vez |
| 7 | Configurações do agente usavam `tablist/tab`; agora são `radiogroup/radio` | `OPTION_GROUP` / `OPTION_ITEM` |
| 8 | Rádio `AUTO_APPROVE` sumiu; virou "Confirmar antes de gerar" (`mat-radio-group`, valor 1 = Sempre, 2 = Nunca) | `AUTO_APPROVE_POLICY` + `isPolicyOn` |
| 9 | **Perigoso**: "Salvar" das configurações = "último botão visível", que agora é "Iniciar geração" (gastaria crédito antes do prompt); com o painel fechado pegava uma sugestão do agente | `settingsSaveButton`: primeiro botão sem ícone depois do último grupo de opções |
| 10 | Esc solto fecha a lateral do agente (onde ficam prompt, configurações e gerar) | `closeOverlays` só age se há camada aberta |
| 11 | **Perigoso**: fechar menu clicando no fundo atravessa o clique para o elemento de baixo (abriu `/tools`; poderia acionar "Iniciar geração") | `closeOverlays` usa `dispatchEvent("click")` no fundo; Esc só se a camada for o diálogo de mídia |
| 12 | `closeSettings` clicava no último `close`, fechando a lateral inteira | prefere `arrow_back` ("Voltar") |
| 13 | Menus de modelo usam outros roles | `MENU_ITEM` (menuitem/menuitemradio/option) e seletor por seção `.image-model-picker-button` / `.video-model-picker-button` |
| 14 | Envio de referência: não há `input[type=file]`; o botão em inglês não existe | "add" do compositor → "Enviar mídia" (`upload`) → `filechooser` |
| 15 | Janela em segundo plano é congelada/estrangulada pelo Chrome | flags `--disable-renderer-backgrounding` e afins no lançamento |
| 16 | MCP que morre sem desconectar (ex.: `/mcp` reconectar) deixa a aba presa no depurador; todo CDP trava | `responsivePage`: testa a aba ao reaproveitar e troca por uma nova se não responder |
| 17 | Janela headless pequena → Flow mostra o compositor compacto, sem o painel do agente | `--window-size=1600,1000` + `setViewportSize(1600×1000)` em `preparePage` |
| 18 | Screenshot de diagnóstico estourava o tempo e derrubava o erro real | `timeout: 20_000` + `.catch(() => undefined)` |
| 19 | Imagem gerada não detectada (mídia agora vem de `flow-content.google`) | `img[src*="flow-content.google"]` no `mediaLocator` |
| 20 | Primeiro envio abre aviso de direitos de uso (Cancelar/Concordo) | camada sem opções com 2 botões → clica o último (Concordo) |
| 21 | Arquivo enviado só vai para "Envios"; não entra no prompt sozinho | seleciona a opção pelo nome do arquivo e clica "Incluir no comando" |
| 22 | Tooltip (`.cdk-overlay-pane`) confundido com o seletor de mídia | seletor = camada que contém `[role="option"]` |
| 23 | Veo leva mais de 2 min para começar; `clickGenerate` desistia | prazo de 300 s para vídeo (imagem continua 120 s) |
| 24 | `closeManagedBrowser` matava o Chrome; no Windows ele virava zumbi segurando o lockfile do perfil (erro 21) | tenta `Browser.close` pelo CDP antes; e `connectAccount` **não reinicia nem vai para headless** após o login: mantém a janela conectada viva e reaproveita |
| 25 | Seleção no seletor de mídia é a classe `asset-item-active` (`aria-selected` fica "false"); "Incluir no comando" (`detail-add-to-prompt-btn`) fica desabilitado até o envio terminar | checa a classe; clique em `button.detail-add-to-prompt-btn` com espera de 90 s |
| 26 | Recusa de política do Flow ("Não é possível gerar… Tente usar outro comando") não era reconhecida: esperava 300 s. E a detecção lia o histórico inteiro do chat, então uma falha antiga envenenaria o projeto | `failureAfterPrompt`: só considera texto depois do prompt atual e devolve a mensagem do Flow no erro (teste em `locale-controls.test.ts`) |
| 27 | Vídeo pronto aparece no chat como cartão `flow-a2ui-video-option` (pôster em `flow-content.google/image/…`), não como `<video>`: nunca era detectado | `mediaLocator` inclui `flow-a2ui-video-option img.video-thumbnail` |
| 28 | A URL assinada do vídeo só sai pelo editor; a do pôster dá 403 em `/video/` | `downloadViaEditor`: abre o cartão → `download` → "720p Tamanho original" → `saveAs` → volta ao projeto |
| 29 | Fila do agente ("I've started generating… waiting in the queue") virava erro `ui_changed` aos 300 s | `startedAfterPrompt`: a confirmação do agente conta como enviado; o job fica `processing` e o polling continua |
| 30 | "Algo deu errado. Tente de novo." (falha transitória do Flow) não era reconhecida | incluída no `FAILURE_TEXT` |

**Validado ponta a ponta em 02/10** (`run_generate.mjs`, Veo 3.1 Fast, 8 s): gerar → `processing` → `completed` →
download automático com manifest e sha256, ~1 min. Suíte 39/39. O servidor MCP em execução só pega o dist novo
depois de `/mcp`.

## Pendências levantadas em outubro (situação em 28/11/2026)

- **Escolha de conta forçada**: `importCookies` apaga todos os cookies do perfil antes de importar, então mesmo com
  `chooseGoogleAccount=false` o Google pede para escolher a conta de novo na janela do MCP.
- **Corrida no AccountChooser** (`chooseGoogleAccount=true`): a navegação para o seletor é interrompida por um redirecionamento para `flow.google.com`.
- **Popup da extensão**: sem ponte esperando, manda a sessão para a primeira porta (37421), que pode ser de outro processo.
- ~~**Um processo MCP + uma ponte por sessão do cliente**: processos antigos acumulam e disputam portas 37421–37430.~~ Resolvido na v0.3.0: o servidor encerra quando o cliente fecha o stdin e, ao iniciar, para as cópias órfãs.
- **Token de conexão** morre a cada reinício do MCP ou falha de conclusão: o usuário precisa clicar de novo.
- **Chrome zumbi**: mesmo com `Browser.close`, um Chrome headless fechado pode ficar vivo segurando o perfil.
  Mitigado na v0.3.0: antes de abrir o navegador, o MCP encerra o Chrome inalcançável que estiver preso àquele perfil.
- **Recusa com rosto enviado**: vídeo com foto realista enviada como ingrediente é recusado por política ("risco à reputação"),
  mesmo sendo imagem gerada pelo próprio Flow. Sem referência passa. Testar Personagens ou ativo já existente no projeto.
- **Upscale** (`readVideoDownloadOptions`/`upscaleLatest`) ainda usa menu de contexto do `<video>`; com os cartões novos
  precisa ir pelo menu de download do editor (1080p/4K "Aprimorada"). Não validado.
- **Personagens (`@Nome`)** do Flow não são suportados pelo MCP: hoje só anexa arquivos. Seria o caminho
  melhor para consistência + voz (Omni).
- **Duração**: a tela do agente não tem controle de duração (Omni 4–10 s, Veo 4/6/8 s). Na v0.3.0 o valor pedido vai como instrução no prompt.
- O popup da extensão parou de abrir uma vez; reinstalar resolveu. Causa desconhecida.
