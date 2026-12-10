---
description: Fluxo para implementar uma nova funcionalidade isolada em extensions/tarot-core/ respeitando BYOA, CSP, Workspace Trust e marca neutra.
agent: agent
---

# Nova funcionalidade do Tarot IDE (isolada em `extensions/tarot-core/`)

Funcionalidade: `${input:feature:Descreva a funcionalidade (ex.: comando, view, adaptador, provedor #)}`

## 1. Contexto e enquadramento
1. Leia `AGENTS.md`, `docs/PROJECT_CONTEXT.md` (§3–§4) e `.github/instructions/tarot-ide.instructions.md`.
2. Verifique se a funcionalidade já está listada em `docs/STABILITY_CHECKLIST.md` §7 (Backlog Ativo). Se pertencer a um marco listado, **use o prompt `tarot-execute-milestone`**.

## 2. Regra Extension-First
- Implemente **somente** em `extensions/tarot-core/` (módulo novo em `src/<área>/` + registro em `extension.ts` e `package.json`).
- **Não** toque em `src/vs/`. Se for tecnicamente impossível via Extension API, pare, explique e proponha o menor diff possível; ele deve ser registrado em `docs/PROJECT_CONTEXT.md` (§5) e em `docs/UPSTREAM_SYNC.md`.

## 3. Requisitos de segurança (não negociáveis)
- **BYOA/CLIs**: `spawn(bin, args, { shell: false })` via `agents/processRunner.ts`; sem concatenar entrada do usuário em shell; cancelamento com `vscode.CancellationToken`; sem log/persistência de credenciais.
- **Workspace Trust & Safe Mode**: antes de ler/executar qualquer coisa de `.tarot/` (ou diretórios externos) cheque `vscode.workspace.isTrusted` e `isTarotSafeModeActive()`.
- **Permissões**: ações de escrita/shell passam obrigatoriamente por `permissionsService` (`deny > ask > allow > evaluate`, sempre *fail-closed*); agentes de repo nunca escalam `allow`.
- **Webviews**: CSP estrita com `nonce`; `textContent`/DOM seguro; **nunca `innerHTML`** com saída de LLM/CLI; recursos via `webview.asWebviewUri`.
- **Privacidade & Marca Neutra**: zero telemetria Microsoft, zero `defaultChatAgent`, Open VSX apenas, e zero nomes de IDEs de terceiros em UI/manifests/CSS.

## 4. Implementação
- Lógica pura separada (sem `vscode`) + camada fina de integração; dependências por construtor; `Disposable`.
- UI: tokens `--vscode-*`; comandos prefixados `tarot.`; settings em `tarot.*` com schema em `package.json`; strings localizáveis em `package.nls.json`.
- Artefatos de usuário ficam em `.tarot/` (agnósticos de fornecedor).
- Escreva testes unitários da lógica pura (`extensions/tarot-core/src/test/*.test.ts`, `node --test`).

## 5. Verificar
```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
node extensions/tarot-core/esbuild.mts
! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin
! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts
```
Teste manual com `./scripts/code.sh` quando houver UI (sandbox do Chrome no Ubuntu 24.04: ver `docs/PROJECT_CONTEXT.md` §7).

## 6. Documentar e entregar
- Atualize `docs/PROJECT_CONTEXT.md` (§4/§6, se aplicável) e `docs/STABILITY_CHECKLIST.md` (§7) — em PT-BR.
- Commit atômico em `tarot-main` (código/commit em Inglês). Sem push sem pedido.
- Responda com: arquivos criados/alterados, como usar a funcionalidade, verificações executadas e limitações (*advisory*, dependências de CLI).
