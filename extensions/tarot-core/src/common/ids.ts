/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';

/** Generates a 128-bit base64 cryptographic nonce for webview CSP headers. */
export function createNonce(): string {
	return crypto.randomBytes(16).toString('base64');
}

/** Normalizes a free-form identifier into a filesystem-safe lowercase slug. */
export function sanitizeSlug(raw: string): string {
	return raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^\.+/, '');
}
