#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Generic fake CLI for TD-42 adapter contract tests (claude / codex / agy are all "spawn once,
// read argv, write some stdout/stderr lines, exit" — only the ACP adapter needs a real two-way
// protocol, which fake-acp-cli.cjs provides instead). Scripted entirely through env vars so the
// same fixture is reused by every non-ACP adapter test instead of one fixture per CLI.
'use strict';

const fs = require('fs');

const argvFile = process.env.TAROT_FAKE_CLI_ARGV_FILE;
if (argvFile) {
	fs.writeFileSync(argvFile, JSON.stringify(process.argv.slice(2)), 'utf8');
}

const stdinFile = process.env.TAROT_FAKE_CLI_STDIN_FILE;
const stdoutLines = JSON.parse(process.env.TAROT_FAKE_CLI_STDOUT || '[]');
const stderrLines = JSON.parse(process.env.TAROT_FAKE_CLI_STDERR || '[]');
const exitCode = Number(process.env.TAROT_FAKE_CLI_EXIT_CODE || '0');
const delayMs = Number(process.env.TAROT_FAKE_CLI_DELAY_MS || '0');

function emitAndExit() {
	for (const line of stdoutLines) {
		process.stdout.write(`${line}\n`);
	}
	for (const line of stderrLines) {
		process.stderr.write(`${line}\n`);
	}
	process.exit(exitCode);
}

function scheduleExit() {
	if (delayMs > 0) {
		setTimeout(emitAndExit, delayMs);
	} else {
		emitAndExit();
	}
}

if (stdinFile) {
	const chunks = [];
	process.stdin.on('data', chunk => chunks.push(chunk));
	process.stdin.on('end', () => {
		fs.writeFileSync(stdinFile, Buffer.concat(chunks));
		scheduleExit();
	});
} else {
	scheduleExit();
}
