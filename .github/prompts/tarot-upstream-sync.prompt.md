---
description: Sincroniza o fork com uma tag do microsoft/vscode aplicando a Matriz de Conflitos de docs/MIGRATION_PLAN.md e validando a identidade Tarot.
agent: agent
---

# Sincronização com o Upstream (`microsoft/vscode`)

Tag alvo: `${input:tag:Tag do upstream, ex.: 1.149.0}`

Fonte autoritativa: seções **"Protocolo Contínuo de Sincronização com o Upstream"** e **"Matriz de Conflitos por Arquivo"** de `docs/MIGRATION_PLAN.md`. Se este prompt divergir do documento, **o documento vence**.

## 0. Pré-checagens
- `git branch --show-current` deve ser `tarot-main` e `git status` **limpo** (senão pare e avise).
- Remotes esperados: `origin` = `https://github.com/petrolal/tarot-ide.git`; `upstream` = `https://github.com/microsoft/vscode.git` (`git remote add upstream ...` se faltar).
- Leia `AGENTS.md`, `docs/PROJECT_CONTEXT.md` (Seções 3 e 5) e a matriz de conflitos.

## 1. Protocolo
```bash
git fetch upstream tag <TAG> --depth=100        # na primeira vez em clone shallow: --unshallow ou --depth
git checkout main && git merge --ff-only upstream/main   # main só espelha o upstream; NUNCA commitar nela
git checkout tarot-main && git checkout -b sync/vscode-<TAG>
git merge <TAG>
```
Resolva os conflitos conforme a matriz abaixo; depois:
```bash
pnpm install
pnpm run compile-tarot
pnpm run typecheck-client
node --test build/lib/test/nlsMessages.test.ts build/lib/test/nlsMetadata.test.ts build/next/test/resources.test.ts
pnpm exec gulp compile-extension:tarot-core
./scripts/code.sh        # validação visual quando o ambiente permitir
git checkout tarot-main && git merge --no-ff sync/vscode-<TAG>
```

## 2. Matriz de Conflitos (fonte única de verdade)
Aplique **exatamente** a tabela **"Matriz de Conflitos por Arquivo"** em `docs/MIGRATION_PLAN.md` (não duplicada aqui para evitar drift). Pontos-chave que nunca devem ser perdidos:
- `product.json`: preservar identidade Tarot, `extensionEnabledApiProposals` (`tarot.tarot-core`), Open VSX, `enableTelemetry: false`, ausência de `defaultChatAgent`/`GitHub.copilot-chat` e ausência de `webviewContentExternalBaseUrlTemplate`.
- `pnpm-lock.yaml`: **nunca resolver manualmente** (`git checkout --theirs pnpm-lock.yaml && pnpm install`).
- `build/gulpfile.vscode.ts`: manter `hasDefaultChatAgent` e inclusão de `LICENSE-VSCODE-MIT.txt` + `NOTICE.md`.
- `src/vs/`: manter `_rebrandMessage` (`nls.ts`), guards de `defaultChatAgent`, temas padrão Tarot (preservando HC), `auxiliaryBarPart.ts`, `webviewElement.ts` e contribuições isoladas `tarotSpecStepper/` + `tarotReview/`.

## 3. Invariantes pós-merge (verificar antes de integrar)
- `product.json`: Open VSX em `extensionsGallery`; sem `defaultChatAgent`, `aiConfig`, `tasConfig`, `enableTelemetry: true`; sem URLs do Visual Studio Marketplace (`rg "marketplace.visualstudio|defaultChatAgent|enableTelemetry" product.json`).
- `extensions/copilot/` **continua no Git** (nunca deletar).
- Arquivos de contexto do fork preservados: `AGENTS.md`, bloco *Fork Override* no topo de `.github/copilot-instructions.md`, `.github/instructions/tarot-ide.instructions.md`, `.github/prompts/tarot-*.prompt.md`. Se o upstream alterou `AGENTS.md`/`copilot-instructions.md`, **mescle mantendo o override Tarot no topo** e o conteúdo novo da Microsoft abaixo.
- Se surgirem **novos** pontos de `src/vs/` que referenciem `defaultChatAgent`/Copilot sem guard, aplique o menor guard possível e registre em `docs/PROJECT_CONTEXT.md` (Seção 5) e na matriz.

## 4. Fechamento
- Atualize `docs/MIGRATION_PLAN.md` (versão base do Code - OSS, novos conflitos/regras aprendidos) e `docs/PROJECT_CONTEXT.md` (versão `1.xxx.x` e commit upstream base) em PT-BR.
- `git merge --no-ff` em `tarot-main`; **sem push** sem pedido. Remova a branch `sync/vscode-<TAG>` somente se o usuário pedir.
- Responda com: tag aplicada, conflitos resolvidos (arquivo → regra usada), comandos de validação executados e pendências.
