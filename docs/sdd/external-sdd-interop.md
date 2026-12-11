# External SDD Interoperability

Tarot IDE can coexist with specifications created by other SDD tools in the same workspace (`extensions/tarot-core/src/interop/sddAdapter.ts`).

## Supported Frameworks & Precedence

When `tarot.interop.externalTools.enabled` is `true` (the default), `SddWorkspaceAdapter` discovers spec artifacts across six frameworks in fixed precedence order (`0` = highest):

| Precedence | Framework | Root Candidates |
| --- | --- | --- |
| `0` | **Tarot** (`tarot`) | `.tarot/specs` |
| `1` | **BMAD** (`bmad`) | `_bmad-output`, `_bmad` |
| `2` | **GitHub Spec Kit** (`github-spec-kit`) | `.specify`, `specs` |
| `3` | **OpenSpec** (`openspec`) | `openspec` |
| `4` | **Superpowers** (`superpowers`) | `docs/plans`, `.superpowers` |
| `5` | **Kiro** (`kiro`) | `.kiro/specs` |

When multiple frameworks exist in the same workspace, `.tarot/specs/` always takes precedence and Tarot surfaces precedence notes in the Specs view.

## Read-Only Guarantee & Trust Gates

- **Read-only external discovery:** Tarot writes only to `.tarot/` (with the sole legacy exception of task checkboxes in `.kiro/specs/<slug>/tasks.md`). External BMAD, GitHub Spec Kit, OpenSpec, and Superpowers folders are never mutated during discovery or execution.
- **Trust & Safe Mode:** Both external discovery and writes are blocked in untrusted workspaces and whenever Tarot Safe Mode is active.

## Migrating External Specs into `.tarot/`

To adopt external SDD artifacts into Tarot's native `.tarot/specs/` format, run **Migrate External SDD Artifacts into `.tarot/`** (`tarot.sdd.migrateExternalToTarot`). Tarot reads the discovered external artifacts and writes normalized spec files under `.tarot/specs/<slug>/` without deleting the original external directories.
