/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	formatPreviewDiagnosticForChat,
	inferDevServerPort,
	validateLocalPreviewUrl,
} from '../views/browserPreviewModel';

describe('browserPreviewModel (M6.15)', () => {
	it('accepts strictly local loopback URLs (localhost, 127.0.0.1, [::1]) over http/https', () => {
		const r1 = validateLocalPreviewUrl('http://localhost:3000');
		assert.equal(r1.ok, true);
		if (r1.ok) {
			assert.equal(r1.normalizedUrl, 'http://localhost:3000/');
			assert.equal(r1.port, '3000');
		}

		const r2 = validateLocalPreviewUrl('127.0.0.1:5173/dashboard');
		assert.equal(r2.ok, true);
		if (r2.ok) {
			assert.equal(r2.normalizedUrl, 'http://127.0.0.1:5173/dashboard');
		}

		assert.equal(validateLocalPreviewUrl('https://localhost:8443/').ok, true);
		assert.equal(validateLocalPreviewUrl('http://[::1]:8080/').ok, true);
	});

	it('rejects remote hosts, LAN/metadata IPs, non-http schemes, and embedded credentials', () => {
		assert.equal(validateLocalPreviewUrl('https://evil.example/').ok, false);
		assert.equal(validateLocalPreviewUrl('http://localhost.evil.example:3000/').ok, false);
		assert.equal(validateLocalPreviewUrl('http://192.168.1.10:3000/').ok, false);
		assert.equal(validateLocalPreviewUrl('http://169.254.169.254/latest/meta-data/').ok, false);
		assert.equal(validateLocalPreviewUrl('file:///etc/passwd').ok, false);
		assert.equal(validateLocalPreviewUrl('javascript:alert(1)').ok, false);
		assert.equal(validateLocalPreviewUrl('http://user:pass@localhost:3000/').ok, false);
		assert.equal(validateLocalPreviewUrl('').ok, false);
	});

	it('infers dev server ports from common framework scripts and explicit flags', () => {
		assert.equal(inferDevServerPort('vite'), 5173);
		assert.equal(inferDevServerPort('next dev -p 4000'), 4000);
		assert.equal(inferDevServerPort('vite --port 5175'), 5175);
		assert.equal(inferDevServerPort('storybook dev'), 6006);
		assert.equal(inferDevServerPort('astro dev'), 4321);
		assert.equal(inferDevServerPort('node server.js'), 3000);
	});

	it('formats preview URL, viewport, note and console entries for the agent composer', () => {
		const md = formatPreviewDiagnosticForChat(
			'http://localhost:5173/',
			'Mobile (390px)',
			[
				{ level: 'error', message: 'TypeError: Cannot read properties of undefined', source: 'iframe', timestamp: '2026-12-01T16:00:00Z' },
			],
			'Header overflows on mobile',
		);
		assert.ok(md.includes('http://localhost:5173/'));
		assert.ok(md.includes('Mobile (390px)'));
		assert.ok(md.includes('Header overflows on mobile'));
		assert.ok(md.includes('[ERROR]'));
		assert.ok(md.includes('TypeError: Cannot read properties of undefined'));
	});
});
