/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAcpApprovalBridge, PermissionDecisionSource, resolvePermissionRequest } from '../agents/permissionBridge';
import { Capability } from '../permissions/permissionTypes';

function makeFakeSource(overrides: Partial<{
	evaluateEffect: string;
	evaluateReason: string;
	shellEffect: string;
	shellReason: string;
	promptResult: boolean;
}> = {}) {
	const calls: { evaluate: Array<{ capability: Capability; value?: string }>; evaluateShellCommand: string[]; promptApproval: Array<{ capability: Capability; description: string; matchPatterns: readonly string[] }> } = {
		evaluate: [],
		evaluateShellCommand: [],
		promptApproval: [],
	};
	const source: PermissionDecisionSource = {
		async evaluate(capability, value) {
			calls.evaluate.push({ capability, value });
			return { effect: overrides.evaluateEffect ?? 'allow', reason: overrides.evaluateReason };
		},
		async evaluateShellCommand(command) {
			calls.evaluateShellCommand.push(command);
			return { decision: { effect: overrides.shellEffect ?? 'allow', reason: overrides.shellReason } };
		},
		async promptApproval(capability, description, matchPatterns) {
			calls.promptApproval.push({ capability, description, matchPatterns });
			return overrides.promptResult ?? true;
		},
	};
	return { source, calls };
}

describe('agents.permissionBridge (M7.3)', () => {
	it('returns allow/deny straight from the policy without ever prompting', async () => {
		const allowSource = makeFakeSource({ evaluateEffect: 'allow' });
		assert.equal(await resolvePermissionRequest(allowSource.source, 'write_file', { path: 'a.ts' }), 'allow');
		assert.equal(allowSource.calls.promptApproval.length, 0);

		const denySource = makeFakeSource({ evaluateEffect: 'deny' });
		assert.equal(await resolvePermissionRequest(denySource.source, 'write_file', { path: 'a.ts' }), 'deny');
		assert.equal(denySource.calls.promptApproval.length, 0);
	});

	it('shows the real prompt (never headless) when the policy says "ask", and honors the user\'s choice', async () => {
		const allowed = makeFakeSource({ evaluateEffect: 'ask', promptResult: true });
		assert.equal(await resolvePermissionRequest(allowed.source, 'write_file', { path: 'a.ts' }), 'allow');
		assert.equal(allowed.calls.promptApproval.length, 1);
		assert.equal(allowed.calls.promptApproval[0].capability, 'fs_write');

		const denied = makeFakeSource({ evaluateEffect: 'ask', promptResult: false });
		assert.equal(await resolvePermissionRequest(denied.source, 'write_file', { path: 'a.ts' }), 'deny');
	});

	it('treats the subagent-scoped "evaluate" effect the same as "ask"', async () => {
		const fake = makeFakeSource({ evaluateEffect: 'evaluate', promptResult: true });
		assert.equal(await resolvePermissionRequest(fake.source, 'write_file', { path: 'a.ts' }), 'allow');
		assert.equal(fake.calls.promptApproval.length, 1);
	});

	it('infers "shell" for bash/exec/terminal/command-ish tool names and evaluates via evaluateShellCommand', async () => {
		const fake = makeFakeSource({ shellEffect: 'ask', promptResult: true });
		await resolvePermissionRequest(fake.source, 'run_command', { command: 'rm -rf /tmp/x' });
		assert.deepEqual(fake.calls.evaluateShellCommand, ['rm -rf /tmp/x']);
		assert.equal(fake.calls.evaluate.length, 0);
		assert.equal(fake.calls.promptApproval[0].capability, 'shell');
	});

	it('infers fs_write/fs_read/mcp from the tool name, and falls back to the raw tool name as the target', async () => {
		const write = makeFakeSource();
		await resolvePermissionRequest(write.source, 'edit_file', { file_path: 'b.ts' });
		assert.deepEqual(write.calls.evaluate[0], { capability: 'fs_write', value: 'b.ts' });

		const read = makeFakeSource();
		await resolvePermissionRequest(read.source, 'grep_search', {});
		assert.equal(read.calls.evaluate[0].capability, 'fs_read');
		assert.equal(read.calls.evaluate[0].value, 'grep_search');

		const mcp = makeFakeSource();
		await resolvePermissionRequest(mcp.source, 'mcp__github__create_issue', {});
		assert.equal(mcp.calls.evaluate[0].capability, 'mcp');
	});

	it('createAcpApprovalBridge always resolves to a definitive allow/deny, never "ask"', async () => {
		const fake = makeFakeSource({ evaluateEffect: 'ask', promptResult: false });
		const bridge = createAcpApprovalBridge(fake.source);
		const result = await bridge('delete_file', { path: 'c.ts' });
		assert.equal(result, 'deny');
	});

	it('M7.8: PermissionRequest hook returning blocked: true denies immediately without prompting', async () => {
		const fake = makeFakeSource({ evaluateEffect: 'allow', promptResult: true });
		const seen: Array<{ toolName: string; capability: string; target: string }> = [];
		const result = await resolvePermissionRequest(
			fake.source,
			'write_file',
			{ path: 'secrets.ts' },
			async (toolName, capability, target) => {
				seen.push({ toolName, capability, target });
				return { blocked: true, reason: 'Blocked by PermissionRequest hook' };
			},
		);
		assert.equal(result, 'deny');
		assert.deepEqual(seen, [{ toolName: 'write_file', capability: 'fs_write', target: 'secrets.ts' }]);
		assert.equal(fake.calls.evaluate.length, 0);
		assert.equal(fake.calls.promptApproval.length, 0);
	});

	it('KI-16: MCP tool blocked by disabledTools denies immediately without evaluating or prompting', async () => {
		const fake = makeFakeSource({ evaluateEffect: 'allow', promptResult: true });
		const sourceWithDisabled: PermissionDecisionSource = {
			...fake.source,
			isMcpToolDisabled: tool => tool === 'mcp__github__delete_repository',
		};
		const denied = await resolvePermissionRequest(sourceWithDisabled, 'mcp__github__delete_repository', {});
		assert.equal(denied, 'deny');
		assert.equal(fake.calls.evaluate.length, 0);
		assert.equal(fake.calls.promptApproval.length, 0);

		const allowed = await resolvePermissionRequest(sourceWithDisabled, 'mcp__github__list_issues', {});
		assert.equal(allowed, 'allow');
		assert.equal(fake.calls.evaluate.length, 1);
	});
});
