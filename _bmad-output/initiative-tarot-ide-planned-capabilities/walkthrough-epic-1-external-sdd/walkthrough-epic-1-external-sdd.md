# Walkthrough: Epic 1 — External SDD Coexistence & Migration

Target: commits `cc9e327166a` and `aed4d3f68a3` (`ceaaefa2246..HEAD`)

## [x] Block 1: Intent *(done)*

Detect and maintain external SDD frameworks (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) in place using Tarot workflows, crew, and extensions (`CAP-1`), and provide an optional, non-destructive migration path to `.tarot/` (`CAP-2`), without forcing migration or bypassing Workspace Trust, Safe Mode, and `fileWriteReviewGate`.

*(Source: [epic-external-sdd-coexistence.md](../tickets/epic-external-sdd-coexistence/epic-external-sdd-coexistence.md))*

## [ ] Block 2: Broad strokes *(current)*

1. Framework registry & guards: [sddAdapter.ts#L35](../../extensions/tarot-core/src/interop/sddAdapter.ts#L35) — table-driven descriptors (`tarot`, `bmad`, `github-spec-kit`, `openspec`, `superpowers`, `kiro`) and `SddWorkspaceAdapter`.
2. Spec service integration: [specService.ts#L210](../../extensions/tarot-core/src/specs/specService.ts#L210) — `listSpecsWithPrecedence` aggregates external SDD frameworks with `.tarot/` precedence.
3. Tree view & badges: [tarotSidebarViews.ts#L308](../../extensions/tarot-core/src/views/tarotSidebarViews.ts#L308) — `SpecsTreeProvider` watches external SDD globs, gates on Trust/Safe Mode, and renders framework badges.
4. Non-destructive migration: [workspaceMigration.ts#L314](../../extensions/tarot-core/src/interop/workspaceMigration.ts#L314) — `migrateExternalSddToTarot` converts external SDD artifacts into `.tarot/specs/` without deleting sources.
5. Command entry point: [specCommands.ts#L568](../../extensions/tarot-core/src/commands/specCommands.ts#L568) — registers `tarot.sdd.migrateExternalToTarot`.

## [ ] Block 3: Slice 1 — External SDD Detection, Precedence & Write Guards *(unvisited)*

`SddWorkspaceAdapter` scans workspaces using `SDD_FRAMEWORK_DESCRIPTORS` in precedence order (`tarot = 0`), resolves `.tarot/` precedence without deleting shadowed files, and blocks writes when untrusted, in Safe Mode, or escaping via symlinks.

- [sddAdapter.ts#L35-L85](../../extensions/tarot-core/src/interop/sddAdapter.ts#L35-L85) (`SDD_FRAMEWORK_DESCRIPTORS`)
- [sddAdapter.ts#L450-L595](../../extensions/tarot-core/src/interop/sddAdapter.ts#L450-L595) (`discover`, `guardWrite`, `writeArtifact`)
- [sddAdapter.test.ts](../../extensions/tarot-core/src/test/sddAdapter.test.ts) (`E01-REQ-01`–`E01-REQ-05` tests)

## [ ] Block 4: Slice 2 — Spec Service & Tarot Hub Integration *(unvisited)*

`TarotSpecService` delegates discovery to `SddWorkspaceAdapter`, keeps `getSpecRelDir` workspace-relative for prompts, and `SpecsTreeProvider` surfaces framework badges and shadowing notes in the sidebar.

- [specService.ts#L168-L245](../../extensions/tarot-core/src/specs/specService.ts#L168-L245) (`getSpecRelDir`, `listSpecsWithPrecedence`, `listSpecs`)
- [tarotSidebarViews.ts#L308-L390](../../extensions/tarot-core/src/views/tarotSidebarViews.ts#L308-L390) (`SpecsTreeProvider`)

## [ ] Block 5: Slice 3 — Non-Destructive Migration to `.tarot/` *(unvisited)*

`migrateExternalSddToTarot` reuses `SddWorkspaceAdapter.discover()` and `createSafeTarotWriter()` to copy/normalize external SDD specs into `.tarot/specs/`, deduplicating intra-run slug collisions and rejecting escaping symlinks.

- [workspaceMigration.ts#L68-L95](../../extensions/tarot-core/src/interop/workspaceMigration.ts#L68-L95) (`createSafeTarotWriter`)
- [workspaceMigration.ts#L314-L405](../../extensions/tarot-core/src/interop/workspaceMigration.ts#L314-L405) (`migrateExternalSddToTarot`)
- [specCommands.ts#L568-L612](../../extensions/tarot-core/src/commands/specCommands.ts#L568-L612) (`tarot.sdd.migrateExternalToTarot`)
- [workspaceMigration.test.ts#L112-L250](../../extensions/tarot-core/src/test/workspaceMigration.test.ts#L112-L250) (`E01-REQ-06` tests)

## [ ] Block 6: Periphery *(unvisited)*

- [package.json](../../extensions/tarot-core/package.json) — declares `tarot.sdd.migrateExternalToTarot` command.
- [package.nls.json](../../extensions/tarot-core/package.nls.json) & [package.nls.pt-br.json](../../extensions/tarot-core/package.nls.pt-br.json) — English & PT-BR command title keys.
- [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) — documents `SddWorkspaceAdapter` and `tarot.sdd.migrateExternalToTarot` in §2.11 and §4.
