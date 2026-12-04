#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Fake `claude` CLI for the TD-41 E2E smoke suite (extensions/tarot-core/e2e/). Unlike the
// TD-42 unit fixture (../../src/test/fixtures/fake-cli.cjs), which only replays static
// env-scripted stdout/stderr lines, this one actually understands the `claude -p <prompt>
// --output-format stream-json --verbose [...]` contract that ClaudeCodeAdapter.run() spawns
// (see ../../src/agents/adapters/claudeAdapter.ts) and streams back real NDJSON events shaped
// like the ones parseClaudeStreamJsonLine() consumes (../../src/agents/adapters/
// claudeStreamParser.ts), so the real adapter/webview code path runs end-to-end against the
// built Code OSS + tarot-core extension instead of being bypassed.
//
// Never spawns a real CLI and never spends API credits: this file *is* the whole "model".
//
// Response shaping, so the same binary covers every E2E scenario without per-test env plumbing:
//   - The prompt is scanned for a `TAROT_E2E_ECHO:<token>` marker. When present, the assistant
//     text reply is exactly `Echo: <token>`, which lets a test send a unique nonce and assert
//     the exact string round-tripped through the real CLI spawn + stream-json parser + webview
//     render pipeline.
//   - Otherwise a short generic assistant reply is produced instead of the raw prompt (so specs
//     that only need "some response happened", like the workflow-run smoke test, don't need to
//     special-case their prompt text).
// Env knobs (optional, mirroring the unit fixture's contract for consistency):
//   TAROT_FAKE_CLI_EXIT_CODE  - exit code to return after streaming (default 0)
//   TAROT_FAKE_CLI_DELAY_MS   - delay before emitting anything, to exercise the "Running..."
//                               status / cancellation path
//   TAROT_FAKE_CLI_ARGV_FILE  - when set, the full argv is written there as JSON (debugging aid)

'use strict';

import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);

const argvFile = process.env.TAROT_FAKE_CLI_ARGV_FILE;
if (argvFile) {
	writeFileSync(argvFile, JSON.stringify(argv), 'utf8');
}

function readFlagValue(flag) {
	const idx = argv.indexOf(flag);
	return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
}

const prompt = readFlagValue('-p') ?? '';
const exitCode = Number(process.env.TAROT_FAKE_CLI_EXIT_CODE || '0');
const delayMs = Number(process.env.TAROT_FAKE_CLI_DELAY_MS || '0');

const echoMatch = /TAROT_E2E_ECHO:(\S+)/.exec(prompt);
const replyText = echoMatch ? `Echo: ${echoMatch[1]}` : 'Tarot E2E fake CLI: request handled.';

function emitLine(obj) {
	process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function run() {
	// A single assistant text block, then the terminal `result` event — the two event shapes
	// claudeStreamParser.ts actually renders into webview chat messages.
	emitLine({
		type: 'assistant',
		message: { content: [{ type: 'text', text: replyText }] },
	});
	emitLine({
		type: 'result',
		subtype: exitCode === 0 ? 'success' : 'error',
		is_error: exitCode !== 0,
		result: exitCode === 0 ? replyText : 'Tarot E2E fake CLI: simulated failure.',
		duration_ms: 1,
		num_turns: 1,
		usage: { input_tokens: 8, output_tokens: 8 },
	});
	process.exit(exitCode);
}

if (delayMs > 0) {
	setTimeout(run, delayMs);
} else {
	run();
}
