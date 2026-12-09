# Tarot IDE — Checklist de Estabilidade (Release Gate "Stable")

> **Status atual**: `0.x-beta` (Fases 1–6 concluídas). **Atualizado em 2026-12-04**: `TD-41`–`TD-46`, `TD-48` implementados e publicados em `tarot-main`; `TD-41` com Gate `G1` confirmado numa execução real de CI. `G3`/`G5` aguardam a mesma confirmação para o job `smoke-test-linux-deb` do `TD-48`. Só `TD-47` (P2, manual) continua pendente.
> **Filosofia**: o Tarot IDE é **CLI-first (BYOA)** — orquestra `claude`, `codex`, `agy` e agentes ACP já instalados. Competimos em **UX/fluxos de engenharia** (Specs, Hooks, Steering, Revisão, Workflows) sobre qualquer CLI, não em modelos próprios. Fora de escopo: web/mobile/cloud sandboxes, modelos gerenciados, billing.
> **Plano detalhado**: [`EVOLUTION_PLAN_V2.md`](./EVOLUTION_PLAN_V2.md) §Fase 7. **Paridade com Kiro**: nenhum item da Fase 7 pode ser cortado.
> Legenda: `📋 Pendente` · `🚧 Em andamento` · `✅ Concluído`.

---

## 1. Plataformas e Definição de "Stable"

| Plataforma | Alvo | Observação |
| :--- | :---: | :--- |
| Linux x64 (`.deb`/`.rpm`) | **Stable** | Único alvo com Release Gate completo |
| Windows x64 / macOS arm64 (zip) | **Preview** | Sem assinatura; sem gate de smoke |

**Regra de release**: só se tageia `vX.Y.0` (Stable) com **G1–G6 ✅** e **nenhum bug P0/P1 aberto**. Antes disso, tags são `vX.Y.0-beta.N`.

---

## 2. Release Gate (obrigatório)

| Gate | Critério | Itens | Status |
| :---: | :--- | :--- | :---: |
| **G1** | Smoke E2E real (Code OSS + tarot-core, CLI fake) passando em CI | `TD-41` | ✅ |
| **G2** | Os 3 adapters validados contra versões reais dos CLIs (matriz §3) | `TD-42` | 📋 |
| **G3** | Zero bug P0/P1 aberto (§6) | `TD-43`–`TD-46`, `TD-48` | 🚧 |
| **G4** | Sync multi-janela sem regressão de CPU/IO (500 sessões, tick ocioso ≤ 5 ms) | `TD-43`, `TD-44` | ✅ |
| **G5** | `.deb` instalado e testado em contêiner/máquina limpa (com e sem CLIs) | `TD-46`, `TD-48` | 🚧 |
| **G6** | Docs sincronizadas (`AGENTS.md`, `PROJECT_CONTEXT.md`, `MIGRATION_PLAN.md`, `EVOLUTION_PLAN_V2.md`) | todos | ✅ |

> **G1 fechado em 2026-12-04**: `tarot-e2e.yml` passou 7/7 numa execução real do GitHub Actions, depois de 5 rodadas de correção a partir de falhas reais de CI (contenção de CPU com 3 workers, timeout de 30 min no job, `Enter` vs. clique num QuickPick já focado, reaproveitamento do mesmo `<input>` entre sessões de QuickInput, e falta de digitar no filtro antes de aceitar um item) — ver o histórico de commits `c43be262a9c`..`c15d1e7d468`.
> **G3/G5 continuam 🚧**: faltam confirmar em CI real o job `smoke-test-linux-deb` do `tarot-release.yml` (TD-48) — só foi testado localmente em contêiner até agora.

---

## 3. Matriz de CLIs suportados (preencher com versões reais)

| CLI | Versão mínima testada | Versão validada | Flags críticas a confirmar | Status |
| :--- | :---: | :---: | :--- | :---: |
| `claude` | `2.1.329` | `2.1.329` | `--permission-mode acceptEdits/plan/auto`, `--permission-prompts none`, `--effort`, `--output-format stream-json`, `--disallowedTools` — confirmadas via `claude --help` **e** automatizadas em [`claudeAdapter.test.ts`](../extensions/tarot-core/src/test/claudeAdapter.test.ts) (fake CLI + `TAROT_REAL_CLI=1`) | ✅ |
| `codex` | — | **não instalado nesta máquina** | `exec --json --skip-git-repo-check`, `--sandbox workspace-write`, `--approve-for-me`, `--config model_reasoning_effort=` — contract tests com CLI fake já cobrem o argv em [`codexAdapter.test.ts`](../extensions/tarot-core/src/test/codexAdapter.test.ts) (inclui a regra `max`→`xhigh`); o teste `TAROT_REAL_CLI=1` existe mas **continua pulado** por falta de binário — só contra a doc (`developers.openai.com/codex/*`), **não ao vivo** | 📋 |
| `agy` | `1.5.13` | `1.5.13` | `--mode plan→accept-edits`, `--settings`, `--dangerously-skip-permissions`, `--print=`, `models`, `--effort`, `--output-format stream-json` — confirmadas via `agy --help` **e** automatizadas em [`agyAdapter.test.ts`](../extensions/tarot-core/src/test/agyAdapter.test.ts) (fake CLI + `TAROT_REAL_CLI=1`) | ✅ |
| ACP (`kiro-cli`, `opencode`, `goose`, …) | — | **nenhum cliente ACP instalado nesta máquina** | `session/request_permission`, `mcpServers` — contract test com um fake CLI ACP (JSON-RPC) em [`acpAdapter.test.ts`](../extensions/tarot-core/src/test/acpAdapter.test.ts) cobre `initialize`→`session/new`→`session/prompt` e o round-trip de `request_permission`; nunca exercido contra um binário ACP real | 📋 |

> Obter versões: `claude --version`, `agy --version` (`codex`/ACP ainda não instalados em nenhuma máquina de dev conhecida). `detect()` agora avisa quando a versão detectada é mais antiga que, ou não comparável com, a baseline desta matriz (`detectBinary.ts::computeVersionWarning`, exposto como `AgentStatus.versionWarning` e visível no QuickPick de agentes e na sidebar).
> **Atualizado em 2026-12-04**: `claude`/`agy` passam a ✅ — além do `--help` local, agora têm contract tests com CLI fake (argv + parsing de eventos) e um teste opt-in `TAROT_REAL_CLI=1` que roda de fato contra o binário instalado e falha se o CLI real deixar de documentar alguma flag usada pelo adapter (`node --test extensions/tarot-core/out/test/*Adapter.test.js`; com `TAROT_REAL_CLI=1` no ambiente, 17/18 passam e 1 pula por falta do `codex`). `codex` e os clientes ACP continuam 📋: os contract tests com CLI fake já existem e passam, mas ninguém rodou `TAROT_REAL_CLI=1` contra um binário real ainda — quem tiver `codex`/`kiro-cli`/`opencode`/`goose` instalados deve rodar a suíte com essa env var e fechar a linha (bloqueio de ambiente, não de implementação).

---

## 4. Checklist de Estabilização (Fase S)

- [x] **TD-41 (P0) Smoke E2E real** — Playwright sobre Code OSS (skill `launch`) com `fake-cli.mjs` (stream-json): painel, prompt, Spec stepper, Focus Mode, workflow run, toggle de acessibilidade, 2 janelas. *Teria pego o freeze do `#####`.* ✅ Corrigido em 2026-12-04: suíte real em [`extensions/tarot-core/e2e/`](../extensions/tarot-core/e2e/) lança o Code OSS + tarot-core de verdade via Playwright `_electron` (não mocka nada além do binário `claude`, via [`e2e/fixtures/fake-cli.mjs`](../extensions/tarot-core/e2e/fixtures/fake-cli.mjs), que faz parsing real de `--output-format stream-json`). As 7 cenas do DoD têm spec própria, incluindo `multiWindow.spec.ts` (o freeze de 2 janelas). 7/7 passam, confirmado em 2 execuções locais seguidas sem flakiness **e** numa execução real do GitHub Actions (`.github/workflows/tarot-e2e.yml`, Linux) depois de 5 rodadas de correção sobre falhas reais de CI — ver a nota em G1, §2.
- [x] **TD-42 (P0) Contract tests dos adapters** — CLI fake por adapter + modo `TAROT_REAL_CLI=1` contra binários reais; flags não verificadas confirmadas ou removidas; matriz §3 preenchida. ✅ Corrigido em 2026-12-04: implementado para os 4 adapters — [`claudeAdapter.test.ts`](../extensions/tarot-core/src/test/claudeAdapter.test.ts), [`agyAdapter.test.ts`](../extensions/tarot-core/src/test/agyAdapter.test.ts), [`codexAdapter.test.ts`](../extensions/tarot-core/src/test/codexAdapter.test.ts), [`acpAdapter.test.ts`](../extensions/tarot-core/src/test/acpAdapter.test.ts), com CLI fakes genéricos em [`src/test/fixtures/`](../extensions/tarot-core/src/test/fixtures/) e um shim de `vscode` ([`vscodeTestShim.ts`](../extensions/tarot-core/src/test/vscodeTestShim.ts)) só para `node --test`, já que os adapters chamam `vscode.l10n.t` em runtime. Cobre: argv construído por modo/autonomia/modelo/effort (incl. a regra `codex` `max`→`xhigh`), parsing de evento feliz/erro, "binário não encontrado" sem spawnar, e o round-trip de `session/request_permission` do ACP. Modo `TAROT_REAL_CLI=1` roda de fato contra `claude`/`agy` nesta máquina (checagem de flags no `--help` real, sem gastar API) e pula com motivo claro quando falta o binário. `detect()` agora avisa versão fora da matriz §3 ([`detectBinary.ts`](../extensions/tarot-core/src/agents/adapters/detectBinary.ts)`::computeVersionWarning`, testado em [`detectBinary.test.ts`](../extensions/tarot-core/src/test/detectBinary.test.ts), exposto via `AgentStatus.versionWarning` no QuickPick e na sidebar). Residual (bloqueio de ambiente, não de implementação): `codex`/ACP ainda precisam de alguém com esses binários instalados rodando `TAROT_REAL_CLI=1` para fechar suas 2 linhas da matriz §3 e o Gate `G2`.
- [x] **TD-43 (P1) Perf do sync multi-janela** — `reconcileNow` relê só arquivos com `mtime/size` alterado; polling com backoff quando `fs.watch` ativo. ✅ Corrigido em 2026-12-04 em [`sessionSync.ts`](../extensions/tarot-core/src/agents/sessionSync.ts): cache de `mtime`/`size` por arquivo pula a releitura em tick ocioso (0 `fs.readFile` com 500 sessões, ver [`sessionSyncPerf.test.ts`](../extensions/tarot-core/src/test/sessionSyncPerf.test.ts)); poll recua 8× (`DEFAULT_WATCHER_HEALTHY_POLL_MULTIPLIER`) assim que `fs.watch` prova que entrega eventos.
- [x] **TD-44 (P1) Higiene `.tarot/sessions/`** — `.sync-state.json`/`.lock` ignorados (auto `.gitignore`); sessões de outras janelas **não** viram abas automaticamente. ✅ Corrigido em 2026-12-04: `ensureSessionsGitignore()` mantém `.tarot/sessions/.gitignore` idempotentemente; `applyExternalSessionsDiff()` em [`sessionStore.ts`](../extensions/tarot-core/src/agents/sessionStore.ts) só atualiza abas já abertas nesta janela — uma sessão de outra janela só aparece via a lista de "sessões persistidas" até o usuário abri-la.
- [x] **TD-45 (P1) Leaks** — todo `setInterval`/`FileSystemWatcher`/listener em `context.subscriptions` + teste de dispose. ✅ Corrigido em 2026-12-04: auditados os 9 arquivos com timers/watchers; achado e corrigido 1 leak real — [`agentPanelView.ts`](../extensions/tarot-core/src/views/agentPanelView.ts) não liberava `msgSub`/`disposeSub` do webview principal no `dispose()`. Resto já estava correto. Teste de dispose adicionado por arquivo, incluindo 2 helpers de teste reutilizáveis (`vscodeViewTestShim.ts`, `timerSpy.ts`).
- [x] **TD-46 (P1) Onboarding sem CLI** — tela de primeira execução (detecção, instalação/login, *Re-detect*) + comando `tarot.doctor` (diagnóstico copiável **sem segredos**). ✅ Corrigido em 2026-12-04: reaproveitado o empty-state do Agent Panel (menor diff que uma view nova) para o onboarding (install hints + Re-detect); novo comando `tarot.doctor` abre um relatório Markdown copiável ([`doctorReport.ts`](../extensions/tarot-core/src/agents/doctorReport.ts), 7 testes garantindo que só expõe campos seguros de `AgentStatus` + ambiente, nunca segredos).
- [ ] **TD-47 (P2) Acessibilidade real** — teste manual com leitor de tela (Orca/NVDA) do `plainTextMode`. Continua pendente — exige um humano de verdade rodando Orca/NVDA numa máquina Linux; nenhuma sessão de agente pode executar este item.
- [x] **TD-48 (P1) Empacotamento** — CI instala o `.deb` em contêiner limpo e roda smoke; Win/macOS rotulados *Preview*; `SHA256SUMS` no release. ✅ Corrigido em 2026-12-04 em [`tarot-release.yml`](../.github/workflows/tarot-release.yml): job `smoke-test-linux-deb` (matriz `debian:stable-slim`/`ubuntu:24.04`, sem CLIs de IA) faz instala→lança→desinstala→reinstala antes do `release`; gera `SHA256SUMS` sobre todo artefato; Windows/macOS renomeados `*-PREVIEW`. **Bug real encontrado e corrigido nesse processo**: `postinst.template`/`postrm.template` ainda registravam o repositório apt e a chave GPG da Microsoft em toda instalação (violação direta do AGENTS.md §2c) — silenciosamente, sem `set -e`, deixando um keyring vazio/corrompido quando `gpg` não existia no contêiner. Removido de ambos os templates.

---

## 5. Checklist de Paridade com Kiro (Fase 7, CLI-first)

- [x] **M7.1 (P1) Spec Correctness / PBT** — propriedades extraídas de `requirements.md`; CLI gera testes PBT (fast-check/Hypothesis); execução e *shrunk counter-example* exibidos. ✅ Corrigido em 2026-12-04: descoberta importante ao investigar — a UI do card de Counter-example/Error (com botão "Save rule to steering") e o parser de `**Property N:**`/`**Validates:**` em `tasks.md` ([`taskParser.ts`](../extensions/tarot-core/src/specs/taskParser.ts)) **já existiam**, mas nunca disparavam porque nada pedia ao CLI pra marcar uma tarefa assim nem pra escrever/rodar um teste PBT de verdade. [`pbtService.ts`](../extensions/tarot-core/src/specs/pbtService.ts) (novo) detecta a stack (fast-check via `package.json`, Hypothesis via `pyproject.toml`/`setup.py`/`requirements.txt`/`Pipfile`) e envolve o prompt de execução de uma tarefa marcada com `**Property N:**` com instruções pra escrever e EXECUTAR o teste (100+ casos), reportando falha no formato exato `Counter-example:`/`Error:` que a UI já sabia renderizar. Os prompts que geram `tasks.md` ([`specService.ts`](../extensions/tarot-core/src/specs/specService.ts)) agora pedem essa marcação — de forma explicitamente opcional, por tarefa, nunca forçada. Tarefa sem a tag `**Property N:**`: prompt idêntico a antes, byte a byte (testado).
- [x] **M7.2 (P1) Markdown Review em Specs** — botão flutuante *Review*, comentários por trecho, envio em lote ao CLI. ✅ Corrigido em 2026-12-04 — CodeLenses *Review*/*Send*/*Clear* em qualquer Markdown de Spec ([`markdownReviewCodeLensProvider.ts`](../extensions/tarot-core/src/specs/markdownReviewCodeLensProvider.ts)); comentários por trecho persistidos por diretório de Spec em `.markdown-review-comments.json` (sobrevive a reload de janela, substituindo o array em memória compartilhado entre Specs que havia antes); envio em lote gera um prompt PT-BR estruturado; respeita Workspace Trust nas 3 ações. **Gap residual corrigido em 2026-12-04**: `ensureMarkdownReviewGitignore()` agora mantém `<specDir>/.gitignore` cobrindo o sidecar, igual o `TD-44` fez para `.tarot/sessions/`.
- [x] **M7.3 (P1) Aprovação pré-escrita real** — ponte bidirecional onde o CLI permite (ACP `request_permission`; `claude --permission-prompt-tool` via MCP local); demais CLIs mantêm gate pós-escrita rotulado *advisory*. ✅ Corrigido em 2026-12-04: [`permissionBridge.ts`](../extensions/tarot-core/src/agents/permissionBridge.ts) centraliza a decisão real (nunca `{headless:true}`) + o prompt interativo Allow/Always Allow/Deny/Always Deny (generalizado em [`permissionsService.ts`](../extensions/tarot-core/src/permissions/permissionsService.ts) de shell-only para qualquer capability), usado pela ponte ACP (`session/request_permission`, já assíncrona em `acpAdapter.ts`) e pela nova ponte do `claude` ([`claudePermissionPromptServer.ts`](../extensions/tarot-core/src/agents/claudePermissionPromptServer.ts): `--permission-mode default` + a flag real `--permission-prompt-tool <mcp__server__tool>` apontando pra um servidor MCP local descartável, testado de ponta a ponta — `initialize`→`tools/list`→`tools/call`, allow e deny — dirigindo o script real por stdio exatamente como o `claude` faria). `codex`/`agy` continuam sem ponte e mantêm o gate pós-escrita, agora rotulado "Advisory" na própria UI (`FileWriteApprovalGate.enforcementKind`). **Gap residual corrigido em 2026-12-04**: a primeira versão usava um `--settings '{"permissionPromptToolName": ...}'` chutado a partir da opção `canUseTool` do Agent SDK; pesquisa contra `code.claude.com/docs/en/cli-reference` confirmou que o mecanismo real da CLI é a flag `--permission-prompt-tool` (com exemplo oficial: `claude -p --mcp-config ./mcp.json --permission-prompt-tool mcp__permissions__approve "query"`), e `TAROT_REAL_CLI=1` confirmou que ela existe de fato no `claude --help` instalado nesta máquina. **Residual ainda em aberto**: o formato exato do argumento que a ferramenta MCP recebe (`{tool_name,input}`) só é documentado pro `canUseTool` (in-process), não pro caminho MCP especificamente, e não foi confirmado ao vivo contra uma execução real (isso gastaria crédito de API de verdade). Se a ponte falhar ao iniciar, o turno cai de volta no comportamento anterior (`acceptEdits`) em vez de falhar.
- [x] **M7.4 (P1) Powers/Skills expandidos** — ≥ 20 Powers curados offline, importação por Git, *Skill/Power doctor* (sem marketplace externo). ✅ Corrigido em 2026-12-09: `CURATED_POWERS_CATALOG` expandido para 20 Powers curados 100% offline em [`powersService.ts`](../extensions/tarot-core/src/powers/powersService.ts) (importação por Git já suportada em `installFromGitUrl` com `shell: false`); comando `tarot.powers.doctor` adicionado em [`powersDoctor.ts`](../extensions/tarot-core/src/powers/powersDoctor.ts) validando catálogo curado, manifestos `plugin.json`/`POWER.md`/`SKILL.md` e `mcp.json` respeitando Workspace Trust; coberto por [`powersDoctor.test.ts`](../extensions/tarot-core/src/test/powersDoctor.test.ts).
- [x] **M7.5 (P1) Comparador multi-CLI ("Run on all")** — mesmo prompt em 2–3 CLIs em worktrees isolados, diff lado a lado, aceitar um. ✅ Corrigido em 2026-12-09: [`multiRun.ts`](../extensions/tarot-core/src/agents/multiRun.ts) (`TarotMultiRunCoordinator`) dispara o mesmo prompt em paralelo para 2–3 CLIs cada um no seu worktree isolado via [`worktreeManager.ts`](../extensions/tarot-core/src/git/worktreeManager.ts) (agora com `getWorktreeChanges()` filtrando `.tarot-worktree.json` e corrigindo o bug de espaço inicial cortado em `parsePorcelainStatusLine`); [`multiRunPanel.ts`](../extensions/tarot-core/src/views/multiRunPanel.ts) exibe a comparação lado a lado com diffs clicáveis (`vscode.diff`), botão *Accept* aplicando apenas o vencedor sob a política herdada de `fs_write` (nunca contorna `deny` e respeita `ask`) e descartando automaticamente todos os worktrees temporários; exposto via `tarot.agents.runOnAll` e `/compare` (`/run-on-all`); coberto por [`multiRun.test.ts`](../extensions/tarot-core/src/test/multiRun.test.ts).
- [x] **M7.6 (P1) Modo headless/CI** — `tarot` CLI fino para rodar workflows/specs sem UI com as mesmas permissões (`ask` = `deny`). ✅ Corrigido em 2026-12-09: [`bin/tarot-cli.mts`](../extensions/tarot-core/bin/tarot-cli.mts) + [`src/cli/headlessRunner.ts`](../extensions/tarot-core/src/cli/headlessRunner.ts) (Node puro, zero import de `vscode` em runtime) executam `workflow list|validate|run`, `spec list|status|run` e `policy check` sobre o mesmo `TarotWorkflowEngine`, `TarotSpecService` e `policyEngine` (escopos externos `~/.tarot/settings/permissions.yaml` + `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`), forçando `{ headless: true }` (`ask` → `deny` sem exceção), exigindo `--trust` para artefatos `.tarot/` do workspace e documentando exit codes (`0` OK, `1` RUNTIME_ERROR, `2` USAGE_ERROR, `3` PERMISSION_DENIED, `4` PAUSED_NEEDS_INPUT, `5` UNTRUSTED_WORKSPACE); coberto por [`headlessCli.test.ts`](../extensions/tarot-core/src/test/headlessCli.test.ts) incluindo execução real em subprocesso.
- [x] **M7.7 (P1) Auditoria final de paridade** — varrer `KIRO_ARCHITECTURE_REFERENCE.md` §4 item a item; qualquer lacuna vira `M7.x` novo antes do Stable. ✅ Concluído em 2026-12-09: relatório completo versionado em [`KIRO_ARCHITECTURE_REFERENCE.md`](./KIRO_ARCHITECTURE_REFERENCE.md) §5; identificadas 3 lacunas reais de wiring em runtime (convertidas em `M7.8`, `M7.9` e `M7.10`), zero lacuna sem marco.
- [x] **M7.8 (P1) Wiring de hooks `SessionStart`/`SessionEnd`/`PermissionRequest` + `confirm`/`confirmCommand`** — disparar os 3 gatilhos de ciclo de vida/permissão em runtime e executar `hook.confirm` / `hook.confirmCommand` (respeitando headless `ask` = `deny` e Workspace Trust). ✅ Corrigido em 2026-12-09: `resolveHookConfirmConfig()` em [`hookEngine.ts`](../extensions/tarot-core/src/hooks/hookEngine.ts) executa `confirmCommand` (suportando `{"skip": true}` e `question`/`options` dinâmicos), `SessionStart`/`SessionEnd` disparados em [`agentPanelView.ts`](../extensions/tarot-core/src/views/agentPanelView.ts), e `PermissionRequest` integrado em [`permissionBridge.ts`](../extensions/tarot-core/src/agents/permissionBridge.ts) + [`extension.ts`](../extensions/tarot-core/src/extension.ts) (bloqueio imediato em exit 2 antes da avaliação/prompt); testado em [`hookEngine.test.ts`](../extensions/tarot-core/src/test/hookEngine.test.ts) e [`permissionBridge.test.ts`](../extensions/tarot-core/src/test/permissionBridge.test.ts).
- [ ] **M7.9 (P1) Wiring de `tarot.workflows.useWorkflows` (3 níveis)** — ler `tarot.workflows.enabled` + `tarot.workflows.useWorkflows` (`onlyWhenAsked` | `onlyForLargeTasks` | `asMuchAsPossible`) em `tarotConfig.ts` e injetar catálogo/orientação de recipes no `turnContextBuilder.ts`.
- [ ] **M7.10 (P1) Escopo `'agent'` de permissões de Custom Agents em runtime** — injetar `profile.permissions` no `TarotPermissionsService` sob o escopo `'agent'` (respeitando `deny > ask > allow` e Workspace Trust para agentes do workspace).

---

## 6. Severidade e Regra de Bloqueio

| Sev. | Definição | Bloqueia Stable? |
| :---: | :--- | :---: |
| **P0** | Perda de dados, bypass de segurança, travamento da janela/renderer | Sim |
| **P1** | Fluxo principal quebrado, leak de recurso, divergência de CLI | Sim |
| **P2** | Degradação com workaround | Não |
| **P3** | Cosmético | Não |

---

## 7. Roteiro de Smoke Manual (máquina limpa, Linux)

Executar **com** cada CLI real e **sem** nenhum CLI instalado.

- [ ] **Sem CLI**: abrir IDE → onboarding aparece, nenhum painel quebrado, *Re-detect* funciona.
- [ ] **Vibe**: enviar prompt → streaming → diff review → Accept/Reject → Checkpoint/Restore.
- [ ] **Plan**: modo somente leitura não altera arquivos.
- [ ] **Spec**: criar Feature + Bugfix, aprovar fases, *Run Task*, *Run all Tasks* (ondas).
- [ ] **Workflow**: executar recipe bundled com pause/resume e loop.
- [ ] **Focus Mode**: redimensionar painéis, trocar de sessão durante streaming.
- [ ] **Prompt Queue + Cancel**: enfileirar, cancelar, manter/limpar fila.
- [ ] **Duas janelas, mesmo workspace**: prompt na A reflete na B < 1 s, sem execução duplicada; fechar a A libera o lease.
- [ ] **Workspace não confiável**: nada de `.tarot/` é lido/executado.
- [ ] **Safe Mode**: ativar/desativar (com confirmação), indicador na Status Bar.
- [ ] **Acessibilidade**: `plainTextMode` + leitor de tela + navegação só por teclado.
- [ ] **Hooks/MCP/OAuth diferido**: hook bloqueante, MCP pendente não trava o chat.
- [ ] **Instalação**: `.deb` instala, abre e desinstala limpo; `SHA256SUMS` confere.

---

## 8. Ordem de Execução

`Docs → TD-42 → TD-43/44 → TD-41 → TD-45 → TD-46 → TD-48 → (TD-47 manual)` → **G1–G6** → tag Stable Linux.
Em paralelo após `TD-42`/`TD-41`: `M7.3 → M7.1 → M7.2 → M7.4 → M7.5 → M7.6 → M7.7 → M7.8 → M7.9 → M7.10`.

**Atualizado em 2026-12-09**: `M7.1`–`M7.7` concluídos; a auditoria `M7.7` registrou 3 lacunas residuais de wiring em runtime (`M7.8`, `M7.9`, `M7.10`). No Release Gate, falta apenas fechar `G2` (`codex`/ACP ao vivo), confirmar `smoke-test-linux-deb` em CI (`G3`/`G5`) e rodar os checks manuais (`TD-47` e §7).
