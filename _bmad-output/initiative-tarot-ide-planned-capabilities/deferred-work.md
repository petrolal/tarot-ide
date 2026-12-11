- source_plan: `/home/lucas.petrola/Projects/Personal/tarot-ide/_bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/tickets/story-detect-and-execute-external-sdd-frameworks-in-place-plan.md`
  summary: Update `resolveSpecDirFromUriOrPick` in `extensions/tarot-core/src/commands/specCommands.ts` to recognize active editors under external SDD framework paths.
  evidence: Pre-existing check in `specCommands.ts#L58-L71` hardcodes `'/.tarot/specs/'` and `'/.kiro/specs/'`.
- source_plan: `/home/lucas.petrola/Projects/Personal/tarot-ide/_bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/tickets/story-detect-and-execute-external-sdd-frameworks-in-place-plan.md`
  summary: Subscribe `SpecsTreeProvider` / `BaseTarotTreeProvider` to Safe Mode controller change events so toggling Safe Mode refreshes the Specs tree immediately.
  evidence: Pre-existing `BaseTarotTreeProvider` in `extensions/tarot-core/src/views/tarotSidebarViews.ts#L47-L61` only subscribes to `onDidGrantWorkspaceTrust`.
