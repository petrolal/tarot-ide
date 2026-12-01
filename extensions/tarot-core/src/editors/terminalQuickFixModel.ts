/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

export interface TerminalErrorContext {
	readonly commandLine: string;
	readonly outputLines: readonly string[];
	readonly matchedLine?: string;
}

const MAX_OUTPUT_LINES = 60;
const MAX_OUTPUT_CHARS = 6_000;
const MAX_STACK_FILES = 8;

const FILE_REF_PATTERNS: readonly RegExp[] = [
	// TypeScript / Node / Go / Rust: path/to/file.ts:12:5 or (path/to/file.ts:12:5)
	/(?:^|[\s(])((?:[A-Za-z]:)?[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py|rs|go|java|kt|cs|cpp|c|h|rb|php|vue|svelte|json))(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))/g,
	// Python traceback: File "path/to/file.py", line 42
	/File\s+"([^"]+\.py)",\s+line\s+(\d+)/g,
];

function shouldIgnoreStackPath(filePath: string): boolean {
	const norm = filePath.replace(/\\/g, '/');
	return (
		norm.includes('node_modules/')
		|| norm.startsWith('node:')
		|| norm.includes('internal/')
		|| norm.startsWith('http://')
		|| norm.startsWith('https://')
	);
}

/**
 * Extracts unique workspace-relevant file references (with line numbers) from terminal error
 * output and stack traces (M6.19).
 */
export function extractStackTraceFiles(outputLines: readonly string[]): readonly string[] {
	const seen = new Set<string>();
	const refs: string[] = [];

	for (const line of outputLines) {
		for (const pattern of FILE_REF_PATTERNS) {
			pattern.lastIndex = 0;
			for (const match of line.matchAll(pattern)) {
				const rawPath = match[1]?.trim();
				if (!rawPath || shouldIgnoreStackPath(rawPath)) {
					continue;
				}
				const lineNum = match[2] ?? match[4];
				const ref = lineNum ? `${rawPath}:${lineNum}` : rawPath;
				if (!seen.has(ref)) {
					seen.add(ref);
					refs.push(ref);
					if (refs.length >= MAX_STACK_FILES) {
						return refs;
					}
				}
			}
		}
	}

	return refs;
}

/**
 * Builds a focused PT-BR prompt (AGENTS.md §2e) for fixing a failed terminal command
 * triggered from `TarotTerminalQuickFixProvider` (M6.19).
 */
export function buildTerminalFixPrompt(context: TerminalErrorContext): string {
	const trimmedLines = context.outputLines
		.map(l => l.trimEnd())
		.filter((l, idx, arr) => l.length > 0 || (idx > 0 && idx < arr.length - 1));

	const tailLines = trimmedLines.slice(-MAX_OUTPUT_LINES);
	let outputBlock = tailLines.join('\n');
	if (outputBlock.length > MAX_OUTPUT_CHARS) {
		outputBlock = `…(truncado)\n${outputBlock.slice(-MAX_OUTPUT_CHARS)}`;
	}
	if (!outputBlock && context.matchedLine) {
		outputBlock = context.matchedLine;
	}

	const stackFiles = extractStackTraceFiles(tailLines);

	const parts: string[] = [
		'O comando abaixo falhou no terminal integrado. Analise o erro e corrija a causa raiz:',
		'',
		'**Comando:**',
		'```bash',
		context.commandLine.trim() || '(comando não informado)',
		'```',
	];

	if (outputBlock) {
		parts.push('', '**Saída de erro:**', '```', outputBlock, '```');
	}

	if (stackFiles.length > 0) {
		parts.push('', '**Arquivos citados no stack trace / diagnóstico:**');
		for (const ref of stackFiles) {
			parts.push(`- \`${ref}\``);
		}
	}

	parts.push('', 'Por favor, diagnostique o erro, aplique a correção necessária nos arquivos afetados e indique como validar.');
	return parts.join('\n');
}
