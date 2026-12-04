/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

/**
 * TD-45 dispose tests: wraps the global timer functions so a test can assert that every
 * `setTimeout`/`setInterval` a class started was actually cleared by its `dispose()`, instead of
 * only checking that `dispose()` ran without throwing.
 */
export interface TimerSpy {
	/** IDs still outstanding (started but never cleared). Empty means everything was cleared. */
	readonly activeCount: number;
	restore(): void;
}

export function spyOnTimers(): TimerSpy {
	const originalSetTimeout = global.setTimeout;
	const originalSetInterval = global.setInterval;
	const originalClearTimeout = global.clearTimeout;
	const originalClearInterval = global.clearInterval;
	const active = new Set<unknown>();

	global.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
		const id = originalSetTimeout(fn, ms, ...args);
		active.add(id);
		return id;
	}) as typeof global.setTimeout;

	global.setInterval = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
		const id = originalSetInterval(fn, ms, ...args);
		active.add(id);
		return id;
	}) as typeof global.setInterval;

	global.clearTimeout = ((id?: unknown) => {
		active.delete(id);
		return originalClearTimeout(id as never);
	}) as typeof global.clearTimeout;

	global.clearInterval = ((id?: unknown) => {
		active.delete(id);
		return originalClearInterval(id as never);
	}) as typeof global.clearInterval;

	return {
		get activeCount() {
			return active.size;
		},
		restore() {
			for (const id of active) {
				originalClearTimeout(id as never);
			}
			global.setTimeout = originalSetTimeout;
			global.setInterval = originalSetInterval;
			global.clearTimeout = originalClearTimeout;
			global.clearInterval = originalClearInterval;
		},
	};
}
