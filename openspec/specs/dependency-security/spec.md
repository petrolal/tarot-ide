# dependency-security Specification

## Purpose

Keeps Tarot IDE's shipped dependency tree free of known critical/high-severity vulnerabilities in packages reachable from non-dev code, and gives maintainers a repeatable, auditable way to override a vulnerable transitive version without editing a vendored extension's own files.

## Requirements

### Requirement: No Unreviewed Critical or Prod-Reachable High Vulnerabilities
The project's resolved dependency tree SHALL contain no advisory of `critical` severity, and no advisory of `high` severity reachable from a non-dev dependency path, as reported by `pnpm audit` against the committed `pnpm-lock.yaml` — **unless** that specific advisory has a documented, reviewed exception recorded in the relevant change's `tasks.md`/`design.md` explaining why it isn't fixed (e.g., the fix requires a breaking major-version jump that removes a capability still in use, or the advisory's version range is a false-positive match against a different major line than the one actually in the tree).

#### Scenario: Clean audit after remediation
- **WHEN** `pnpm audit --json` is run against the repository's `pnpm-lock.yaml`
- **THEN** the report contains zero `critical` advisories and zero prod-reachable `high` advisories that are not covered by a documented exception

#### Scenario: A newly introduced dependency reintroduces a critical vulnerability
- **WHEN** a future dependency bump (direct or transitive) reintroduces a package version matching a `critical` or prod-reachable `high` advisory that has no documented exception
- **THEN** `pnpm audit` surfaces it, and it is treated as a release blocker the same way an open P0/P1 bug is under the project's existing release gate (`docs/STABILITY_CHECKLIST.md`)

#### Scenario: A documented exception covers a remaining advisory
- **WHEN** `pnpm audit` reports a critical or prod-reachable high advisory that matches a package and version explicitly recorded as a reviewed exception
- **THEN** it is not treated as a release blocker, and the exception's reasoning remains visible (not silently dropped) until it is either fixed or the exception itself is revisited

### Requirement: Transitive Vulnerability Fixes Go Through Root-Level Overrides
When a vulnerable version is pulled in transitively by a vendored/upstream extension (`extensions/copilot/`, `extensions/markdown-language-features/`, or similar) rather than by `extensions/tarot-core/` itself, the fix SHALL be applied via a root `package.json#pnpm.overrides` entry (or a direct dependency version bump when the package is already a direct dependency), not by editing the vendored extension's own `package.json`.

#### Scenario: Vulnerable transitive dependency of a vendored extension
- **WHEN** `pnpm audit` reports a vulnerable package whose dependency path runs through a vendored extension's `node_modules` tree
- **THEN** the fix is a `pnpm.overrides` entry (or equivalent root-level pin) in the root `package.json`, and the vendored extension's own files are left untouched

### Requirement: Unresolved Lower-Severity Advisories Are Tracked, Not Silently Dropped
Advisories below the critical/prod-reachable-high bar that are not fixed in a given remediation pass SHALL be recorded as an explicit, visible follow-up rather than omitted from the change's record.

#### Scenario: Moderate/low advisories remain after a remediation pass
- **WHEN** a dependency remediation change resolves all critical and prod-reachable high advisories but moderate/low advisories remain
- **THEN** the remaining count and severity breakdown are recorded as a tracked follow-up item, not left undocumented
