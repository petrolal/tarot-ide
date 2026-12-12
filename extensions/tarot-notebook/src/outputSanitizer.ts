/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

const ANSI_ESCAPE_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
const SCRIPT_TAG_RE = /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi;
const EVENT_HANDLER_RE = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const JAVASCRIPT_URI_RE = /(href|src)\s*=\s*(?:"javascript:[^"]*"|'javascript:[^']*')/gi;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_ESCAPE_RE, '');
}

/**
 * Strips executable `<script>` tags, inline `on*` event attributes, and `javascript:` URIs
 * from rich HTML/SVG notebook outputs before sandboxed rendering.
 */
export function sanitizeNotebookHtml(html: string): string {
	return html
		.replace(SCRIPT_TAG_RE, '')
		.replace(EVENT_HANDLER_RE, '')
		.replace(JAVASCRIPT_URI_RE, '$1="#"');
}

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
