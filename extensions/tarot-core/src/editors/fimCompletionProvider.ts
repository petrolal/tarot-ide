/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { FimProviderKind } from '../config/tarotConfig';

export interface FimContextWindow {
	readonly prefix: string;
	readonly suffix: string;
}

/**
 * Extracts the prefix/suffix text around the cursor for a Fill-in-the-Middle request,
 * capping each side to `maxChars` so the request body and prompt stay bounded regardless
 * of file size.
 */
export function extractFimContextWindow(fullText: string, offset: number, maxChars: number): FimContextWindow {
	const cap = Math.max(1, maxChars);
	const prefixStart = Math.max(0, offset - cap);
	const suffixEnd = Math.min(fullText.length, offset + cap);
	return {
		prefix: fullText.slice(prefixStart, offset),
		suffix: fullText.slice(offset, suffixEnd),
	};
}

/**
 * Builds the raw FIM prompt for Ollama's `/api/generate`, picking the token convention the
 * target model family actually understands — getting this wrong produces garbage completions
 * rather than an error, so model-name sniffing is deliberate instead of a single default.
 */
export function buildFimPrompt(prefix: string, suffix: string, model: string): string {
	const lower = model.toLowerCase();
	if (lower.includes('deepseek')) {
		return `<｜fim▁begin｜>${prefix}<｜fim▁hole｜>${suffix}<｜fim▁end｜>`;
	}
	if (lower.includes('codellama') || lower.includes('code-llama')) {
		return `<PRE> ${prefix} <SUF>${suffix} <MID>`;
	}
	// qwen2.5-coder and most other modern "-coder" models trained on this convention.
	return `<|fim_prefix|>${prefix}<|fim_suffix|>${suffix}<|fim_middle|>`;
}

const KNOWN_STOP_TOKENS = [
	'<|endoftext|>', '<|fim_pad|>', '<|fim_prefix|>', '<|fim_suffix|>', '<|fim_middle|>',
	'<｜end▁of▁sentence｜>', '<｜fim▁begin｜>', '<｜fim▁hole｜>', '<｜fim▁end｜>',
	'<EOT>', '<PRE>', '<SUF>', '<MID>',
];

const MAX_COMPLETION_CHARS = 400;

/**
 * Cleans a raw FIM completion before it becomes ghost text: strips any stop/special token the
 * model echoed back, trims an accidental re-generation of text that already exists right after
 * the cursor (a common small-model failure mode), and caps runaway length.
 */
export function sanitizeFimCompletion(raw: string, suffix: string): string {
	let text = raw;
	for (const token of KNOWN_STOP_TOKENS) {
		const idx = text.indexOf(token);
		if (idx !== -1) {
			text = text.slice(0, idx);
		}
	}
	text = text.replace(/\r\n/g, '\n');
	if (text.length === 0) {
		return '';
	}
	// If the model regenerated the start of what already follows the cursor, drop the overlap.
	const trimmedSuffixStart = suffix.slice(0, Math.min(suffix.length, text.length));
	if (trimmedSuffixStart.length > 0 && text.endsWith(trimmedSuffixStart)) {
		text = text.slice(0, text.length - trimmedSuffixStart.length);
	}
	if (text.length > MAX_COMPLETION_CHARS) {
		text = text.slice(0, MAX_COMPLETION_CHARS);
	}
	return text;
}

/** Request body for Ollama's `/api/generate` (non-streaming, raw-prompt FIM mode). */
export function buildOllamaRequestBody(model: string, prompt: string): Record<string, unknown> {
	return { model, prompt, stream: false, raw: true, options: { num_predict: 128 } };
}

/** Parses Ollama's `/api/generate` JSON response, tolerating missing/unexpected fields. */
export function parseOllamaResponseText(body: unknown): string {
	if (body && typeof body === 'object' && typeof (body as { response?: unknown }).response === 'string') {
		return (body as { response: string }).response;
	}
	return '';
}

/**
 * Request body for an OpenAI-compatible local server's legacy `/v1/completions` endpoint with
 * the `suffix` FIM extension (supported by llama.cpp server, vLLM, and LM Studio) — never the
 * real api.openai.com, which this endpoint is never allowed to resolve to (local-only, below).
 */
export function buildOpenAiCompatibleRequestBody(model: string, prefix: string, suffix: string): Record<string, unknown> {
	return { model, prompt: prefix, suffix, max_tokens: 128, stream: false, temperature: 0.2 };
}

/** Parses an OpenAI-compatible `/v1/completions` JSON response, tolerating missing fields. */
export function parseOpenAiCompatibleResponseText(body: unknown): string {
	const choices = body && typeof body === 'object' ? (body as { choices?: unknown }).choices : undefined;
	if (Array.isArray(choices) && choices.length > 0) {
		const text = (choices[0] as { text?: unknown })?.text;
		if (typeof text === 'string') {
			return text;
		}
	}
	return '';
}

/** Builds the request URL for a given provider kind against the validated local endpoint origin. */
export function buildFimRequestUrl(normalizedEndpoint: string, provider: FimProviderKind): string {
	const base = normalizedEndpoint.replace(/\/+$/, '');
	return provider === 'ollama' ? `${base}/api/generate` : `${base}/v1/completions`;
}
