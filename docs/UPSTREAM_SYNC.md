# Tarot IDE — Sincronização com o Upstream (`microsoft/vscode`)

> **Base atual**: `Code - OSS 1.150.0` · **Branch de trabalho**: `tarot-main` *(nunca commitar em `main`, que espelha `upstream/main`)*.
> Mapa completo de alterações: [`docs/PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md#4-diff-mínimo-em-srcvs--estrutura-de-extensionstarot-core).

## 1. Protocolo de Sincronização

```bash
git fetch upstream tag <TAG> --depth=100
git checkout main && git merge --ff-only upstream/main
git checkout tarot-main && git checkout -b sync/vscode-<TAG> && git merge <TAG>

pnpm install && pnpm run compile-tarot && pnpm run typecheck-client
node --test build/lib/test/nlsMessages.test.ts build/lib/test/nlsMetadata.test.ts build/next/test/resources.test.ts
pnpm exec gulp compile-extension:tarot-core && node --test "extensions/tarot-core/out/test/**/*.test.js"
./scripts/code.sh

git checkout tarot-main && git merge --no-ff sync/vscode-<TAG>
```

## 2. Matriz de Conflitos por Arquivo

| Arquivo | Risco | Regra de Resolução |
| --- | --- | --- |
| `product.json` | Médio-Alto | Preservar identidade Tarot, UUIDs/AppIds, `extensionEnabledApiProposals` (`tarot.tarot-core`: `terminalQuickFixProvider`), Open VSX, `enableTelemetry: false`, sem `defaultChatAgent`/`GitHub.copilot-chat`/`webviewContentExternalBaseUrlTemplate`, built-in `bierner.markdown-mermaid` e recomendações Open VSX; aceitar atualizações de `builtInExtensions` (`js-debug`). |
| `pnpm-lock.yaml` | Alto | Nunca resolver manualmente: `git checkout --theirs pnpm-lock.yaml && pnpm install`. |
| `pnpm-workspace.yaml`, `build/npm/dirs.ts`, `build/gulpfile.extensions.ts` | Baixo | Manter `extensions/tarot-core` em ordem alfabética e em `compilations`. |
| `build/gulpfile.vscode{,.linux}.ts`, `build/linux/dependencies-generator.ts` | Baixo | Manter guarda `hasDefaultChatAgent`, inclusão de `LICENSE-VSCODE-MIT.txt` + `NOTICE.md`, `fs.existsSync(tunnelBinPath)`, `FAIL_BUILD_FOR_NEW_DEPENDENCIES` e o carimbo de `json.tarotVersion` a partir de `GITHUB_REF_NAME` (tag `v*`) no mixin de `product.json`. |
| `package.json`, `scripts/code.{sh,bat}` | Muito baixo | Manter `"license": "GPL-3.0"`, scripts `*-tarot*` e `--disable-extension=GitHub.copilot-chat`. |
| `src/vs/nls.ts` | Muito baixo | Manter `_rebrandMessage` em `_format` antes da interpolação de `args`. |
| `src/vs/base/common/product.ts`, `src/vs/platform/dialogs/electron-browser/dialog.ts` | Muito baixo | Manter campo opcional `tarotVersion` e o diálogo "Help: About" rotulado para Tarot IDE (`Tarot IDE: <tag>` / `VS Code base: <versão herdada>`, sem linha `ElectronBuildId`). |
| `workbenchThemeService.ts`, `themeExtensionPoints.ts` | Muito baixo | Manter `Tarot Arcana Dark/Light` (preservando HC), `tarot-arcana-icons` e filtro de `vscode.theme-*`/`vscode-theme-seti`. |
| `chat.shared.contribution.ts`, `agentSessionsConfiguration.ts`, `chatEntitlementService.ts`, `workspacesHistoryMainService.ts` | Muito baixo | Manter `chat.disableAIFeatures: true`, ocultação de sign-in/Copilot/Agents Window e guard `product.defaultChatAgent` (mantendo `src/vs/sessions/` no Git). |
| `onboardingVariationA.ts`, `defaultAccount.ts`, `extensionGalleryService.ts`, `extensionsWorkbenchService.ts`, `abstractExtensionManagementService.ts` | Muito baixo | Manter guards contra `defaultChatAgent === undefined`. |
| `vs_code_editor_walkthrough.ts`, SVGs internos, `resources/**` | Muito baixo | Manter versão Tarot (`git checkout --ours`). |
| `workbench.common.main.ts`, `contrib/{tarotSpecStepper,tarotReview}/**` | Muito baixo | Manter os 2 imports de contribuição e as pastas exclusivas do Tarot. |
| `auxiliaryBarPart.ts`, `webviewElement.ts`, `extensions.contribution.ts`, `extensionManagementService.ts` | Muito baixo | Manter `snap: true` na AuxiliaryBar, `_tarotDirectDropViewTypes` e `extensions.verifySignature: false`. |
| `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE.txt` | Médio | Resolver com `git checkout --ours`. |
| `.github/copilot-instructions.md` | Baixo | Manter cabeçalho de precedência (8 linhas no topo) e aceitar atualizações do corpo upstream. |
| `.github/{instructions,prompts,workflows}/tarot-*`, `extensions/tarot-core/**`, `resources/tarot/**`, `docs/**`, `LICENSE`, `LICENSE-VSCODE-MIT.txt`, `NOTICE.md` | **Nulo** | Arquivos exclusivos do Tarot IDE. |

## 3. Invariantes Pós-Merge

- [ ] `product.json`: Open VSX em `extensionsGallery`; zero `marketplace.visualstudio`, `defaultChatAgent`, `aiConfig`, `tasConfig` ou `"enableTelemetry": true`.
- [ ] `extensions/copilot/`, `extensions/theme-*` e `src/vs/sessions/` preservados no Git.
- [ ] `resources/linux/debian/{postinst,postrm}.template` sem repositório apt/GPG da Microsoft.
- [ ] Novos diffs em `src/vs/` registrados aqui e em [`docs/PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md) §4 no mesmo commit.
