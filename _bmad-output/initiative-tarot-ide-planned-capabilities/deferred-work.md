- source_plan: `/home/lucas.petrola/Projects/Personal/tarot-ide/_bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/tickets/story-detect-and-execute-external-sdd-frameworks-in-place-plan.md`
  summary: Update `resolveSpecDirFromUriOrPick` in `extensions/tarot-core/src/commands/specCommands.ts` to recognize active editors under external SDD framework paths.
  evidence: Pre-existing check in `specCommands.ts#L58-L71` hardcodes `'/.tarot/specs/'` and `'/.kiro/specs/'`.
- source_plan: `/home/lucas.petrola/Projects/Personal/tarot-ide/_bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/tickets/story-detect-and-execute-external-sdd-frameworks-in-place-plan.md`
  summary: Subscribe `SpecsTreeProvider` / `BaseTarotTreeProvider` to Safe Mode controller change events so toggling Safe Mode refreshes the Specs tree immediately.
  evidence: Pre-existing `BaseTarotTreeProvider` in `extensions/tarot-core/src/views/tarotSidebarViews.ts#L47-L61` only subscribes to `onDidGrantWorkspaceTrust`.
- source_plan: `/home/lucas.petrola/Projects/Personal/tarot-ide/_bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-local-ai-mcp-observability/tickets/story-capture-and-rotate-local-ai-cli-and-opted-in-mcp-telemetry-plan.md`
  summary: Instrument remaining `adapter.run(...)` call sites (`multiRun.ts`, `inlineEditService.ts`, `subagentsPanel.ts`, `crewCommands.ts`, `nlToShellCommand.ts`, `gitReviewService.ts`, etc.) with `LocalTelemetryService`.
  evidence: Currently only `agentPanelView.ts` records `cli_run` events; other call sites were outside Story 2.1's Code Map.
