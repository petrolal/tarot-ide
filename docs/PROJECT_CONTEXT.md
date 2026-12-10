# Tarot IDE — Contexto, Stack, Regras e Casos de Uso

> **Fonte única de verdade (Single Source of Truth)** para engenheiros e agentes de IA (`claude-code`, `codex`, `agy`, etc.) que atuam no desenvolvimento do **Tarot IDE**.
> **Status de release**: `0.x-beta` — Fases 1–6 (`M6.1–M6.34`), Fase 7 (`M7.1–M7.10`), Gates `G1`/`G2`/`G4`/`G6` e Interoperabilidade Externa (`KI-01–KI-23`, 100% agnóstica em produção) **100% concluídos** (`512/512` testes unitários + `28/28` testes ao vivo `TAROT_REAL_CLI=1`). Stable (Linux) aguarda apenas confirmação CI do job `smoke-test-linux-deb` (`G3`/`G5`) e roteiro manual (`TD-47` + §7 de `docs/STABILITY_CHECKLIST.md`). **Filosofia**: CLI-first (BYOA) — competir em UX/fluxos sobre `claude`/`codex`/`agy`/ACP, não em modelos próprios.
> Leia este documento, `docs/STABILITY_CHECKLIST.md` (Release Gate, Matriz de CLIs e Backlog Ativo) e `docs/UPSTREAM_SYNC.md` (sincronização com `microsoft/vscode` e matriz de conflitos) antes de planejar ou alterar qualquer arquivo do repositório. Histórico concluído preservado em `docs/archive/`.

---

## 1. Visão do Produto & Identidade

O **Tarot IDE** é uma IDE **100% agêntica**, inspirada no **layout e workflow do Kiro IDE** (*Spec-Driven Development*, *Agent Steering*, *Agent Hooks* e *Painel Agêntico Dedicado*), construída sobre o núcleo open-source do Visual Studio Code (`microsoft/vscode` / Code - OSS) e Electron.

**Diferencial central (BYOA — Bring Your Own Agents):**
Em vez de amarrar o usuário a um único modelo proprietário em nuvem ou ao GitHub Copilot, o Tarot IDE **detecta e orquestra diretamente as ferramentas agênticas de IA já instaladas na máquina do usuário** — com suporte nativo inicial a **`claude-code`** (`claude`), **`codex`** (`codex`) e **`agy`** (`agy`).

| Propriedade | Valor configurado |
| --- | --- |
| **Nome do Produto (`nameShort` / `nameLong`)** | `Tarot IDE` |
| **Binário / CLI (`applicationName`)** | `tarot` |
| **Protocolo de URL (`urlProtocol`)** | `tarot://` |
| **Diretório de Dados do Usuário** | `.tarot-ide` (`~/.tarot-ide`) / compartilhado: `.tarot-ide-shared` |
| **Diretório de Artefatos do Workspace** | `.tarot/` (`specs/`, `steering/`, `hooks/`, `workflows/`, `sessions/`, `checkpoints/`, `settings/mcp.json`) + `AGENTS.md` na raiz *(permissões de workspace ficam fora do repo em `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`)* |
| **Servidor / Túnel** | `tarot-server` (`.tarot-ide-server`) / `tarot-tunnel` |
| **Bundle IDs** | macOS: `com.tarot.ide` · Linux: `com.tarot.ide` (`tarot-ide`) · Windows: `Tarot.TarotIDE` |
| **Marketplace de Extensões** | **Open VSX Registry** (`https://open-vsx.org/vscode/gallery`) |
| **Temas Padrão** | **Tarot Arcana Dark** (`#0A0A16` / `#1D1135` / `#4B0082` / `#D4AF37` / `#4FD1C5`) e **Tarot Arcana Light** (`#FAF9FD` / `#F4F1FA` / `#4B0082` / `#8F6B0A` / `#0D7377`) |
| **Tema de Ícones Padrão** | **Tarot Arcana Icons** (`tarot-arcana-icons` — 46 SVGs de pastas e arquivos) |
| **Repositório Oficial (`origin`)** | `https://github.com/petrolal/tarot-ide.git` |
| **Licença & Copyright** | **GNU GPL v3.0** (`LICENSE` / `LICENSE.txt`) · **Copyright (c) 2026 Lucas Petrola** (`NOTICE.md`, atribuição obrigatória em forks + suporte a dual-licensing comercial; MIT do upstream preservada em `LICENSE-VSCODE-MIT.txt`) |
| **Copilot / Telemetria Microsoft** | **Desativados** (`enableTelemetry: false`, sem `defaultChatAgent`, `--disable-extension=GitHub.copilot-chat`) |

---

## 2. Stack Técnica

### 2.1 Base & Runtime
| Camada | Tecnologia / Versão | Notas |
| --- | --- | --- |
| **Core Editor** | `microsoft/vscode` (`Code - OSS`) `1.148.0` | Commit upstream base: `6cb9b401f8e7209fecb7ffe4d45dcb490e5dbb87` |
| **Shell Desktop** | **Electron `43.8.10`** | Configurado em `package.json -> nativeBuild.target` |
| **Node.js** | **Node `24.22.x`** (`.nvmrc`: `24.22.1`) | Validado em `build/npm/preinstall.ts` |
| **Gerenciador de Pacotes** | **`pnpm@12.16.0`** | **Obrigatório.** `npm install` é bloqueado pelo `preinstall.ts`. |
| **Linguagem Principal** | **TypeScript** (`strict: true`, `ES2024`) | `extensions/tsconfig.base.json` (`noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`) |
| **Build & Bundling** | `build/next/index.ts` (transpile), `gulp`, `esbuild` | `extensions/tarot-core/esbuild.mts` gera bundle de produção (`dist/extension.js`) |
| **UI de Extensões** | VS Code Extension API (`src/vscode-dts/vscode.d.ts`), `WebviewView`, `TreeView`, `DiffEditor` | Estilização aderente aos CSS tokens `--vscode-*` / paleta Arcana |
| **Orquestração de Agentes Locais** | `node:child_process`, `node-pty` / streams NDJSON, `FileSystemWatcher`, MCP | Sem acoplamento a SDK proprietário de um único fornecedor |
| **Toolchain Linux (Ubuntu 24.04)** | `git`, `python3`, `build-essential`, `pkg-config`, `libx11-dev`, `libxkbfile-dev`, `libsecret-1-dev`, `libkrb5-dev` | Obrigatórios para compilação de módulos nativos |

### 2.2 Runtimes Agênticos Locais Alvo (BYOA)
| Agente | Binário esperado no `PATH` | Papel no Tarot IDE |
| --- | --- | --- |
| **Claude Code** | `claude` | Execução agêntica (edição, terminal, planejamento, modo headless/JSON stream) |
| **OpenAI Codex CLI** | `codex` | Execução agêntica local via CLI / modo não-interativo |
| **Antigravity CLI (`agy`)** | `agy` | Execução agêntica local via CLI / workflows |
| **Extensível (Custom / ACP)** | Configurável em `tarot.agents.custom` ou via **ACP** (`agy acp`, etc.) | Permite descobrir e orquestrar dinamicamente qualquer CLI compatível via catálogo declarativo ou **Agent Client Protocol (ACP)** (M3.8b), sem hardcode de adaptadores por CLI |

### 2.3 Compatibilidade Desktop & Web (`tarot-server`)
| Modo de execução | O que herda do Tarot IDE | Limites |
| --- | --- | --- |
| **Desktop (Electron)** | 100% — UI, tema Arcana, ícones, Open VSX, `tarot-core` e BYOA local (`claude`, `codex`, `agy`). | Nenhum. |
| **Web remoto (`tarot-server` / `tarot-tunnel`)** | 100% — o navegador renderiza a UI (TreeViews + Webview do `Tarot Agent`) enquanto `tarot-core` roda no **Extension Host Node.js do servidor** com acesso aos CLIs BYOA, Git e `.tarot/`. | Requer `extensionKind: ["workspace"]` e assets via `webview.asWebviewUri`. |
| **Web puro (somente browser, sem backend Node)** | Identidade visual (tema Arcana, ícones, `nls.ts`), Open VSX e ocultação do Copilot/Agents Window. | **Sem BYOA local** (browser não possui `child_process.spawn` nem acesso ao `PATH`/filesystem local); agentes nesse modo dependem de backend `tarot-server` ou ponte remota. |

---

## 3. Regras e Guardrails do Projeto (Obrigatório para Agentes)

### 3.1 Regras Arquiteturais (Extension-First)
1. **Regra de Ouro (90%+ em `extensions/tarot-core/`)**: toda nova feature do Tarot IDE (Painel Agêntico, Specs, Hooks, Steering, detectores/adaptadores de CLIs, comandos, configurações `tarot.*`) **DEVE** ser implementada dentro de `extensions/tarot-core/` (ou extensões irmãs `extensions/tarot-*`).
2. **Núcleo (`src/vs/`) sob restrição estrita**: só modificar `src/vs/` quando for tecnicamente impossível via Extension API (ex.: layout default do workbench ou guards de remoção do Copilot). Toda alteração em `src/vs/` deve ter o menor diff possível e ser imediatamente registrada na Seção 5 deste documento e em `docs/UPSTREAM_SYNC.md`.
3. **Nunca deletar `extensions/copilot/`, `extensions/theme-*` nem `src/vs/sessions/` do Git**: o Copilot e a Agents Window nativa são desativados via `product.json`, flags e defaults; os temas upstream (`extensions/theme-*`) permanecem como fallbacks (High Contrast, Solarized, Monokai). Deletar essas pastas quebraria `pnpm-lock.yaml` e criaria conflitos massivos em merges com `upstream`.
4. **Nunca fazer find-and-replace global de "VS Code" em `src/vs/` ou `extensions/*/package.nls.json`**: o rebranding de textos da UI do core já é feito de forma centralizada e segura em `src/vs/nls.ts` (`_rebrandMessage`).

### 3.2 Regras de Git e Versionamento
5. **Branch de desenvolvimento**: trabalhar sempre em `tarot-main` (ou feature branches criadas a partir dela). **Nunca** commitar na branch `main` (reservada exclusivamente para espelhar `upstream/main`).
6. **Commits atômicos e verificados**: antes de commitar, validar JSON/XML modificados, rodar `pnpm exec gulp compile-extension:tarot-core` e, se tocou em `src/vs/`, rodar `node build/next/index.ts transpile` e `pnpm run typecheck-client`.
7. **Manter docs sincronizadas**: qualquer novo arquivo em `src/vs/`, novo script em `package.json` ou nova feature deve atualizar `docs/PROJECT_CONTEXT.md` (Seções 4–7), `docs/UPSTREAM_SYNC.md` (se tocou núcleo/upstream) e `docs/STABILITY_CHECKLIST.md` (Release Gate / Backlog) no mesmo ciclo.

### 3.3 Regras de Privacidade, Segurança e Execução de Agentes
8. **Telemetria zero da Microsoft**: nunca reintroduzir `enableTelemetry: true`, `aiConfig`, `tasConfig`, `defaultChatAgent` ou endpoints proprietários Microsoft no `product.json`.
9. **Marketplace livre**: manter `extensionsGallery` apontando exclusivamente para o **Open VSX Registry**.
10. **Segurança na orquestração de CLIs locais**:
    - Executar sempre com `spawn(binary, args, { shell: false })` (nunca concatenar prompts do usuário em strings de shell).
    - Nunca logar ou persistir tokens/credenciais do usuário em `.tarot/` ou OutputChannels.
    - Respeitar *Workspace Trust* (`vscode.workspace.isTrusted`) antes de disparar Agent Hooks automáticos ou comandos de escrita no disco (`untrustedWorkspaces: "limited"` e `virtualWorkspaces: false` em `package.json`).
    - Configurações que apontam para executáveis locais (`tarot.agents.paths.*` e `tarot.agents.custom`) usam `"scope": "machine"` para impedir que um `.vscode/settings.json` clonado injete binários arbitrários; `tarot-core` declara `"extensionKind": ["workspace"]` para compatibilidade com `tarot-server`.
    - Em Webviews, aplicar CSP estrita (`nonce`), nunca usar `innerHTML` com conteúdo não sanitizado de saída de LLMs/CLIs, e escapar HTML (`&`, `"`, `<`, `>`) ao interpolar strings localizadas `l10n.t()` em templates HTML.
    - Ao importar skills via Git URL (`skillsService.ts`), restringir hosts aceitos, rejeitar nomes de branch começando com `-` (evitando *git option injection*), usar `--` antes da URL, validar que `subpath` permanece confinado em `tmpDir`, e nunca copiar `.git/` nem nomes de pasta `.`/`..`.
    - No provedor `#url` (`contextProviders.ts`), exigir `https://`, bloquear hosts locais e IPs privados/link-local (SSRF) e impor limite de bytes durante a leitura da resposta antes de bufferizar; `#spec` também deve exigir `vscode.workspace.isTrusted` antes de ler `.tarot/specs/`.
    - Ao classificar um comando `shell` como "seguro por padrão" (ex.: `git` somente-leitura em `policyEngine.ts`), **sempre checar redirecionamento não citado (`>`, `>>`, `<`) antes de liberar** — `git show ... > arquivo` é escrita, não leitura; um allowlist que olha só o subcomando permite escrita arbitrária sob o `allow` padrão (achado e corrigido em revisão de código, 2026-11-22; ver `policyEngine.ts::hasUnquotedRedirection`).
    - Nunca montar o argv de um processo com prompt de tamanho ilimitado: todo adapter BYOA passa o prompt como argumento único de CLI, e `promptBuilder.ts` injeta conteúdo de Steering/anexos sem limite — validar o tamanho total (binário+argv) **antes** do `spawn`, com limite conservador por plataforma (bem mais estrito no Windows) em vez de deixar o SO falhar com `E2BIG`/`ENAMETOOLONG` (ver `agents/commandLineLimits.ts` + cap por seção em `promptBuilder.ts`).
    - Uma regra `allow` com `match` (preset ou regra do usuário) nunca deve casar um comando `shell` com redirecionamento não citado (`>`/`>>`/`<`) escapando do que o `match` nomeia — `cat *` não é "ler o arquivo" quando o comando é `cat secrets.env > /tmp/exfil.txt` (ver `policyEngine.ts::ruleMatchesValue`/`hasUnquotedRedirection`). Uma regra sem `match` (ex. `allow-all`) é concessão deliberada e fica fora dessa checagem.
    - A capability `fs_write` precisa estar **realmente conectada** a algo que a avalie — definir o schema/presets sem nenhum call-site de `evaluate('fs_write', ...)` no runtime é o mesmo que não ter política nenhuma para escrita de arquivos (ver `agentPanelView.ts::reviewFileWritesForTurn`, que fecha esse gap para o que o diff do checkpoint consegue enxergar; `.tarot/**` só deve ficar fora desse diff quando é bookkeeping auto-referencial do próprio Tarot — `checkpoints/`, `sessions/` — nunca o `.tarot/` inteiro, senão as invariantes que protegem `.tarot/{settings,hooks,agents,workflows,powers}/**` nunca são de fato vistas).
    - Nunca presumir que "nenhuma CLI expõe canal para negar uma tool call" sem checar `<cli> --help` primeiro: `claude` expõe `--permission-mode`/`--permission-prompt-tool` de verdade, e sem passar nada o CLI roda no seu próprio padrão (`manual`), que **nega tudo** em modo `-p` headless sem host configurado — um adapter que não traduz o autonomy mode do composer para a flag nativa do CLI não é "advisory e levemente menos rico", é **sem efeito nenhum** (achado pelo usuário na prática: agente travado pedindo aprovação numa UI que não existe nesse contexto; ver `claudeAdapter.ts` e Débitos Técnicos item 19).
    - Gatilhos externos (`external_trigger`, `M6.25` — ex.: menção `@tarot` num comentário de Issue/PR do GitHub) são um vetor de prompt injection por construção: qualquer pessoa que comente num repositório público pode disparar uma sessão de agente. A capability `external_trigger` **nunca** usa o default `ask` das demais capabilities (um poller headless não tem usuário para responder) — o default é `deny` incondicional, e ela é excluída da expansão da meta-capability `all`, então só uma regra explícita em `permissions.yaml` liga a funcionalidade (ver `policyEngine.ts::defaultDecision` e `permissionTypes.ts::META_EXPANSIONS`). A sessão disparada roda sempre num Git worktree isolado (`checkSessionConcurrency` rejeita incondicionalmente uma sessão `isExternalTrigger` fora de um worktree) e o resultado nunca é publicado de volta ao GitHub sem uma confirmação modal explícita do usuário — ver `externalTriggerListener.ts` e `extension.ts::checkExternalTriggersNow`/`reviewPendingExternalPublishes`.
    - **Safe Mode de Emergência (`M6.33`, `permissions/safeMode.ts`)**: ativável via `TAROT_SAFE_MODE=1`, setting `tarot.safeMode` (`scope: "application"` — imune a override por `.vscode/settings.json` do repositório) ou Command Palette (`tarot.safeMode.{toggle,enable,disable}`). Enquanto ativo, `isTarotSafeModeActive()` bloqueia em profundidade toda leitura ou execução de `AGENTS.md`, Steering (incluindo memória de sub-agentes e Output Styles de workspace), Hooks (arquivo e Git/PR), MCP, Skills, Powers, Custom Agents e `permissions.yaml` de workspace, exibindo um badge persistente na Status Bar (`$(shield) Tarot Safe Mode`). Sair do Safe Mode **sempre** exige confirmação modal explícita do usuário (`disable({ confirmed: true })`) e nunca ocorre silenciosamente por mudança de configuração.

### 3.4 Regras de Build e Validação
11. **Usar sempre `pnpm`** (nunca `npm`). Preferir os scripts leves `pnpm run watch-tarot`, `pnpm run watch-tarot-fast`, `pnpm run watch-tarot-core` e `pnpm run compile-tarot`.
12. **`tarot-core` não vai em `product.json -> builtInExtensions`**: aquele campo é apenas para extensões externas baixadas via GitHub/Marketplace; extensões locais em `extensions/` são registradas em `build/gulpfile.extensions.ts`, `pnpm-workspace.yaml` e `build/npm/dirs.ts`.
13. **Workspace Trust amplo**: nada em `.tarot/` (agents, steering, skills, MCP, workflows, hooks, powers) é carregado/executado em workspace não confiável; permissões do workspace ficam **fora do repositório** e o agente nunca escreve nos próprios arquivos de permissões/settings (ver M3.8a). Como defesa em profundidade (`TD-16`), os serviços puros de descoberta (`TarotHookEngine`, `TarotSkillsService`, `TarotMcpConfigService`, `TarotCustomAgentService`, `TarotRecipeLoader` e `TarotPowersService`) exigem o parâmetro explícito `trusted: boolean` na assinatura de `discover`/`discoverFiles` e ignoram o diretório do workspace quando `trusted === false` — mesmo que um call-site passe `workspaceRoot` sem gate externo. Isso inclui as TreeViews que listam esse conteúdo: `HooksTreeProvider`, `SteeringTreeProvider` (que também lista o `AGENTS.md` da raiz como Steering) e `SpecsTreeProvider` só populam depois de `vscode.workspace.isTrusted` ser verdadeiro, e atualizam (`refresh()`) ao evento `onDidGrantWorkspaceTrust` em vez de ficar travadas vazias até o próximo file-watcher disparar.

### 3.5 Regras de Idioma e Localização

14. **Divisão de idioma (decidido)**: o *chrome* da UI (títulos de comando, mensagens de aviso/erro, placeholders, tooltips, rótulos de TreeView, texto do painel agêntico) é **em Inglês** e **sempre externalizado** com `vscode.l10n.t()`; já os **prompts enviados aos agentes** e os **templates de documentos gerados** (`.tarot/specs/**`, `.tarot/steering/**`, hooks criados por `tarot.hooks.create`) permanecem **em PT-BR**. Docs em PT-BR; identificadores e comentários técnicos em Inglês (ver `AGENTS.md` §2e).
15. **Mecanismo único**: use `vscode.l10n.t()` (e `package.nls.json` para strings de manifesto) — convenção das extensões built-in deste repositório. **Não** introduza `vscode-nls`.
16. **Webviews**: o host renderiza o HTML estático com o catálogo de `views/panelStrings.ts` e injeta o mesmo catálogo na webview como `window.__tarotL10n` (dentro de `<script nonce="...">`, com `<` escapado). `media/webview/panel.js` consome esse catálogo via helper `t(key, ...args)` — nunca duplique literais de UI no JS.
17. **Traduções (`l10n/bundle.l10n.<locale>.json`)**: deliberadamente **não** versionadas ainda. `vscode.l10n.t()` faz fallback para a mensagem-fonte (Inglês), que é o idioma padrão escolhido.

### 3.6 Lições de Segurança P0 (Não Regredir — `TD-01–TD-40`)
- **Shell Parser (`permissions/shellParser.ts`)**: sempre separar `&`, `;`, `&&`, `||`, `|`, `\n` e bloquear `$()`, backticks, heredocs, process substitution `>(` e ANSI-C quoting `$'...'`; bloquear redirecionamentos não citados (`>`, `>>`, `<`) em regras `allow` com `match` e subcomandos `git` com `--output=`/`--ext-diff`/`--no-index`/`--textconv`.
- **Gate `fs_write` universal (`review/fileWriteReviewGate.ts`)**: nunca pular `reviewFileWritesForTurn` em erro, cancelamento, Cron, Crew ou Subagent DAG; `rejectHunk` nunca pode zerar arquivo pré-existente sem snapshot, e `restoreCheckpointFiles` nunca pode deletar arquivo tracked.
- **Limites de path & processo**: `pathGuard` exige separador de diretório + `fs.realpath` (contra symlink escape); `TAROT_INVARIANT_RULES` normaliza caminhos absolutos/Windows/caixa e protege `.tarotignore`, `.kiroignore` e `settings/**`; processos filhos (hooks, watch, ACP, adapters) sempre usam process-group kill (`SIGTERM` → `SIGKILL`) e buffer limitado (2 MB).
- **Anti-escalação de privilégios (`M7.10`)**: arquivos de agente versionados no repositório (`.tarot/agents/`, `.kiro/agents/` e `/upgrade-agent`) podem apenas restringir (`deny`/`ask`) — qualquer regra `allow` é removida em runtime.
- **Anti-exfiltração MCP & Ignore**: `tarot.mcp.approvedEnvVars` começa vazio `[]` (expansão `${VAR_NAME}` só para variáveis explicitamente aprovadas; valores nunca são logados); negação `!pattern` em `.tarotignore`/`.kiroignore` do repositório **nunca** sobrescreve regras globais (`~/.tarot/settings/tarotignore`).
- **Performance de UI & Sync**: streaming em Webviews usa `requestAnimationFrame` (zero reflow síncrono por chunk); `sessionSync.ts` usa cache `mtime/size` (0 `fs.readFile` em tick ocioso com 500 sessões); todo timer/watcher/listener fica em `context.subscriptions` (testado por arquivo).

### 3.7 Contrato de Interoperabilidade Externa & Marca Neutra
- **Produção 100% agnóstica de marca**: nenhum nome de IDE/ferramenta proprietária de terceiros ("Kiro") aparece em `package.json`, `package.nls.json`, catálogo ACP (`agentCatalog.ts`), toasts, CSS de webviews (`panel.css`) ou arquivos gerados em `.tarot/` (guarda automatizada em `kiroInteropAndIgnore.test.ts`).
- **Fallback silencioso somente-leitura**: controlado pela configuração unificada `tarot.interop.externalTools.enabled` (padrão `true`, sempre sujeito a Workspace Trust e Safe Mode). O Tarot lê regras/diretórios externos (`CLAUDE.md`, `.cursor/rules/`, `.windsurfrules`, `.github/copilot-instructions.md` e diretórios compatíveis) apenas como fallback — **`.tarot/` sempre vence** em conflito e **o Tarot escreve exclusivamente em `.tarot/`** (exceto ao marcar tarefas em arquivos já abertos pelo usuário).

---

## 4. Contratos de Artefatos & Schemas (`.tarot/`)

| Artefato | Localização & Formato | Contrato Principal |
| :--- | :--- | :--- |
| **Specs (SDD)** | `.tarot/specs/<slug>/{requirements\|bugfix,design,tasks}.md` (+ opcional `.config.kiro`) | Notação **EARS** (`WHEN ... THE SYSTEM SHALL ...`), fluxos *Requirements-First*, *Design-First*, *Bugfix* e *Quick Spec*; tarefas `- [ ]` (`*` opcional, `_Requirements:_`, `_Depends:_`, `**Property N:**` para PBT); CodeLens `Run Task`/`Run all Tasks` em ondas paralelas + `Markdown Review` (sidecar `.markdown-review-comments.json` auto-ignorado no git) + `Spec Drift Check` + `Evidence Summary`. |
| **Steering** | `AGENTS.md` (raiz + subpastas), `.tarot/steering/*.md`, `~/.tarot/steering/*.md` | 4 modos no frontmatter (`always`, `fileMatch` + glob, `auto`, `manual` via `/<id>`), referências vivas `#[[file:...]]`, Output Styles (`.tarot/steering/output-styles/*.md` + built-ins `concise`/`teaching`/`strict-tdd`) e memória por sub-agente (`.tarot/steering/subagents/<profile>.md`). |
| **Agent Hooks (`v1`)** | `.tarot/hooks/*.json`, `~/.tarot/hooks/*.json` | Triggers: arquivo (`PostFileCreate`/`Save`/`Delete`), tool (`Pre`/`PostToolUse`), permissão (`PermissionRequest`), ciclo de vida (`PromptSubmit`, `Stop`/`AgentStop`, `SessionStart`, `SessionEnd`, `Pre`/`PostCompaction`, `Pre`/`PostTaskExecution`, `SubagentStop`), Git/PR (`on:pre-commit`/`push`/`pull_request`). Ações `command` (STDIN JSON; `exit 0` stdout ou JSON estruturado `{ continue, stopReason, suppressOutput, systemMessage, additionalContext }`; `exit 2` bloqueia; offload `> 3.000` chars em `.tarot/hooks/output/`) ou `agent`; suporte a `confirm`/`confirmCommand` e `{{filePath}}`. |
| **Custom Agents & Sub-agentes** | `.tarot/agents/*.{md,json}`, `~/.tarot/agents/*.{md,json}` | Campos: `name`, `description`, `tools`, `excludedTools`, `resources` (`file://` e `skill://` com globs confinados + `knowledge://` ponte Crew), `permissions.rules` (escopo `'agent'`, `M7.10` remove `allow` de repo), `model`, `prompt`, `welcomeMessage`. Normalizador legado `toolsSettings`/`allowedTools` + `/upgrade-agent`. Sub-agentes herdam política mais restritiva. |
| **Workflows & Recipes** | `.tarot/workflows/*.workflow.{json,yaml}`, `~/.tarot/workflows/`, `extensions/tarot-core/recipes/` | Nós `step`, `sequence`, `repeat`, `parallel` (`all`/`allSettled`/`any`), `watch` (`command`/`github-pr`). Limites: `<= 50` steps estáticos, profundidade `<= 8`, `fileCheck` confinado ao workspace, checkpoints persistidos em `.tarot/workflows/runs/`, 7 recipes bundled + CLI headless `bin/tarot-cli.mts` (`ask = deny`). |
| **Skills & Powers** | `.tarot/skills/<id>/SKILL.md`, `.tarot/powers/<id>/{plugin.json,POWER.md}` | Skills com *progressive disclosure* (`/<id>`, `$<id>`). Powers compatíveis com Agent Plugins 1.0/1.1 (`author` string ou `{ name }`, `skills/`, `mcp.json` com `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`, `hooks.json`), 20 Powers curados offline + `tarot.powers.doctor`. |
| **MCP** | `.tarot/settings/mcp.json`, `~/.tarot/settings/mcp.json`, `.tarot/settings/mcp-catalog.json` | Transportes `stdio`, `http`, `sse`, `streamable-http`; `disabledTools` (enforced em `permissionBridge` + Claude `--disallowedTools`), `timeout` (ms), `${VAR_NAME}` restrito a `tarot.mcp.approvedEnvVars`, OAuth diferido não-bloqueante em `SecretStorage` e catálogo interno de workspace. |
| **Permissões & Sandbox** | `~/.tarot/settings/permissions.yaml` e `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml` | Sempre **fora do repositório**. Capabilities × efeitos (`deny > ask > allow > evaluate`), ponte pré-escrita real em ACP e `claude` Supervised (`--permission-prompt-tool`), gate pós-escrita *advisory* nos demais CLIs. Sandbox Linux opt-in via Bubblewrap (`tarot.sandbox.*`, `bwrap`, `shell: false`) para hooks, watch e MCP `stdio`. |
| **Memória Local (`/memory`)** | `.tarot/memory/*.md`, `~/.tarot/memory/*.md` | Store Markdown 100% local e auditável (zero nuvem), modos `recall: always \| relevant \| off`, injetado via `tarot.memory.autoRecall` para qualquer CLI local. |
| **Privacidade (`.tarotignore`)** | `.tarotignore`, `~/.tarot/settings/tarotignore` (+ fallback externo) | Filtragem *enforced* em `#File`, `#Folder`, `#Codebase`, `#Git Diff`, chip de arquivo ativo, recursos `file://`/`knowledge://` e `fs_read`; aviso *advisory* no prompt para leituras internas de CLIs. |
| **Multi-CLI & Sessões** | `.tarot/sessions/<id>.json`, `.tarot/checkpoints/<session>/<cp>/` | Sync multi-janela (`sessionSync.ts`), Focus Mode redimensionável, `/rewind`, export `.zip`, Comparador Multi-CLI (`/compare` / `tarot.agents.runOnAll` em worktrees isolados) e ACP `session/load` + imagens nativas + telemetria estendida. |

---

## 5. Mapa de Alterações no Repositório (Diff Mínimo Auditável)

| Arquivo | Tipo | Finalidade |
| --- | --- | --- |
| `product.json` | Modificado | Rebranding completo para Tarot IDE (com UUIDs/AppIds exclusivos Windows/macOS), `Tarot Arcana Dark` + `Tarot Arcana Light` no topo de `onboardingThemes`, Open VSX Registry, `"enableTelemetry": false`, `"extensionEnabledApiProposals"` (`tarot.tarot-core`: `terminalQuickFixProvider`), remoção de `defaultChatAgent`, `GitHub.copilot-chat`, `agentsTelemetryAppName`, `voiceWsUrl` e `webviewContentExternalBaseUrlTemplate`, inclusão de `bierner.markdown-mermaid` (MIT, Open VSX) em `builtInExtensions`, e recomendações sob demanda de extensões open-source do Open VSX. |
| `package.json` | Modificado | `"license": "GPL-3.0"` + 4 scripts leves sem Copilot: `compile-tarot`, `watch-tarot`, `watch-tarot-fast`, `watch-tarot-core`. |
| `scripts/code.sh` & `scripts/code.bat` | Modificados (2 linhas cada) | Passam `--disable-extension=GitHub.copilot-chat` em dev. |
| `src/vs/nls.ts` | Modificado (~15 linhas) | `_rebrandMessage` em `_format` (antes da interpolação de `args`): rebranda `"Visual Studio Code"`, `"VS Code"` e `"Code - OSS"` para `"Tarot IDE"` em toda a UI do core (inclusive Language Packs), preservando URLs, argumentos e exceções legítimas (keymaps/importação). |
| `src/vs/workbench/contrib/welcomeWalkthrough/browser/editor/vs_code_editor_walkthrough.ts` | Modificado (6 trechos) | Atualiza menções de marca no playground interativo em Markdown. |
| `src/vs/workbench/contrib/chat/browser/{chat.shared.contribution,agentSessionsConfiguration}.ts`, `src/vs/workbench/services/chat/common/chatEntitlementService.ts` & `src/vs/platform/workspaces/electron-main/workspacesHistoryMainService.ts` | Modificados (~9 linhas) | Define `chat.disableAIFeatures: true`, desativa `copilotCliCommand`/`titleBar.signIn`/`welcomePage.signIn`/`titleBar.openInAgentsWindow`/`agentsWindowBanner`/`welcomePage.agentsWindowGraphic`, marca `chatSetupHidden = true` e oculta a **Agents Window** nativa (`src/vs/sessions/`) da UI e do JumpList quando `defaultChatAgent` está ausente (substituída pelo *Agent Focus Mode* do `tarot-core` em M3.9c). |
| `src/vs/workbench/contrib/welcomeOnboarding/browser/onboardingVariationA.ts`, `src/vs/workbench/services/accounts/browser/defaultAccount.ts`, `src/vs/platform/extensionManagement/common/{extensionGalleryService,abstractExtensionManagementService}.ts`, `src/vs/workbench/contrib/extensions/browser/extensionsWorkbenchService.ts` | Modificados (guards mínimos) | Protegem acessos a `productService.defaultChatAgent` contra `undefined` no boot, conta padrão e busca/instalação/remoção no Open VSX. |
| `src/vs/workbench/services/themes/common/{workbenchThemeService,themeExtensionPoints}.ts` | Modificados (~14 linhas) | Define `Tarot Arcana Dark` / `Tarot Arcana Light` e `tarot-arcana-icons` como padrões (preservando `Default High Contrast` / `Default High Contrast Light` para acessibilidade HC) e filtra demais extensões built-in `vscode.theme-*` / `vscode-theme-seti` da UI (sem deletar `extensions/theme-*`). |
| `src/vs/workbench/browser/media/code-icon.svg`, `src/vs/sessions/browser/media/vscode-icon.svg`, `src/vs/workbench/browser/parts/editor/media/letterpress-*.svg` | Modificados | Emblema vetorial da carta Tarot IDE na titlebar, banners, Welcome, Sessions e marca d'água do editor vazio. |
| `resources/{linux,win32,darwin,server}/**` | Modificados | Ícones do SO/janela/web e manifestos (`code.desktop`, `code.appdata.xml`, `VisualElementsManifest.xml`, `manifest.json`). |
| `resources/tarot/**` | Novo | Assets mestres de marca (`logo.png`, `splash.png`, ícones 64..1024px). |
| `build/gulpfile.extensions.ts`, `build/gulpfile.vscode.ts`, `build/gulpfile.vscode.linux.ts`, `build/linux/dependencies-generator.ts`, `pnpm-workspace.yaml`, `build/npm/dirs.ts`, `pnpm-lock.yaml` | Modificados | Registro nativo da extensão built-in `extensions/tarot-core`, empacotamento de `LICENSE-VSCODE-MIT.txt` + `NOTICE.md`, guarda `hasDefaultChatAgent` impedindo empacotamento de Copilot SDK/shim/symlink em produção e `FAIL_BUILD_FOR_NEW_DEPENDENCIES` opt-in. |
| `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/copilot-instructions.md`, `.github/{instructions,prompts}/tarot-*`, `.github/workflows/tarot-release.yml` | Modificados / Novos | Documentação de entrada do repositório/agentes, guias comunitários e política de segurança próprios do Tarot IDE, cabeçalho de precedência em `.github/copilot-instructions.md`, instruções/prompts reutilizáveis do Tarot e pipeline de release CI/CD. |
| `src/vs/workbench/contrib/tarotSpecStepper/browser/*` & `src/vs/workbench/workbench.common.main.ts` | Novo (2 arquivos + 1 linha import) | Stepper visual nativo (ViewZone + OverlayWidget acima da linha 1 em `.tarot/specs/*/*.md`) com pills `[1 Requirements] › [2 Design] › [3 Task list]` + botões `Analyze` e `Review` (impossível via Extension API/CodeLens). |
| `src/vs/workbench/contrib/tarotReview/browser/*` & `src/vs/workbench/workbench.common.main.ts` | Novo (2 arquivos + 1 linha import) | Inline Diff Review nativo estilo Cursor no editor único (`ViewZone` vermelha para linhas removidas, `decoration` verde para adicionadas, `ViewZone` + `OverlayWidget` com pills `Accept`/`Reject` por hunk e `OverlayWidget` flutuante no rodapé `↑ 1 of N ↓ \| Reject File \| Accept File`), alimentado por `_tarot.inlineReview.setState` do `tarot-core` (impossível via Extension API). |
| `extensions/tarot-core/**` | Novo | Extensão built-in central do Tarot IDE (tema, ícones, walkthrough e engine agêntica Kiro/BYOA). |
| `src/vs/workbench/browser/parts/auxiliarybar/auxiliaryBarPart.ts` | Modificado (1 getter) | `override get snap(): boolean { return true; }`, espelhando `sidebarPart.ts`: a Secondary Side Bar (painel `Tarot Agent`) agora fecha ao ser arrastada abaixo do limite, como a Side Bar esquerda — a classe base (`paneCompositePart.ts`) só permite isso condicionalmente, o que deixava o painel direito "encavalado" em vez de colapsar. Puro comportamento de grid/sash, impossível via Extension API. |
| `src/vs/workbench/contrib/webview/browser/webviewElement.ts` | Modificado (~11 linhas) | `_tarotDirectDropViewTypes` em `_startBlockingIframeDragEvents()`: evita aplicar `pointer-events: none` no iframe das webviews do chat (`tarot.views.agentPanel`, `tarot.agentEditorTab`, `tarot.agentFocusMode`) durante drag-and-drop de arquivos/imagens, permitindo arrastar arquivos do Explorer ou do SO direto para o chat sem exigir `Shift` (impossível via Extension API). |
| `LICENSE`, `LICENSE.txt`, `LICENSE-VSCODE-MIT.txt`, `NOTICE.md` | Novo / Modificado | Licença GNU GPL v3.0 do Tarot IDE (`Copyright (c) 2026 Lucas Petrola`), atribuição obrigatória em forks (GPLv3 §7(b)), nota de dual-licensing comercial e preservação integral da MIT da Microsoft. |
| `docs/**` | Novo | Documentação viva enxuta (`PROJECT_CONTEXT.md`, `STABILITY_CHECKLIST.md`, `UPSTREAM_SYNC.md`) + histórico concluído em `docs/archive/`. |

---

## 6. Estrutura Atual de `extensions/tarot-core/`

```text
extensions/tarot-core/
├── .vscodeignore                       # Exclusões para empacotamento de produção
├── esbuild.mts                         # Bundler de produção (gera dist/extension.js)
├── icons/
│   ├── tarot-arcana-icon-theme.json    # Tema de ícones "Tarot Arcana Icons"
│   ├── svg/*.svg                       # 46 SVGs temáticos de pastas/arquivos (preservados intactos)
│   └── arcana/*.svg                    # Adição complementar: 8 ícones vetoriais dos Arcanos Maiores (00..17) usados nos itens/comandos internos
├── media/
│   ├── icon.png                        # Ícone 128x128 da extensão Tarot Core
│   ├── logo.png                        # Logotipo "TAROT IDE — ARCANA CODE ENVIRONMENT"
│   ├── splash.png                      # Arte splash 800x600 ("Divining Clean Code...")
│   ├── tarot-activity-icon.svg         # Ícone vetorial monocromático para Activity Bar / Secondary Side Bar (preservado intacto)
│   ├── tarot-{workflows,powers,skills,crew}-icon.svg # Ícones monocromáticos dos 4 novos containers dedicados da Activity Bar (Workflows, Powers, Skills & Agents, Tarot Crew)
│   ├── arcana/{*.png,arcana-manifest.json} # Adição complementar: 8 cartas ilustradas dos Arcanos Maiores + manifesto
│   └── webview/{panel,workflow,focusMode}.{css,js} + safeMarkdown.js # UIs CSP-estritas (zero innerHTML) do Painel Agêntico (layout responsivo 1 coluna <= 420px / 2x2 > 420px), Workflow Timeline Kiro, Tarot Agent Focus Mode (3 painéis com streaming ao vivo) e renderizador Markdown DOM seguro compartilhado (H1–H6, <hr>, guarda de progresso garantido contra loops)
├── recipes/                            # M3.9a/b — 7 recipes bundled (*.workflow.json: investigate, feature-pipeline, publish-pr, semantic-review-multi-model, autoresearch, goal, ralph)
├── package.json                        # Manifesto (tema, ícones, 5 containers na Activity Bar esquerda + Secondary Side Bar direita, comandos e settings tarot.*, submenus, keybindings, walkthrough)
├── package.nls.json                    # Strings localizáveis
├── themes/
│   ├── tarot-dark-color-theme.json     # Tema oficial "Tarot Arcana Dark" (base grafite-violeta neutra sem faixa em L + sintaxe Kiro)
│   └── tarot-light-color-theme.json    # Tema oficial "Tarot Arcana Light" (UI + TextMate + Semantic)
├── tsconfig.json                       # Estende ../tsconfig.base.json + src/vscode-dts/vscode.d.ts
└── src/
    ├── extension.ts                    # Bootstrap, composição de serviços, registro das 17 TreeViews (5 containers na Activity Bar) + WebviewView + comandos base + KeyedHookQueue
    ├── common/                         # TD-18 — Helpers compartilhados puros (`html.ts`, `ids.ts`, `fs.ts`: escapeHtml, createNonce, sanitizeSlug, readJsonSafe)
    ├── commands/                       # Registradores e lógica de comandos (`workflowCommands.ts`, `specCommands.ts`, `scheduleAndLessonsCommands.ts`, `powersAndSkillsCommands.ts`, `crewCommands.ts`, `crewAutomationCommands.ts`, `slashCommandRegistry.ts` [M6.2], `nlConfigGenerator.ts` [M6.5], `nlToShellHelpers.ts` + `nlToShellCommand.ts` [M6.6], `pendingShellCard.ts` [M6.17])
    ├── editors/                        # M6.3 + M6.19 + M6.22 — Inline Quick Edit (`Ctrl+K`, `inlineEditHelpers.ts`, `inlineEditService.ts`), CodeActions (`tarotCodeActionProvider.ts`), Terminal Quick Fix (`terminalQuickFixModel.ts`, `terminalQuickFixProvider.ts`) e Tab Autocomplete FIM (`fimCompletionProvider.ts`: janela prefix/suffix, templates por família de modelo, sanitização e requests Ollama/OpenAI-compatible — provider `vscode.InlineCompletionItemProvider` registrado inline em `extension.ts`)
    ├── config/
    │   ├── tarotConfig.ts              # Leitura tipada de configurações tarot.* (agents, workflows, interop.externalTools, mcp.approvedEnvVars, memory.autoRecall, sandbox.*)
    │   └── kiroInterop.ts              # KI-01 — Gate puro sincronizado com `tarot.interop.externalTools.enabled` (respeitando Workspace Trust e Safe Mode)
    ├── cli/
    │   └── headlessRunner.ts           # M7.6 — Runner headless/CI (usado por `bin/tarot-cli.mts`, zero `vscode` em runtime): workflows, specs e policy check com `ask = deny` e `--trust` obrigatório
    ├── agents/
    │   ├── types.ts                    # Contratos AgentAdapter (com listModels), AgentStatus, AgentEvent, AgentModelOption, ReasoningEffort, ContextProviderKind, acpSessionId, disallowedMcpTools
    │   ├── processRunner.ts            # Resolução segura de PATH + spawn(shell: false) + cancelamento + guarda de tamanho de linha de comando antes do spawn (commandLineLimits.ts)
    │   ├── commandLineLimits.ts        # Teto puro e testável (binário+argv) por plataforma — bem mais estrito no Windows — para falhar com erro claro em vez de E2BIG/ENAMETOOLONG do SO
    │   ├── promptBuilder.ts            # Composição de prompt (modo Vibe/Spec/Plan, autonomy, steering/skills/powers/custom-agent, Spec ativo, histórico, anexos #); cada seção truncada em 50k chars, nunca o prompt do usuário
    │   ├── sessionStore.ts             # Persistência multi-sessão agnóstica em .tarot/sessions/<id>.json (escrita atômica), hydrateFromDisk no boot, listPersistedSessions/deletePersistedSession, forkSession, truncateBeforeCheckpoint e integração multi-janela (`M6.31`)
    │   ├── sessionSync.ts              # M6.31 + TD-43/44 — Sincronização multi-janela com cache mtime/size (0 `fs.readFile` em tick ocioso), backoff de poll e leases exclusivos em `.tarot/sessions/.sync-state.json`
    │   ├── sessionConcurrency.ts       # M3.9c + M6.25 — Classificação/filtro de cards de sessão e regras de concorrência segura (mutex Spec, paralelo Plan/custom, aviso worktree, rejeição incondicional de sessão `isExternalTrigger` fora de worktree isolado)
    │   ├── runtimeManager.ts           # Auto-detecção (claude, agy, codex, custom CLI/ACP + catálogo ACP instalado no PATH), cache de listModelsForAgent() e Status Bar enxuta (Tarot · <agente>); agente ativo persiste em globalState
    │   ├── agentCatalog.ts             # M3.8b — Catálogo declarativo agnóstico de CLIs ACP (`agy-acp`, `opencode`, `goose`; demais ACP configuráveis via `tarot.agents.custom`)
    │   ├── customAgentService.ts       # M3.8b + KI-05/08/17/18 — Descoberta dual (.tarot/ > externo), normalizador legado `toolsSettings`/`allowedTools` + `/upgrade-agent`, globs confinados `file://`/`skill://` e ponte `knowledge://`
    │   ├── permissionBridge.ts         # M7.3 + M7.8 + KI-16 — Ponte pré-escrita/pré-comando compartilhada (ACP + Claude Supervised) com hooks `PermissionRequest` e bloqueio de MCP `disabledTools`
    │   ├── claudePermissionPromptServer.ts # M7.3 — Servidor MCP local efêmero para `claude --permission-prompt-tool` em modo Supervised
    │   ├── multiRun.ts                 # M7.5 — Comparador multi-CLI ("Run on all" / `/compare`) em worktrees Git isolados com herança de permissões
    │   ├── doctorReport.ts             # TD-46 — Diagnóstico copiável sem segredos (`tarot.doctor`)
    │   ├── subagentManager.ts          # M3.8b + TD-22 + M6.14b + M6.29 — Herança estrita de permissões (evaluateSubagentCapability), validação de DAG imutável/review loops estruturados, execução paralela por onda (runSubagentDag com onSubagentStop) e memória persistente isolada por perfil em `.tarot/steering/subagents/<profile>.md` (`[SUBAGENT_MEMORY]` / `<subagent_memory>`)
    │   └── adapters/                   # claudeAdapter (+ `--disallowedTools`), agyAdapter, codexAdapter, customAdapter, acpAdapter + acpParser (JSON-RPC 2.0, `session/load`, imagens nativas KI-10, telemetria/comandos estendidos KI-11), detectBinary.ts (TD-19/TD-42 baselines `claude`/`agy`/`codex`/`opencode`)
    ├── skills/
    │   └── skillsService.ts            # M3.8b + KI-05 — Agent Skills (`SKILL.md`), descoberta dual, progressive disclosure (`/nome`, `$nome`, match por tópico), scaffold e importação local/Git
    ├── powers/
    │   ├── powersService.ts            # M3.8b + M7.4 + KI-06/16 — Agent Plugins 1.0/1.1 (`plugin.json` com `author` objeto, `POWER.md`, `dev.kiro/*.md`, `hooks.json`, `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`), 20 Powers curados offline, instalação Git/local e ativação sob demanda
    │   └── powersDoctor.ts             # M7.4 — Diagnóstico e validação de manifestos de Powers/Skills/MCP (`tarot.powers.doctor`)
    ├── interop/
    │   └── workspaceMigration.ts       # KI-12/KI-13 — Importação/exportação bidirecional de configuração de workspace com relatório de validação e preservação de `M7.10`
    ├── memory/
    │   └── memoryService.ts            # KI-20 — Store Markdown local cross-session (`/memory`, `.tarot/memory/` + `~/.tarot/memory/`, `recall: always|relevant|off`, zero nuvem)
    ├── crew/
    │   ├── crewService.ts              # Paridade Kiro Crew — Crewmates persistentes (crewmate.json, memory.md, Work Ledger ledger.jsonl), camadas de memória (preferences.md, projects.md, history/), Knowledge Library local indexada sob demanda e parser/template TASK.md
    │   ├── semanticIndex.ts            # Fase 5 — Motor de busca semântica híbrida local (BM25 + embeddings vetoriais 128d cosseno + Reciprocal Rank Fusion)
    │   ├── heartbeatService.ts         # Fase 5 — Heartbeat Daemon periódico (git-status, git-branch, comandos validados por política) com logs JSONL e alertas deduplicados
    │   ├── gatewayService.ts           # Fase 5 — Servidor local de Webhooks (127.0.0.1, HMAC-SHA256) + gateways Slack/Discord/Telegram/Teams (segredos em SecretStorage + anti-SSRF)
    │   ├── appsAndRemoteService.ts     # Fase 5 — Crew Apps SDK (.tarot/crew/apps/*/app.json) e instâncias remotas SSH (.tarot/crew/remotes.json, BatchMode=yes, shell: false)
    │   └── devServerService.ts         # Descoberta de scripts dev/start/serve/preview/watch em package.json + terminais gerenciados (`tarot.devServers.manage`)
    ├── mcp/
    │   ├── mcpConfigService.ts         # M3.8b + M6.27 + M6.28 + M6.33 + KI-05/06/16/22 — Descoberta hierárquica dual, `disabledTools`, `streamable-http`, `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`, `${VAR_NAME}` com allowlist `approvedEnvVars`, `timeout`, OAuth diferido não-bloqueante (`McpDeferredOAuthManager`), redação de segredos e guarda de Safe Mode
    │   └── mcpCatalogService.ts        # M6.27 — MCP Marketplace Interno de Workspace/Time: lê exclusivamente `.tarot/settings/mcp-catalog.json` (rejeita registries/URLs externos, respeita Workspace Trust + Safe Mode) com instalação opt-in individual por servidor
    ├── integrations/
    │   └── externalTriggerListener.ts  # M6.25 — Background Agents via Gatilho Externo (`@tarot`): correspondência de menção + dedup, parsing tolerante de comentários do GitHub (`gh api`), prompt que delimita o comentário como dado externo não confiável, checkpoint de IDs processados e preview de publicação (lógica pura, sem `vscode`; orquestração — polling manual, worktree isolado, confirmação antes de publicar — vive em `extension.ts`)
    ├── context/
    │   ├── activeFileContext.ts        # M6.1b — Helpers puros do chip automático de arquivo ativo (*Current File* + range de seleção + deduplicação contra anexos manuais)
    │   ├── ignoreService.ts            # KI-15 — Enforcement de `.tarotignore`/`.kiroignore` (regras globais nunca sobrescritas por negação de repo) em provedores de contexto, diff, chip ativo e `fs_read`
    │   ├── imageAttachmentService.ts   # M6.4 — Validação (MIME + magic bytes + 10 MB) e persistência de imagens (PNG/JPEG/WebP/GIF) e documentos binários/PDFs (até 20 MB) em `.tarot/attachments/`
    │   ├── inlineMentionService.ts     # M6.11 — Autocomplete inline de `@`/`#` (arquivos, pastas, specs e símbolos do workspace)
    │   ├── contextProviders.ts         # Provedores # completos (#File, #Folder, #Problems, #Git Diff, #Terminal, #Codebase, #Steering, #Spec, #MCP, #Current, #Code, #URL, #Repository, #Docs)
    │   ├── urlSafety.ts                # Validação pura anti-SSRF para #URL (exige https://, bloqueia loopback/RFC1918/link-local/metadata)
    │   ├── compactionService.ts        # M3.8c + M6.13 + M6.23 + M6.30 — Medidor real de tokens (computeContextMeter), compaction estruturada, Auto-Summary, Guided Compaction (`/compact <diretriz>`), forkSessionMessages, export Markdown/JSONL e Telemetria Local de Sessão (normalizeClaudeTurnUsage/normalizeCodexTurnUsage, estimateTurnCostUsd por família de modelo, formatToolTimelineLines)
    │   └── zipExporter.ts              # M6.10 — Escritor PKZIP 2.0 puro em Node (`zlib.deflateRawSync` + CRC-32 + proteção Zip Slip) para exportação portátil `.zip` de sessões (transcrição, JSON/JSONL, diffs, anexos e manifest)
    ├── checkpoints/
    │   ├── pathGuard.ts                # TD-05 — Guarda pura de fronteira de workspace (`isPathInsideRoot`)
    │   └── checkpointService.ts        # Snapshots por turno em .tarot/checkpoints/<session>/<cp>/ (Git e non-Git com backup leve <= 512 KB), rollback 1-clique, classificação Git (`-uall`) e revert seletivo por arquivo (restoreCheckpointFiles)
    ├── review/                         # M6.1 + M6.7 + M6.18 + M6.24 — Cursor-style Inline Diff Review (Git & non-Git) + PR Review Agent
    │   ├── diffHunkEngine.ts           # Motor puro de diff por linha/hunk (computeDiffHunks, applyAcceptHunk, applyRejectHunk, buildInlineDiffPreviewHunks, parsePorcelainStatusLine)
    │   ├── fileWriteReviewGate.ts      # TD-02 — Gate compartilhado pós-turno de `fs_write` (Chat, Cron, Crew e Subagent DAG)
    │   ├── reviewSessionModel.ts       # Máquina de estado pura da fila de revisão por arquivo
    │   ├── reviewSessionService.ts     # Sessão de revisão integrada ao overlay nativo Monaco (`_tarot.inlineReview.setState`), Accept/Reject por hunk e arquivo, auto-diagnósticos pós-edição (`M6.18`), cards inline no chat e sincronização bidirecional com o painel
    │   └── prReviewAgent.ts            # M6.24 — Bugbot-Style PR Review Agent: prompt + parsing tolerante de achados (bug/segurança/qualidade), filtro anti-alucinação de linha contra hunks reais (reaproveita diffHunkEngine), prompt de Autofix e relatório Markdown
    ├── steering/
    │   ├── steeringService.ts          # Descoberta hierárquica (AGENTS.md raiz e subdiretórios, ~/.tarot/steering, .tarot/steering), regras externas M6.20 (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.cursorrules`, `.windsurfrules`, `.github/copilot-instructions.md`), 4 modos de inclusão, referências vivas #[[file:...]], /<id>, memória isolada por sub-agente M6.29 (`.tarot/steering/subagents/<profile>.md`), Output Styles M6.32 (`.tarot/steering/output-styles/*.md` + built-ins `concise`/`teaching`/`strict-tdd` + `keep-coding-instructions`) e guarda de Safe Mode M6.33
    │   └── lessonsService.ts           # M3.10 — Lições aprendidas editáveis em `.tarot/steering/`, promoção para Skill e Audit / Prune Steering (redundância, workarounds obsoletos, frontmatter)
    ├── schedule/                       # M3.10 — Agendamento Cron & Digests
    │   ├── cronParser.ts               # Avaliador cron 5 campos puro com timezone, excludeDates e jitter
    │   └── scheduleService.ts          # Descoberta `.tarot/schedules/*.json`, logs em `runs/` e digests Markdown em `digests/`
    ├── hooks/
    │   ├── hookTypes.ts                # Schema `v1` puro: parse/validação, triggers canônicos (incl. `SubagentStop` M6.14b e Git/PR `on:pre-commit`/`on:push`/`on:pull_request` M6.26) + aliases, `*`/matcher/confirm
    │   ├── hookMigration.ts            # Upconverte em memória o formato legado de hook para `v1` traduzindo `glob` para regex válida
    │   ├── hookRunner.ts               # Executa `action.command` via `/bin/sh -c`/`cmd.exe /c` (shell: false), STDIN JSON (com metadados Git/PR M6.26 e guarda EPIPE), timeout, exit 0/2/outro
    │   └── hookEngine.ts               # Descoberta hierárquica com reporte deduplicado de erros (onLoadErrors), KeyedHookQueue (debounce 250ms + lock serial), offload de saída > 3.000 chars em `.tarot/hooks/output/` (M6.14), `runGitEventHooks`/`detectGitPushTransition` (M6.26) e guarda de Safe Mode (M6.33)
    ├── permissions/                    # M3.8a + M6.25 + M6.33 + M7.10 + KI-09/19 — Permissões Baseadas em Capacidades, Safe Mode & Sandbox Linux
    │   ├── permissionTypes.ts          # Capabilities/efeitos/escopos puros + parse/validação de `permissions.yaml` — inclui `external_trigger` (M6.25) e `sandbox_network`
    │   ├── yamlLite.ts                 # Parser YAML zero-dependência com block scalars (`|`/`>`) e rejeição explícita de âncoras/aliases/merge keys/flow mappings/multi-doc
    │   ├── shellParser.ts              # Split de comandos compostos (`;`/`&&`/`||`/`|`) respeitando quotes/subshells; bloqueia `$()`/backtick/heredoc
    │   ├── presets.ts                  # `allow-all`/`edit-workspace`/`read-workspace`/`read-all`/`read-only-shell`/`dev-shell`/`approve-for-me`
    │   ├── policyEngine.ts             # Avaliação pura: `deny > ask > allow > evaluate`, `buildAgentScopeRules` (M7.10: strip `allow` de agentes de repo), proteção contra redirecionamento não citado e `.tarotignore`/`.kiroignore`
    │   ├── safeMode.ts                 # M6.33 — Máquina de estado pura do Safe Mode (`TAROT_SAFE_MODE` / `tarot.safeMode`), confirmação obrigatória para saída (`disable({ confirmed: true })`) e kill-switch global `isTarotSafeModeActive()`
    │   ├── sandboxRunner.ts            # KI-19 — Wrapper opt-in Bubblewrap (`bwrap`, `shell: false`) no Linux para hooks, watch handlers e MCP `stdio` (fail-closed com `required: true`)
    │   ├── externalPermissionsImporter.ts # KI-09 — Prévia e merge explícito de `permissions.yaml` externo para `~/.tarot/settings/permissions.yaml`
    │   ├── trustService.ts             # `vscode.workspace.isTrusted` + paths externos de `permissions.yaml` (user/workspace fora do repo)
    │   └── permissionsService.ts       # Orquestra escopos tarot/user/workspace/agent/session, aprovação, enforcement de ignore em `fs_read`, gate de hooks `command`; watcher + toast deduplicado
    ├── specs/
    │   ├── specService.ts              # Feature/Design-First/Bugfix/Quick Spec (EARS), `.config.kiro` (KI-21), Analyze Requirements, Sync Files e PBT parser & stepper logic
    │   ├── pbtService.ts               # M7.1 — Detecção de stack PBT (`fast-check`/Hypothesis) e wrapper de prompt para tarefas com `**Property N:**`
    │   ├── markdownReview.ts           # M7.2 — Persistência por Spec (`.markdown-review-comments.json` + `.gitignore`) e formatação em lote de comentários inline
    │   ├── markdownReviewCodeLensProvider.ts # M7.2 — CodeLenses Review/Send/Clear em Specs Markdown (com Workspace Trust)
    │   ├── taskParser.ts               # Parser de checklists `- [ ]`/`- [x]` + opcionais `*`, `_Requirements:_`, `_Depends:_`, `**Property N**`/`**Validates:**`
    │   ├── taskGraph.ts                # Grafo de dependências puro: agrupa tasks pendentes em ondas (Kahn) e marca ondas cíclicas (`unsatisfiable`)
    │   ├── taskRunner.ts               # M3.6.7 + M6.16 — Orquestra "Run all Tasks" onda a onda (paralelo em worktrees isolados ou sequencial), pulando dependentes de tarefas que falharam e gerando `formatWaveSummaryMarkdown`
    │   ├── taskCodeLensProvider.ts     # CodeLens ▶ Run Task / ▶ Run Task with... / ✓ Task completed / ↺ View changes / ▶ Run all Tasks / ↻ Sync Files
    │   ├── taskDecorations.ts          # Barra vertical verde na margem esquerda de blocos de tarefas concluídas (`- [x]`) em `.tarot/specs/*/tasks.md`
    │   ├── specSync.ts                 # Merge puro do Sync Files preservando tarefas concluídas via numberLabel + titleSimilarity
    │   ├── specDriftCheck.ts           # M6.10b — Análise pura de Spec-to-Code Drift (requisitos EARS × tasks × arquivos de `design.md`), score de aderência e relatório Markdown
    │   ├── specTaskCheckpoints.ts      # Sidecar `.tarot/specs/<slug>/.task-checkpoints.json` com chave estável `computeTaskCheckpointKey` (numberLabel ou `title:<sha1-10>`)
    │   └── evidenceSummary.ts          # M6.16b + M6.24 — Evidence Summary Pré-PR: agrega ondas de `taskRunner`, scripts test/lint/build detectados em `package.json` (gated por `permissionsService`), diff (`gitReviewService`), Spec Drift (`specDriftCheck`) e achados de severidade alta do PR Review Agent (`prReviewAgent`) num veredito único `readyForPr`/`blockers`
    ├── workflows/                      # M3.9a — Motor de Workflows & Recipes
    │   ├── workflowTypes.ts            # Schema oficial de recipes, nós (step/sequence/repeat/parallel/watch), runs e agentes bundled
    │   ├── recipeValidator.ts          # `validateWorkflow`: limites (<=50 steps, depth <=8), IDs únicos, jsonPath, stopWhen, ordem de templates, fileCheck no workspace
    │   ├── templateResolver.ts         # Resolução de {{input}}/{{previous.output}}/{{step.output}}/{{artifacts.*}} com delimitadores com nonce
    │   ├── recipeLoader.ts             # Precedência workspace > user > bundled, JSON vence YAML com warning, recipe inválida não esconde válida inferior
    │   ├── watchHandlers.ts            # Watch `command` (STDIN/STDOUT JSON) e `github-pr` (`gh pr view`)
    │   ├── runStore.ts                 # Persistência de runs/checkpoints em `.tarot/workflows/runs/<id>.json`
    │   ├── workflowAgentProfiles.ts    # Prompts de papel para `BUNDLED_WORKFLOW_AGENTS`, protocolo `[SEND_MESSAGE:*]` e extração `[ARTIFACT:*]`
    │   ├── workflowViewHelpers.ts      # Helpers puros de classificação/busca de runs e flattening da árvore de steps (testados via `node --test`)
    │   └── workflowEngine.ts           # Execução com checkpoint por fronteira, pause cooperativa, retomada pós-reinício e `updateWorkflow`
    ├── test/
    │   └── *.test.ts                   # 96 suítes / 353 testes unitários puros via `node --test` (sem importar `vscode`)
    ├── git/
    │   ├── gitReviewService.ts         # Review Queue (git status/diff --numstat, HEAD diff, revert) + AI Commit Message (✦) + M6.24 (`buildLocalReviewContext`/`getRemotePrDiffText`/`getFullDiffText`) + M6.26 (`isGitRepository`/`getGitEventSnapshot`)
    │   └── worktreeManager.ts          # Worktrees Git isolados com rollback automático se falhar escrita do manifesto, aplicado em Run Task / Run all Tasks e sessões em Focus Mode
    └── views/
        ├── sessionsView.ts             # M3.9c — TreeView `SESSIONS` (busca, filtros, badges repo/worktree/Needs input/parked, Older Sessions e atalhos Schedule/Agent Config/Settings)
        ├── focusModeView.ts            # M3.9c + M6.9 — Tarot Agent Mode / Agent Focus Mode de 3 painéis redimensionáveis (drag handles + icon strip + Quick Open + persistência em `globalState`)
        ├── focusModeLayout.ts          # M6.9 — Modelo puro de sanitização, clamp e resize dos painéis do Focus Mode
        ├── browserPreviewModel.ts      # M6.15 — Validação estrita de URLs `localhost`/`127.0.0.1`/`[::1]`, inferência de porta e formatação de diagnósticos de console
        ├── browserPreviewPanel.ts      # M6.15 — Live Browser Preview (`localhost`) com CSP segura, presets de viewport e envio de erros de console ao composer
        ├── rewindModel.ts              # M6.8 — Modelo puro do `/rewind` interativo por turno (pareia prompt + resposta/checkpoint, `/rewind <N>`, Fork vs Restore Checkpoint)
        ├── tarotSidebarViews.ts        # TreeViews do hub principal (Specs, Hooks, Steering, Local Agents, MCP Servers) com gate de Workspace Trust
        ├── powersView.ts               # TreeView + detalhe de Powers/Plugins
        ├── skillsAndAgentsView.ts      # TreeViews de Skills e Custom Agents
        ├── crewView.ts                 # TreeViews + dashboard de Tarot Crew (Crewmates, Memória, Knowledge)
        ├── crewAutomationView.ts       # TreeViews + webview de Crew Apps, Heartbeat, Gateways e Remotes SSH
        ├── subagentsPanel.ts           # Orquestrador visual de DAG de Sub-agentes
        ├── visualConfigEditors.ts      # Editores visuais CSP-estritos de Hooks, Schedules e MCP Servers
        ├── workflowRunsView.ts         # M3.9b — TreeView `WORKFLOW RUNS` agrupada por status ("Needs you" primeiro) com busca
        ├── recipesView.ts              # M3.9b — TreeView `RECIPES` (Workspace/Global/Bundled) com ação inline `▷`
        ├── workflowRunEditor.ts        # M3.9b — Aba WebviewPanel `Workflow: <nome>` (árvore dockada, Follow, Go to active, Pause/Resume/Stop, + Add loops, Message step)
        ├── panelStrings.ts             # Catálogo de strings do painel (l10n.t) compartilhado host ↔ webview
        ├── panelProtocol.ts            # Union discriminada tipada + guarda runtime para protocolo postMessage do painel
        ├── panelHtml.ts                # Template HTML CSP-estrito com escapeHtml, catálogo l10n/Arcana e scripts modulares (`panelMarkdown.js`, `panelAttachments.js`, `panel.js`)
        ├── accessibilityFormatter.ts   # M6.34 — Formatação pura de mensagens/diffs em texto plano (`ADD:`/`DEL:`/`CTX:`) e resolução de foco via teclado para leitores de tela
        ├── promptQueue.ts              # M6.12 + M6.31 — Fila de prompts por sessão enquanto o agente executa (auto-drain, reordenação, sincronização multi-janela)
        ├── slashCommandDispatcher.ts   # TD-17 + M6.2 — Dispatcher puro de comandos `/...` unificados
        ├── dynamicCatalogResolver.ts   # TD-17 — Resolução de catálogos dinâmicos (perfis, skills, steering, powers)
        ├── panelSpecCoordinator.ts     # TD-17 — Coordenação de workflows de Spec, gates de aprovação, Task Waves e worktrees isolados
        ├── panelSessionOperations.ts   # TD-17 — Operações de sessão (Rewind, History, Export/ZIP, Compaction, Pre-PR Review, PR Review Agent e Autofix)
        ├── panelAttachmentCoordinator.ts # TD-17 — Menções inline `@`, imagens, drag-and-drop de arquivos/binários/URIs/pastas e anexo do editor ativo
        ├── turnDiscoveryCache.ts       # TD-21 — Cache por turno de descoberta `.tarot/{powers,skills,mcp}`
        ├── turnContextBuilder.ts       # Montagem de systemContext por turno (Custom Agent + resources, Steering, Powers, Skills, MCP) com gate Workspace Trust
        └── agentPanelView.ts           # Orquestrador fino da WebviewView Kiro (protocolo postMessage, streaming multi-sessão `M6.21`, sync multi-janela `M6.31`, modo acessibilidade `M6.34`, delegates para `panelSpecCoordinator`/`panelSessionOperations`/`panelAttachmentCoordinator`)
```

> **Contrato Webview ↔ Extension Host**: toda troca de estado e ações do `Tarot Agent` passa pelo protocolo `postMessage` centralizado em `src/views/agentPanelView.ts` (handler `handleMessage` + `postState`) e `media/webview/panel.js` (`window.addEventListener('message', ...)`). O catálogo de strings viaja no HTML inicial em `window.__tarotL10n` (ver §3.5).

---

## 7. Comandos do Dia a Dia, Testes & Troubleshooting

### 7.1 Compilação & Watch
```bash
# 0. Pré-requisito: Node 24.22.x (.nvmrc) e sempre pnpm (nunca npm)
nvm use
pnpm install

# Compilação rápida só da extensão tarot-core (~300ms — ideal no dia a dia)
pnpm exec gulp compile-extension:tarot-core

# Watch isolado da extensão tarot-core (~200ms ao salvar)
pnpm run watch-tarot-core

# Compilação completa do Tarot IDE (núcleo src/ + todas as extensões, SEM Copilot, ~1 min)
pnpm run compile-tarot

# Watch completo do Tarot IDE (SEM Copilot — recomendado quando mexer no core)
pnpm run watch-tarot

# Watch rápido (transpile + extensões, sem typecheck contínuo do core)
pnpm run watch-tarot-fast

# Transpile rápido e typecheck estrito do núcleo (obrigatório após alterar src/vs/)
node build/next/index.ts transpile
pnpm run typecheck-client
```

### 7.2 Bateria de Testes Automatizados & Invariantes
```bash
# 1. Suíte unitária/contrato do tarot-core (141 suítes / 512 testes, ~1.7s)
node --test "extensions/tarot-core/out/test/**/*.test.js"

# 2. Validação ao vivo contra os CLIs reais instalados na máquina (28 testes, zero gasto de API)
TAROT_REAL_CLI=1 node --test "extensions/tarot-core/out/test/*Adapter.test.js"

# 3. Testes de NLS e resources do núcleo VS Code (30 testes)
node --test build/lib/test/nlsMessages.test.ts build/lib/test/nlsMetadata.test.ts build/next/test/resources.test.ts

# 4. Verificar invariantes de segurança e marca neutra (devem retornar 0 ocorrências)
! rg -n "innerHTML|outerHTML|insertAdjacentHTML|shell:\s*true|eval\(|new Function" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin
! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts

# 5. Validar bundle de produção da extensão (gera extensions/tarot-core/dist/extension.js)
node extensions/tarot-core/esbuild.mts
```

### 7.3 Execução Manual & Smoke-Test na UI
```bash
# Abrir o Tarot IDE em modo desenvolvimento
./scripts/code.sh
```

Roteiro rápido de verificação manual na UI:
1. **Painel Agêntico (direita)**: abrir `Tarot Agent`, selecionar CLI local (`claude`/`agy`/`codex`), testar `#` (context providers) e `/` (slash commands).
2. **Sessions & Focus Mode (`M3.9c`)**: abrir a view **Sessions** (barra esquerda) e clicar em **Toggle Agent Focus Mode** no topo direito do editor para alternar em 1 clique para o layout de 3 painéis (testando seletor de repositório e `+ New isolated worktree`).
3. **Workflows (`M3.9a/b`)**: clicar em `▷` em **Recipes** na barra esquerda para abrir a aba `Workflow: <nome>` com árvore de steps e controles.
4. **Schedule & Lições (`M3.10`)**: clicar em **Schedule** no rodapé de **Sessions** e testar na Command Palette (`Ctrl+Shift+P`): `Tarot IDE: Record Learned Lesson` e `Tarot IDE: Audit / Prune Steering Rules`.

### 7.4 Empacotamento de Produção Linux (Fase 4)
```bash
pnpm exec gulp vscode-linux-x64-min        # binário minificado
pnpm exec gulp vscode-linux-x64-build-deb  # pacote .deb
pnpm exec gulp vscode-linux-x64-build-rpm  # pacote .rpm
```

### Troubleshooting (Ubuntu 24.04)
- **Erro `chrome-sandbox` no `./scripts/code.sh`**: com `kernel.apparmor_restrict_unprivileged_userns = 1`, o helper SUID precisa pertencer ao `root`:
  ```bash
  sudo chown root:root .build/electron/chrome-sandbox && sudo chmod 4755 .build/electron/chrome-sandbox
  ```
- **Erro `ENOSPC` no `watch`**: aumentar watchers do kernel:
  ```bash
  sudo sysctl fs.inotify.max_user_watches=524288
  ```
