/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildAcpPromptContentBlocks,
	parseAcpCapabilities,
	parseAcpSessionUpdate,
	resolveAcpPermissionOption,
} from '../agents/adapters/acpParser';

describe('agents.adapters.acpParser', () => {
	it('parses text, thought, tool_call and tool_call_update events', () => {
		assert.deepEqual(
			parseAcpSessionUpdate({ update: { sessionUpdate: 'agent_message_chunk', content: { text: 'hello' } } }),
			[{ type: 'text', content: 'hello' }],
		);
		assert.deepEqual(
			parseAcpSessionUpdate({ update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'hmm' } } }),
			[{ type: 'thought', content: 'hmm' }],
		);
		assert.deepEqual(
			parseAcpSessionUpdate({ update: { sessionUpdate: 'tool_call', title: 'bash' } }),
			[{ type: 'tool_start', toolName: 'bash' }],
		);
		assert.deepEqual(
			parseAcpSessionUpdate({ update: { sessionUpdate: 'tool_call_update', title: 'bash', status: 'completed' } }),
			[{ type: 'tool_end', toolName: 'bash' }],
		);
	});

	it('resolves ACP permission options respecting Tarot policy deny/allow before autonomy fallback', () => {
		const params = {
			options: [
				{ optionId: 'allow-1', kind: 'allow_once' },
				{ optionId: 'reject-1', kind: 'reject_once' },
			],
		};

		assert.equal(resolveAcpPermissionOption(params, 'vibe', 'approveForMe', 'deny')?.optionId, 'reject-1');
		assert.equal(resolveAcpPermissionOption(params, 'plan', 'supervised', 'allow')?.optionId, 'allow-1');
		assert.equal(resolveAcpPermissionOption(params, 'plan', 'acceptFileChanges', 'ask')?.optionId, 'reject-1');
		assert.equal(resolveAcpPermissionOption(params, 'vibe', 'supervised', 'ask')?.optionId, 'reject-1');
		assert.equal(resolveAcpPermissionOption(params, 'vibe', 'acceptFileChanges', 'ask')?.optionId, 'allow-1');
	});

	it('KI-10: parses agentCapabilities.loadSession & promptCapabilities.image and builds native image blocks', () => {
		assert.deepEqual(parseAcpCapabilities(undefined), { loadSession: false, supportsImagePrompt: false });
		assert.deepEqual(
			parseAcpCapabilities({ agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } }),
			{ loadSession: true, supportsImagePrompt: true },
		);

		const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
		const attachments = [
			{ kind: 'image' as const, label: 'shot.png', mimeType: 'image/png', previewDataUrl: pngDataUrl },
			{ kind: 'file' as const, label: 'app.ts', path: 'app.ts' },
		];

		// When image capability is advertised -> emits native ACP image content block
		assert.deepEqual(buildAcpPromptContentBlocks('inspect this', attachments, true), [
			{ type: 'text', text: 'inspect this' },
			{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' },
		]);

		// When image capability is NOT advertised -> text only
		assert.deepEqual(buildAcpPromptContentBlocks('inspect this', attachments, false), [
			{ type: 'text', text: 'inspect this' },
		]);
	});
});
