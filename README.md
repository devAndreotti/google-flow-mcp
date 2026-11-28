# 🎬 Google Flow MCP

<p align="center">
  <img alt="GitHub top language" src="https://img.shields.io/github/languages/top/devAndreotti/google-flow-mcp?style=flat-square&labelColor=111827&color=22c55e">
  <img alt="GitHub repo size" src="https://img.shields.io/github/repo-size/devAndreotti/google-flow-mcp?style=flat-square&labelColor=111827&color=38bdf8">
  <img alt="GitHub stars" src="https://img.shields.io/github/stars/devAndreotti/google-flow-mcp?style=flat-square&labelColor=111827&color=f59e0b">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-eab308?style=flat-square&labelColor=111827">
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Playwright" src="https://img.shields.io/badge/Playwright-CDP-2EAD33?style=flat-square&logo=playwright&logoColor=white">
  <img alt="Model Context Protocol" src="https://img.shields.io/badge/MCP-stdio-7c3aed?style=flat-square&logo=modelcontextprotocol&logoColor=white">
  <img alt="Google Flow" src="https://img.shields.io/badge/Google%20Flow-Veo%20%7C%20Omni%20%7C%20Nano%20Banana-4285F4?style=flat-square&logo=google&logoColor=white">
</p>

<p align="left">
  <strong>Vídeos e imagens do Google Flow gerados pelo seu agente de IA, com a sua assinatura e sem chave de API.</strong><br />
  Servidor MCP local que dirige o Flow num Chrome próprio, descobre o que a conta oferece, protege os créditos e avisa exatamente o que quebrou quando o Google muda a tela.
</p>

![Banner do Google Flow MCP](./Banner.png)

> Fork de [miyakejima/google-flow-mcp](https://github.com/miyakejima/google-flow-mcp) (v0.2.3, MIT). O trabalho original é dos autores do upstream; este fork acrescenta o registro de seletores, o `doctor`, as proteções de crédito e as correções para a interface do Flow em pt-BR. O README original está em [docs/README-upstream.en.md](./docs/README-upstream.en.md).

---

## Visão geral

**Google Flow MCP** é um servidor [Model Context Protocol](https://modelcontextprotocol.io/) por stdio. Claude Code, Codex, Antigravity, Cursor ou qualquer cliente MCP local chama as ferramentas `flow_*`, e o servidor opera o site do Flow por Playwright/CDP num perfil de Chrome isolado, só dele.

O caminho de uma geração:

1. **Lê a conta ao vivo**: modelos, proporções e quantidades que o Flow mostra naquele momento, mais o saldo de créditos
2. **Configura e confere**: escolhe modelo, proporção e número de saídas nos padrões do agente e relê a tela para provar que ficou
3. **Envia uma vez**: anexa a referência, digita o prompt e cria um job persistente; se o Flow enfileirar, o job é consultado, nunca reenviado
4. **Baixa e documenta**: salva o arquivo na pasta do projeto com um manifesto `.flow.json` (hash, modelo usado, créditos antes e depois)

O foco deste fork é aguentar as mudanças de tela do Flow: quando algo sai do lugar, o erro diz qual elemento sumiu, o que foi tentado e onde está a evidência.

### Como o login funciona

Não há chave de API nem senha digitada. A extensão **Flow Login Bridge** (pasta [`extension/`](./extension)) fica no seu navegador de uso normal, onde você já está logado no Google. Ao clicar em **Connect Flow**, ela envia os cookies de sessão do Google para uma ponte que o MCP abre só em `127.0.0.1` (portas 37421 a 37430). O MCP importa esses cookies no perfil dele (`<dados>/profiles/<conta>`) e passa a usar o Flow como você. Os cookies não saem da máquina e não entram no repositório.

---

## Demo

<p align="center">
  <img src="./photo.png" alt="Exemplo visual do Google Flow MCP" width="92%" />
</p>

Saída real do `npm run doctor` em 28/11/2026 (Flow em pt-BR):

```text
selector              status    stage     detail
projectLinks          PASS      home      primary: css a[href*="/project/"]
accountChip           PASS      account   primary: css .header-user-button
creditsCount          PASS      account   primary: css .credits-count
agentPanel            PASS      project   primary: css flow-agent-panel
promptEditor          PASS      project   primary: css .ProseMirror[contenteditable="true"]
generateButton        PASS      project   primary: css flow-generate-icon-button button
agentSettingsButton   PASS      project   primary: role=button name~/…agent settings/i
confirmNever          PASS      settings  primary: flow-toggles[aria-label~confirm] radio named Nunca/Never
modelOptions          PASS      defaults  primary: css flow-radio-group.model-radio-group label.radio-option
uploadButton          PASS      picker    primary: button, [role="menuitem"] with icon upload|upload_file|file_upload
videoCards            PASS      editor    primary: css flow-a2ui-video-option img.video-thumbnail
editorDownloadButton  PASS      editor    primary: flow-editor-header button with icon download
…
pass 26 · fallback 0 · fail 0 · skip 3

Flow pt · account personal · MCP 0.3.0 · 1030 credits
video models: omni-1-2-flash, omni-1-1-flash, veo-3-1-lite, veo-3-1-fast (selected), veo-3-1-quality
```

---

## Fluxo

```mermaid
flowchart LR
    A["Agente de IA<br/>(cliente MCP)"] --> B["flow_inspect_account<br/>modelos, proporções, saldo"]
    B --> C["flow_generate_video<br/>dryRun opcional"]
    C --> D["Registro de seletores<br/>estratégias em ordem"]
    D -->|achou| E["Flow no Chrome do MCP<br/>configura, anexa, envia"]
    D -->|não achou| F["ui_changed<br/>pacote de diagnóstico"]
    F --> G["flow_doctor<br/>tabela passou/falhou"]
    E --> H["flow_job_status<br/>download + manifesto"]

    style A fill:#450a0a,color:#fff,stroke:#7f1d1d
    style B fill:#7f1d1d,color:#fff,stroke:#450a0a
    style C fill:#b91c1c,color:#fff,stroke:#7f1d1d
    style D fill:#dc2626,color:#fff,stroke:#7f1d1d
    style E fill:#f97316,color:#111827,stroke:#ea580c
    style F fill:#7f1d1d,color:#fff,stroke:#450a0a
    style G fill:#b91c1c,color:#fff,stroke:#7f1d1d
    style H fill:#f59e0b,color:#111827,stroke:#d97706
    linkStyle default stroke:#7f1d1d,stroke-width:2px
```

---

## Para quem é

- Quem paga o Google AI Pro/Ultra e quer gerar vídeo e imagem pelo agente, sem abrir o site
- Quem monta pipelines de mídia (teasers, cutscenes, material de jogo) e precisa do arquivo baixado na pasta do projeto, com manifesto
- Quem já perdeu crédito ou tempo porque uma automação de navegador clicou no lugar errado depois de uma atualização do Flow
- Quem roda o agente numa máquina e o Chrome logado em outra, por SSH

---

## Stack

- **TypeScript + Node.js 20+** para o servidor e a CLI
- **@modelcontextprotocol/sdk** para o transporte stdio e as ferramentas
- **Playwright (CDP)** para dirigir o Chrome/Chromium já instalado, com perfil próprio por conta
- **Extensão Chromium (Manifest V3)** para a ponte de login local
- **Zod** para validar as entradas das ferramentas
- **node:test + tsx** para os testes, com HTML capturado das telas atuais

---

## Pré-requisitos

*   [x] **Node.js 20 ou mais novo** - testado com 24 e 26
*   [x] **Chrome ou Chromium instalado** - o MCP usa o navegador do sistema; `FLOW_MCP_BROWSER_EXECUTABLE` força um caminho
*   [x] **Conta Google com acesso ao Flow** - os créditos saem da sua assinatura, como no site
*   [x] **Um cliente MCP por stdio** - Claude Code, Codex, Antigravity, Cursor, Claude Desktop
*   [ ] **FFprobe** (opcional) - acrescenta duração, resolução e codec ao manifesto

---

## Configuração

### 1. Instalar e compilar

```bash
git clone https://github.com/devAndreotti/google-flow-mcp.git
cd google-flow-mcp
npm ci
npm run build
```

### 2. Instalar a extensão de login

No Chrome de uso diário: `chrome://extensions` → **Modo do desenvolvedor** → **Carregar sem compactação** → pasta `extension/`. No Windows, `npm run install-extension` abre a página e mostra o caminho.

### 3. Registrar no cliente MCP

```json
{
  "mcpServers": {
    "google-flow": {
      "command": "node",
      "args": ["/caminho/para/google-flow-mcp/dist/index.js"],
      "env": { "FLOW_MCP_HEADLESS": "0" }
    }
  }
}
```

Para o Codex há um exemplo em [`examples/codex-config.toml`](./examples/codex-config.toml); para o Antigravity, `npm run setup:antigravity`. O passo a passo completo (em inglês, do upstream) está em [INSTALL.md](./INSTALL.md).

### 4. Conectar a conta

Peça ao agente "conecte minha conta do Flow". Ele chama `flow_begin_account_connection`, você clica em **Connect Flow** na extensão e responde "conectado"; ele termina com `flow_complete_account_connection`. Pela CLI:

```bash
node dist/cli.js account connect personal "Minha conta"
```

### 5. Variáveis de ambiente

| Variável | Descrição | Exemplo |
|---|---|---|
| `FLOW_MCP_DATA_DIR` | Pasta de dados (perfis, jobs, diagnósticos). Padrão: `%LOCALAPPDATA%\flow-mcp`, `~/.local/share/flow-mcp` ou `~/Library/Application Support/flow-mcp` | `D:\flow-mcp-data` |
| `FLOW_MCP_BROWSER_EXECUTABLE` | Caminho do Chrome/Chromium a usar | `/usr/bin/chromium` |
| `FLOW_MCP_HEADLESS` | `1` força o navegador sem janela | `0` |
| `FLOW_MCP_ALLOW_EXTENSIONS` | `1` mantém as extensões do perfil ligadas (padrão: desligadas, para nenhum popup roubar clique) | `0` |
| `FLOW_MCP_NO_CLEANUP` | `1` impede o MCP de encerrar cópias órfãs dele mesmo e Chrome zumbi ao iniciar | `0` |
| `FLOW_MCP_ACCEPT_UPLOAD_NOTICE` | `1` deixa o MCP aceitar o aviso de direitos de uso do primeiro envio de arquivo | `0` |

### 6. Testar

```bash
npm test          # testes unitários (os de seletor usam o Chrome do sistema)
npm run doctor    # confere cada seletor contra o Flow de verdade, sem gastar crédito
```

---

## Uso

### Fluxo diário

1. Peça ao agente em linguagem natural: "gere um vídeo 16:9 com o Veo 3.1 Fast a partir desta imagem e salve em `public/generated`"
2. O agente chama `flow_list_accounts` → `flow_inspect_account` → `flow_generate_video`
3. Se o job voltar `processing`, ele consulta `flow_job_status` com o mesmo ID até `completed`
4. O arquivo e o manifesto `.flow.json` aparecem na pasta pedida; o retorno traz `effectiveModel`, `effectiveAspectRatio`, `effectiveOutputs` e, quando o Flow mostra, `creditsBefore`/`creditsAfter`/`creditsSpent`

### Ferramentas MCP

| Ferramenta | O que faz | Gasta crédito |
|---|---|---|
| `flow_help` | Resume o que o MCP faz e dá exemplos de pedido | não |
| `flow_list_accounts` | Lista as contas locais e diz se há uma pronta para gerar | não |
| `flow_begin_account_connection` | Primeiro passo do login: arma a ponte e devolve as instruções para o clique na extensão | não |
| `flow_complete_account_connection` | Segundo passo: importa a sessão recebida e valida o acesso ao Flow | não |
| `flow_login_bridge_status` | Diagnóstico da ponte de login | não |
| `flow_inspect_account` | Lê modelos, proporções, quantidades, saldo e opções de upscale da conta | não |
| `flow_doctor` | Confere todos os seletores do registro e devolve a tabela passou/falhou | não |
| `flow_generate_video` | Gera vídeo (texto ou imagem de referência), acompanha e baixa | sim (`dryRun: true` não gasta) |
| `flow_generate_image` | Gera ou edita imagem | sim (`dryRun: true` não gasta) |
| `flow_job_status` | Consulta um job e finaliza o download já autorizado | não |
| `flow_upscale_video` | Pede o upscale de um job de vídeo (não revalidado na tela de nov/2026) | sim |
| `flow_download_job` | Baixa de novo o resultado de um job, pela identidade exata do arquivo | não |

### Exemplo

Argumentos de `flow_generate_video` para imagem → vídeo com modelo explícito:

```json
{
  "prompt": "O menino corre de perfil pela ponte ao pôr do sol; a câmera lateral acompanha em tracking.",
  "model": "veo-3-1-fast",
  "aspectRatio": "16:9",
  "durationSeconds": 8,
  "outputs": 1,
  "referenceFiles": ["/abs/keys/K3d.png"],
  "referenceMode": "first_frame",
  "outputDirectory": "/abs/projeto/public/generated",
  "dryRun": true,
  "confirmCreditSpend": true
}
```

Com `dryRun: true` o MCP para antes de enviar e devolve uma captura em `diagnosticScreenshot`. Olhou, está certo: repita com `dryRun: false`.

### Proteção de crédito

- **Uma saída por chamada**: `outputs` acima de 1 só passa com `allowMultipleOutputs: true`. A quantidade é fixada na tela e relida antes do envio, mesmo quando é 1
- **Modelo explícito**: um ID que a conta não oferece falha com a lista dos disponíveis. `ui-default` mantém o padrão do projeto, que pode ser um Omni: peça `veo-3-1-fast` (ou outro) pelo ID quando quiser Veo
- **Nada é enviado pela metade**: se a referência não aparece anexada ou o prompt não ficou na caixa, a chamada falha antes do envio
- **Sem reenvio cego**: job enfileirado é consultado, nunca gerado de novo
- **Duração**: a tela do agente não tem controle de duração; `durationSeconds` vai como instrução no prompt. Veo aceita 4, 6 ou 8 s em texto → vídeo e só 8 s com imagem de referência; um valor fora disso falha antes do envio
- **Pergunta em vez de vídeo**: se o agente do Flow responder com uma pergunta, o job falha em segundos com o texto dele, sem ficar esperando

### Uso remoto por SSH

O Chrome logado pode ficar numa máquina (por exemplo o desktop Windows) e o agente em outra (um Linux na mesma rede ou tailnet). Como o transporte é stdio, basta o cliente MCP chamar o servidor por SSH:

```json
{
  "mcpServers": {
    "google-flow": {
      "command": "ssh",
      "args": ["-T", "meu-windows", "node", "D:\\caminho\\google-flow-mcp\\dist\\index.js"]
    }
  }
}
```

O que muda no uso remoto:

- `referenceFiles` e `outputDirectory` são caminhos **da máquina onde o MCP roda**. Mande a referência antes (`scp ref.png meu-windows:D:/Temp/`) e traga o resultado depois (`scp meu-windows:D:/Temp/out/video.mp4 .`)
- O servidor e o Chrome dele vivem enquanto a sessão SSH estiver aberta; ao fechar, o servidor encerra sozinho e libera a porta da ponte
- O clique em **Connect Flow** continua sendo feito no navegador da máquina remota; só é preciso de novo quando a sessão do Google expira
- O `doctor` também roda por SSH: `ssh meu-windows "cd /d D:\caminho\google-flow-mcp && node dist\cli.js doctor personal"`

### O que fazer quando o Flow muda a tela

1. Rode `npm run doctor` (ou peça `flow_doctor` ao agente). `FALLBACK` ainda funciona; `FAIL` é o que quebrou
2. Abra a pasta indicada no erro, em `<dados>/diagnostics/ui-changed-<seletor>-<data>/`: `screenshot.png`, `interactive.txt`, `page.html` e `report.json`
3. Ajuste a entrada daquele seletor em [`src/selectors.ts`](./src/selectors.ts), acrescentando a estratégia nova no topo
4. Guarde o trecho da tela em `tests/fixtures/`, rode `npm test` e o `doctor` de novo

O guia completo está em [docs/QUANDO-O-FLOW-MUDAR.md](./docs/QUANDO-O-FLOW-MUDAR.md).

### Diferenças em relação ao upstream

| Área | Upstream v0.2.3 | Este fork v0.3.0 |
|---|---|---|
| Seletores | espalhados pelo adaptador, vários "o primeiro/último da página" | registro único em `src/selectors.ts`, estratégias em ordem e escopo por painel |
| Erro `ui_changed` | mensagem genérica | diz o elemento, as estratégias tentadas e grava pacote de diagnóstico |
| Autodiagnóstico | não tem | `flow_doctor`, `flow-mcp-cli doctor`, `npm run doctor` |
| Interface | inglês/espanhol, tela de jul/2026 | também pt-BR, tela de nov/2026 (configurações do agente, padrões por mídia) |
| Diálogos de novidades | travam a automação | dispensados por lista de rótulos seguros; termos e verificação viram `user_action_required` |
| Modelo | mantém o padrão em silêncio | escolha explícita, erro com a lista, `effectiveModel` no retorno |
| Crédito | `outputs` livre | uma saída por padrão, conferência antes do envio, saldo antes/depois, `dryRun` |
| Processos | servidores antigos acumulam e prendem as portas 37421–37430 | encerra com o stdin, para órfãos e Chrome zumbi ao iniciar |
| Extensões no perfil do MCP | carregadas | desligadas por padrão |

Histórico detalhado: [CHANGELOG.md](./CHANGELOG.md) e [docs/CORRECOES-2026-10.md](./docs/CORRECOES-2026-10.md).

### Limitações conhecidas

- O upscale (`flow_upscale_video`) ainda usa o caminho antigo de menu e não foi revalidado na tela atual
- Personagens (`@Nome`) do Flow não são suportados; só anexos de arquivo
- Trocar de conta reimporta os cookies e o Google pode pedir a escolha da conta de novo
- O Flow pode recusar por política vídeos com rosto realista enviado como referência
- A resposta do agente do Flow é texto livre: se ele não confirmar nem começar a gerar em 5 minutos, o job falha com o último texto dele

---

## Estrutura do projeto

```text
google-flow-mcp/
├── src/
│   ├── index.ts             # servidor MCP: ferramentas flow_*
│   ├── cli.ts               # flow-mcp-cli: account, doctor, browser
│   ├── flow-adapter.ts      # o roteiro no Flow: abrir projeto, configurar, anexar, enviar, baixar, doctor
│   ├── selectors.ts         # registro de seletores (o arquivo a editar quando a tela muda)
│   ├── ui.ts                # "ache ou falhe com evidência"
│   ├── diagnostics.ts       # pacote de diagnóstico
│   ├── overlays.ts          # dispensa de diálogos e menus
│   ├── browser-manager.ts   # Chrome por conta, CDP, travas entre processos
│   ├── process-cleanup.ts   # servidores órfãos e Chrome zumbi
│   ├── cookie-bridge.ts     # ponte local de login
│   └── store.ts             # contas, jobs e pastas de dados
├── extension/               # Flow Login Bridge (Manifest V3)
├── tests/                   # node:test
│   └── fixtures/            # HTML das telas atuais, sem dados de conta
├── docs/                    # guias e histórico
├── examples/                # configurações de cliente MCP
├── scripts/                 # instaladores auxiliares
├── INSTALL.md               # instalação detalhada (upstream, em inglês)
├── AGENTS.md                # regras para agentes instaladores
├── CHANGELOG.md
└── README.md
```

---

## Contribuindo

Contribuições são bem-vindas!

1. Faça um fork do repositório
2. Crie uma branch: `git checkout -b feature/sua-feature`
3. Commit suas alterações: `git commit -m "feat: minha contribuição"`
4. Push da branch: `git push origin feature/sua-feature`
5. Abra um Pull Request com um resumo das alterações

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`.

Mudou um seletor? Inclua a tela como fixture e a saída do `npm run doctor` no PR. Nunca suba cookies, perfis, capturas com dados de conta ou a pasta de dados.

---

## Licença

Este projeto está sob a licença **MIT**, a mesma do upstream. O aviso de copyright original ("Google Flow MCP contributors") é mantido. Veja o arquivo [LICENSE](./LICENSE) para detalhes.

Projeto independente, sem vínculo com o Google. Google Flow, Veo e Nano Banana são marcas do Google LLC.

---

<p align="center">
  Desenvolvido com ☕ por <a href="https://github.com/devAndreotti">devAndreotti</a>
</p>
