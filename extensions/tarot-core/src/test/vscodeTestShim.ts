/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Plain `require` on purpose: `import * as nodeModule from 'node:module'` compiles through
// TS's `__importStar` helper, which snapshots the module into an object with getter-only
// properties — `nodeModule._load = ...` below then throws "has only a getter".
import nodeModule = require('node:module');

/**
 * `agents/adapters/*.ts` only touch the real `vscode` module at runtime for `vscode.l10n.t(...)`
 * (every other reference, e.g. `vscode.CancellationToken`, is a type and is erased by `tsc`) —
 * but that one call is enough to throw outside the extension host, which is why the adapters
 * themselves were never covered by `node --test` before TD-42 (only their pure, vscode-free
 * stream parsers were). Importing this module FIRST in a contract test file patches
 * `Module._load` so every later `require('vscode')` — including the one inside the compiled
 * adapter under test — resolves to this stub instead of throwing `MODULE_NOT_FOUND`.
 */
function formatL10n(message: string, ...args: unknown[]): string {
	return message.replace(/\{(\d+)\}/g, (match, index) => {
		const value = args[Number(index)];
		return value === undefined ? match : String(value);
	});
}

const vscodeStub = {
	l10n: { t: formatL10n },
};

interface LegacyModuleLoader {
	_load(request: string, parent: unknown, isMain: boolean): unknown;
}

const moduleLoader = nodeModule as unknown as LegacyModuleLoader;
if (moduleLoader._load.name !== 'tarotVscodeShimLoad') {
	const originalLoad = moduleLoader._load;
	function tarotVscodeShimLoad(request: string, parent: unknown, isMain: boolean): unknown {
		if (request === 'vscode') {
			return vscodeStub;
		}
		return originalLoad.call(moduleLoader, request, parent, isMain);
	}
	moduleLoader._load = tarotVscodeShimLoad;
}
