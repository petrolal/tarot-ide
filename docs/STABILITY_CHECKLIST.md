# Tarot IDE — Estabilidade, Release Gate ("Stable") & Backlog Ativo

> **Status atual**: `0.x-beta` — **Fases 1–7 (`M6.1–M6.34`, `M7.1–M7.10`)**, **Interoperabilidade Externa (`KI-01–KI-23`)** e **Gates `G1–G6`** 100% concluídos em 2026-12-11 (`515/515` testes unitários/contrato + `28/28` testes ao vivo `TAROT_REAL_CLI=1` + CI `tarot-release.yml` verde).
> **Filosofia**: o Tarot IDE é **CLI-first (BYOA)** — orquestra `claude`, `codex`, `agy` e agentes ACP já instalados. Fora de escopo: modelos gerenciados em nuvem, telemetria, billing.
> **Histórico completo** (Fases 1–7 & Interop): [`docs/archive/`](./archive/).
> Legenda: `📋 Pendente` · `🚧 Em andamento` · `✅ Concluído`.

---

## 1. Plataformas e Definição de "Stable"

| Plataforma | Alvo | Observação |
| :--- | :---: | :--- |
| Linux x64 (`.deb`/`.rpm`) | **Stable** | Único alvo com Release Gate completo |
| Windows x64 (zip) | **Preview** | Sem assinatura; smoke-tested em CI (`smoke-test-win32-x64`) |
| macOS arm64 | **Não suportado em CI** | Runner `macos-14` indisponível nesta conta GitHub Actions |

**Regra de release**: só se tageia `vX.Y.0` (Stable) com **G1–G6 ✅** e **nenhum bug P0/P1 aberto**. Antes disso, tags são `vX.Y.0-beta.N`.

---

## 2. Release Gate (Obrigatório para `v1.0.0`)

| Gate | Critério | Evidência | Status |
| :---: | :--- | :--- | :---: |
| **G1** | Smoke E2E real (Code OSS + `tarot-core`, CLI fake) passando em CI | `extensions/tarot-core/e2e/` (`tarot-e2e.yml`, 7/7 em CI real) | ✅ |
| **G2** | Todos os adapters + ACP validados ao vivo contra versões reais dos CLIs (§3) | `TAROT_REAL_CLI=1` (`28/28` em `*Adapter.test.js`) | ✅ |
| **G3** | Zero bug P0/P1 aberto | `TD-01–TD-46`, `TD-48` concluídos; `smoke-test-linux-deb` confirmado em CI | ✅ |
| **G4** | Sync multi-janela sem regressão de CPU/IO (500 sessões, tick ocioso `0 fs.readFile`) | `sessionSyncPerf.test.ts` + `sessionStoreSync.test.ts` | ✅ |
| **G5** | `.deb` instalado e testado em contêiner limpo (com e sem CLIs) | `smoke-test-linux-deb` (`debian:stable-slim` + `ubuntu:24.04`) passou em CI (`tarot-release.yml`) | ✅ |
| **G6** | Docs sincronizadas (`AGENTS.md`, `PROJECT_CONTEXT.md`, `UPSTREAM_SYNC.md`, `STABILITY_CHECKLIST.md`) | Consolidado em 3 docs vivos | ✅ |

---

## 3. Matriz de CLIs Suportados (Referenciada em `detectBinary.ts`)

| CLI | Versão mínima testada | Versão validada | Flags / Handshake confirmados ao vivo (`TAROT_REAL_CLI=1`) | Status |
| :--- | :---: | :---: | :--- | :---: |
| `claude` | `2.1.329` | `2.1.332` | `--permission-mode acceptEdits/plan/auto`, `--permission-prompts none`, `--effort`, `--output-format stream-json`, `--disallowedTools`, `--permission-prompt-tool` | ✅ |
| `codex` | `0.174.0` | `0.174.0` | `exec --json --skip-git-repo-check`, `--sandbox workspace-write`, `--approve-for-me`, `--config model_reasoning_effort=`, `--model` | ✅ |
| `agy` | `1.5.13` | `1.5.27` | `--mode plan→accept-edits`, `--settings`, `--dangerously-skip-permissions`, `--print=`, `models`, `--effort`, `--output-format stream-json` | ✅ |
| ACP (`opencode` e servidores ACP compatíveis) | `1.19.6` | `1.19.6` (`opencode acp`) | JSON-RPC `initialize` (`protocolVersion: 1`, `agentCapabilities.loadSession`, `promptCapabilities.image`) + contract tests `session/load`, `session/new`, `session/prompt`, `session/request_permission`, `mcpServers`, extensões de telemetria/comandos | ✅ |

> `KNOWN_MINIMUM_VERSIONS` em [`detectBinary.ts`](../extensions/tarot-core/src/agents/adapters/detectBinary.ts) compara a versão instalada com a coluna *Versão mínima testada* e emite aviso (`AgentStatus.versionWarning`) se estiver defasada.

---

## 4. Pendências Abertas para Stable (`v1.0.0`)

*(Itens já fechados — `TD-01–TD-46`, `TD-48`, `M6.1–M6.34`, `M7.1–M7.10`, `KI-01–KI-23` — estão preservados em [`docs/archive/`](./archive/).)*

- [x] **CI `smoke-test-linux-deb` (`G3`/`G5`, P1)**: `.github/workflows/tarot-release.yml` confirmado em GitHub Actions (`debian:stable-slim` + `ubuntu:24.04`: instala → lança → desinstala → reinstala do `.deb`).
- [ ] **TD-47 (P2, manual)**: validação real com leitor de tela (Orca no Linux) do `tarot.accessibility.plainTextMode` e navegação só por teclado.

---

## 5. Severidade e Regra de Bloqueio

| Sev. | Definição | Bloqueia Stable? |
| :---: | :--- | :---: |
| **P0** | Perda de dados, bypass de segurança, travamento da janela/renderer | Sim |
| **P1** | Fluxo principal quebrado, leak de recurso, divergência de CLI | Sim |
| **P2** | Degradação com workaround | Não |
| **P3** | Cosmético | Não |

---

## 6. Roteiro de Smoke Manual (Máquina Limpa, Linux)

Executar **com** cada CLI real e **sem** nenhum CLI instalado antes da tag `v1.0.0`:

- [ ] **Sem CLI**: abrir IDE → onboarding aparece, nenhum painel quebrado, *Re-detect* e `tarot.doctor` funcionam.
- [ ] **Vibe**: enviar prompt → streaming → Inline Diff Review → Accept/Reject → Checkpoint/Restore.
- [ ] **Plan**: modo somente leitura não altera arquivos.
- [ ] **Spec**: criar Feature + Bugfix, aprovar fases, *Run Task*, *Run all Tasks* (ondas), PBT e Markdown Review.
- [ ] **Workflow & Headless CLI**: executar recipe bundled com pause/resume e loop; testar `bin/tarot-cli.mts`.
- [ ] **Focus Mode**: redimensionar painéis, trocar de sessão durante streaming.
- [ ] **Prompt Queue + Cancel**: enfileirar, cancelar, manter/limpar fila.
- [ ] **Duas janelas, mesmo workspace**: prompt na A reflete na B `< 1 s`, sem execução duplicada; fechar a A libera o lease.
- [ ] **Workspace não confiável**: nada de `.tarot/` nem diretórios externos é lido/executado.
- [ ] **Safe Mode**: ativar/desativar (com confirmação modal), indicador na Status Bar.
- [ ] **Acessibilidade (`TD-47`)**: `plainTextMode` + leitor de tela + navegação só por teclado.
- [ ] **Hooks / MCP / OAuth diferido / Sandbox / `/memory`**: hook bloqueante, MCP pendente não trava o chat, `/memory` persiste entre sessões.
- [ ] **Instalação**: `.deb` instala, abre e desinstala limpo; `SHA256SUMS` confere.

---

## 7. Backlog Ativo / Próximos Marcos (Pós-v1.0)

*Fonte única para planejar novas evoluções futuras. Use `.github/prompts/tarot-execute-milestone.prompt.md` ao adicionar novos marcos aqui.*

| ID | Título | Prioridade | Escopo / Referência | Status |
| :--- | :--- | :---: | :--- | :--- |
| **POST-01** | Sincronização periódica com novas tags do `microsoft/vscode` | P2 | Sincronizado para `Code - OSS 1.150.0` seguindo [`docs/UPSTREAM_SYNC.md`](./UPSTREAM_SYNC.md) | ✅ Concluído |
| **POST-02** | Promoção Windows x64 (*Preview* → *Stable*) | P3 | Job `smoke-test-win32-x64` verde em CI e assinatura opt-in (`WINDOWS_PFX_BASE64`, `WINDOWS_PFX_PASSWORD`) pronta em `.github/workflows/tarot-release.yml`; falta configurar secrets de certificado; macOS removido por falta de suporte ao runner `macos-14` nesta conta | 🚧 Em andamento |
| **POST-03** | Pacotes de tradução (`l10n/bundle.l10n.pt-br.json`) para UI Chrome | P3 | Extração a partir de `vscode.l10n.t()` + `package.nls.json` (`1.167` chaves + `222` chaves NLS) | ✅ Concluído |
