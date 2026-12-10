# Tarot IDE — AGENTS.md

Ponto de entrada para qualquer agente de IA (`agy`, `claude`, `codex`, Copilot, etc.) que atue neste repositório.
O **Tarot IDE** é um fork do `microsoft/vscode` (Code - OSS `1.148.0`, branch de trabalho `tarot-main`): uma IDE 100% agêntica com **BYOA** (*Bring Your Own Agents*: orquestra os CLIs locais `claude`, `codex`, `agy` e servidores ACP já instalados na máquina).

## 1. Precedência

1. `AGENTS.md` (este arquivo) e `docs/PROJECT_CONTEXT.md` **vencem** as instruções padrão da Microsoft quando houver conflito.
2. Em tudo que **não** conflita (camadas `common/` · `browser/` · `node/`, injeção de dependência, estilo, testes, cancelamento) valem as instruções originais em `.github/copilot-instructions.md` e `.github/instructions/*.instructions.md`. **Não apague nem reescreva** esses arquivos do upstream.
3. Contexto específico das pastas do Tarot: `.github/instructions/tarot-ide.instructions.md` (carrega via `applyTo`).
4. Cancelamento: prefira `CancellationToken`/`CancellationTokenSource` internamente e adapte `AbortSignal` só em fronteiras nativas ou de terceiros ([guia](.github/copilot-instructions.md#cancellation)).

## 2. Invariantes Críticas (Non-Negotiables)

**a) Extension-First (90%+)**
- Toda nova feature vive em `extensions/tarot-core/` (ou extensões irmãs `extensions/tarot-*`).
- Só toque em `src/vs/` se for **tecnicamente impossível** via Extension API, com o **menor diff possível**, e registre-o no mesmo ciclo em `docs/PROJECT_CONTEXT.md` (Seção 5) e em `docs/UPSTREAM_SYNC.md` (Matriz de Conflitos).
- Não faça find-and-replace global de "VS Code" em `src/vs/` nem em `extensions/*/package.nls.json`; o rebranding de textos é centralizado em `src/vs/nls.ts` (`_rebrandMessage`).

**b) Package manager: somente `pnpm`**
- `pnpm install`, `pnpm run compile-tarot`, `pnpm run watch-tarot` / `watch-tarot-fast` / `watch-tarot-core`, `pnpm exec gulp compile-extension:tarot-core`.
- **Nunca** use `npm` (o `build/npm/preinstall.ts` bloqueia).

**c) Privacidade, Marketplace & Marca Neutra**
- **Nunca** restaure `defaultChatAgent`, `enableTelemetry: true`, `aiConfig`, `tasConfig` ou endpoints Microsoft no `product.json`.
- O marketplace é exclusivamente o **Open VSX** (`extensionsGallery`); nunca use URLs do Visual Studio Marketplace.
- **Nunca delete `extensions/copilot/`** (quebra `pnpm-lock.yaml` e os merges com o upstream); o Copilot é desativado via `product.json` + `--disable-extension=GitHub.copilot-chat`.
- **Produção 100% agnóstica de marca**: nenhum nome de IDE proprietária de terceiros ("Kiro") deve aparecer em `package.json`, `package.nls.json`, `agentCatalog.ts`, toasts, CSS de webviews ou arquivos gerados em `.tarot/` (interoperabilidade externa opera sob `tarot.interop.externalTools.enabled` como fallback silencioso somente-leitura).

**d) Segurança BYOA & Webviews**
- Execute CLIs sempre com `spawn(bin, args, { shell: false })`; nunca concatene prompts do usuário em strings de shell.
- Respeite o **Workspace Trust** (`vscode.workspace.isTrusted`) e **Safe Mode** (`isTarotSafeModeActive()`) **antes** de carregar ou executar qualquer coisa de `.tarot/` ou diretórios externos.
- Agentes versionados em repositório (`.tarot/agents/` e externos) nunca podem conceder regras `allow` (apenas `deny`/`ask`).
- Webviews: CSP estrita com `nonce`; **nunca** `innerHTML` com saída de LLMs/CLIs (use `textContent`/DOM seguro).
- Nunca logue nem persista tokens ou credenciais em `.tarot/` ou OutputChannels (`tarot.mcp.approvedEnvVars` começa vazio `[]`).

**e) Idioma**
- Documentação (`docs/`, specs, mensagens de commit de contexto/docs): **PT-BR** *(exceção: `README.md` em Inglês como vitrine pública do repositório GitHub)*.
- Código, identificadores, comentários técnicos e mensagens de commit de código: **Inglês**.
- **UI vs. prompts**: todo texto de *chrome* da UI (comandos, mensagens, placeholders, tooltips, TreeViews, painel agêntico) é **Inglês externalizado com `vscode.l10n.t()`** (+ `package.nls.json` para o manifesto); **prompts enviados aos agentes** e **templates de documentos gerados** (`.tarot/specs/**`, `.tarot/steering/**`, hooks) permanecem **PT-BR**. Em webviews, use o catálogo injetado (`window.__tarotL10n` + helper `t(key, ...)`) — detalhes em `docs/PROJECT_CONTEXT.md` §3.5.

**f) Git**
- Trabalhe em `tarot-main` (ou feature branches criadas a partir dela). **Nunca** commite em `main` (espelho do `upstream/main`).
- Commits atômicos e verificados; mantenha os 3 docs vivos em `docs/` sincronizados na mesma entrega.

## 3. Ponte para os Docs Vivos (leia antes de planejar ou alterar arquivos)

| Documento | Quando ler |
| --- | --- |
| `docs/PROJECT_CONTEXT.md` | **Sempre primeiro**: visão do produto, stack, guardrails e lições P0 (§3), contratos de artefatos `.tarot/` (§4), mapa de alterações em `src/vs/` (§5), estrutura de `tarot-core` (§6), comandos e troubleshooting (§7). |
| `docs/STABILITY_CHECKLIST.md` | **Release Gate "Stable" (`G1–G6`)**, matriz de CLIs reais (§3 — referenciada em `detectBinary.ts`), pendências para `v1.0.0`, roteiro de smoke manual (§6) e **Backlog Ativo Pós-v1.0 (§7)**. |
| `docs/UPSTREAM_SYNC.md` | Ao tocar `src/vs/` ou sincronizar com tags do `microsoft/vscode`: protocolo passo a passo, **Matriz de Conflitos por Arquivo** e invariantes pós-merge. |

> **Histórico concluído** (`docs/archive/`): Fases 1–7 (`M3.1–M3.10`, `M6.1–M6.34`, `M7.1–M7.10`, `TD-01–TD-48`) e interoperabilidade externa (`KI-01–KI-23`) estão arquivados em `docs/archive/` — não leia no trabalho rotineiro.
> **Status atual (`0.x-beta`)**: todo escopo de código concluído (`512/512` testes unitários + `28/28` testes ao vivo `TAROT_REAL_CLI=1`; Gates `G1`/`G2`/`G4`/`G6` ✅). Próximo passo para tag Stable Linux (`v1.0.0`): confirmar CI `smoke-test-linux-deb` (`G3`/`G5`) e smoke manual (`TD-47` + §6 de `docs/STABILITY_CHECKLIST.md`).

## 4. Mapa Rápido do Repositório

- `extensions/tarot-core/` — extensão built-in do Tarot (agents, cli, specs, steering, hooks, interop, memory, permissions + sandbox, workflows, context + ignore, checkpoints, review, git, views, `media/webview`, temas e ícones).
- `.tarot/` (no workspace do usuário) — `specs/`, `steering/`, `hooks/`, `workflows/`, `memory/`, `sessions/`, `checkpoints/`, `settings/mcp.json` + `AGENTS.md` e `.tarotignore` na raiz *(permissões ficam **fora** do repo: `~/.tarot/settings/permissions.yaml` e `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`)*.
- `src/vs/**` — núcleo do VS Code, **sob restrição estrita** (ver 2a).
- `product.json`, `resources/**`, `docs/**` — identidade, assets e documentação do Tarot.

## 5. Fluxos Padronizados (prompts reutilizáveis em `.github/prompts/`)

- `tarot-execute-milestone.prompt.md` — executa o próximo marco do Backlog Ativo em `docs/STABILITY_CHECKLIST.md` §7.
- `tarot-new-feature.prompt.md` — nova funcionalidade isolada em `extensions/tarot-core/`.
- `tarot-upstream-sync.prompt.md` — sincronização com tags do `microsoft/vscode` seguindo `docs/UPSTREAM_SYNC.md`.

## 6. Checklist Mínimo Antes de Concluir Qualquer Tarefa

1. `pnpm exec gulp compile-extension:tarot-core` sem erros + `node --test "extensions/tarot-core/out/test/**/*.test.js"` + `node extensions/tarot-core/esbuild.mts`; se tocou `src/vs/`: também `node build/next/index.ts transpile` e `pnpm run typecheck-client`.
2. JSON/manifestos alterados (`package.json`, `product.json`, `*.nls.json`, temas) são válidos.
3. Nenhuma violação das invariantes da Seção 2:
   - `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin`
   - `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts`
4. Docs vivos atualizados no mesmo ciclo (`docs/PROJECT_CONTEXT.md`, `docs/STABILITY_CHECKLIST.md`, e `docs/UPSTREAM_SYNC.md` se tocou `src/vs/`).
5. Nenhuma regressão nas lições de segurança P0 (`docs/PROJECT_CONTEXT.md` §3.6).
