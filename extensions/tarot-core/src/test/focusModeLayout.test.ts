/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	computeResizedPaneWidth,
	DEFAULT_FOCUS_LAYOUT,
	FOCUS_PANE_MAX_WIDTH,
	FOCUS_PANE_MIN_WIDTH,
	sanitizeFocusModeLayout,
	toggleLeftPaneMode,
} from '../views/focusModeLayout';

describe('focusModeLayout (M6.9)', () => {
	it('returns defaults when persisted payload is missing or invalid', () => {
		assert.deepEqual(sanitizeFocusModeLayout(undefined), DEFAULT_FOCUS_LAYOUT);
		assert.deepEqual(sanitizeFocusModeLayout(null), DEFAULT_FOCUS_LAYOUT);
		assert.deepEqual(sanitizeFocusModeLayout('invalid'), DEFAULT_FOCUS_LAYOUT);
	});

	it('clamps widths into safe bounds and sanitizes enum/boolean fields', () => {
		const sanitized = sanitizeFocusModeLayout({
			leftWidth: 50,
			rightWidth: 9999,
			leftMode: 'strip',
			rightCollapsed: 1,
		});
		assert.equal(sanitized.leftWidth, FOCUS_PANE_MIN_WIDTH);
		assert.equal(sanitized.rightWidth, FOCUS_PANE_MAX_WIDTH);
		assert.equal(sanitized.leftMode, 'strip');
		assert.equal(sanitized.rightCollapsed, true);

		const nanFallback = sanitizeFocusModeLayout({
			leftWidth: Number.NaN,
			rightWidth: Number.POSITIVE_INFINITY,
			leftMode: 'unknown',
			rightCollapsed: false,
		});
		assert.equal(nanFallback.leftWidth, DEFAULT_FOCUS_LAYOUT.leftWidth);
		assert.equal(nanFallback.rightWidth, DEFAULT_FOCUS_LAYOUT.rightWidth);
		assert.equal(nanFallback.leftMode, 'expanded');
		assert.equal(nanFallback.rightCollapsed, false);
	});

	it('toggles left pane mode between expanded and icon strip', () => {
		assert.equal(toggleLeftPaneMode('expanded'), 'strip');
		assert.equal(toggleLeftPaneMode('strip'), 'expanded');
	});

	it('computes left and right drag resize widths while preserving center pane space', () => {
		// Left handle drags right (+60px)
		assert.equal(computeResizedPaneWidth(280, 60, 'left', 1400, 270), 340);
		// Right handle drags left (-60px widens right pane)
		assert.equal(computeResizedPaneWidth(270, -60, 'right', 1400, 280), 330);
		// Tight viewport (900px) with other pane occupying 280px leaves max 900 - 280 - 360 = 260px
		assert.equal(computeResizedPaneWidth(240, -200, 'right', 900, 280), 260);
		// Never shrinks below FOCUS_PANE_MIN_WIDTH
		assert.equal(computeResizedPaneWidth(240, -200, 'left', 1400, 270), FOCUS_PANE_MIN_WIDTH);
	});
});
