---
description: Executa o próximo marco pendente do Backlog Ativo em docs/STABILITY_CHECKLIST.md §7 em extensions/tarot-core/, com testes, compilação e atualização de docs.
agent: agent
---

# Executar o próximo marco do Tarot IDE

Marco alvo: `${input:milestone:Deixe vazio para o próximo marco pendente em docs/STABILITY_CHECKLIST.md §7}`. Se vazio, consulte a tabela **"Backlog Ativo / Próximos Marcos"** em `docs/STABILITY_CHECKLIST.md` §7 e escolha o primeiro item pendente de maior prioridade (`P0` > `P1` > `P2` > `P3`).

## 1. Ler antes de codar (obrigatório)
1. `AGENTS.md` e `docs/PROJECT_CONTEXT.md` (invariantes §3, lições P0 §3.6, contratos §4, `src/vs/` §5, estrutura `tarot-core` §6).
2. `docs/STABILITY_CHECKLIST.md` (Release Gate, Matriz de CLIs §3 e Backlog Ativo §7).
3. `.github/instructions/tarot-ide.instructions.md` e o código existente que o marco estende (`extensions/tarot-core/src/**`).
Confirme `git branch --show-current` = `tarot-main` e `git status` limpo (ou entenda as mudanças pendentes).

## 2. Planejar
Liste (curto) os arquivos a criar/alterar, os contratos novos e como cada critério será verificado. Se algo exigir `src/vs/`, justifique por que a Extension API não basta (regra Extension-First) — senão implemente em `extensions/tarot-core/`.

## 3. Implementar (modular, em `extensions/tarot-core/`)
- Módulos pequenos e coesos; lógica pura **sem importar `vscode`** (testável); serviços com dependências no construtor; `Disposable` e `CancellationToken`.
- Segurança BYOA: `spawn(bin, args, { shell: false })`; checar `vscode.workspace.isTrusted` e `isTarotSafeModeActive()` antes de ler/executar `.tarot/`; Webviews com CSP + `nonce`, sem `innerHTML` com saída de LLM/CLI; nunca logar credenciais.
- Marca neutra em produção: nunca expor nomes de IDEs de terceiros em `package.json`, `package.nls.json`, `agentCatalog.ts` ou webviews.
- UI: tokens `--vscode-*` e paleta Tarot Arcana Dark; strings de UI localizáveis via `vscode.l10n.t()` + `package.nls.json`.

## 4. Testes (Fast Feedback Loop)
- Crie/atualize testes unitários para a lógica pura do marco em `extensions/tarot-core/src/test/*.test.ts` (`node --test`).
- Separe **testes de contrato/fronteira** (invariantes, parsers, grafos, políticas, validadores) de detalhes acoplados à implementação; cubra casos felizes, bordas e falhas.

## 5. Verificar
```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
node extensions/tarot-core/esbuild.mts
! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin
! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts
```
Valide JSON/manifestos alterados e faça uma **revisão adversarial** do diff contra as invariantes de `AGENTS.md` e `docs/PROJECT_CONTEXT.md` §3.6. Se tocou `src/vs/`: `node build/next/index.ts transpile` + `pnpm run typecheck-client` e registre o diff em `docs/PROJECT_CONTEXT.md` (§5) e `docs/UPSTREAM_SYNC.md`.

## 6. Fechar o marco
1. Atualize `docs/STABILITY_CHECKLIST.md` (§7 Backlog Ativo) e, se aplicável, `docs/PROJECT_CONTEXT.md` (§4–§7) e `AGENTS.md` — em PT-BR.
2. Commit atômico em `tarot-main` (código em Inglês, ex.: `feat(tarot-core): ...`); docs em PT-BR. **Não** faça push sem pedido.
3. Responda com: resumo do que foi feito, critérios atendidos, comandos rodados e pendências/riscos.
