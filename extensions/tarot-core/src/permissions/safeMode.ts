/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

/**
 * Environment variable that boots Tarot IDE in Safe Mode (`TAROT_SAFE_MODE=1` / `true`).
 * Disables loading or executing `AGENTS.md`, Steering, Hooks, MCP, Skills, Powers, and Custom
 * Agents from `.tarot/` (and `~/.tarot/`) until the user explicitly confirms exiting Safe Mode.
 */
export const SAFE_MODE_ENV_VAR = 'TAROT_SAFE_MODE';

export type SafeModeSource = 'off' | 'env' | 'setting' | 'command';

export interface SafeModeState {
	readonly active: boolean;
	readonly source: SafeModeSource;
	/** `true` when `TAROT_SAFE_MODE` was truthy in the process environment at startup. */
	readonly envActivated: boolean;
	readonly activatedAt?: string;
}

export interface SafeModeDisableResult {
	readonly ok: boolean;
	readonly reason?: 'not-active' | 'confirmation-required';
}

const TRUTHY_ENV_VALUES = new Set(['1', 'true', 'yes', 'on']);

/** Parses `TAROT_SAFE_MODE` from an environment dictionary. Pure — unit-testable. */
export function parseSafeModeEnvFlag(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
	const raw = env[SAFE_MODE_ENV_VAR];
	if (typeof raw !== 'string') {
		return false;
	}
	return TRUTHY_ENV_VALUES.has(raw.trim().toLowerCase());
}

/**
 * Pure state machine for Tarot Safe Mode (`M6.33`):
 * - Boots active when either `TAROT_SAFE_MODE` is truthy or `settingEnabled === true`.
 * - Enabling Safe Mode (`enable`) always takes effect immediately with no friction.
 * - Exiting Safe Mode (`disable`) **strictly requires explicit user confirmation** (`confirmed: true`)
 *   and never deactivates automatically on setting changes or workspace reloads.
 */
export class TarotSafeModeController {
	private state: SafeModeState;
	private readonly listeners = new Set<(state: SafeModeState) => void>();

	constructor(options?: {
		readonly env?: Readonly<Record<string, string | undefined>>;
		readonly settingEnabled?: boolean;
		readonly now?: () => Date;
	}) {
		const envActivated = parseSafeModeEnvFlag(options?.env ?? process.env);
		const settingEnabled = options?.settingEnabled === true;
		const nowIso = (options?.now ? options.now() : new Date()).toISOString();

		if (envActivated) {
			this.state = { active: true, source: 'env', envActivated: true, activatedAt: nowIso };
		} else if (settingEnabled) {
			this.state = { active: true, source: 'setting', envActivated: false, activatedAt: nowIso };
		} else {
			this.state = { active: false, source: 'off', envActivated: false };
		}
	}

	getState(): SafeModeState {
		return this.state;
	}

	isActive(): boolean {
		return this.state.active;
	}

	onDidChange(listener: (state: SafeModeState) => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	enable(source: 'setting' | 'command' = 'command', now: () => Date = () => new Date()): boolean {
		if (this.state.active) {
			return false;
		}
		this.state = {
			active: true,
			source,
			envActivated: this.state.envActivated,
			activatedAt: now().toISOString(),
		};
		this.emit();
		return true;
	}

	/**
	 * Exits Safe Mode ONLY when `confirmed === true` (DoD: never reactivate `.tarot/` loading
	 * automatically without explicit user confirmation).
	 */
	disable(options: { readonly confirmed: boolean }): SafeModeDisableResult {
		if (!this.state.active) {
			return { ok: false, reason: 'not-active' };
		}
		if (options.confirmed !== true) {
			return { ok: false, reason: 'confirmation-required' };
		}
		this.state = {
			active: false,
			source: 'off',
			envActivated: this.state.envActivated,
		};
		this.emit();
		return { ok: true };
	}

	/**
	 * Applies an external setting change (`tarot.safeMode`): turning Safe Mode ON takes effect
	 * immediately, whereas turning it OFF never silently deactivates Safe Mode without explicit
	 * user confirmation (returns `'needs-confirmation'` so the UI can prompt).
	 */
	syncFromSetting(settingEnabled: boolean): 'enabled' | 'unchanged' | 'needs-confirmation' {
		if (settingEnabled) {
			return this.enable('setting') ? 'enabled' : 'unchanged';
		}
		if (this.state.active) {
			return 'needs-confirmation';
		}
		return 'unchanged';
	}

	private emit(): void {
		for (const listener of this.listeners) {
			try {
				listener(this.state);
			} catch {
				// Listener failure must never block Safe Mode transitions
			}
		}
	}
}

let activeController: TarotSafeModeController | undefined;

/**
 * Registers the process-wide `TarotSafeModeController` (called once on extension activation,
 * or in unit tests with a `try/finally` reset).
 */
export function setTarotSafeModeController(controller: TarotSafeModeController | undefined): void {
	activeController = controller;
}

/**
 * Defense-in-depth runtime check consulted directly by Hooks, Steering, MCP, Skills, Powers,
 * Custom Agents, and Permissions services. When `true`, no `.tarot/` artifact may be read or
 * executed — even if a caller forgets to pass an explicit flag.
 */
export function isTarotSafeModeActive(): boolean {
	if (activeController) {
		return activeController.isActive();
	}
	return parseSafeModeEnvFlag(process.env);
}
