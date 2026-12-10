# Tarot IDE — Protocolo de Sincronização com o Upstream (`microsoft/vscode`)

> **Fonte única de verdade** para sincronizar `tarot-main` com novas tags do `microsoft/vscode` (Code - OSS).
> - **Versão upstream base atual**: `Code - OSS 1.150.0`
> - **Branch de desenvolvimento**: `tarot-main` *(nunca commitar em `main`, que espelha `upstream/main`)*
> - **Mapa de alterações em `src/vs/`**: [`docs/PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md#5-mapa-de-alterações-no-repositório-diff-mínimo-auditável)

---

## 1. Protocolo Contínuo de Sincronização

```bash
# 1. Buscar histórico/tag alvo (na primeira vez em clone shallow, usar --unshallow ou --depth)
git fetch upstream tag 1.149.0 --depth=100

# 2. Atualizar main local sem alterações do Tarot
git checkout main && git merge --ff-only upstream/main

# 3. Criar branch dedicada de sincronização
git checkout tarot-main && git checkout -b sync/vscode-1.149.0
git merge 1.149.0

# 4. Resolver conflitos (ver Matriz abaixo), reinstalar e validar
pnpm install
pnpm run compile-tarot
pnpm run typecheck-client
node --test build/lib/test/nlsMessages.test.ts build/lib/test/nlsMetadata.test.ts build/next/test/resources.test.ts
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
./scripts/code.sh

# 5. Integrar em tarot-main
git checkout tarot-main && git merge --no-ff sync/vscode-1.149.0
```

---

## 2. Matriz de Conflitos por Arquivo

| Arquivo | Risco | Regra de Resolução |
| --- | --- | --- |
| `product.json` | Médio-Alto | Preservar identidade Tarot, UUIDs/AppIds exclusivos do Tarot, `extensionEnabledApiProposals` (`tarot.tarot-core`: `terminalQuickFixProvider`), Open VSX, `enableTelemetry: false`, ausência de `defaultChatAgent`/`GitHub.copilot-chat`/`webviewContentExternalBaseUrlTemplate`, built-in `bierner.markdown-mermaid` (Open VSX) e recomendações Open VSX (`extensionRecommendations`, `configBasedExtensionTips`, `exeBasedExtensionTips`); aceitar atualizações upstream de `builtInExtensions` (`js-debug`). |
| `pnpm-lock.yaml` | Alto | Nunca resolver manualmente: `git checkout --theirs pnpm-lock.yaml && pnpm install`. |
| `pnpm-workspace.yaml` & `build/npm/dirs.ts` | Baixo | Manter `extensions/tarot-core` em ordem alfabética. |
| `build/gulpfile.extensions.ts` | Baixo | Manter `'extensions/tarot-core/tsconfig.json'` em `compilations`. |
| `build/gulpfile.vscode.ts`, `build/gulpfile.vscode.linux.ts` & `build/linux/dependencies-generator.ts` | Baixo | Manter guarda `hasDefaultChatAgent = Boolean((product as { defaultChatAgent?: unknown }).defaultChatAgent)` (excluindo `extensions/copilot/**`, SDK/shim e symlink no empacotamento), inclusão de `LICENSE-VSCODE-MIT.txt` + `NOTICE.md` no bundle de licenças, `fs.existsSync(tunnelBinPath)` para `tarot-tunnel` opcional e `FAIL_BUILD_FOR_NEW_DEPENDENCIES` opt-in via env. |
| `package.json` & `scripts/code.{sh,bat}` | Muito baixo | Manter `"license": "GPL-3.0"`, scripts `*-tarot*` e `--disable-extension=GitHub.copilot-chat`. |
| `src/vs/nls.ts` | Muito baixo | Manter `_rebrandMessage` em `_format` antes da interpolação de `args`. |
| `src/vs/workbench/services/themes/common/{workbenchThemeService,themeExtensionPoints}.ts` | Muito baixo | Manter `Tarot Arcana Dark`/`Tarot Arcana Light` (Dark/Light, preservando `Default High Contrast` / `Default High Contrast Light` para acessibilidade HC), `FILE_ICON_THEME = 'tarot-arcana-icons'` e o filtro de `vscode.theme-*`/`vscode-theme-seti` (preservando `extensions/theme-*` no Git). |
| `src/vs/workbench/contrib/chat/browser/{chat.shared.contribution,agentSessionsConfiguration}.ts`, `src/vs/workbench/services/chat/common/chatEntitlementService.ts` & `src/vs/platform/workspaces/electron-main/workspacesHistoryMainService.ts` | Muito baixo | Manter defaults `chat.disableAIFeatures: true`, `copilotCliCommand`/`titleBar.signIn`/`welcomePage.signIn`/`titleBar.openInAgentsWindow`/`agentsWindowBanner: false`, `welcomePage.agentsWindowGraphic: 'none'`, `ChatEntitlementContextKeys.Setup.hidden = true` e guard `product.defaultChatAgent` no JumpList (mantendo `src/vs/sessions/` intacta no Git). |
| `onboardingVariationA.ts`, `defaultAccount.ts`, `extensionGalleryService.ts`, `extensionsWorkbenchService.ts`, `abstractExtensionManagementService.ts` | Muito baixo | Manter guards contra `defaultChatAgent === undefined`. |
| `vs_code_editor_walkthrough.ts`, SVGs internos (`code-icon.svg`, `vscode-icon.svg`, `letterpress-*.svg`) e `resources/**` | Muito baixo | Manter versão Tarot (`git checkout --ours`). |
| `src/vs/workbench/workbench.common.main.ts` & `src/vs/workbench/contrib/{tarotSpecStepper,tarotReview}/**` | Muito baixo | Manter as 2 linhas de import (`tarotSpecStepper.contribution.js` e `tarotReview.contribution.js`); pastas `tarotSpecStepper/` e `tarotReview/` são exclusivas do Tarot IDE. |
| `src/vs/workbench/browser/parts/auxiliarybar/auxiliaryBarPart.ts` | Muito baixo | Manter `override get snap(): boolean { return true; }` (drag-to-close da Secondary Side Bar, espelhando `sidebarPart.ts`); se o upstream reescrever `AuxiliaryBarPart`, reaplicar o mesmo getter. |
| `src/vs/workbench/contrib/webview/browser/webviewElement.ts` | Muito baixo | Manter guard `_tarotDirectDropViewTypes` em `_startBlockingIframeDragEvents()` para permitir drag-and-drop direto de arquivos/imagens no chat do Tarot sem exigir `Shift`. |
| `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md` & `LICENSE.txt` | Médio | Arquivos reescritos para o Tarot IDE (existem no upstream); resolver com `git checkout --ours`. |
| `.github/copilot-instructions.md` | Baixo | Manter cabeçalho de precedência do Tarot (8 linhas no topo) e aceitar atualizações do corpo upstream. |
| `.github/instructions/tarot-ide.instructions.md`, `.github/prompts/tarot-*.prompt.md`, `.github/workflows/tarot-*.yml`, `extensions/tarot-core/**`, `resources/tarot/**`, `docs/**`, `LICENSE`, `LICENSE-VSCODE-MIT.txt`, `NOTICE.md` | **Nulo** | Arquivos exclusivos do Tarot IDE. |

---

## 3. Invariantes Pós-Merge (Verificar Antes de Integrar)

- [ ] `product.json`: Open VSX em `extensionsGallery`; **zero** ocorrências de `marketplace.visualstudio`, `defaultChatAgent`, `aiConfig`, `tasConfig` ou `"enableTelemetry": true`.
- [ ] `extensions/copilot/`, `extensions/theme-*` e `src/vs/sessions/` continuam no Git (nunca deletar).
- [ ] `resources/linux/debian/{postinst,postrm}.template` não registram repositório apt nem chave GPG da Microsoft.
- [ ] Novos pontos de `src/vs/` que precisarem de guard recebem o menor diff possível e são registrados aqui + em [`docs/PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md) §5 no mesmo commit.
