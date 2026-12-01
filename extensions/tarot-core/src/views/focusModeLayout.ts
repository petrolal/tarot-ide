/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

export type FocusLeftPaneMode = 'expanded' | 'strip';

export interface FocusModeLayoutState {
	readonly leftWidth: number;
	readonly rightWidth: number;
	readonly leftMode: FocusLeftPaneMode;
	readonly rightCollapsed: boolean;
}

export const FOCUS_LAYOUT_STORAGE_KEY = 'tarot.focusMode.layout.v1';
export const FOCUS_PANE_MIN_WIDTH = 200;
export const FOCUS_PANE_MAX_WIDTH = 480;
export const FOCUS_CENTER_MIN_WIDTH = 360;
export const FOCUS_STRIP_WIDTH = 48;

export const DEFAULT_FOCUS_LAYOUT: FocusModeLayoutState = {
	leftWidth: 280,
	rightWidth: 270,
	leftMode: 'expanded',
	rightCollapsed: false,
};

function clampWidth(value: unknown, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.round(Math.min(FOCUS_PANE_MAX_WIDTH, Math.max(FOCUS_PANE_MIN_WIDTH, value)));
}

/**
 * Validates and clamps a persisted or webview-supplied Focus Mode layout object (`M6.9`).
 * Always returns a safe, well-formed `FocusModeLayoutState`.
 */
export function sanitizeFocusModeLayout(raw: unknown): FocusModeLayoutState {
	if (!raw || typeof raw !== 'object') {
		return { ...DEFAULT_FOCUS_LAYOUT };
	}
	const obj = raw as Record<string, unknown>;
	const leftMode: FocusLeftPaneMode = obj.leftMode === 'strip' ? 'strip' : 'expanded';
	return {
		leftWidth: clampWidth(obj.leftWidth, DEFAULT_FOCUS_LAYOUT.leftWidth),
		rightWidth: clampWidth(obj.rightWidth, DEFAULT_FOCUS_LAYOUT.rightWidth),
		leftMode,
		rightCollapsed: Boolean(obj.rightCollapsed),
	};
}

export function toggleLeftPaneMode(current: FocusLeftPaneMode): FocusLeftPaneMode {
	return current === 'expanded' ? 'strip' : 'expanded';
}

/**
 * Computes the next width for the left or right Focus Mode pane during drag or keyboard resize,
 * enforcing `[FOCUS_PANE_MIN_WIDTH, FOCUS_PANE_MAX_WIDTH]` and preserving at least
 * `FOCUS_CENTER_MIN_WIDTH` for the center chat/transcript pane.
 */
export function computeResizedPaneWidth(
	startWidth: number,
	deltaX: number,
	side: 'left' | 'right',
	viewportWidth: number,
	otherPaneOccupiedWidth: number,
): number {
	const raw = side === 'left' ? startWidth + deltaX : startWidth - deltaX;
	const maxAllowedByViewport = Number.isFinite(viewportWidth) && viewportWidth > 0
		? Math.max(FOCUS_PANE_MIN_WIDTH, viewportWidth - otherPaneOccupiedWidth - FOCUS_CENTER_MIN_WIDTH)
		: FOCUS_PANE_MAX_WIDTH;
	const upperBound = Math.min(FOCUS_PANE_MAX_WIDTH, maxAllowedByViewport);
	return Math.round(Math.min(upperBound, Math.max(FOCUS_PANE_MIN_WIDTH, raw)));
}
