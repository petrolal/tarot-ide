/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
	buildDiagnosticFixPrompt,
	buildInlineEditPrompt,
	buildSelectionActionPrompt,
	evaluateInlineEditAccess,
	extractSingleFencedCodeBlock,
} from '../editors/inlineEditHelpers';

describe('editors.inlineEditHelpers (M6.3)', () => {
	it('enforces Workspace Trust and fs_write permission policy before running edits', () => {
		assert.deepEqual(evaluateInlineEditAccess(false, 'allow'), {
			allowed: false,
			reason: 'untrusted_workspace',
		});
		assert.deepEqual(evaluateInlineEditAccess(true, 'deny'), {
			allowed: false,
			reason: 'permission_denied',
		});
		assert.deepEqual(evaluateInlineEditAccess(true, 'allow'), { allowed: true });
		assert.deepEqual(evaluateInlineEditAccess(true, 'ask'), { allowed: true });
	});

	it('builds a focused PT-BR prompt for Ctrl+K inline edit including selection and diagnostics', () => {
		const prompt = buildInlineEditPrompt({
			instruction: 'Add null guard before accessing user.id',
			relativePath: 'src/auth.ts',
			languageId: 'typescript',
			selectionRange: { startLine: 10, endLine: 15 },
			selectedText: 'export function getId(user?: User) { return user.id; }',
			diagnostics: [{ severity: 'error', message: "'user' is possibly 'undefined'.", line: 10, source: 'ts', code: '18048' }],
		});

		assert.match(prompt, /src\/auth\.ts/);
		assert.match(prompt, /linhas 10-15/);
		assert.match(prompt, /Add null guard/);
		assert.match(prompt, /\[ts:18048\]/);
		assert.match(prompt, /Edite diretamente o arquivo/);
	});

	it('builds a focused PT-BR prompt for Fix with Tarot diagnostics and Explain/Refactor selections', () => {
		const fixPrompt = buildDiagnosticFixPrompt({
			relativePath: 'src/math.ts',
			languageId: 'typescript',
			range: { startLine: 1, endLine: 5 },
			codeSnippet: 'const x: number = "abc";',
			diagnostics: [{ severity: 'error', message: "Type 'string' is not assignable to type 'number'.", line: 1, source: 'ts', code: '2322' }],
		});
		assert.match(fixPrompt, /Corrija os seguintes diagnósticos/);
		assert.match(fixPrompt, /\[ts:2322\]/);

		const explainPrompt = buildSelectionActionPrompt('explain', {
			relativePath: 'src/math.ts',
			languageId: 'typescript',
			range: { startLine: 1, endLine: 3 },
			selectedText: 'const x = a ^ b;',
		});
		assert.match(explainPrompt, /Explique de forma clara/);

		const refactorPrompt = buildSelectionActionPrompt('refactor', {
			relativePath: 'src/math.ts',
			languageId: 'typescript',
			range: { startLine: 1, endLine: 3 },
			selectedText: 'if (a) { if (b) { return true; } } return false;',
		});
		assert.match(refactorPrompt, /Refatore o seguinte trecho/);
	});

	it('extracts a single fenced code block fallback and ignores ambiguous multi-block outputs', () => {
		assert.equal(
			extractSingleFencedCodeBlock('Here is the updated code:\n```ts\nconst ok = true;\n```\nDone.'),
			'const ok = true;',
		);
		assert.equal(
			extractSingleFencedCodeBlock('```ts\na\n```\nand\n```ts\nb\n```'),
			undefined,
		);
		assert.equal(extractSingleFencedCodeBlock('No code blocks here.'), undefined);
	});
});
