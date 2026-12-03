/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { InlineDiffCard, SessionMessage } from '../agents/types';
import {
	computeNextAccessibleFocusIndex,
	formatPlainTextDiffCard,
	formatPlainTextMessage,
	stripVisualMarkdownToPlainText,
} from '../views/accessibilityFormatter';

const EXT_ROOT = path.resolve(__dirname, '..', '..');

describe('M6.34 Accessibility Mode (Plain-Text / Screen Reader)', () => {
	it('strips visual markdown markers while preserving structure, links, and code blocks', () => {
		const md = [
			'## Summary',
			'Updated **auth** in [login.ts](file:///app/login.ts) using `verifyToken`.',
			'> Note: tokens stay in SecretStorage',
			'```ts',
			'export const ok = true;',
			'```',
		].join('\n');

		const plain = stripVisualMarkdownToPlainText(md);
		assert.match(plain, /^Summary:/m);
		assert.match(plain, /Updated auth in login\.ts \(file:\/\/\/app\/login\.ts\) using verifyToken\./);
		assert.match(plain, /Quote: Note: tokens stay in SecretStorage/);
		assert.match(plain, /--- Code \(ts\) ---/);
		assert.match(plain, /export const ok = true;/);
		assert.match(plain, /--- End Code ---/);
		assert.ok(!plain.includes('**auth**'));
	});

	it('formats inline diffs with explicit ADD:/DEL:/CTX: prefixes independent of CSS colors', () => {
		const diff: InlineDiffCard = {
			relativePath: 'src/auth.ts',
			status: 'modified',
			added: 1,
			removed: 1,
			hunks: [
				{
					header: '@@ -10,3 +10,3 @@',
					lines: [
						{ kind: 'context', text: 'const mode = cfg.mode;' },
						{ kind: 'del', text: 'return false;' },
						{ kind: 'add', text: 'return true;' },
					],
				},
			],
		};

		const plain = formatPlainTextDiffCard(diff);
		assert.match(plain, /^Diff: src\/auth\.ts \(modified, \+1 additions, -1 deletions\)/);
		assert.match(plain, /Hunk: @@ -10,3 \+10,3 @@/);
		assert.match(plain, /\s+CTX: const mode = cfg\.mode;/);
		assert.match(plain, /\s+DEL: return false;/);
		assert.match(plain, /\s+ADD: return true;/);
	});

	it('formats a complete assistant message including steering, reasoning, tools, diffs, and pending commands', () => {
		const msg: SessionMessage = {
			id: 'm1',
			role: 'assistant',
			agentId: 'claude',
			mode: 'vibe',
			content: 'Applied the **fix** cleanly.',
			thought: 'Checked `auth.ts` first.',
			appliedSteering: ['security.md'],
			tools: ['read_file', 'edit_file'],
			inlineDiffs: [
				{
					relativePath: 'src/auth.ts',
					status: 'modified',
					added: 1,
					removed: 0,
					hunks: [{ header: '@@ -1,1 +1,2 @@', lines: [{ kind: 'add', text: 'check();' }] }],
				},
			],
			pendingShellCommands: [{ id: 'c1', command: 'pnpm test', status: 'pending' }],
			timestamp: '2026-12-03T20:00:00.000Z',
		};

		const formatted = formatPlainTextMessage(msg, 2);
		assert.match(formatted, /^\[Message 2 · Tarot Assistant \(claude\)\]/);
		assert.match(formatted, /Steering: security\.md/);
		assert.match(formatted, /Reasoning: Checked auth\.ts first\./);
		assert.match(formatted, /Tools used \(2\): read_file, edit_file/);
		assert.match(formatted, /Applied the fix cleanly\./);
		assert.match(formatted, /Diff: src\/auth\.ts/);
		assert.match(formatted, /Pending command \(pending\): pnpm test/);
	});

	it('resolves keyboard focus navigation cleanly across messages, diffs, and actions', () => {
		assert.equal(computeNextAccessibleFocusIndex(-1, 0, 'ArrowDown'), -1);
		assert.equal(computeNextAccessibleFocusIndex(-1, 4, 'ArrowDown'), 0);
		assert.equal(computeNextAccessibleFocusIndex(-1, 4, 'ArrowUp'), 3);
		assert.equal(computeNextAccessibleFocusIndex(0, 4, 'ArrowDown'), 1);
		assert.equal(computeNextAccessibleFocusIndex(3, 4, 'ArrowDown'), 3);
		assert.equal(computeNextAccessibleFocusIndex(2, 4, 'ArrowUp'), 1);
		assert.equal(computeNextAccessibleFocusIndex(0, 4, 'ArrowUp'), 0);
		assert.equal(computeNextAccessibleFocusIndex(2, 4, 'Home'), 0);
		assert.equal(computeNextAccessibleFocusIndex(1, 4, 'End'), 3);
		assert.equal(computeNextAccessibleFocusIndex(1, 4, 'Tab'), -1);
	});

	it('registers tarot.accessibility.plainTextMode (default false) and wires both webviews cleanly', () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'));
		const prop = pkg.contributes?.configuration?.properties?.['tarot.accessibility.plainTextMode'];
		assert.ok(prop, 'tarot.accessibility.plainTextMode setting must be defined');
		assert.equal(prop.type, 'boolean');
		assert.equal(prop.default, false);

		const commands: Array<{ command: string }> = pkg.contributes?.commands ?? [];
		assert.ok(
			commands.some(c => c.command === 'tarot.accessibility.togglePlainTextMode'),
			'tarot.accessibility.togglePlainTextMode command must be contributed',
		);

		for (const file of ['panel.js', 'focusMode.js']) {
			const src = fs.readFileSync(path.join(EXT_ROOT, 'media', 'webview', file), 'utf8');
			assert.match(src, /plainTextMode/, `${file} must handle plainTextMode`);
			assert.match(src, /aria-live['"],\s*['"]polite['"]/, `${file} must set aria-live="polite"`);
			assert.match(src, /data-a11y-item/, `${file} must tag accessible navigation landmarks`);
			assert.match(src, /ADD:/, `${file} must format explicit ADD: diff labels in plain-text mode`);
			assert.match(src, /DEL:/, `${file} must format explicit DEL: diff labels in plain-text mode`);
			assert.match(src, /ArrowDown/, `${file} must support ArrowDown keyboard navigation`);
			assert.match(src, /ArrowUp/, `${file} must support ArrowUp keyboard navigation`);
			assert.match(src, /Home/, `${file} must support Home keyboard navigation`);
			assert.match(src, /End/, `${file} must support End keyboard navigation`);
		}
	});
});
