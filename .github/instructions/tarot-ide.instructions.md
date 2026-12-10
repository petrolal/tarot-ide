---
description: Contexto técnico do Tarot IDE — arquitetura de extensions/tarot-core, paleta Arcana, padrões BYOA, EARS, Hooks v1, permissões e checklist de conclusão. Aplica-se às pastas específicas do fork.
applyTo: "extensions/tarot-core/**,product.json,resources/**,.tarot/**,docs/**"
---

# Tarot IDE — Instruções Direcionadas

> Precedência: `AGENTS.md` e `docs/PROJECT_CONTEXT.md` vencem as instruções padrão da Microsoft. Aqui ficam apenas detalhes das pastas acima. Idioma: **docs em PT-BR; código, identificadores e comentários técnicos em Inglês**.

## 1. Arquitetura de `extensions/tarot-core/src/`

`extension.ts` faz o bootstrap e a composição dos módulos (comandos `tarot.*`, views, serviços). Módulos:

| Pasta | Responsabilidade | Estado |
| --- | --- | --- |
| `common/` | Helpers puros compartilhados (`html.ts`, `ids.ts`, `fs.ts`) | ✅ |
| `config/` | Leitura tipada de `tarot.*` (`tarotConfig.ts`) e gate de interoperabilidade externa (`kiroInterop.ts`) | ✅ |
| `cli/` | Runner headless/CI (`headlessRunner.ts`, acionado por `bin/tarot-cli.mts`) sobre workflows, Specs e permissões (`ask = deny`) | ✅ |
| `interop/` | Migração bidirecional de configuração de workspace (`workspaceMigration.ts`) | ✅ |
| `memory/` | Store Markdown local cross-session (`memoryService.ts`, `/memory`) | ✅ |
| `commands/` | Registradores por domínio, `slashCommandRegistry.ts`, `nlConfigGenerator.ts`, `nlToShellHelpers.ts` + `nlToShellCommand.ts`, `pendingShellCard.ts` (M6.17) | ✅ |
| `editors/` | Inline Quick Edit (`Ctrl+K`), CodeActions (`✦ Fix/Explain/Refactor with Tarot`) e Terminal Quick Fix (`terminalQuickFixModel.ts`, `terminalQuickFixProvider.ts`, M6.19) | ✅ |
| `agents/` | Contratos (`types.ts`), `processRunner.ts` (`spawn` seguro, cancelamento, timeout), `runtimeManager.ts`, `promptBuilder.ts`, `sessionStore.ts`, `customAgentService.ts`, `subagentManager.ts` (DAG + `onSubagentStop`), `adapters/` (`claude`, `codex`, `agy`, `custom`, `acp`, `detectBinary.ts`) | ✅ |
| `context/` | Provedores `#`, `urlSafety.ts` (anti-SSRF + DNS), `activeFileContext.ts`, `imageAttachmentService.ts` (PNG/JPEG/WebP/GIF + PDFs/binários até 20 MB), `inlineMentionService.ts` (`@`/`#`), `compactionService.ts` (Guided Compaction M6.13 + Resumo Automático M6.30), `zipExporter.ts` (PKZIP puro M6.10) | ✅ |
| `checkpoints/` | `pathGuard.ts` (TD-05) + snapshot por turno em `.tarot/checkpoints/<session>/<cp>/` e Restore | ✅ |
| `review/` | Cursor-style Inline Diff Review (`diffHunkEngine.ts`, `reviewSessionModel.ts`, `reviewSessionService.ts`, `fileWriteReviewGate.ts`, auto-diagnósticos M6.18) | ✅ |
| `steering/` | `AGENTS.md`, `~/.tarot/steering`, `.tarot/steering`, regras externas (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.cursorrules`, `.windsurfrules`, `.github/copilot-instructions.md` — M6.20), 4 modos (`always`/`fileMatch`/`auto`/`manual`) e `lessonsService.ts` | ✅ |
| `specs/` | `specService`, `markdownReview`, `taskParser`, `taskGraph`, `taskRunner`, `taskCodeLensProvider`, `taskDecorations`, `specSync`, `specDriftCheck` (M6.10b), `specTaskCheckpoints` *(stepper nativo em `src/vs/workbench/contrib/tarotSpecStepper/`)* | ✅ |
| `git/` | `gitReviewService` (Review Queue, diff HEAD×working tree, revert, AI Commit Message) e `worktreeManager` | ✅ |
| `hooks/` | Engine de Agent Hooks `v1`, `KeyedHookQueue`, offload de saída `> 3.000` chars em `.tarot/hooks/output/` e trigger `SubagentStop` | ✅ |
| `permissions/` | `permissions.yaml`, `policyEngine` (`M7.10`), `shellParser`, `presets`, `safeMode`, `sandboxRunner` (`bwrap` Linux), `externalPermissionsImporter`, `trustService` | ✅ |
| `skills/`, `powers/`, `mcp/` | Skills (`SKILL.md`), Powers (`plugin.json`/`POWER.md`) e `mcp.json` | ✅ |
| `workflows/` | Motor de Recipes (`step`/`sequence`/`repeat`/`parallel`/`watch`, checkpoints e retomada) | ✅ |
| `schedule/`, `crew/` | Agendamento Cron/Digests e Tarot Crew (crewmates, busca semântica híbrida, Heartbeat, Gateways, Crew Apps/SSH, Dev Servers) | ✅ |
| `views/` | TreeViews, `agentPanelView.ts`, `focusModeView.ts` + `focusModeLayout.ts` (M6.9), `browserPreviewPanel.ts` + `browserPreviewModel.ts` (M6.15), `rewindModel.ts` (M6.8), `workflowRunEditor.ts`, `visualConfigEditors.ts`, `promptQueue.ts`, `slashCommandDispatcher.ts`, `dynamicCatalogResolver.ts`, `turnDiscoveryCache.ts`, `subagentsPanel.ts` | ✅ |

UI dos painéis: `media/webview/{panel,focusMode,workflow}.{js,css}` + `safeMarkdown.js`. Temas/ícones: `themes/`, `icons/`. Documentação viva consolidada em `docs/PROJECT_CONTEXT.md`, `docs/STABILITY_CHECKLIST.md` e `docs/UPSTREAM_SYNC.md`.

Convenções: TypeScript `strict`; módulos de lógica pura (parsers, grafos, políticas) **não importam `vscode`** para serem testáveis com `node --test`; serviços recebem dependências no construtor; descarte tudo via `vscode.Disposable`; cancele com `CancellationToken`.

## 2. Paleta Oficial — Tarot Arcana Dark

| Papel | Nome | Hex |
| --- | --- | --- |
| Fundo base | Midnight Cosmic | `#0A0A16` |
| Superfícies/painéis | Deep Indigo | `#1D1135` |
| Primária/seleção | Royal Purple | `#4B0082` |
| Destaque/ênfase | Starlight Gold | `#D4AF37` |
| Sucesso/links/info | Mystic Teal | `#4FD1C5` / `#008080` |
| Erro/alerta/destrutivo | Arcana Red | `#8B0000` |

Regra: **prefira os tokens CSS `--vscode-*`** (ex.: `--vscode-editor-background`, `--vscode-foreground`, `--vscode-button-background`, `--vscode-focusBorder`) para respeitar temas (`Tarot Arcana Dark`, `Tarot Arcana Light` ou temas do Open VSX); no `Tarot Arcana Dark`, mantenha superfícies neutras grafite-violeta (`#16141E` no editor/gutter/breadcrumb e `#100F17`/`#12111A` nas sidebars, sem moldura em L) reservando os acentos Arcana para foco, abas ativas e CTAs. **Toda nova UI/Webview** (Specs Stepper/Review, Workflows/Runs, Sessions/Tarot Agent Mode, Schedule) deve suportar **Dark e Light (`body.vscode-light`)**, usar bordas sutis, botões customizados (sem `<select>` nativo), ícones `icons/arcana/{,light/}*.svg` com `{ light, dark }` e a tríade consistente **roxo (`#5B21B6`/`#4B0082` ações) · ouro (`#D4AF37`/`#8F6B0A` títulos/cartas) · teal (`#4FD1C5`/`#0D7377` sucesso/checks/contexto)**. Nunca apague `extensions/theme-*` do upstream.

## 3. Padrões BYOA

- Agentes suportados: `claude`, `codex`, `agy` + qualquer CLI em `tarot.agents.custom`. Cada um é um `AgentAdapter` (`detect()` e `run(request, onEvent, token)`) que emite `AgentEvent` (`text | tool_start | tool_end | diff | error | done`).
- Execução: `spawn(bin, args, { shell: false })` via `processRunner`; resolução de PATH (+ `~/.local/bin`); `SIGTERM` no cancelamento; nunca interpolar prompt em string de shell; nunca logar credenciais. Settings de binários (`tarot.agents.paths.*`, `tarot.agents.custom`) devem usar `"scope": "machine"`; `tarot-core` declara `"extensionKind": ["workspace"]`, `"virtualWorkspaces": false` e `"untrustedWorkspaces": { "supported": "limited" }`.
- O estado é **agnóstico de fornecedor** em `.tarot/` (trocar de agente preserva histórico). Capacidades que o CLI não suporta (MCP, *session resume*, flags de permissão) devem ser declaradas por adaptador e sinalizadas como *advisory* na UI.
- Contratos completos dos artefatos `.tarot/`, segurança P0 e interoperabilidade externa (marca neutra): ver `docs/PROJECT_CONTEXT.md` §3–§4.

## 4. Specs (EARS), Hooks `v1` e Permissões

- **EARS** — requisito: `WHEN [condição/evento] THE SYSTEM SHALL [comportamento]`. Bugfix (`bugfix.md`): *Current* `WHEN … THEN the system [incorreto]` · *Expected* `WHEN … THEN the system SHALL [correto]` · *Unchanged* `WHEN … THEN the system SHALL CONTINUE TO [existente]`. Estrutura: `.tarot/specs/<slug>/{requirements|bugfix,design,tasks}.md`; tarefas `- [ ]`, opcionais com `*`, `_Requirements: x.y_`.
- **Hooks `v1`** (`.tarot/hooks/*.json`, `~/.tarot/hooks/*.json`): `{ "version": "v1", "hooks": [{ "name", "enabled", "trigger", "matcher", "timeout", "action": { "type": "command"|"agent", "command"|"prompt" } }] }`. Contrato `command`: JSON no STDIN; `exit 0` ⇒ stdout ao contexto; `exit 2` ⇒ bloqueia/cancela. **Nunca executar em workspace não confiável.**
- **Permissões** (`permissions.yaml`): capabilities (`fs_read`, `fs_write`, `shell`, `web_fetch`, `web_search`, `mcp`, `subagent`, `skill`, `power`, `context`, `diagnostics`, `sandbox_network`) × efeitos, prioridade **`deny > ask > allow > evaluate`**, sem precedência entre escopos (o mais restritivo vence). **Permissões do workspace ficam fora do repositório** (ex.: `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`) para que um repo clonado não injete regras. O agente nunca escreve nos próprios arquivos de permissões/settings.
- **Workspace Trust**: em workspace não confiável não carregar agentes, steering, skills, MCP, workflows nem hooks de `.tarot/`.

## 5. Regras específicas por pasta

- `product.json`: manter identidade Tarot, **Open VSX**, `enableTelemetry: false`, sem `defaultChatAgent`/`GitHub.copilot-chat`. Não colocar `tarot-core` em `builtInExtensions`.
- `resources/**`: assets de marca em `resources/tarot/**`; manifestos de SO (`code.desktop`, `VisualElementsManifest.xml`, `manifest.json`) mantêm o nome Tarot.
- `docs/**`: PT-BR; mantenha `PROJECT_CONTEXT.md`, `STABILITY_CHECKLIST.md` e `UPSTREAM_SYNC.md` (para qualquer diff em `src/vs/` ou upstream) sincronizados com cada entrega.
- `.tarot/**`: artefatos do usuário/workspace; só ler/escrever após checar `vscode.workspace.isTrusted`.

## 6. Checklist antes de concluir qualquer tarefa

1. `pnpm exec gulp compile-extension:tarot-core` → **0 erros**, `node --test "extensions/tarot-core/out/test/**/*.test.js"` → **100% passando** e `node extensions/tarot-core/esbuild.mts` → OK.
2. Se tocou `src/vs/`: `node build/next/index.ts transpile` e `pnpm run typecheck-client`, e registre o diff em `docs/PROJECT_CONTEXT.md` (Seção 5) + `docs/UPSTREAM_SYNC.md` (Matriz de Conflitos).
3. Valide JSON/manifestos alterados (`python3 -m json.tool <arquivo>`): `package.json`, `package.nls.json`, `product.json`, temas.
4. `rg "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` → nenhuma ocorrência; `rg -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts` → nenhuma ocorrência.
5. Webview nova/alterada: CSP com `nonce`, `textContent`/DOM seguro, cores via `--vscode-*`.
6. Atualize os docs vivos (`docs/PROJECT_CONTEXT.md`, `docs/STABILITY_CHECKLIST.md`, `AGENTS.md`) se estrutura, contratos ou backlog mudarem.
7. Commits atômicos em `tarot-main` (nunca em `main`).
