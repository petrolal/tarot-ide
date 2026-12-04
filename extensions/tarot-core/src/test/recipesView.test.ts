/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RecipesTreeProvider, TarotRecipePreviewPanel } from '../views/recipesView';
import { resetVscodeMockTracking, trackedWatchers } from './vscodeViewTestShim';

const fakeRecipeLoader = { discover: async () => ({ recipes: [] }) } as unknown as import('../workflows/recipeLoader').TarotRecipeLoader;
const fakeExtensionUri = { fsPath: '/fake/ext', scheme: 'file' } as unknown as import('vscode').Uri;

describe('RecipesTreeProvider dispose (TD-45)', () => {
	it('disposes its FileSystemWatcher and event emitter', () => {
		resetVscodeMockTracking();
		const provider = new RecipesTreeProvider(fakeRecipeLoader, fakeExtensionUri);
		assert.equal(trackedWatchers.length, 1);
		assert.equal(trackedWatchers[0].disposed, false);

		provider.dispose();

		assert.equal(trackedWatchers[0].disposed, true, 'dispose() must dispose the FileSystemWatcher');
	});
});

describe('TarotRecipePreviewPanel dispose (TD-45)', () => {
	it('disposes the underlying webview panel when one was opened', () => {
		const panel = new TarotRecipePreviewPanel(() => { /* onCustomized */ });
		panel.show({
			name: 'demo',
			scope: 'bundled',
			sourceFile: '/fake/demo.workflow.json',
			recipe: { steps: [] },
		} as unknown as import('../workflows/workflowTypes').LoadedRecipe);

		const innerPanel = (panel as unknown as { panel?: { disposed: boolean } }).panel;
		assert.ok(innerPanel, 'show() should have created the webview panel');
		assert.equal(innerPanel!.disposed, false);

		panel.dispose();

		assert.equal(innerPanel!.disposed, true, 'dispose() must dispose the open webview panel');
	});

	it('is safe to dispose() when no panel was ever opened', () => {
		const panel = new TarotRecipePreviewPanel(() => { /* onCustomized */ });
		assert.doesNotThrow(() => panel.dispose());
	});
});
