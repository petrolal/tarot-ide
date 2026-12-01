# Security Policy

## Scope

Security is a foundational pillar of **Tarot IDE**, especially around:
- **BYOA CLI orchestration** (`spawn(..., { shell: false })`, argument handling, process isolation)
- **Permissions & Policy Engine** (`~/.tarot/settings/permissions.yaml`, shell command parsing, path invariants)
- **Workspace Trust** enforcement before loading `.tarot/` hooks, agents, steering, skills, MCP servers, schedules, workflows, or Crew automations
- **Webview isolation** (strict CSP with nonces, safe Markdown rendering, zero `innerHTML`)
- **Local network & SSRF boundaries** (`#url` context provider, Tarot Crew local webhook gateway)

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please use one of the following private channels:
1. **GitHub Security Advisories** (preferred): open a private vulnerability report via the **Security → Advisories → Report a vulnerability** tab in this repository.
2. If private advisories are unavailable, contact the project maintainer directly via the GitHub profile listed in [NOTICE.md](NOTICE.md).

Please include:
- A clear description of the vulnerability and affected component/file(s)
- Reproduction steps or a minimal proof of concept
- Potential impact (e.g., command injection, Workspace Trust bypass, policy bypass, XSS in webview)
- Any suggested fix or mitigation, if you have one

We aim to acknowledge reports within **72 hours** and coordinate disclosure responsibly once a fix is verified.

## Upstream VS Code Vulnerabilities

If the vulnerability originates exclusively in upstream `microsoft/vscode` (Code - OSS) and is not specific to Tarot IDE modifications, please also consider reporting it to the Microsoft Security Response Center (MSRC) according to upstream VS Code's security process.
