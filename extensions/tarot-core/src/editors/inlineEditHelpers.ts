/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { PermissionRule } from '../permissions/permissionTypes';

export interface InlineEditRange {
	/** 1-based start line (inclusive). */
	readonly startLine: number;
	/** 1-based end line (inclusive). */
	readonly endLine: number;
}

export interface InlineDiagnosticItem {
	readonly severity: 'error' | 'warning' | 'info' | 'hint';
	readonly message: string;
	readonly line: number;
	readonly source?: string;
	readonly code?: string;
}

export interface InlineEditPromptParams {
	readonly instruction: string;
	readonly relativePath: string;
	readonly languageId: string;
	readonly selectionRange?: InlineEditRange;
	readonly selectedText?: string;
	readonly diagnostics?: readonly InlineDiagnosticItem[];
}

export interface DiagnosticFixPromptParams {
	readonly relativePath: string;
	readonly languageId: string;
	readonly range: InlineEditRange;
	readonly codeSnippet: string;
	readonly diagnostics: readonly InlineDiagnosticItem[];
}

export interface SelectionActionPromptParams {
	readonly relativePath: string;
	readonly languageId: string;
	readonly range: InlineEditRange;
	readonly selectedText: string;
}

export interface InlineEditAccessDecision {
	readonly allowed: boolean;
	readonly reason?: 'untrusted_workspace' | 'permission_denied';
}

/**
 * Pure gate verifying Workspace Trust and `fs_write` policy before running an inline edit (M6.3).
 */
export function evaluateInlineEditAccess(
	trusted: boolean,
	fsWriteEffect: PermissionRule['effect'],
): InlineEditAccessDecision {
	if (!trusted) {
		return { allowed: false, reason: 'untrusted_workspace' };
	}
	if (fsWriteEffect === 'deny') {
		return { allowed: false, reason: 'permission_denied' };
	}
	return { allowed: true };
}

/**
 * Builds the PT-BR agent prompt for `Ctrl+K` Inline Quick Edit (AGENTS.md §2e).
 */
export function buildInlineEditPrompt(params: InlineEditPromptParams): string {
	const lines: string[] = [
		`Aplique a seguinte edição cirúrgica diretamente no arquivo \`${params.relativePath}\`:`,
		'',
		`**Instrução:** ${params.instruction.trim()}`,
	];

	if (params.selectionRange && params.selectedText && params.selectedText.trim().length > 0) {
		lines.push(
			'',
			`**Trecho selecionado (linhas ${params.selectionRange.startLine}-${params.selectionRange.endLine}):**`,
			`\`\`\`${params.languageId}`,
			params.selectedText,
			'```',
		);
	}

	if (params.diagnostics && params.diagnostics.length > 0) {
		lines.push('', '**Diagnósticos relevantes neste trecho:**');
		for (const d of params.diagnostics) {
			const src = d.source ? ` [${d.source}${d.code ? `:${d.code}` : ''}]` : '';
			lines.push(`- Linha ${d.line} (${d.severity})${src}: ${d.message}`);
		}
	}

	lines.push(
		'',
		'Regras:',
		`- Edite diretamente o arquivo \`${params.relativePath}\` em disco com a menor alteração necessária.`,
		'- Preserve estilo, tipagem, imports e formatação existentes.',
		'- Não modifique arquivos não relacionados à instrução.',
	);

	return lines.join('\n');
}

/**
 * Builds the PT-BR agent prompt for the `✦ Fix with Tarot` Quick Fix CodeAction (AGENTS.md §2e).
 */
export function buildDiagnosticFixPrompt(params: DiagnosticFixPromptParams): string {
	const diagSummary = params.diagnostics.map(d => {
		const src = d.source ? ` [${d.source}${d.code ? `:${d.code}` : ''}]` : '';
		return `- Linha ${d.line} (${d.severity})${src}: ${d.message}`;
	}).join('\n');

	return [
		`Corrija os seguintes diagnósticos no arquivo \`${params.relativePath}\` (linhas ${params.range.startLine}-${params.range.endLine}):`,
		'',
		diagSummary,
		'',
		'**Trecho atual:**',
		`\`\`\`${params.languageId}`,
		params.codeSnippet,
		'```',
		'',
		'Regras:',
		`- Aplique a correção diretamente em \`${params.relativePath}\` com o menor diff necessário.`,
		'- Garanta que o erro/aviso seja resolvido sem quebrar comportamento existente.',
	].join('\n');
}

/**
 * Builds the PT-BR prompt for `✦ Explain with Tarot` or `✦ Refactor with Tarot` CodeActions.
 */
export function buildSelectionActionPrompt(
	kind: 'explain' | 'refactor',
	params: SelectionActionPromptParams,
): string {
	const header = kind === 'explain'
		? `Explique de forma clara e objetiva o seguinte trecho de \`${params.relativePath}\` (linhas ${params.range.startLine}-${params.range.endLine}), apontando propósito, fluxo e eventuais riscos:`
		: `Refatore o seguinte trecho de \`${params.relativePath}\` (linhas ${params.range.startLine}-${params.range.endLine}) para melhorar legibilidade, manutenibilidade e segurança sem alterar o comportamento externo:`;

	return [
		header,
		'',
		`\`\`\`${params.languageId}`,
		params.selectedText,
		'```',
	].join('\n');
}

/**
 * Fallback extractor when a read-only CLI returns a single fenced code block instead of
 * editing the file directly on disk.
 */
export function extractSingleFencedCodeBlock(rawOutput: string): string | undefined {
	const matches = [...rawOutput.matchAll(/```[^\n]*\n([\s\S]*?)```/g)];
	if (matches.length !== 1) {
		return undefined;
	}
	const body = matches[0][1];
	return body !== undefined ? body.replace(/\n$/, '') : undefined;
}
