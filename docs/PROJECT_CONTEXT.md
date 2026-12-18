# Tarot IDE — Contexto, Arquitetura e Contratos

> **Fonte única de verdade** para engenheiros e agentes no **Tarot IDE** — IDE agêntica **CLI-first (BYOA)** sobre `microsoft/vscode` (`Code - OSS 1.150.0`, branch `tarot-main`). Orquestra CLIs locais (`claude`, `codex`, `agy`, servidores ACP) sem modelos em nuvem, telemetria ou billing.
> Leia também [`docs/UPSTREAM_SYNC.md`](./UPSTREAM_SYNC.md) antes de alterar `src/vs/` ou sincronizar com o upstream.

---

## 1. Identidade, Stack & Plataformas

| Item | Configuração |
| --- | --- |
| **Nome / CLI / URL / Dados** | `Tarot IDE` · binário `tarot` · `tarot://` · `~/.tarot-ide` (`.tarot-ide-shared`) · `com.tarot.ide` / `Tarot.TarotIDE` |
| **Marketplace / Licença** | **Open VSX** (`open-vsx.org`) · **GNU GPL v3.0** (`LICENSE`, `NOTICE.md`; MIT upstream em `LICENSE-VSCODE-MIT.txt`) |
| **Temas / Copilot / Telemetria** | `Tarot Arcana Dark`/`Light` + `tarot-arcana-icons` · Copilot/telemetria desativados (`enableTelemetry: false`, sem `defaultChatAgent`) |
| **Runtime & Build** | Electron `43.8.13` · Node `24.22.3` (`.nvmrc`) · `pnpm@12.16.0` (`npm` bloqueado) · TS `ES2024` + `gulp` + `esbuild` |
| **Plataformas** | **Linux x64** (`.deb`/`.rpm`, **Stable**, Gate `tarot-release.yml` + `smoke-test-linux-deb` + `SHA256SUMS`) · **NixOS/Nix x86_64-linux** (`flake.nix` → `nix develop` para build, `nix build .#default`/`nix run .#default` para instalar a partir do `.deb` publicado, Gate `nix-build-smoke`) · **Windows x64** (`.zip`, **Preview**) · **macOS arm64** (sem runner CI) · **Web remoto** (`tarot-server`/`tarot-tunnel`, `extensionKind: ["workspace"]`) · **Web puro** (sem BYOA local) |

### CLIs BYOA Suportados (`detectBinary.ts` — `KNOWN_MINIMUM_VERSIONS`)

| Agente | Binário | Mín. | Protocolo / Flags |
| --- | --- | :---: | --- |
| **Claude Code** | `claude` | `2.1.329` | `--permission-mode default/acceptEdits/plan/auto`, `--permission-prompts none`, `--effort`, `--output-format stream-json`, `--disallowedTools`, `--permission-prompt-tool` (MCP local em *Supervised*) |
| **OpenAI Codex** | `codex` | `0.174.0` | `exec --json --skip-git-repo-check`, `--sandbox workspace-write`, `--approve-for-me`, `--config model_reasoning_effort=`, `--model` |
| **Antigravity** | `agy` | `1.5.13` | `--mode plan/accept-edits/auto`, `--settings`, `--dangerously-skip-permissions`, `--print=`, `models`, `--effort`, `--output-format stream-json` |
| **Hermes Agent** | `hermes` | `0.23.5` | `chat --oneshot -Q --format stream-json`, `-m`, `--reasoning`, `--safe-mode`/`--yolo`, `-q` |
| **ACP** (`opencode`, `kiro-cli`, custom) | `opencode` / custom | `1.19.6` | JSON-RPC 2.0 `initialize` (`protocolVersion: 1`, `loadSession`, `image`), `session/{load,new,prompt,request_permission}`, `mcpServers`; opcional `_kiro.dev/{metadata,commands/*}` |
| **CLI Headless** | `bin/tarot-cli.mts` | — | `workflow/spec/policy` sem UI (`ask = deny`, exige `--trust`); exit codes: `0` OK, `1` RUNTIME, `2` USAGE, `3` PERMISSION_DENIED, `4` PAUSED, `5` UNTRUSTED |

---

## 2. Regras, Segurança (P0) & Convenções

1. **Extension-First (90%+)**: novas features em `extensions/tarot-core/` (registrada em `build/gulpfile.extensions.ts`, `pnpm-workspace.yaml`, `build/npm/dirs.ts`). Só edite `src/vs/` se impossível via Extension API, registrando na §4 e em `UPSTREAM_SYNC.md`.
2. **Preservar upstream no Git**: nunca delete `extensions/copilot/`, `extensions/theme-*` ou `src/vs/sessions/`; trabalhe sempre em `tarot-main` (nunca em `main`). Rebranding de UI é centralizado em `src/vs/nls.ts` (`_rebrandMessage`).
3. **Spawn & Limites**: sempre `spawn(bin, args, { shell: false })` com process-group kill (`SIGTERM` → `SIGKILL`), buffer ≤ 2 MB e validação de `bin + argv` (`commandLineLimits.ts`, cap 50k chars/seção em `promptBuilder.ts`).
4. **Workspace Trust & Safe Mode**: nunca carregue/execute `.tarot/` ou diretórios externos sem `vscode.workspace.isTrusted` ou com `isTarotSafeModeActive()` (`TAROT_SAFE_MODE=1` / `tarot.safeMode`); sair do Safe Mode exige confirmação modal.
5. **Permissões fora do repo & anti-escalação**: permissões vivem em `~/.tarot/settings/permissions.yaml` e `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`. 12 capabilities, prioridade `deny > ask > allow > evaluate`, 6 escopos (incluindo `'agent'`). Agentes no repo (`.tarot/agents/`, `.kiro/agents/`, `/upgrade-agent`) só podem usar `deny`/`ask` (nunca `allow`). `tarot.agents.{paths.*,custom}` têm `"scope": "machine"`.
6. **Shell Parser (`shellParser.ts` + `policyEngine.ts`)**: separa `& ; && || | \n`; bloqueia `$()`, backticks, heredocs, `>(`, `$'...'`, redirecionamentos não citados em `allow` com `match` e flags `git` perigosas (`--output=`, `--ext-diff`, `--no-index`, `--textconv`).
7. **Gate `fs_write` (`fileWriteReviewGate.ts`)**: sempre executa `reviewFileWritesForTurn` (inclusive em erro/cancelamento/Cron/Crew/DAG); aprovação pré-escrita real em ACP (`session/request_permission`) e `claude` Supervised (`--permission-prompt-tool`), pós-escrita *Advisory* em `codex`/`agy`. `.tarot/**` só fica fora do diff em `checkpoints/` e `sessions/`. `rejectHunk` não zera arquivo sem snapshot; `restoreCheckpointFiles` não apaga arquivo tracked.
8. **Path Guard, Ignore & Anti-SSRF**: `pathGuard` exige separador + `fs.realpath`; `TAROT_INVARIANT_RULES` protege `.tarotignore`/`.kiroignore`/`settings/**`; negações `!pattern` locais não vencem o global. `#url` (`urlSafety.ts`) exige `https://`, bloqueia loopback/RFC1918/link-local/metadata e limita bytes. `skillsService.ts` bloqueia branch `-*`, usa `--` antes da URL e confina `subpath`.
9. **Webviews, MCP & Gatilhos Externos**: CSP com `nonce`, zero `innerHTML` com saída de LLM/CLI, HTML-escape em `l10n.t()`. `tarot.mcp.approvedEnvVars` começa `[]` (sem logar segredos). `external_trigger` é `deny` por padrão, roda em worktree isolado e exige confirmação antes de publicar no GitHub.
10. **Idioma & Marca Neutra**: UI chrome em **Inglês** (`vscode.l10n.t()` / `package.nls.json` / `window.__tarotL10n`); código/commits em **Inglês**; docs em **PT-BR** (`README.md` em Inglês); prompts/templates `.tarot/` em **PT-BR**. Proibido citar "Kiro" em UI/manifestos/CSS/`.tarot/`.
11. **Interop Externa (`.tarot/` > `.kiro/` e SDD externos)**: controlada por `tarot.interop.externalTools.enabled` (padrão `true`, somente-leitura, respeitando Trust/Safe Mode) e `SddWorkspaceAdapter` (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`). Tarot escreve só em `.tarot/` (exceto checkbox em `.kiro/specs/<slug>/tasks.md`). Comandos de migração: `Import Kiro Workspace`, `Migrate External SDD Artifacts into .tarot/` (`tarot.sdd.migrateExternalToTarot`), `Export Workspace to Kiro`, `Import Kiro Permissions` e `/upgrade-agent`. `.tarotignore`/`.kiroignore` são *enforced* nos provedores de contexto/`permissionBridge.ts` e *advisory* no `systemContext`.

---

## 3. Contratos de Artefatos (`.tarot/`) & UX

Layout 3 colunas: **Activity Bar** (`Tarot Hub`, `Workflows & Recipes`, `Agent Sessions / Crew`) · **Editor** (Spec stepper, Workflow Run, Inline Diff Review) · **Secondary Side Bar** (`Tarot Agent` com abas, disclosures recolhíveis, composer `#` empilhável, Model & Effort, modos `Default / Spec / Plan`, toggle `Autopilot` = *Accept file changes*). Acessibilidade: `tarot.accessibility.plainTextMode` + navegação `Alt+M`, `Alt+D`, `Alt+I`, `Alt+ArrowUp/Down`.

| Artefato | Localização & Contrato |
| --- | --- |
| **Specs (SDD)** | `.tarot/specs/<slug>/{requirements\|bugfix,design,tasks}.md` + `.config.kiro` (`specType`, `workflowType`). Notação **EARS**, tarefas `- [ ]` (`*` opcional, `_Requirements:_`, `_Depends:_`, `**Property N:**` para PBT), execução em ondas paralelas com worktrees, `Markdown Review`, `Spec Drift Check`, `Evidence Summary`. |
| **Steering** | `AGENTS.md` → `~/.tarot/steering/*.md` → `.tarot/steering/*.md` (+ `subagents/<profile>.md`). Modos `always`, `fileMatch` (`fileMatchPattern`), `auto` (`description`), `manual` (`/<id>` / `#Steering`); `#[[file:...]]`, Output Styles (`concise`/`teaching`/`strict-tdd`/custom). |
| **Agent Hooks (`v1`)** | `.tarot/hooks/*.json`, `~/.tarot/hooks/*.json` (+ legado `*.kiro.hook`). Triggers: `PostFile{Create,Save,Delete}`, `{Pre,Post}ToolUse`, `PermissionRequest`, `PromptSubmit`, `Stop`/`AgentStop`, `Session{Start,End}`, `{Pre,Post}Compaction`, `{Pre,Post}TaskExecution` (aliases `*TaskExec`), `SubagentStop`, `on:pre-commit/push/pull_request`. Ações `command` (STDIN JSON, `exit 2` bloqueia, `{{file}}`/`{{filePath}}`, offload `> 3k` chars, `confirm`/`confirmCommand`) ou `agent`. |
| **Custom Agents** | `.tarot/agents/*.{md,json}`, `~/.tarot/agents/*.{md,json}`. `tools`, `excludedTools`, `resources` (`file://`, `skill://`, `knowledge://` com globs confinados), `permissions.rules` (só `deny`/`ask` em repo), `model`, `prompt`, `welcomeMessage`. |
| **Workflows** | `.tarot/workflows/*.workflow.{json,yaml}`, `recipes/` (7 bundled). Nós `step`, `sequence`, `repeat`, `parallel` (`all`/`allSettled`/`any`), `watch` (`command`/`github-pr`). Limites: `<= 50` steps, profundidade `<= 8`, runs em `.tarot/workflows/runs/`. |
| **Skills & Powers** | `.tarot/skills/<id>/SKILL.md` (`/<id>`, `$<id>`), com fallback externo em `.agents/skills/`, `.claude/skills/`, `.codex/skills/` (e equivalentes globais em `~/`) com source badges na UI. Powers (`agent-plugins.org` 1.0/1.1): `plugin.json`/`POWER.md`, `skills/`, `dev.kiro/*.md`, `hooks.json`, `mcp.json` (`${PLUGIN_ROOT}`/`${PLUGIN_DATA}`), 20 Powers curados + `tarot.powers.doctor`. |
| **MCP** | `.tarot/settings/mcp.json`, `~/.tarot/settings/mcp.json`, `mcp-catalog.json`. Transportes `stdio`, `http`, `sse`, `streamable-http`; `disabledTools`, `timeout`, `${VAR}` via `approvedEnvVars`, OAuth diferido em `SecretStorage`. |
| **Memória & Crew** | `.tarot/memory/*.md` (`/memory`, `recall: always\|relevant\|off`). Crew (`.tarot/crew/`): crewmates (`crewmate.json`, `memory.md`, `ledger.jsonl`), `TASK.md`, Heartbeat daemon, webhooks HMAC-SHA256 (`127.0.0.1` + Slack/Discord/Telegram/Teams via `SecretStorage`), busca híbrida BM25 + RRF, Apps SDK (`apps/<id>/app.json`), SSH (`remotes.json`, `BatchMode=yes`). |
| **Sessões & Checkpoints** | `.tarot/sessions/<id>.json`, `.tarot/checkpoints/<session>/<cp>/`. Sync multi-janela (`mtime/size` cache em `sessionSync.ts`), Focus Mode, `/rewind`, `/compare` (worktrees), export `.zip`, ACP `session/load`. |

---

## 4. Diff Mínimo em `src/vs/` & Estrutura de `extensions/tarot-core/`

### Alterações fora de `extensions/tarot-core/`
- `product.json` (identidade Tarot, UUIDs, Open VSX, `enableTelemetry: false`, sem `defaultChatAgent`/Microsoft URLs, `bierner.markdown-mermaid` + `terminalQuickFixProvider`) e `package.json` / `scripts/code.{sh,bat}` (`GPL-3.0`, scripts `*-tarot*`, `--disable-extension=GitHub.copilot-chat`).
- `src/vs/nls.ts` (`_rebrandMessage` em `_format`), `vs_code_editor_walkthrough.ts`, SVGs/logos (`code-icon.svg`, `vscode-icon.svg`, `letterpress-*.svg`, `resources/tarot/**`).
- `src/vs/base/common/product.ts` (campo opcional `tarotVersion`) e `src/vs/platform/dialogs/electron-browser/dialog.ts` (diálogo "Help: About" rotulado para Tarot IDE: linha `Tarot IDE: <tag>` própria, separada de `VS Code base: <versão herdada>`; sem `ElectronBuildId`, que nunca é definido fora de um build Microsoft). `tarotVersion` só é carimbado em `product.json` quando `build/gulpfile.vscode.ts` roda a partir de uma tag `v*` publicada pelo `tarot-release.yml` (ver `docs/UPSTREAM_SYNC.md`).
- Desativação Copilot/Agents Window + guards `defaultChatAgent === undefined`: `chat.shared.contribution.ts`, `agentSessionsConfiguration.ts`, `chatEntitlementService.ts`, `workspacesHistoryMainService.ts`, `onboardingVariationA.ts`, `defaultAccount.ts`, `extensionGalleryService.ts`, `abstractExtensionManagementService.ts`, `extensionsWorkbenchService.ts`.
- Temas & UX nativa: `workbenchThemeService.ts`, `themeExtensionPoints.ts` (padrões `Tarot Arcana`, filtro `vscode.theme-*`, preserva HC), `auxiliaryBarPart.ts` (`snap: true`), `webviewElement.ts` (`_tarotDirectDropViewTypes`), `extensions.contribution.ts` & `extensionManagementService.ts` (`verifySignature: false`), `workbench.common.main.ts` + `contrib/{tarotSpecStepper,tarotReview}/`.
- Build/CI/Licenças: `build/gulpfile.{extensions,vscode,vscode.linux}.ts`, `build/linux/dependencies-generator.ts`, `pnpm-workspace.yaml`, `build/npm/dirs.ts`, `pnpm-lock.yaml`, `LICENSE*`, `NOTICE.md`, `.github/workflows/tarot-{release,e2e}.yml`.

### Módulos de `extensions/tarot-core/src/`
`extension.ts` (17 TreeViews, `KeyedHookQueue`) · `common/` · `config/` · `cli/` · `agents/` (`adapters/{claude,codex,agy,custom,acp}`, `permissionBridge`, `claudePermissionPromptServer`, `sessionSync`, `multiRun`, `subagentManager`, `doctorReport`) · `telemetry/` (`localTelemetryService`: logs JSONL locais em `~/.tarot-ide/telemetry/` com retenção/cap, zero rede externa) · `specs/` (`specService`, `pbtService`, `markdownReview*`, `task*`, `specDriftCheck`, `evidenceSummary`) · `steering/` · `hooks/` · `workflows/` · `permissions/` (`policyEngine`, `shellParser`, `safeMode`, `sandboxRunner`, `trustService`) · `mcp/` · `skills/` · `powers/` · `memory/` · `interop/` (`sddAdapter`, `workspaceMigration`) · `context/` (`urlSafety`, `ignoreService`, `compactionService`, `zipExporter`) · `checkpoints/` · `review/` (`fileWriteReviewGate`, `diffHunkEngine`, `reviewSession*`, `prReviewAgent`) · `crew/` (`crewService`, `heartbeatService`, `gatewayService`, `semanticIndex`, `appsAndRemoteService`) · `editors/` · `commands/` · `integrations/` · `schedule/` · `git/` (`worktreeManager`, `gitReviewService`) · `views/` (`agentPanelView`, `aiToolsControlCenter` [AI Tools & MCP Control Center], `panel{Html,Protocol,Strings}`, `focusMode*`, `sessionsView`, `tarotSidebarViews`) · `test/` + `e2e/`.

---

## 5. Comandos, Testes & Pendências

```bash
nvm use && pnpm install                                  # Node 24.22.3 + pnpm obrigatório
pnpm exec gulp compile-extension:tarot-core              # Compila só tarot-core (~300ms)
pnpm run compile-tarot                                   # Build completo (sem Copilot); watch: watch-tarot / watch-tarot-fast / watch-tarot-core
node build/next/index.ts transpile && pnpm run typecheck-client  # Obrigatório após alterar src/vs/
node extensions/tarot-core/esbuild.mts                   # Gera dist/extension.js
node --test "extensions/tarot-core/out/test/**/*.test.js"
TAROT_REAL_CLI=1 node --test "extensions/tarot-core/out/test/*Adapter.test.js"
node --test build/lib/test/nlsMessages.test.ts build/lib/test/nlsMetadata.test.ts build/next/test/resources.test.ts
./scripts/code.sh                                        # Dev (Ubuntu 24.04: chown root:root + chmod 4755 .build/electron/chrome-sandbox)
pnpm exec gulp vscode-linux-x64-min && pnpm exec gulp vscode-linux-x64-build-deb

# Invariantes (0 ocorrências)
! rg -n "innerHTML|outerHTML|insertAdjacentHTML|shell:\s*true|eval\(|new Function" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin
! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts
```

**Pendências Pós-v1.0**:
- [ ] **Acessibilidade manual (Orca no Linux, P2)**: validação real com leitor de tela do `tarot.accessibility.plainTextMode` e navegação por teclado.
- [ ] **Promoção Windows x64 (`Preview` → `Stable`, P3)**: configurar secrets `WINDOWS_PFX_BASE64` / `WINDOWS_PFX_PASSWORD` no `.github/workflows/tarot-release.yml`.
