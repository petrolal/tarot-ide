/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

export interface BrowserConsoleEntry {
	readonly level: 'error' | 'warn' | 'log';
	readonly message: string;
	readonly source?: string;
	readonly timestamp: string;
}

export type LocalPreviewUrlValidation =
	| { readonly ok: true; readonly normalizedUrl: string; readonly host: string; readonly port: string }
	| { readonly ok: false; readonly reason: string };

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Strictly validates that a Browser Preview URL targets only a local loopback origin
 * (`localhost`, `127.0.0.1`, or `[::1]`) over `http:` or `https:` with no embedded credentials (`M6.15`).
 */
export function validateLocalPreviewUrl(rawInput: string): LocalPreviewUrlValidation {
	const trimmed = rawInput.trim();
	if (!trimmed) {
		return { ok: false, reason: 'URL cannot be empty.' };
	}
	const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
		? trimmed
		: `http://${trimmed}`;

	let parsed: URL;
	try {
		parsed = new URL(withScheme);
	} catch {
		return { ok: false, reason: 'Invalid URL syntax.' };
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return { ok: false, reason: `Unsupported protocol "${parsed.protocol}". Only http: and https: are allowed.` };
	}
	if (parsed.username || parsed.password) {
		return { ok: false, reason: 'Credentials in preview URLs are not allowed.' };
	}
	const host = parsed.hostname.toLowerCase();
	if (!ALLOWED_LOCAL_HOSTS.has(host)) {
		return { ok: false, reason: `Host "${parsed.hostname}" is not local. Preview is restricted to localhost / 127.0.0.1 / [::1].` };
	}
	if (parsed.port) {
		const portNum = Number.parseInt(parsed.port, 10);
		if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
			return { ok: false, reason: `Invalid port "${parsed.port}".` };
		}
	}

	return {
		ok: true,
		normalizedUrl: parsed.toString(),
		host,
		port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80'),
	};
}

/**
 * Infers a likely localhost port from a `package.json` dev script command so the Preview
 * picker can suggest ready-to-open local URLs.
 */
export function inferDevServerPort(scriptCommand: string): number {
	const explicitPort = /(?:--port|-p|PORT=)\s*=?\s*(\d{2,5})\b/i.exec(scriptCommand);
	if (explicitPort) {
		const n = Number.parseInt(explicitPort[1], 10);
		if (n >= 1 && n <= 65535) {
			return n;
		}
	}
	const lower = scriptCommand.toLowerCase();
	if (lower.includes('vite')) {
		return 5173;
	}
	if (lower.includes('astro')) {
		return 4321;
	}
	if (lower.includes('storybook')) {
		return 6006;
	}
	if (lower.includes('ng serve') || lower.includes('angular')) {
		return 4200;
	}
	if (lower.includes('webpack') || lower.includes('rspack')) {
		return 8080;
	}
	return 3000;
}

/**
 * Formats the active Browser Preview state and captured console/runtime diagnostics as a
 * clean context block ready to attach to the Tarot Agent composer (`M6.15`).
 */
export function formatPreviewDiagnosticForChat(
	url: string,
	viewportLabel: string,
	entries: readonly BrowserConsoleEntry[],
	manualNote?: string,
): string {
	const lines: string[] = [
		`### Live Browser Preview Context`,
		`- **URL:** \`${url}\``,
		`- **Viewport:** ${viewportLabel}`,
	];
	if (manualNote?.trim()) {
		lines.push('', '#### User Note', manualNote.trim());
	}
	if (entries.length === 0) {
		lines.push('', '_No console errors captured yet._');
	} else {
		lines.push('', `#### Console / Runtime Diagnostics (${entries.length})`);
		for (const e of entries.slice(-40)) {
			const src = e.source ? ` (${e.source})` : '';
			lines.push(`- **[${e.level.toUpperCase()}]**${src} ${e.message}`);
		}
	}
	return lines.join('\n');
}
