# Auditoria de Paridade com o Kiro IDE (`M7.7`)

> **Data**: 2026-12-04  
> **Escopo**: varredura item a item de [`docs/KIRO_ARCHITECTURE_REFERENCE.md`](./KIRO_ARCHITECTURE_REFERENCE.md) (§3.1, §3.3, §4.2–§4.5 e §4.8) contra o código real em `extensions/tarot-core/` (`src/`, `media/webview/`, `recipes/`, `package.json`). Itens fora do escopo do IDE (Kiro Crew, §4.6) foram desconsiderados.  
> **Regra do `M7.7`**: nenhuma lacuna fica sem marco — todas as lacunas reais abaixo estão mapeadas para `M7.5`, `M7.6`, `M7.8`, `M7.9` ou `M7.10`.

---

## 1. Specs (§4.2)

| Item | Status | Evidência no código | Lacuna real | Marco |
| :--- | :---: | :--- | :--- | :---: |
| Feature Spec (EARS) | ✅ | `specs/specService.ts`, `commands/specCommands.ts`, `views/panelSpecCoordinator.ts` | `computeSpecStepperSteps` não está conectado à UI do editor (sem barra/CodeLens 1→2→3). | `M7.8` |
| Requirements-First & Design-First | ✅ | `specs/specService.ts`, `commands/specCommands.ts` | Sempre abre QuickPick; não lê `tarot.specs.defaultWorkflow`. | `M7.8` |
| Bugfix Spec | ⚠️ Parcial | `specs/specService.ts`, `views/slashCommandDispatcher.ts` | Template `design.md` tem 1 invariante genérico (não 3 propriedades de bugfix); `tasks.md` sem tags `**Property N:**`; `/bugfix` reabre o picker genérico. | `M7.8` |
| Quick Spec | ✅ | `specs/specService.ts`, `commands/specCommands.ts`, `views/panelSpecCoordinator.ts` | — | — |
| Run all Tasks (ondas + paralelo) | ⚠️ Parcial | `specs/taskGraph.ts`, `specs/taskRunner.ts`, `views/panelSpecCoordinator.ts:197,230` | **Bug**: `panelSpecCoordinator.ts` filtra concluídas/opcionais antes de `runTaskWaves`, quebrando `_Depends:_` em re-execuções incrementais (cai no fallback sequencial). | `M7.8` |
| Optional `*` & escolha MVP | ✅ | `specs/taskParser.ts`, `specs/taskGraph.ts`, `commands/specCommands.ts` | Afetado pelo bug de pré-filtro acima quando uma tarefa obrigatória depende de uma `*` pulada. | `M7.8` |
| Sync Files | ✅ | `specs/specSync.ts`, `specs/taskCodeLensProvider.ts` | — | — |
| Analyze Requirements | ⚠️ Parcial | `specs/specService.ts`, `commands/specCommands.ts:264` | Só acessível pela Command Palette; ausente no CodeLens/`editor/title` de `requirements.md`/`bugfix.md`. | `M7.8` |
| PBT / Spec Correctness | ✅ | `specs/pbtService.ts`, `specs/taskParser.ts`, `media/webview/panel.js` | Entregue em `M7.1`. | — |
| Markdown Review | ⚠️ Parcial | `specs/markdownReview.ts`, `specs/markdownReviewCodeLensProvider.ts` | Sem marcadores inline/gutter nos trechos comentados; lotes multi-arquivo rotulam o prompt só com `comments[0].fileName`. | `M7.8` |
| Default workflow config | ❌ Ausente | `package.json:786`, `config/tarotConfig.ts:15,51` | **Config morta**: declarada e parseada em `defaultSpecWorkflow`, mas nunca lida em runtime; enum omite `requirements-first`/`design-first`. | `M7.8` |

---

## 2. Workflows (§4.3)

| Item | Status | Evidência no código | Lacuna real | Marco |
| :--- | :---: | :--- | :--- | :---: |
| Formato de recipe & nós (`step`/`sequence`/`repeat`/`parallel`/`watch`) | ✅ | `workflows/recipeLoader.ts`, `workflowEngine.ts`, `watchHandlers.ts` | — | — |
| Limites (`<=50` steps, profundidade `<=8`) | ✅ | `workflows/recipeValidator.ts` | — | — |
| Templates & delimitadores anti-injeção | ⚠️ Parcial | `workflows/templateResolver.ts` | `{{artifacts.*}}` não é envolvido em `<<<TAROT_OUTPUT>>>` (apenas `previous.output` e `<id>.output`). | `M7.8` |
| Sessão nova por step & agentes `wf-*`/custom | ⚠️ Parcial | `commands/workflowCommands.ts`, `workflows/workflowAgentProfiles.ts` | Custom agents (`.tarot/agents/*`) não são resolvidos em `step.agent`. | `M7.9` |
| `send_message` (`success`/`warning`/`error`/`info`) | ✅ | `workflows/workflowEngine.ts`, `workflowAgentProfiles.ts` | — | — |
| `modelId` / `effortLevel` por step | ⚠️ Parcial | `workflows/workflowEngine.ts`, `commands/workflowCommands.ts` | `workflowCommands.ts` não propaga `parentModelId`/`parentEffortLevel` da sessão pai. | `M7.9` |
| Checkpoint por nó, estados pause/stop, Add loops | ✅ | `workflows/workflowEngine.ts`, `runStore.ts`, `workflowRunEditor.ts` | — | — |
| Revisão do plano restante (`updateWorkflow`) | ⚠️ Parcial | `workflows/workflowEngine.ts` | Método pronto e testado, mas sem comando nem UI. | `M7.10` |
| Cartão de aprovação do plano | ⚠️ Parcial | `commands/workflowCommands.ts` | Usa modal simples `showInformationMessage` em vez de cartão com prévia dos steps. | `M7.10` |
| Controle `Use workflows` (3 níveis) | ❌ Ausente | `package.json` (`tarot.workflows.useWorkflows`) | **Config morta**: declarada, nunca lida em `src/`/`media/`. | `M7.10` |
| Setting opt-in (`tarot.workflows.enabled`) | ✅ | `package.json`, `commands/workflowCommands.ts` | — | — |
| UI IDE (faixa acima do chat, Message step) | ⚠️ Parcial | `views/workflowRunEditor.ts`, `media/webview/workflow.js` | Sem faixa *Workflows* acima do chat; `Message this step's agent` ignora mensagens quando `status !== 'paused'`. | `M7.10` |
| Segurança (Trust, perms da sessão pai) | ⚠️ Parcial | `workflows/recipeLoader.ts`, `commands/workflowCommands.ts` | Steps fixam `autonomy: 'acceptFileChanges'` ignorando o modo da sessão pai. | `M7.9` |
| Recipes bundled (3 Kiro + 4 Tarot) | ⚠️ Parcial | `recipes/feature-pipeline.workflow.json` | **Bug**: usa `"join": "allSettled"` (schema exige `"joinPolicy"`) e `{{previous.output}}` logo após `parallel` (lê `implement.output` em vez dos reviews). | `M7.8` |

---

## 3. Hooks, Steering, Agentes, Skills, Powers e Permissões (§4.4)

| Item | Status | Evidência no código | Lacuna real | Marco |
| :--- | :---: | :--- | :--- | :---: |
| Hooks: triggers | ⚠️ Parcial | `hooks/hookTypes.ts`, `views/agentPanelView.ts` | `SessionStart`, `SessionEnd` e `PermissionRequest` são parseados mas nunca disparados em runtime. | `M7.9` |
| Hooks: ações, timeout 60s, enabled, global+workspace | ✅ | `hooks/hookRunner.ts`, `hooks/hookEngine.ts` | — | — |
| Hooks: `confirm` / `confirmCommand` | ⚠️ Parcial | `hooks/hookTypes.ts`, `views/agentPanelView.ts:2110` | `confirm` funciona em `Stop`; `confirmCommand` é parseado e nunca executado. | `M7.9` |
| Steering: modos, `fileMatchPattern[]`, `#[[file:...]]`, `/comandos` | ✅ | `steering/steeringService.ts`, `commands/slashCommandRegistry.ts` | — | — |
| Steering: `AGENTS.md` (raiz/global/subdiretórios) | ⚠️ Parcial | `steering/steeringService.ts:698` | Raiz e subdiretórios funcionam; `~/.tarot/AGENTS.md` global não é descoberto. | `M7.9` |
| Custom Agents (`.tarot/agents/*.{json,md}`) | ⚠️ Parcial | `agents/customAgentService.ts`, `views/turnContextBuilder.ts` | `tools`/`excludedTools` são apenas advisory no prompt; `permissions` só aplica no gate pós-turno de `fs_write`. | `M7.9` |
| Sub-agentes (DAG, review loops 1–10, permissão mais estrita) | ⚠️ Parcial | `agents/subagentManager.ts`, `views/subagentsPanel.ts:205` | `subagentsPanel.ts` não passa `profilePermissions: node.permissions` para o runtime. | `M7.9` |
| Skills (progressive disclosure, `/nome`, `$nome`) | ⚠️ Parcial | `skills/skillsService.ts`, `media/webview/panel.js` | Sem popup de autocomplete `$` no composer; arquivos em `scripts/` e `references/` não são listados no contexto. | `M7.10` |
| Powers (`plugin.json`+`skills/`+`mcp.json`, keywords, Git, doctor) | ⚠️ Parcial | `powers/powersService.ts`, `powers/powersDoctor.ts` | `M7.4` concluído (20 Powers, Git import, doctor). Lacuna: `mcp.json` de Powers ativados é apenas descrito em texto no prompt, não montado dinamicamente na config MCP dos CLIs. | `M7.10` |
| Permissões (capabilities, presets, shell parser, invariantes, trust, headless) | ⚠️ Parcial | `permissions/policyEngine.ts`, `permissionsService.ts`, `shellParser.ts` | `evaluate` (`approve-for-me`) ainda é no-op (sem classificador de risco); escopo `administration` declarado mas não carregado; modo headless/CI completo fica no `M7.6`. | `M7.9`, `M7.6` |

---

## 4. Chat, Contexto, Sessões, UI e Frontier Engineering (§4.5, §3.1/§3.3, §4.8)

| Item | Status | Evidência no código | Lacuna real | Marco |
| :--- | :---: | :--- | :--- | :---: |
| Provedores `#` (todos os 14) | ⚠️ Parcial | `context/contextProviders.ts` | `#terminal` envia só metadados (sem buffer de saída); `#codebase` lista até 250 nomes de arquivo sem busca de conteúdo. | `M7.10` |
| Auto-compaction ~80%, Fork, Export, Context meter, Focus Mode, Session tabs, Task list card, Elapsed time, Search sessions, Managed Worktrees, Pre-PR Review + Evidence Summary, Audit/Prune Steering | ✅ | `compactionService.ts`, `sessionStore.ts`, `zipExporter.ts`, `focusModeView.ts`, `panel.js`, `worktreeManager.ts`, `prReviewAgent.ts`, `evidenceSummary.ts`, `lessonsService.ts` | — | — |
| Checkpoints (Restore / Revert) | ⚠️ Parcial | `checkpoints/checkpointService.ts`, `media/webview/panel.js` | Restore + `/undo` + `/rewind` existem; falta botão rápido "Revert last turn" na UI. | `M7.10` |
| Transcript recolhível (§3.1) | ⚠️ Parcial | `media/webview/panel.js` | Tem `Thought complete` + `N tool calls` + diffs inline; faltam linhas compactas por comando/edição (`Ran command …`, `Edited file.ts`). | `M7.10` |
| Badge de sub-agente aguardando aprovação (§3.3) | ⚠️ Parcial | `views/sessionsView.ts`, `media/webview/focusMode.js` | `session.parkedApprovals` existe na UI, mas nada no runtime incrementa/limpa esse contador. | `M7.9` |
| Prototipagem paralela / comparação multi-CLI (§4.8) | ❌ Ausente | `git/worktreeManager.ts` | Sem fluxo "Run on all" / comparação lado a lado de 2–3 CLIs ou designs em worktrees. | `M7.5` |
| Presets de Hooks guardrails & badges reversível/irreversível (§4.8) | ❌ Ausente | `hooks/`, `permissions/presets.ts`, `media/webview/panel.js` | Sem presets built-in de Hooks (secret scan, lint/typecheck) nem distinção visual reversível vs. irreversível nos cartões de aprovação. | `M7.9` |

---

## 5. Mapeamento das Lacunas em Marcos (Zero Lacuna Sem Marco)

- **`M7.5` (P1)** — Comparador multi-CLI ("Run on all") e prototipagem paralela em worktrees isolados.
- **`M7.6` (P1)** — Modo headless/CI (`tarot` CLI fino sobre `workflowEngine`/Specs; `ask` = `deny`).
- **`M7.8` (P1)** — Correções e paridade de Specs & Workflows (`runAllSpecTasks` graph bug, `feature-pipeline` `joinPolicy`/output, `{{artifacts.*}}` anti-injeção, `tarot.specs.defaultWorkflow`, `/bugfix` direto + 3 propriedades PBT, `Analyze Requirements` no editor, stepper 1→2→3, agrupamento/decorações no Markdown Review).
- **`M7.9` (P1)** — Runtime de Hooks, Permissões, Sub-agentes & Guardrails (`SessionStart`/`SessionEnd`/`PermissionRequest`, `confirmCommand`, `node.permissions` + custom agents em workflows/sub-agentes, propagação de modelo/esforço/autonomia pai, `~/.tarot/AGENTS.md`, escopo `administration`, classificador `evaluate` para `approve-for-me`, badges reversível/irreversível, presets built-in de Hooks guardrails, `session.parkedApprovals`).
- **`M7.10` (P2)** — Polimento de UX de Paridade Kiro (`$skill` autocomplete + `scripts/`/`references/`, montagem dinâmica de `mcp.json` de Powers, `tarot.workflows.useWorkflows` + plan approval card + UI `updateWorkflow` + faixa *Workflows*, `#terminal`/`#codebase` mais ricos, linhas estruturadas no transcript, botão "Revert last turn").
