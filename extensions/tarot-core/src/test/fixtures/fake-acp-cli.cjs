#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Minimal ACP (Agent Client Protocol) JSON-RPC-over-stdio server for TD-42 contract tests of
// acpAdapter.ts: implements just enough of initialize -> session/new -> session/prompt (plus an
// optional session/request_permission round trip) to exercise the adapter's real process wiring,
// which the pure acpParser.test.ts unit tests cannot reach.
'use strict';

const fs = require('fs');

const logFile = process.env.TAROT_FAKE_ACP_LOG_FILE;
const askPermission = process.env.TAROT_FAKE_ACP_REQUEST_PERMISSION === '1';
const advertiseLoadSession = process.env.TAROT_FAKE_ACP_LOAD_SESSION === '1';
const failLoadSession = process.env.TAROT_FAKE_ACP_LOAD_SESSION_FAIL === '1';
const advertiseImageCap = process.env.TAROT_FAKE_ACP_IMAGE_CAP === '1';
const advertiseExtensions = process.env.TAROT_FAKE_ACP_EXTENSIONS === '1';

function log(entry) {
	if (logFile) {
		fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf8');
	}
}

function send(payload) {
	process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);
}

let nextOwnId = 9001;
const pendingOwnRequests = new Map();

function callAdapter(method, params) {
	const id = nextOwnId++;
	return new Promise(resolve => {
		pendingOwnRequests.set(id, resolve);
		send({ id, method, params });
	});
}

async function handlePrompt(id) {
	if (advertiseExtensions) {
		send({
			method: '_kiro.dev/commands/available',
			params: { commands: [{ name: 'compact', description: 'Compact context' }] },
		});
		send({
			method: '_kiro.dev/metadata',
			params: { contextUsagePercentage: 42.5, usage: { inputTokens: 120, outputTokens: 80 } },
		});
	}
	send({
		method: 'session/update',
		params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from fake ACP' } } },
	});

	if (askPermission) {
		const result = await callAdapter('session/request_permission', {
			toolCall: { title: 'fake-tool' },
			options: [
				{ optionId: 'allow-1', kind: 'allow_once' },
				{ optionId: 'reject-1', kind: 'reject_once' },
			],
		});
		log({ method: 'session/request_permission.result', result });
	}

	send({ id, result: {} });
}

let buf = '';
process.stdin.on('data', chunk => {
	buf += chunk.toString('utf8');
	let nl;
	while ((nl = buf.indexOf('\n')) !== -1) {
		const rawLine = buf.slice(0, nl).trim();
		buf = buf.slice(nl + 1);
		if (!rawLine) {
			continue;
		}
		let msg;
		try {
			msg = JSON.parse(rawLine);
		} catch {
			continue;
		}

		if (typeof msg.id !== 'undefined' && !msg.method && pendingOwnRequests.has(msg.id)) {
			const resolve = pendingOwnRequests.get(msg.id);
			pendingOwnRequests.delete(msg.id);
			resolve(msg.result ?? msg.error);
			continue;
		}

		if (msg.method === 'initialize') {
			const agentCapabilities = {};
			if (advertiseLoadSession) {
				agentCapabilities.loadSession = true;
			}
			if (advertiseImageCap) {
				agentCapabilities.promptCapabilities = { image: true };
			}
			if (advertiseExtensions) {
				agentCapabilities._meta = { kiro: { extensionMethods: ['_kiro.dev/metadata', '_kiro.dev/commands/available'] } };
			}
			send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities } });
		} else if (msg.method === 'session/load') {
			log({ method: 'session/load', params: msg.params });
			if (failLoadSession) {
				send({ id: msg.id, error: { code: -32004, message: 'Session not found' } });
			} else {
				send({ id: msg.id, result: { sessionId: msg.params && msg.params.sessionId ? msg.params.sessionId : 'loaded-session' } });
			}
		} else if (msg.method === 'session/new') {
			log({ method: 'session/new', params: msg.params });
			send({ id: msg.id, result: { sessionId: 'fake-session-1' } });
		} else if (msg.method === 'session/prompt') {
			log({ method: 'session/prompt', params: msg.params });
			void handlePrompt(msg.id);
		}
		// session/cancel and anything else: no response required.
	}
});

process.stdin.on('end', () => process.exit(0));
