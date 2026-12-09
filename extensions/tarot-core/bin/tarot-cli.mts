#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import { runTarotCli } from '../out/cli/headlessRunner.js';

const bundledRecipesDir = path.resolve(import.meta.dirname, '..', 'recipes');

const exitCode = await runTarotCli(process.argv.slice(2), { bundledRecipesDir });
process.exitCode = exitCode;
