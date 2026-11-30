---
description: Executa o próximo marco P0 pendente do docs/EVOLUTION_PLAN_V2.md (hoje M6.17) em extensions/tarot-core/, com testes, compilação e atualização de status.
agent: agent
---

# Executar o próximo marco do Tarot IDE

Marco alvo: `${input:milestone:Deixe vazio para o próximo pendente (hoje: M6.17)}`. Se vazio, escolha o **primeiro marco P0 não concluído** da Fase 6 em `docs/EVOLUTION_PLAN_V2.md` (fila P0 atual: M6.17 → M6.18 → M6.19 → M6.20 → M6.30).

## 1. Ler antes de codar (obrigatório)
1. `AGENTS.md` e `docs/PROJECT_CONTEXT.md` (invariantes, Seção 3, Seção 5, Seção 6).
2. A seção completa do marco em `docs/EVOLUTION_PLAN_V2.md` (**Objetivo, Arquivos-Alvo, Contratos/Especificação, DoD**) e a tabela de Débito Técnico (`TD-01`–`TD-23`, todos corrigidos).
3. `docs/KIRO_ARCHITECTURE_REFERENCE.md` (Seção 3 e Seção 4 correspondente ao tema do marco).
4. `.github/instructions/tarot-ide.instructions.md` e o código existente que o marco estende (`extensions/tarot-core/src/**`).
Confirme `git branch --show-current` = `tarot-main` e `git status` limpo (ou entenda as mudanças pendentes). Se o marco depender de outro não concluído, **pare e avise**.

## 2. Planejar
Liste (curto) os arquivos a criar/alterar, os contratos novos e como cada item do DoD será verificado. Se algo exigir `src/vs/`, justifique por que a Extension API não basta (regra Extension-First) — senão implemente em `extensions/tarot-core/`.

## 3. Implementar (modular, em `extensions/tarot-core/`)
- Módulos pequenos e coesos; lógica pura **sem importar `vscode`** (testável); serviços com dependências no construtor; `Disposable` e `CancellationToken`.
- Segurança BYOA: `spawn(bin, args, { shell: false })`; checar `vscode.workspace.isTrusted` antes de ler/executar `.tarot/`; Webviews com CSP + `nonce`, sem `innerHTML` com saída de LLM/CLI; nunca logar credenciais.
- UI: tokens `--vscode-*` e paleta Tarot Arcana Dark; strings de UI localizáveis quando aplicável.
- Registrar comandos/views/settings em `extensions/tarot-core/package.json` (e `package.nls.json`).
- Respeitar as divergências Kiro × Tarot (permissões *enforced* vs *advisory*, `send_message`/resume por adaptador, etc.).

## 4. Testes (Fast Feedback Loop)
- Crie/atualize testes unitários para a lógica pura do marco em `extensions/tarot-core/src/test/` (convenção: `*.test.ts`, executados com `node --test`; sem dependência de `vscode`). No M3.6.6 estabeleça a convenção e o comando de execução e documente-os em `docs/PROJECT_CONTEXT.md` (Seção 7).
- Separe **testes de contrato/fronteira** (invariantes, parsers, grafos, políticas, validadores — preserváveis em reescritas) de detalhes acoplados à implementação; cubra casos felizes, bordas e falhas.

## 5. Verificar
```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
rg "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media
```
Valide JSON/manifestos alterados e faça uma **revisão adversarial** do diff contra o DoD do marco e as invariantes de `AGENTS.md` (idealmente com foco em segurança, regressão e aderência à Spec). Se tocou `src/vs/`: `node build/next/index.ts transpile` + `pnpm run typecheck-client` e registre o diff em `docs/PROJECT_CONTEXT.md` (Seção 5) e na matriz de `docs/MIGRATION_PLAN.md`. Valide visualmente com `./scripts/code.sh` quando houver mudança de UI e o ambiente permitir.

## 6. Fechar o marco
1. Em `docs/EVOLUTION_PLAN_V2.md`: marque cada item do DoD (`- [x]`) e atualize o status na tabela de marcos para `✅ Concluído`.
2. Atualize `AGENTS.md` (status e "próximo P0") e, se aplicável, `docs/PROJECT_CONTEXT.md` (Seções 5–7, UCs).
3. Commit atômico em `tarot-main` (código em Inglês, ex.: `feat(tarot-core): implement M6.17 ...`); docs em PT-BR. **Não** faça push sem pedido.
4. Responda com: resumo do que foi feito, itens do DoD atendidos, comandos rodados e pendências/riscos.
