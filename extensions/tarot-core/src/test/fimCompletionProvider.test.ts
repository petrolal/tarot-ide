/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildFimPrompt,
	buildFimRequestUrl,
	buildOllamaRequestBody,
	buildOpenAiCompatibleRequestBody,
	extractFimContextWindow,
	parseOllamaResponseText,
	parseOpenAiCompatibleResponseText,
	sanitizeFimCompletion,
} from '../editors/fimCompletionProvider';
import { validateLocalPreviewUrl } from '../views/browserPreviewModel';

describe('fimCompletionProvider (M6.22)', () => {
	it('extracts a bounded prefix/suffix window around the cursor offset', () => {
		const text = `${'a'.repeat(20)}CURSOR${'b'.repeat(20)}`;
		const offset = 20;
		const window = extractFimContextWindow(text, offset, 10);
		assert.equal(window.prefix, 'a'.repeat(10));
		assert.equal(window.suffix, `CURSOR${'b'.repeat(4)}`);
	});

	it('never exceeds document bounds when near the start or end of the file', () => {
		const text = 'short';
		const atStart = extractFimContextWindow(text, 0, 100);
		assert.equal(atStart.prefix, '');
		assert.equal(atStart.suffix, 'short');

		const atEnd = extractFimContextWindow(text, text.length, 100);
		assert.equal(atEnd.prefix, 'short');
		assert.equal(atEnd.suffix, '');
	});

	it('picks the right FIM token convention per model family', () => {
		assert.equal(buildFimPrompt('pre', 'suf', 'qwen2.5-coder:7b'), '<|fim_prefix|>pre<|fim_suffix|>suf<|fim_middle|>');
		assert.equal(buildFimPrompt('pre', 'suf', 'deepseek-coder:6.7b'), '<｜fim▁begin｜>pre<｜fim▁hole｜>suf<｜fim▁end｜>');
		assert.equal(buildFimPrompt('pre', 'suf', 'codellama:13b'), '<PRE> pre <SUF>suf <MID>');
		assert.equal(buildFimPrompt('pre', 'suf', 'some-other-model'), '<|fim_prefix|>pre<|fim_suffix|>suf<|fim_middle|>');
	});

	it('strips stop/special tokens the model echoed back', () => {
		assert.equal(sanitizeFimCompletion('return 1;<|endoftext|>garbage', ''), 'return 1;');
		assert.equal(sanitizeFimCompletion('foo()<｜end▁of▁sentence｜>', ''), 'foo()');
	});

	it('trims an accidental re-generation of text that already follows the cursor', () => {
		const suffix = ')\n}\n';
		assert.equal(sanitizeFimCompletion('console.log("hi")\n}\n', suffix), 'console.log("hi"');
	});

	it('caps runaway completions to a safe maximum length', () => {
		const huge = 'x'.repeat(5000);
		const cleaned = sanitizeFimCompletion(huge, '');
		assert.ok(cleaned.length <= 400);
	});

	it('returns an empty string for pure-noise/empty completions', () => {
		assert.equal(sanitizeFimCompletion('', ''), '');
		assert.equal(sanitizeFimCompletion('<|endoftext|>', ''), '');
	});

	it('builds the Ollama /api/generate request body and parses its response', () => {
		const body = buildOllamaRequestBody('qwen2.5-coder:7b', 'PROMPT');
		assert.equal(body.model, 'qwen2.5-coder:7b');
		assert.equal(body.prompt, 'PROMPT');
		assert.equal(body.stream, false);

		assert.equal(parseOllamaResponseText({ response: 'hello' }), 'hello');
		assert.equal(parseOllamaResponseText({}), '');
		assert.equal(parseOllamaResponseText(null), '');
		assert.equal(parseOllamaResponseText('not an object'), '');
	});

	it('builds the OpenAI-compatible /v1/completions request body and parses its response', () => {
		const body = buildOpenAiCompatibleRequestBody('deepseek-coder:6.7b', 'PRE', 'SUF');
		assert.equal(body.prompt, 'PRE');
		assert.equal(body.suffix, 'SUF');

		assert.equal(parseOpenAiCompatibleResponseText({ choices: [{ text: 'done' }] }), 'done');
		assert.equal(parseOpenAiCompatibleResponseText({ choices: [] }), '');
		assert.equal(parseOpenAiCompatibleResponseText({}), '');
	});

	it('builds the correct request URL per provider, tolerating a trailing slash', () => {
		assert.equal(buildFimRequestUrl('http://127.0.0.1:11434', 'ollama'), 'http://127.0.0.1:11434/api/generate');
		assert.equal(buildFimRequestUrl('http://127.0.0.1:11434/', 'ollama'), 'http://127.0.0.1:11434/api/generate');
		assert.equal(buildFimRequestUrl('http://127.0.0.1:8080', 'openai-compatible'), 'http://127.0.0.1:8080/v1/completions');
	});

	it('rejects any non-local endpoint via the shared local-only validator (M6.15 reuse — anti-SSRF)', () => {
		assert.equal(validateLocalPreviewUrl('http://127.0.0.1:11434').ok, true);
		assert.equal(validateLocalPreviewUrl('http://localhost:11434').ok, true);
		assert.equal(validateLocalPreviewUrl('https://api.openai.com').ok, false);
		assert.equal(validateLocalPreviewUrl('http://169.254.169.254').ok, false);
		assert.equal(validateLocalPreviewUrl('http://my-lan-ollama-box:11434').ok, false);
	});
});
