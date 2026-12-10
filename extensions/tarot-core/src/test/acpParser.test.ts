/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildAcpPromptContentBlocks,
	parseAcpCapabilities,
	parseAcpExtensionNotification,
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

	it('KI-10 & KI-11: parses agentCapabilities (loadSession, image, extensionMethods) and extended ACP notifications', () => {
		assert.deepEqual(parseAcpCapabilities(undefined), { loadSession: false, supportsImagePrompt: false, extensionMethods: [] });
		assert.deepEqual(
			parseAcpCapabilities({
				agentCapabilities: {
					loadSession: true,
					promptCapabilities: { image: true },
					_meta: { kiro: { extensionMethods: ['_kiro.dev/metadata', '_kiro.dev/commands/execute'] } },
				},
			}),
			{
				loadSession: true,
				supportsImagePrompt: true,
				extensionMethods: ['_kiro.dev/metadata', '_kiro.dev/commands/execute'],
			},
		);

		const metaEvents = parseAcpExtensionNotification('_kiro.dev/metadata', {
			contextUsagePercentage: 65,
			usage: { inputTokens: 300, outputTokens: 150 },
		});
		assert.equal(metaEvents.length, 1);
		assert.equal(metaEvents[0].metadata?.contextUsagePercent, 65);
		assert.deepEqual(metaEvents[0].metadata?.turnUsage, { inputTokens: 300, outputTokens: 150, totalTokens: 450 });

		const cmdEvents = parseAcpExtensionNotification('_kiro.dev/commands/available', {
			commands: [{ name: 'plan', description: 'Switch to plan mode' }],
		});
		assert.equal(cmdEvents.length, 1);
		assert.deepEqual(cmdEvents[0].metadata?.acpCommands, [{ name: 'plan', description: 'Switch to plan mode' }]);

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
