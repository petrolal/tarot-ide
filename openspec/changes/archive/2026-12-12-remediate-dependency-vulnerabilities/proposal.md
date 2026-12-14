# Proposal

## Why

GitHub's Dependabot flagged 306 alerts on `tarot-main` (8 critical, 157 high, 102 moderate, 39 low) after the latest push. `pnpm audit` against the same lockfile — which doesn't need GitHub auth and is runnable right now — confirms the same underlying issue set at the advisory level: 141 distinct advisories (4 critical, 57 high, 56 moderate, 24 low) across 2,360 total dependencies, 84 of them reachable from non-dev code paths. A small number of root packages account for the overwhelming majority of the high/critical count through transitive version pins — `tar` alone covers 20+ distinct High-severity CVEs, all resolved by one bump to `>=8.0.0` — so this is tractable without touching the whole dependency graph.

## What Changes

- Add/extend `pnpm.overrides` in root `package.json` to force minimum patched versions, repo-wide, for the packages behind every **critical** and **prod-reachable high** advisory `pnpm audit` currently reports:
  - **Critical**: `proxy-addr` (>=2.0.8), `cross-spawn` (>=7.1.1, also fixes 3 related High CVEs), `shell-quote` (>=1.11.0, dev-only path).
  - **High, prod-reachable**: `tar` (>=8.0.2), `@modelcontextprotocol/sdk` (>=1.32.0), `undici` (>=7.30.1), `ws` (>=8.23.0), `zod` (>=4.6.6), `body-parser` (>=2.4.0), `@azure/msal-node` (>=7.1.0), `follow-redirects` (>=1.16.2), `dompurify` (>=3.5.0), `markdown-it` (>=14.3.3), `image-size` (>=2.0.3).
  - Direct dependencies already in root `package.json` (`tar`, `undici`, `ws`, `@modelcontextprotocol/sdk`, `zod`) get their version range bumped directly instead of (or in addition to) an override.
- Re-run `pnpm install --frozen-lockfile` is not applicable here since the lockfile itself must change — regenerate `pnpm-lock.yaml` via `pnpm install`, then re-run the full build (`gulp compile-extension:tarot-core`, `node --test extensions/tarot-core/out/test/**/*.test.js`) and a `vscode-linux-x64-min` build to confirm nothing breaks from the bumped transitives.
- Update `pnpm audit`'s remaining count (56 moderate + 24 low, plus any high/critical left over because no non-breaking patched version exists yet) into a tracked follow-up rather than silently dropping them — see Non-goals.
- **Mostly not** a change to `docs/UPSTREAM_SYNC.md`'s conflict matrix: nearly every fix is a root-level `pnpm.overrides`/direct-dependency bump, not an edit inside a vendored extension. The one exception, found during implementation: `zod`'s fix needed direct edits to `extensions/markdown-language-features/package.json` and `extensions/mermaid-markdown-features/package.json` specifically (not an override), because a blanket override would also have forced `extensions/copilot`'s deliberately-untouched `zod@3.x` onto `4.x` — see design.md. No `src/vs/` changes either way.

**Non-goals (out of scope for this change):**
- The 56 moderate and 24 low severity advisories. These are lower urgency; bumping them in the same change would multiply the blast radius (more transitive version changes to validate) without addressing the two severities Dependabot is actually surfacing as actionable (critical/high). Tracked as explicit follow-up in `tasks.md`'s Workflow follow-up section.
- Any critical/high advisory that turns out to have **no available non-breaking patched version** within the current major version (discovered during implementation) is deferred and reported, not force-upgraded across a breaking major version change without review. **Realized during implementation**: `@azure/msal-node`'s required 5.x→7.x jump removes the public `loopbackClient` extensibility point `extensions/microsoft-authentication`'s remote-auth-flow strategy depends on. Deferred — see design.md and tasks.md's Workflow follow-up.
- Changing how `extensions/copilot/`, `extensions/markdown-language-features/`, `extensions/microsoft-authentication/`, `extensions/mermaid-markdown-features/`, or `extensions/emmet/` declare their own dependencies — nearly all the flagged paths run through these vendored/upstream extensions' transitive trees (confirmed via `pnpm audit`'s reported dependency paths), and per `AGENTS.md` these should stay close to upstream; the fix is entirely a root-level override, not an edit inside those extension directories.
- Tuning Dependabot's own alert configuration/schedule (`.github/dependabot.yml` or similar) — this change fixes the currently-flagged versions, not the alerting policy itself.

## Capabilities

### New Capabilities
- `dependency-security`: the project's dependency tree is kept free of known critical/high-severity vulnerabilities in packages reachable from non-dev code, verified via `pnpm audit` and GitHub Dependabot, with a documented process for triaging and overriding transitive versions when a vendored extension or build tool pulls in a vulnerable package.

### Modified Capabilities
_None — no existing capability's requirements change._

## Impact

- **`package.json`**: new/extended `pnpm.overrides` block; version bumps for the 5 already-direct dependencies (`tar`, `undici`, `ws`, `@modelcontextprotocol/sdk`, `zod`).
- **`pnpm-lock.yaml`**: regenerated to reflect the overridden/bumped versions across the whole workspace (large diff by line count, but mechanical — not hand-edited).
- **No source code changes** in `extensions/tarot-core/` or `src/vs/` are anticipated; this is purely a dependency-version change. If the full build/test pass after bumping surfaces an actual breaking API change in one of these packages (discovered during implementation), that's reported as a blocker rather than worked around silently.
- **CI**: no workflow changes anticipated; existing `pr.yml`/`tarot-release.yml` build and test steps are what will catch any breakage from the bumped versions.
