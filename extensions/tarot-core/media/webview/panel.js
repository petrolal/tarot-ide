(function () {
	const vscode = acquireVsCodeApi();

	const sessionTabsEl = document.getElementById('session-tabs');
	const newSessionBtn = document.getElementById('btn-new-session');
	const historyBtn = document.getElementById('btn-session-history');
	const dockEditorBtn = document.getElementById('btn-dock-editor');
	const focusModeBtn = document.getElementById('btn-focus-mode');
	const messagesEl = document.getElementById('messages');
	const reviewBarEl = document.getElementById('review-bar');
	const reviewToggleBtn = document.getElementById('btn-review-toggle');
	const reviewHeaderActionsEl = document.getElementById('review-header-actions');
	const reviewFixErrorsBtn = document.getElementById('btn-review-fix-errors');
	const reviewAcceptAllBtn = document.getElementById('btn-review-accept-all');
	const reviewRejectAllBtn = document.getElementById('btn-review-reject-all');
	const reviewRefreshBtn = document.getElementById('btn-review-refresh');
	const reviewSummaryText = document.getElementById('review-summary-text');
	const reviewFileListEl = document.getElementById('review-file-list');
	const contextMenuEl = document.getElementById('context-menu');
	const slashMenuEl = document.getElementById('slash-menu');
	const mentionMenuEl = document.getElementById('mention-menu');
	const promptQueueEl = document.getElementById('prompt-queue');
	const hashBtn = document.getElementById('btn-hash');
	const attachBtn = document.getElementById('btn-attach');
	const contextRingEl = document.getElementById('context-ring');
	const contextRingArc = document.getElementById('context-ring-arc');
	const modelPickerBtn = document.getElementById('btn-model-picker');
	const modelPickerLabel = document.getElementById('model-picker-label');
	const modelMenuEl = document.getElementById('model-menu');
	const modelAgentPillsEl = document.getElementById('model-agent-pills');
	const modelOptionsListEl = document.getElementById('model-options-list');
	const effortPillsEl = document.getElementById('effort-pills');
	const modePickerBtn = document.getElementById('btn-mode-picker');
	const modePickerLabel = document.getElementById('mode-picker-label');
	const modeMenuEl = document.getElementById('mode-menu');
	const autonomyPickerBtn = document.getElementById('btn-autonomy-picker');
	const autonomyPickerLabel = document.getElementById('autonomy-picker-label');
	const autonomyEnforcementDot = document.getElementById('autonomy-enforcement-dot');
	const autonomyMenuEl = document.getElementById('autonomy-menu');
	const promptInput = document.getElementById('prompt-input');
	const sendBtn = document.getElementById('btn-send');
	const iconSend = document.getElementById('icon-send');
	const iconStop = document.getElementById('icon-stop');
	const attachmentsEl = document.getElementById('attachments');
	const statusRow = document.getElementById('status-row');
	const statusEl = document.getElementById('status-indicator');

	const RING_CIRCUMFERENCE = 34.56;

	// String catalog injected by the host (see src/views/panelStrings.ts). Keys fall back to
	// themselves so a missing entry degrades to a readable label instead of an empty string.
	const L10N = window.__tarotL10n || {};

	function t(key, ...args) {
		const template = L10N[key] || key;
		return template.replace(/\{(\d+)\}/g, (match, index) => {
			const value = args[Number(index)];
			return value === undefined ? match : String(value);
		});
	}

	let state = {
		agents: [],
		activeAgentId: 'claude',
		mode: 'vibe',
		autonomy: 'acceptFileChanges',
		permissionEnforcement: { kind: 'advisory' },
		isFocusMode: false,
		isRunning: false,
		activeSessionId: '',
		sessions: [],
		attachments: [],
		changedFiles: [],
		pendingReviewFiles: [],
		messages: [],
		contextPercent: 0,
	};

	let reviewExpanded = false;
	let reviewUserToggled = false;

	let liveBubbleEl = null;
	let liveBodyEl = null;
	let liveToolsDetails = null;
	let liveToolsSummary = null;
	let liveToolsBody = null;
	let liveToolsCount = 0;
	let liveRawText = '';
	let liveRenderRaf = 0;
	let liveSessionId = null;
	let renderedSessionId = null;
	let renderedPlainTextMode = false;
	let srAnnouncerEl = null;
	let srPendingStreamText = '';
	let srStreamTimer = 0;

	function isPlainTextMode() {
		return Boolean(state && state.plainTextMode);
	}

	function ensureSrAnnouncer() {
		if (srAnnouncerEl && srAnnouncerEl.isConnected) {
			return srAnnouncerEl;
		}
		const el = document.createElement('div');
		el.id = 'sr-live-announcer';
		el.className = 'sr-only';
		el.setAttribute('role', 'status');
		el.setAttribute('aria-live', 'polite');
		el.setAttribute('aria-atomic', 'false');
		document.body.appendChild(el);
		srAnnouncerEl = el;
		return el;
	}

	function announcePolite(text) {
		const trimmed = String(text || '').trim();
		if (!trimmed) {
			return;
		}
		const el = ensureSrAnnouncer();
		// Clear before reassigning so repeated identical announcements are read by screen readers.
		el.textContent = '';
		window.setTimeout(() => {
			if (el.isConnected) {
				el.textContent = trimmed;
			}
		}, 16);
	}

	function queueStreamingAnnouncement(chunk) {
		if (!isPlainTextMode() || !chunk) {
			return;
		}
		srPendingStreamText += String(chunk);
		if (srStreamTimer) {
			return;
		}
		srStreamTimer = window.setTimeout(() => {
			srStreamTimer = 0;
			const batch = toAccessiblePlainText(srPendingStreamText);
			srPendingStreamText = '';
			if (batch) {
				announcePolite(batch);
			}
		}, 450);
	}

	function flushStreamingAnnouncement(finalNotice) {
		if (srStreamTimer) {
			window.clearTimeout(srStreamTimer);
			srStreamTimer = 0;
		}
		const tail = toAccessiblePlainText(srPendingStreamText);
		srPendingStreamText = '';
		if (isPlainTextMode()) {
			const combined = [tail, finalNotice].filter(Boolean).join('. ');
			if (combined) {
				announcePolite(combined);
			}
		}
	}

	function toAccessiblePlainText(markdown) {
		const normalized = String(markdown || '').replace(/\r\n/g, '\n');
		if (!normalized.trim()) {
			return '';
		}
		const lines = normalized.split('\n');
		const out = [];
		let inFence = false;
		for (const line of lines) {
			const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
			if (fenceMatch) {
				if (!inFence) {
					inFence = true;
					out.push(fenceMatch[1] ? `--- Code (${fenceMatch[1]}) ---` : '--- Code ---');
				} else {
					inFence = false;
					out.push('--- End Code ---');
				}
				continue;
			}
			if (inFence) {
				out.push(line);
				continue;
			}
			if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
				out.push('---');
				continue;
			}
			let text = line;
			const headingMatch = text.match(/^#{1,6}\s+(.*)$/);
			if (headingMatch) {
				text = `${headingMatch[1].trim()}:`;
			} else {
				text = text.replace(/^\s*>\s?/, 'Quote: ');
				text = text.replace(/^\s*[-*+]\s+/, '- ');
			}
			text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
			text = text.replace(/`([^`]+)`/g, '$1');
			text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
			text = text.replace(/__([^_]+)__/g, '$1');
			text = text.replace(/~~([^~]+)~~/g, '$1');
			text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');
			text = text.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2');
			out.push(text);
		}
		if (inFence) {
			out.push('--- End Code ---');
		}
		return out.join('\n').trim();
	}

	function renderPlainTextContent(container, text) {
		container.textContent = '';
		const pre = document.createElement('pre');
		pre.className = 'plain-text-body';
		pre.textContent = toAccessiblePlainText(text);
		container.appendChild(pre);
	}

	function applyAccessibilityModeChrome() {
		const plain = isPlainTextMode();
		document.body.classList.toggle('tarot-plain-text-mode', plain);
		messagesEl.setAttribute('role', 'log');
		messagesEl.setAttribute('aria-live', 'polite');
		messagesEl.setAttribute('aria-relevant', 'additions text');
		messagesEl.setAttribute('aria-label', 'Tarot conversation transcript');
		if (plain) {
			ensureSrAnnouncer();
		}
	}

	function getAccessibleNavItems() {
		return Array.from(messagesEl.querySelectorAll('[data-a11y-item]'));
	}

	function focusAccessibleItemByOffset(delta) {
		const items = getAccessibleNavItems();
		if (items.length === 0) {
			return false;
		}
		const active = document.activeElement;
		let idx = items.indexOf(active);
		if (idx === -1 && active) {
			const parentItem = active.closest('[data-a11y-item]');
			idx = parentItem ? items.indexOf(parentItem) : -1;
		}
		let nextIdx;
		if (delta === 'first') {
			nextIdx = 0;
		} else if (delta === 'last') {
			nextIdx = items.length - 1;
		} else if (idx === -1) {
			nextIdx = delta > 0 ? 0 : items.length - 1;
		} else {
			nextIdx = Math.max(0, Math.min(items.length - 1, idx + delta));
		}
		const target = items[nextIdx];
		if (target) {
			target.focus();
			target.scrollIntoView({ block: 'nearest' });
			return true;
		}
		return false;
	}

	function scheduleLiveRender() {
		if (liveRenderRaf) {
			return;
		}
		liveRenderRaf = window.requestAnimationFrame(() => {
			liveRenderRaf = 0;
			if (liveBodyEl && (!liveSessionId || !state || liveSessionId === state.activeSessionId)) {
				if (isPlainTextMode()) {
					renderPlainTextContent(liveBodyEl, liveRawText);
				} else {
					renderFormattedContent(liveBodyEl, liveRawText);
				}
				messagesEl.scrollTop = messagesEl.scrollHeight;
			}
		});
	}

	function formatElapsed(ms) {
		if (!ms || ms < 1000) {
			return `${Math.max(1, Math.round((ms || 0) / 100) / 10)}s`;
		}
		const totalSec = Math.round(ms / 1000);
		const mins = Math.floor(totalSec / 60);
		const secs = totalSec % 60;
		return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
	}

	function formatUsd(n) {
		return `$${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
	}

	// `M6.23` — local-only per-turn breakdown shown as a hover tooltip on the message footer.
	function buildTurnUsageTooltip(msg) {
		const lines = [t('turnUsageTitle')];
		if (msg.elapsedMs) {
			lines.push(t('turnUsageLatency', formatElapsed(msg.elapsedMs)));
		}
		const tel = msg.telemetry;
		if (tel) {
			if (typeof tel.inputTokens === 'number') { lines.push(t('turnUsageInputTokens', tel.inputTokens)); }
			if (typeof tel.outputTokens === 'number') { lines.push(t('turnUsageOutputTokens', tel.outputTokens)); }
			if (typeof tel.cacheReadTokens === 'number' && tel.cacheReadTokens > 0) { lines.push(t('turnUsageCacheReadTokens', tel.cacheReadTokens)); }
			if (typeof tel.cacheCreationTokens === 'number' && tel.cacheCreationTokens > 0) { lines.push(t('turnUsageCacheWriteTokens', tel.cacheCreationTokens)); }
			if (typeof tel.costUsd === 'number') {
				lines.push(tel.costIsEstimated ? t('turnUsageCostEstimated', formatUsd(tel.costUsd)) : t('turnUsageCost', formatUsd(tel.costUsd)));
			}
		}
		if (Array.isArray(msg.toolTimeline) && msg.toolTimeline.length > 0) {
			lines.push(t('turnUsageToolTimeline'));
			for (const call of msg.toolTimeline) {
				const duration = typeof call.durationMs === 'number' ? `${call.durationMs}ms` : '…';
				lines.push(`  ${call.name} (+${call.startedAtMs}ms, ${duration})`);
			}
		}
		const changedCount = msg.fileWriteGate ? msg.fileWriteGate.files.length : (Array.isArray(msg.inlineDiffs) ? msg.inlineDiffs.length : 0);
		if (changedCount > 0) {
			lines.push(t('turnUsageChangedFiles', changedCount));
		}
		return lines.join('\n');
	}

	function autoResizeInput() {
		promptInput.style.height = 'auto';
		const next = Math.min(promptInput.scrollHeight, 180);
		promptInput.style.height = `${Math.max(next, 40)}px`;
	}

	function updateSendButtonState() {
		const hasText = promptInput.value.trim().length > 0;
		promptInput.placeholder = state.isRunning ? t('promptQueuePlaceholder') : t('promptPlaceholder');
		if (state.isRunning && !hasText) {
			sendBtn.disabled = false;
			sendBtn.classList.add('stop');
			sendBtn.title = t('stopExecution');
			iconSend.classList.add('hidden');
			iconStop.classList.remove('hidden');
			return;
		}
		sendBtn.classList.remove('stop');
		sendBtn.title = state.isRunning ? t('promptQueueSendTitle') : t('send');
		iconSend.classList.remove('hidden');
		iconStop.classList.add('hidden');
		sendBtn.disabled = !hasText;
	}

	function renderPromptQueue() {
		if (!promptQueueEl) { return; }
		const items = Array.isArray(state.promptQueue) ? state.promptQueue : [];
		promptQueueEl.textContent = '';
		promptQueueEl.classList.toggle('hidden', items.length === 0);
		if (items.length === 0) {
			return;
		}

		const header = document.createElement('div');
		header.className = 'prompt-queue-header';

		const title = document.createElement('span');
		title.className = 'prompt-queue-title';
		title.textContent = t('promptQueueHeader', items.length);
		header.appendChild(title);

		const clearBtn = document.createElement('button');
		clearBtn.type = 'button';
		clearBtn.className = 'prompt-queue-clear';
		clearBtn.textContent = t('promptQueueClear');
		clearBtn.addEventListener('click', () => vscode.postMessage({ type: 'clearPromptQueue' }));
		header.appendChild(clearBtn);
		promptQueueEl.appendChild(header);

		const list = document.createElement('div');
		list.className = 'prompt-queue-list';
		items.forEach((item, idx) => {
			const row = document.createElement('div');
			row.className = 'prompt-queue-item';

			const badge = document.createElement('span');
			badge.className = 'prompt-queue-index';
			badge.textContent = `#${idx + 1}`;
			row.appendChild(badge);

			const textSpan = document.createElement('span');
			textSpan.className = 'prompt-queue-text';
			textSpan.textContent = item.prompt;
			textSpan.title = item.prompt;
			row.appendChild(textSpan);

			if (item.attachmentCount > 0) {
				const attBadge = document.createElement('span');
				attBadge.className = 'prompt-queue-att';
				attBadge.textContent = `📎 ${item.attachmentCount}`;
				row.appendChild(attBadge);
			}

			const actions = document.createElement('span');
			actions.className = 'prompt-queue-actions';

			if (idx > 0) {
				const upBtn = document.createElement('button');
				upBtn.type = 'button';
				upBtn.className = 'prompt-queue-btn';
				upBtn.title = t('promptQueueRunNext');
				upBtn.textContent = '↑';
				upBtn.addEventListener('click', () => vscode.postMessage({ type: 'promoteQueuedPrompt', queueItemId: item.id }));
				actions.appendChild(upBtn);
			}

			const editBtn = document.createElement('button');
			editBtn.type = 'button';
			editBtn.className = 'prompt-queue-btn';
			editBtn.title = t('promptQueueEdit');
			editBtn.textContent = '✎';
			editBtn.addEventListener('click', () => {
				const editInput = document.createElement('input');
				editInput.type = 'text';
				editInput.className = 'prompt-queue-edit-input';
				editInput.value = item.prompt;
				const commit = () => {
					const val = editInput.value.trim();
					if (val && val !== item.prompt) {
						vscode.postMessage({ type: 'editQueuedPrompt', queueItemId: item.id, prompt: val });
					} else {
						renderPromptQueue();
					}
				};
				editInput.addEventListener('keydown', ev => {
					if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
					else if (ev.key === 'Escape') { ev.preventDefault(); renderPromptQueue(); }
				});
				editInput.addEventListener('blur', commit);
				textSpan.replaceWith(editInput);
				editInput.focus();
				editInput.select();
			});
			actions.appendChild(editBtn);

			const rmBtn = document.createElement('button');
			rmBtn.type = 'button';
			rmBtn.className = 'prompt-queue-btn';
			rmBtn.title = t('promptQueueRemove');
			rmBtn.textContent = '×';
			rmBtn.addEventListener('click', () => vscode.postMessage({ type: 'removeQueuedPrompt', queueItemId: item.id }));
			actions.appendChild(rmBtn);

			row.appendChild(actions);
			list.appendChild(row);
		});
		promptQueueEl.appendChild(list);
	}

	function renderSessionTabs() {
		sessionTabsEl.textContent = '';
		for (const s of state.sessions || []) {
			const tab = document.createElement('button');
			tab.type = 'button';
			tab.className = `session-tab${s.id === state.activeSessionId ? ' active' : ''}`;
			tab.title = s.title;
			tab.addEventListener('click', () => {
				vscode.postMessage({ type: 'selectSession', sessionId: s.id });
			});

			if (s.isRunning || s.mode === 'spec') {
				const dot = document.createElement('span');
				dot.className = `tab-dot${s.isRunning ? ' running' : ''}`;
				tab.appendChild(dot);
			}

			const title = document.createElement('span');
			title.className = 'tab-title';
			title.textContent = s.title;
			tab.appendChild(title);

			if ((state.sessions || []).length > 1) {
				const close = document.createElement('span');
				close.className = 'tab-close';
				close.textContent = '×';
				close.title = t('closeTab');
				close.addEventListener('click', e => {
					e.stopPropagation();
					vscode.postMessage({ type: 'closeSession', sessionId: s.id });
				});
				tab.appendChild(close);
			}

			sessionTabsEl.appendChild(tab);
		}
	}

	const EFFORT_OPTIONS = [
		{ id: 'auto', labelKey: 'effortAuto' },
		{ id: 'low', labelKey: 'effortLow' },
		{ id: 'medium', labelKey: 'effortMedium' },
		{ id: 'high', labelKey: 'effortHigh' },
		{ id: 'xhigh', labelKey: 'effortXHigh' },
		{ id: 'max', labelKey: 'effortMax' },
	];

	const ALL_POPOVERS = [modelMenuEl, modeMenuEl, autonomyMenuEl, contextMenuEl, slashMenuEl, mentionMenuEl].filter(Boolean);

	function setOpenPopover(targetMenu, force) {
		const show = typeof force === 'boolean' ? force : targetMenu.classList.contains('hidden');
		for (const menu of ALL_POPOVERS) {
			if (menu) {
				menu.classList.toggle('hidden', menu !== targetMenu || !show);
			}
		}
		return show;
	}

	function toggleModelMenu(force) { setOpenPopover(modelMenuEl, force); }
	function toggleModeMenu(force) { setOpenPopover(modeMenuEl, force); }
	function toggleAutonomyMenu(force) { setOpenPopover(autonomyMenuEl, force); }

	function renderModelAndModePickers() {
		const activeAgent = state.activeAgentId || 'auto';
		const selectedModel = state.selectedModel || 'auto';
		const selectedEffort = state.selectedEffort || 'auto';
		const models = Array.isArray(state.models) ? state.models : [];

		// Compact trigger label: e.g. "agy · Auto" or "agy · Gemini 4 Neon"
		const matchedModel = models.find(m => m.id === selectedModel);
		const effectiveModel = (models.length > 0 && selectedModel !== 'auto' && !matchedModel) ? 'auto' : selectedModel;
		const modelDisplay = effectiveModel === 'auto' ? t('autoLabel') : (matchedModel ? matchedModel.label : effectiveModel);
		const effortSuffix = selectedEffort !== 'auto' ? ` · ${selectedEffort}` : '';
		modelPickerLabel.textContent = `${activeAgent} · ${modelDisplay}${effortSuffix}`;

		const modeMap = { vibe: t('modeDefaultTitle'), spec: t('modeSpecTitle'), plan: t('modePlanTitle') };
		const profiles = Array.isArray(state.agentProfiles) ? state.agentProfiles : [];
		const activeProfileId = state.activeProfileId || (state.mode === 'vibe' ? 'default' : state.mode || 'default');
		const activeProfile = profiles.find(p => p.id === activeProfileId);
		modePickerLabel.textContent = (activeProfile && activeProfile.origin !== 'builtIn')
			? activeProfile.name
			: (modeMap[state.mode] || t('modeDefaultTitle'));
		modePickerBtn.disabled = !!state.isRunning;

		for (const old of modeMenuEl.querySelectorAll('[data-dynamic="profile"]')) {
			old.remove();
		}
		for (const item of modeMenuEl.querySelectorAll('.mode-menu-item')) {
			const isBuiltInActive = (!activeProfile || activeProfile.origin === 'builtIn')
				&& item.dataset.mode === (state.mode || 'vibe');
			item.classList.toggle('active', isBuiltInActive);
		}
		for (const group of [
			{ origin: 'workspace', title: t('workspaceAgentsHeader') },
			{ origin: 'user', title: t('userAgentsHeader') },
		]) {
			const groupProfiles = profiles.filter(p => p.origin === group.origin);
			if (groupProfiles.length === 0) {
				continue;
			}
			const header = document.createElement('div');
			header.className = 'context-popup-header';
			header.dataset.dynamic = 'profile';
			header.textContent = group.title;
			modeMenuEl.appendChild(header);

			for (const p of groupProfiles) {
				const btn = document.createElement('button');
				btn.className = 'mode-menu-item' + (p.id === activeProfileId ? ' active' : '');
				btn.type = 'button';
				btn.dataset.dynamic = 'profile';
				const tag = document.createElement('span');
				tag.className = 'ctx-tag';
				tag.textContent = p.name;
				const desc = document.createElement('span');
				desc.className = 'ctx-desc';
				desc.textContent = p.description || p.id;
				btn.appendChild(tag);
				btn.appendChild(desc);
				btn.addEventListener('click', () => {
					toggleModeMenu(false);
					vscode.postMessage({ type: 'selectProfile', profileId: p.id });
				});
				modeMenuEl.appendChild(btn);
			}
		}

		const autonomyLabelMap = {
			supervised: t('autonomySupervisedTitle'),
			acceptFileChanges: t('autonomyAcceptTitle'),
			approveForMe: t('autonomyApproveTitle'),
		};
		const autonomy = state.autonomy || 'acceptFileChanges';
		autonomyPickerLabel.textContent = autonomyLabelMap[autonomy] || autonomyLabelMap.acceptFileChanges;
		for (const item of autonomyMenuEl.querySelectorAll('.mode-menu-item')) {
			item.classList.toggle('active', item.dataset.autonomy === autonomy);
		}
		const enforcement = state.permissionEnforcement || { kind: 'advisory' };
		autonomyEnforcementDot.classList.toggle('enforced', enforcement.kind === 'enforced');
		autonomyEnforcementDot.title = enforcement.kind === 'enforced'
			? t('enforcementEnforced')
			: t('enforcementAdvisory', enforcement.detail || activeAgent);

		// Agent CLI pills
		modelAgentPillsEl.textContent = '';
		for (const agent of state.agents || []) {
			const pill = document.createElement('button');
			pill.type = 'button';
			pill.className = 'popover-pill' + (agent.id === activeAgent ? ' active' : '');
			pill.disabled = !agent.available;
			pill.textContent = agent.available ? agent.id : t('agentUnavailableLabel', agent.id);
			pill.title = agent.available ? `${agent.displayName}${agent.version ? ' · ' + agent.version : ''}` : (agent.installHint || agent.displayName);
			pill.addEventListener('click', () => {
				vscode.postMessage({ type: 'selectAgent', agentId: agent.id });
			});
			modelAgentPillsEl.appendChild(pill);
		}

		// Model list ("Auto" + dynamic CLI models)
		modelOptionsListEl.textContent = '';
		const allModels = [{ id: 'auto', label: t('autoLabel') }, ...models];
		for (const m of allModels) {
			const row = document.createElement('button');
			row.type = 'button';
			row.className = 'model-option-item' + (m.id === effectiveModel ? ' active' : '');
			const labelSpan = document.createElement('span');
			labelSpan.className = 'model-option-label';
			labelSpan.textContent = m.label;
			row.appendChild(labelSpan);
			if (m.id === effectiveModel) {
				const check = document.createElement('span');
				check.className = 'model-option-check';
				check.textContent = '✓';
				row.appendChild(check);
			}
			row.addEventListener('click', () => {
				vscode.postMessage({ type: 'setModel', model: m.id });
				toggleModelMenu(false);
			});
			modelOptionsListEl.appendChild(row);
		}

		// Reasoning Effort pills
		effortPillsEl.textContent = '';
		for (const opt of EFFORT_OPTIONS) {
			const pill = document.createElement('button');
			pill.type = 'button';
			pill.className = 'popover-pill' + (opt.id === selectedEffort ? ' active' : '');
			pill.textContent = t(opt.labelKey);
			pill.addEventListener('click', () => {
				vscode.postMessage({ type: 'setEffort', effort: opt.id });
			});
			effortPillsEl.appendChild(pill);
		}
	}

	function renderContextRing() {
		const pct = Math.max(0, Math.min(100, state.contextPercent || 0));
		const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
		contextRingArc.setAttribute('stroke-dashoffset', offset.toFixed(2));
		const used = typeof state.contextUsedTokens === 'number' ? state.contextUsedTokens : 0;
		const win = typeof state.contextWindowTokens === 'number' ? state.contextWindowTokens : 200000;
		if (used > 0) {
			const fmtUsed = used >= 1000 ? `${(used / 1000).toFixed(1)}k` : String(used);
			const fmtWin = `${Math.round(win / 1000)}k`;
			contextRingEl.title = t('contextUsageTokens', fmtUsed, fmtWin, pct, state.contextIsReal ? '' : t('estimatedSuffix'));
		} else {
			contextRingEl.title = t('contextUsage', pct);
		}
	}

	function renderAttachments() {
		attachmentsEl.textContent = '';
		const list = state.attachments || [];
		const autoFile = state.autoActiveFile || null;
		attachmentsEl.classList.toggle('hidden', list.length === 0 && !autoFile);

		if (autoFile) {
			const chip = document.createElement('span');
			chip.className = 'attachment-chip auto-active';
			chip.title = autoFile.relativePath;

			const label = document.createElement('span');
			label.textContent = autoFile.label;
			chip.appendChild(label);

			const badge = document.createElement('span');
			badge.className = 'attachment-auto-badge';
			badge.textContent = t('currentFileBadge');
			chip.appendChild(badge);

			const rm = document.createElement('button');
			rm.className = 'attachment-remove';
			rm.type = 'button';
			rm.title = t('dismissCurrentFile');
			rm.textContent = '×';
			rm.addEventListener('click', () => {
				vscode.postMessage({ type: 'dismissAutoActiveFile' });
			});
			chip.appendChild(rm);
			attachmentsEl.appendChild(chip);
		}

		list.forEach((att, idx) => {
			const chip = document.createElement('span');
			const isImage = att.kind === 'image' && typeof att.previewDataUrl === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(att.previewDataUrl);
			chip.className = isImage ? 'attachment-chip image-chip' : 'attachment-chip';

			if (isImage) {
				const img = document.createElement('img');
				img.className = 'attachment-thumb';
				img.src = att.previewDataUrl;
				img.alt = att.label || 'image';
				chip.appendChild(img);
			}

			const label = document.createElement('span');
			label.textContent = isImage ? att.label : `#${att.label}`;
			chip.appendChild(label);

			const rm = document.createElement('button');
			rm.className = 'attachment-remove';
			rm.type = 'button';
			rm.textContent = '×';
			rm.addEventListener('click', () => {
				vscode.postMessage({ type: 'removeAttachment', index: idx });
			});
			chip.appendChild(rm);
			attachmentsEl.appendChild(chip);
		});
	}

	function appendInlineSegments(parent, text) {
		const inlineRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:file:\/\/|https?:\/\/)[^)\s\n]+\))/g;
		let last = 0;
		let m;
		while ((m = inlineRegex.exec(text)) !== null) {
			if (m.index > last) {
				parent.appendChild(document.createTextNode(text.slice(last, m.index)));
			}
			const token = m[0];
			if (token.startsWith('`')) {
				const code = document.createElement('code');
				code.className = 'inline-code';
				code.textContent = token.slice(1, -1);
				parent.appendChild(code);
			} else if (token.startsWith('**')) {
				const strong = document.createElement('strong');
				strong.textContent = token.slice(2, -2);
				parent.appendChild(strong);
			} else {
				const linkMatch = /^\[([^\]\n]+)\]\(((?:file:\/\/|https?:\/\/)[^)\s\n]+)\)$/.exec(token);
				if (linkMatch) {
					const linkBtn = document.createElement('button');
					linkBtn.type = 'button';
					linkBtn.className = 'transcript-link';
					linkBtn.textContent = linkMatch[1];
					linkBtn.title = linkMatch[2];
					const targetUrl = linkMatch[2];
					linkBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'openLink', url: targetUrl });
					});
					parent.appendChild(linkBtn);
				} else {
					parent.appendChild(document.createTextNode(token));
				}
			}
			last = inlineRegex.lastIndex;
		}
		if (last < text.length) {
			parent.appendChild(document.createTextNode(text.slice(last)));
		}
	}

	function appendTextBlocks(container, text) {
		const lines = text.split('\n');
		let plainBuf = [];
		const flushPlain = () => {
			if (plainBuf.length === 0) { return; }
			const span = document.createElement('span');
			appendInlineSegments(span, plainBuf.join('\n'));
			container.appendChild(span);
			plainBuf = [];
		};
		for (let i = 0; i < lines.length; i++) {
			const hm = lines[i].match(/^(#{1,4})\s+(.+)$/);
			if (hm) {
				flushPlain();
				const h = document.createElement('div');
				h.className = `msg-md-h msg-md-h${hm[1].length}`;
				appendInlineSegments(h, hm[2]);
				container.appendChild(h);
			} else {
				plainBuf.push(lines[i]);
			}
		}
		flushPlain();
	}

	function renderFormattedContent(container, rawText) {
		container.textContent = '';
		const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
		let lastIndex = 0;
		let match;

		while ((match = fenceRegex.exec(rawText)) !== null) {
			if (match.index > lastIndex) {
				appendTextBlocks(container, rawText.slice(lastIndex, match.index));
			}

			const lang = match[1] || 'code';
			const codeText = match[2];

			const block = document.createElement('div');
			block.className = 'code-block';

			const header = document.createElement('div');
			header.className = 'code-block-header';

			const langEl = document.createElement('span');
			langEl.textContent = lang;
			header.appendChild(langEl);

			const copyBtn = document.createElement('button');
			copyBtn.className = 'code-copy-btn';
			copyBtn.type = 'button';
			copyBtn.textContent = t('copy');
			copyBtn.addEventListener('click', () => {
				if (navigator.clipboard) {
					navigator.clipboard.writeText(codeText).then(() => {
						copyBtn.textContent = t('copied');
						setTimeout(() => { copyBtn.textContent = t('copy'); }, 1200);
					}).catch(() => {});
				}
			});
			header.appendChild(copyBtn);
			block.appendChild(header);

			const pre = document.createElement('pre');
			pre.textContent = codeText;
			block.appendChild(pre);
			container.appendChild(block);

			lastIndex = fenceRegex.lastIndex;
		}

		if (lastIndex < rawText.length) {
			appendTextBlocks(container, rawText.slice(lastIndex));
		}
	}

	function createToolCallCard(tool) {
		const row = document.createElement('div');
		row.className = 'tool-call-card';
		const icon = document.createElement('span');
		icon.className = 'tool-call-icon';
		const raw = String(tool || '');
		const lower = raw.toLowerCase();
		icon.textContent = lower.includes('write') || lower.includes('edit') || lower.includes('replace')
			? '✎'
			: lower.includes('bash') || lower.includes('shell') || lower.includes('run')
				? '⌘'
				: '◈';
		const labelSpan = document.createElement('span');
		labelSpan.className = 'tool-call-name';
		const parts = raw.split(/\s+(?=[./\w-]+\.\w+)/);
		labelSpan.textContent = parts[0] || raw;
		row.appendChild(icon);
		row.appendChild(labelSpan);
		if (parts.length > 1) {
			const chip = document.createElement('span');
			chip.className = 'tool-call-file-chip';
			chip.textContent = parts.slice(1).join(' ');
			row.appendChild(chip);
		}
		const check = document.createElement('span');
		check.className = 'tool-call-check';
		check.textContent = '✓';
		row.appendChild(check);
		return row;
	}

	function createDisclosure(label, itemsOrText) {
		const details = document.createElement('details');
		details.className = 'msg-disclosure';
		const summary = document.createElement('summary');
		summary.textContent = label;
		details.appendChild(summary);
		const body = document.createElement('div');
		body.className = 'disclosure-body';
		if (Array.isArray(itemsOrText)) {
			for (const tool of itemsOrText) {
				body.appendChild(createToolCallCard(tool));
			}
		} else {
			body.textContent = itemsOrText || '';
		}
		details.appendChild(body);
		return { details, summary, body };
	}

	function renderMessages() {
		messagesEl.textContent = '';
		const msgs = state.messages || [];
		if (msgs.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'empty-state';

			const head = document.createElement('div');
			head.className = 'empty-head';
			const sigil = document.createElement('div');
			sigil.className = 'empty-sigil';
			sigil.textContent = '✦';
			head.appendChild(sigil);
			const h3 = document.createElement('h3');
			h3.textContent = t('emptyTitle');
			head.appendChild(h3);
			const sub = document.createElement('p');
			sub.textContent = t('emptySubtitle');
			head.appendChild(sub);
			empty.appendChild(head);

			const cards = document.createElement('div');
			cards.className = 'mode-cards';

			const arcana = (window.__tarotArcana && window.__tarotArcana.art) || {};
			const cardDefs = [
				{
					id: 'vibe',
					title: t('modeVibeTitle'),
					desc: t('modeVibeDesc'),
					img: arcana.vibe,
					active: state.mode === 'vibe',
					onClick: () => {
						vscode.postMessage({ type: 'setMode', mode: 'vibe' });
						promptInput.focus();
					},
				},
				{
					id: 'spec',
					title: t('modeSpecTitle'),
					desc: t('modeSpecDesc'),
					img: arcana.spec,
					active: state.mode === 'spec',
					onClick: () => {
						vscode.postMessage({ type: 'setMode', mode: 'spec' });
						promptInput.focus();
					},
				},
				{
					id: 'plan',
					title: t('modePlanTitle'),
					desc: t('modePlanDesc'),
					img: arcana.plan,
					active: state.mode === 'plan',
					onClick: () => {
						vscode.postMessage({ type: 'setMode', mode: 'plan' });
						promptInput.focus();
					},
				},
				{
					id: 'bugfix',
					title: t('modeBugfixTitle'),
					desc: t('modeBugfixDesc'),
					img: arcana.bugfix,
					active: false,
					onClick: () => {
						vscode.postMessage({ type: 'runSlashCommand', slashCommand: '/bugfix' });
					},
				},
			];

			for (const def of cardDefs) {
				const card = document.createElement('button');
				card.type = 'button';
				card.className = `mode-card${def.active ? ' active' : ''}`;
				if (def.img) {
					const thumbWrap = document.createElement('div');
					thumbWrap.className = 'mode-card-art-wrap';
					const img = document.createElement('img');
					img.className = 'mode-card-art';
					img.src = def.img;
					img.alt = def.title;
					thumbWrap.appendChild(img);
					card.appendChild(thumbWrap);
				}
				const textWrap = document.createElement('div');
				textWrap.className = 'mode-card-text';
				const titleEl = document.createElement('div');
				titleEl.className = 'mode-card-title';
				titleEl.textContent = def.title;
				const descEl = document.createElement('div');
				descEl.className = 'mode-card-desc';
				descEl.textContent = def.desc;
				textWrap.appendChild(titleEl);
				textWrap.appendChild(descEl);
				card.appendChild(textWrap);
				card.addEventListener('click', def.onClick);
				cards.appendChild(card);
			}

			empty.appendChild(cards);

			const quickBtn = document.createElement('button');
			quickBtn.type = 'button';
			quickBtn.className = 'quick-spec-bar';
			const qt = document.createElement('span');
			qt.className = 'mode-card-title';
			qt.textContent = `⚡ ${t('modeQuickSpecTitle')}`;
			const qd = document.createElement('span');
			qd.className = 'mode-card-desc';
			qd.textContent = t('modeQuickSpecDesc');
			quickBtn.appendChild(qt);
			quickBtn.appendChild(qd);
			quickBtn.addEventListener('click', () => {
				vscode.postMessage({ type: 'runSlashCommand', slashCommand: '/quick-spec' });
			});
			empty.appendChild(quickBtn);

			messagesEl.appendChild(empty);
			return;
		}

		const plainMode = isPlainTextMode();
		let msgIndex = 0;
		for (const msg of msgs) {
			msgIndex += 1;
			const wrapper = document.createElement('article');
			wrapper.className = `msg ${msg.role}${plainMode ? ' plain-text-msg' : ''}`;
			wrapper.setAttribute('data-a11y-item', 'message');
			const roleName = msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Tarot Assistant' : 'System';
			wrapper.setAttribute('aria-label', `Message ${msgIndex}, ${roleName}`);
			if (plainMode) {
				wrapper.tabIndex = 0;
				const plainHeader = document.createElement('div');
				plainHeader.className = 'plain-text-msg-header';
				plainHeader.textContent = `[Message ${msgIndex} · ${roleName}]`;
				wrapper.appendChild(plainHeader);
			}

			if (msg.role === 'assistant') {
				if (!plainMode) {
					const authorRow = document.createElement('div');
					authorRow.className = 'assistant-header';
					const avatar = document.createElement('span');
					avatar.className = 'assistant-avatar';
					avatar.setAttribute('aria-hidden', 'true');
					avatar.textContent = '✦';
					const nameEl = document.createElement('span');
					nameEl.className = 'assistant-name';
					nameEl.textContent = 'Tarot';
					authorRow.appendChild(avatar);
					authorRow.appendChild(nameEl);
					wrapper.appendChild(authorRow);
				}

				if (Array.isArray(msg.appliedSteering) && msg.appliedSteering.length > 0) {
					const sLabel = msg.appliedSteering.length === 1
						? t('steeringDoc')
						: t('steeringDocs', msg.appliedSteering.length);
					wrapper.appendChild(createDisclosure(sLabel, msg.appliedSteering).details);
				}
				if (msg.thought) {
					wrapper.appendChild(createDisclosure(t('thoughtComplete'), msg.thought).details);
				}
				if (Array.isArray(msg.tools) && msg.tools.length > 0) {
					const label = msg.tools.length === 1 ? t('toolCall') : t('toolCalls', msg.tools.length);
					wrapper.appendChild(createDisclosure(label, msg.tools).details);
				}
			}

			if (msg.role === 'system' && msg.compactionSummary) {
				const cs = msg.compactionSummary;
				const card = document.createElement('details');
				card.className = 'compaction-summary-card';
				if (plainMode) {
					card.open = true;
				}

				const summaryEl = document.createElement('summary');
				summaryEl.className = 'compaction-summary-header';
				const titleSpan = document.createElement('span');
				titleSpan.className = 'compaction-summary-title';
				titleSpan.textContent = cs.trigger === 'manual' ? `✦ ${t('manualCompactedTitle')}` : `✦ ${t('autoSummarizedTitle')}`;
				summaryEl.appendChild(titleSpan);
				card.appendChild(summaryEl);

				const metaEl = document.createElement('div');
				metaEl.className = 'compaction-summary-meta';
				if (Array.isArray(cs.preservedItems) && cs.preservedItems.length > 0) {
					const pLine = document.createElement('div');
					pLine.textContent = t('compactionPreservedLabel', cs.preservedItems.join(' · '));
					metaEl.appendChild(pLine);
				}
				if (cs.condensedSummary) {
					const cLine = document.createElement('div');
					cLine.textContent = t('compactionCondensedLabel', cs.condensedSummary);
					metaEl.appendChild(cLine);
				}
				card.appendChild(metaEl);

				const body = document.createElement('div');
				body.className = 'msg-body compaction-summary-body';
				if (plainMode) {
					renderPlainTextContent(body, msg.content || '');
				} else {
					renderFormattedContent(body, msg.content || '');
				}
				card.appendChild(body);

				wrapper.appendChild(card);
				messagesEl.appendChild(wrapper);
				continue;
			}

			const body = document.createElement('div');
			body.className = 'msg-body';
			if (plainMode) {
				renderPlainTextContent(body, msg.content || '');
			} else {
				renderFormattedContent(body, msg.content || '');
			}
			wrapper.appendChild(body);

			if (msg.role === 'assistant' && msg.content) {
				const isWorkflowNotification = /^\*\*Workflow\s+"/i.test(msg.content.trim());
				const wfRunMatch = isWorkflowNotification ? msg.content.match(/Run\s+`(run-[a-zA-Z0-9_-]{6,})`/) : null;
				if (wfRunMatch) {
					const wfActions = document.createElement('div');
					wfActions.className = 'wf-chat-card-actions';
					const openBtn = document.createElement('button');
					openBtn.type = 'button';
					openBtn.className = 'wf-chat-open-btn';
					openBtn.textContent = `Open Workflow Run (${wfRunMatch[1]})`;
					openBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'openWorkflowRun', runId: wfRunMatch[1] });
					});
					wfActions.appendChild(openBtn);
					wrapper.appendChild(wfActions);
				}
				const ceMatch = msg.content.match(/Counter-?example:\s*([^\n]+(?:\n(?!Error:|#|---|\n)[^\n]+)*)/i);
				if (ceMatch) {
					const errMatch = msg.content.match(/Error:\s*([^\n]+)/i);
					const pbtCard = document.createElement('div');
					pbtCard.className = 'pbt-card';

					const pbtHead = document.createElement('div');
					pbtHead.className = 'pbt-card-head';
					const towerSrc = window.__tarotArcana && window.__tarotArcana.icons && window.__tarotArcana.icons.error;
					if (towerSrc) {
						const iconImg = document.createElement('img');
						iconImg.className = 'pbt-card-icon';
						iconImg.src = towerSrc;
						iconImg.alt = '';
						pbtHead.appendChild(iconImg);
					}
					const pbtTitle = document.createElement('span');
					pbtTitle.textContent = t('pbtCounterExampleTitle');
					pbtHead.appendChild(pbtTitle);
					pbtCard.appendChild(pbtHead);

					const cePre = document.createElement('pre');
					cePre.className = 'pbt-counterexample';
					cePre.textContent = ceMatch[1].trim();
					pbtCard.appendChild(cePre);

					if (errMatch) {
						const errEl = document.createElement('div');
						errEl.className = 'pbt-error';
						errEl.textContent = t('errorPrefix', errMatch[1].trim());
						pbtCard.appendChild(errEl);
					}

					const saveBtn = document.createElement('button');
					saveBtn.type = 'button';
					saveBtn.className = 'pbt-save-rule-btn';
					saveBtn.textContent = t('saveRuleToSteering');
					saveBtn.addEventListener('click', () => {
						const ruleSummary = `Avoid PBT regression (${ceMatch[1].trim()}${errMatch ? ` → ${errMatch[1].trim()}` : ''})`;
						vscode.postMessage({ type: 'saveSteeringRule', ruleText: ruleSummary });
						saveBtn.textContent = t('savedToSteering');
						saveBtn.disabled = true;
					});
					pbtCard.appendChild(saveBtn);
					wrapper.appendChild(pbtCard);
				}
			}

			if (msg.role === 'assistant' && msg.taskProgress && msg.taskProgress.total > 0) {
				const card = document.createElement('div');
				card.className = 'task-progress-card';

				const head = document.createElement('div');
				head.className = 'task-progress-head';
				const titleEl = document.createElement('span');
				titleEl.className = 'task-progress-title';
				titleEl.textContent = msg.taskProgress.title || t('updatedTaskList');
				const countEl = document.createElement('span');
				countEl.className = 'task-progress-count';
				countEl.textContent = `${msg.taskProgress.done}/${msg.taskProgress.total}`;
				head.appendChild(titleEl);
				head.appendChild(countEl);
				card.appendChild(head);

				const track = document.createElement('div');
				track.className = 'task-progress-track';
				const fill = document.createElement('div');
				fill.className = 'task-progress-fill';
				const pct = Math.min(100, Math.round((msg.taskProgress.done / msg.taskProgress.total) * 100));
				fill.style.width = `${pct}%`;
				track.appendChild(fill);
				card.appendChild(track);

				const list = document.createElement('div');
				list.className = 'task-progress-list';
				for (const item of msg.taskProgress.items || []) {
					const row = document.createElement('div');
					row.className = `task-progress-item${item.completed ? ' done' : ''}`;
					const icon = document.createElement('span');
					icon.className = 'task-item-icon';
					icon.textContent = item.completed ? '✓' : '○';
					const txt = document.createElement('span');
					txt.textContent = item.label;
					row.appendChild(icon);
					row.appendChild(txt);
					list.appendChild(row);
				}
				card.appendChild(list);
				wrapper.appendChild(card);
			}

			if (msg.role === 'assistant' && msg.approvalGate) {
				const gateEl = document.createElement('div');
				gateEl.className = `spec-gate-card${msg.approvalGate.approved ? ' approved' : ''}`;
				if (msg.approvalGate.approved) {
					const doneText = document.createElement('span');
					doneText.className = 'spec-gate-approved';
					doneText.textContent = t('approved', msg.approvalGate.specSlug);
					gateEl.appendChild(doneText);
				} else {
					const btn = document.createElement('button');
					btn.type = 'button';
					btn.className = 'spec-gate-btn';
					btn.disabled = !!state.isRunning;
					btn.textContent = `✓ ${msg.approvalGate.label}`;
					btn.addEventListener('click', () => {
						vscode.postMessage({ type: 'approveSpecGate', messageId: msg.id });
					});
					gateEl.appendChild(btn);
				}
				wrapper.appendChild(gateEl);
			}

			if (msg.role === 'assistant' && Array.isArray(msg.inlineDiffs) && msg.inlineDiffs.length > 0) {
				const pendingSet = new Set(state.pendingReviewFiles || []);
				const diffsWrap = document.createElement('div');
				diffsWrap.className = 'inline-diffs-wrap';

				for (const card of msg.inlineDiffs) {
					const details = document.createElement('details');
					details.className = `inline-diff-card${plainMode ? ' plain-text-diff' : ''}`;
					details.setAttribute('data-a11y-item', 'diff');
					details.setAttribute('aria-label', `Diff for ${card.relativePath} (${card.status}, +${card.added} additions, -${card.removed} deletions)`);
					if (plainMode) {
						details.tabIndex = 0;
						details.open = true;
					} else {
						details.open = msg.inlineDiffs.length <= 2;
					}

					const summary = document.createElement('summary');
					summary.className = 'inline-diff-header';

					const fileBtn = document.createElement('button');
					fileBtn.type = 'button';
					fileBtn.className = 'inline-diff-file-btn';
					fileBtn.title = t('openDiff', card.relativePath);
					fileBtn.setAttribute('aria-label', t('openDiff', card.relativePath));
					fileBtn.textContent = plainMode ? `Open diff: ${card.relativePath}` : card.relativePath;
					fileBtn.addEventListener('click', ev => {
						ev.preventDefault();
						ev.stopPropagation();
						const fileStatus = card.status === 'added' ? 'A' : card.status === 'deleted' ? 'D' : 'M';
						vscode.postMessage({ type: 'openFileDiff', relativePath: card.relativePath, fileStatus });
					});
					summary.appendChild(fileBtn);

					const statsWrap = document.createElement('span');
					statsWrap.className = 'inline-diff-stats';
					if (plainMode) {
						statsWrap.textContent = `(${card.status}, +${card.added} additions, -${card.removed} deletions)`;
					} else {
						if (card.added > 0) {
							const addSpan = document.createElement('span');
							addSpan.className = 'inline-diff-stat-add';
							addSpan.textContent = `+${card.added}`;
							statsWrap.appendChild(addSpan);
						}
						if (card.removed > 0) {
							const delSpan = document.createElement('span');
							delSpan.className = 'inline-diff-stat-del';
							delSpan.textContent = `-${card.removed}`;
							statsWrap.appendChild(delSpan);
						}
					}
					summary.appendChild(statsWrap);

					if (pendingSet.has(card.relativePath)) {
						const quickActions = document.createElement('span');
						quickActions.className = 'inline-diff-actions';

						const rejectBtn = document.createElement('button');
						rejectBtn.type = 'button';
						rejectBtn.className = 'review-revert-btn';
						rejectBtn.title = t('reviewRejectFile', card.relativePath);
						rejectBtn.setAttribute('aria-label', t('reviewRejectFile', card.relativePath));
						rejectBtn.textContent = plainMode ? 'Reject' : '✕';
						rejectBtn.addEventListener('click', ev => {
							ev.preventDefault();
							ev.stopPropagation();
							vscode.postMessage({ type: 'rejectReviewFile', relativePath: card.relativePath });
						});

						const acceptBtn = document.createElement('button');
						acceptBtn.type = 'button';
						acceptBtn.className = 'review-accept-btn';
						acceptBtn.title = t('reviewAcceptFile', card.relativePath);
						acceptBtn.setAttribute('aria-label', t('reviewAcceptFile', card.relativePath));
						acceptBtn.textContent = plainMode ? 'Accept' : '✓';
						acceptBtn.addEventListener('click', ev => {
							ev.preventDefault();
							ev.stopPropagation();
							vscode.postMessage({ type: 'acceptReviewFile', relativePath: card.relativePath });
						});

						quickActions.appendChild(rejectBtn);
						quickActions.appendChild(acceptBtn);
						summary.appendChild(quickActions);
					}

					details.appendChild(summary);

					if (plainMode) {
						const pre = document.createElement('pre');
						pre.className = 'inline-diff-body plain-text-diff-body';
						const plainLines = [];
						for (const hunk of card.hunks || []) {
							if (hunk.header) {
								plainLines.push(`Hunk: ${hunk.header}`);
							}
							for (const line of hunk.lines || []) {
								const prefix = line.kind === 'add' ? 'ADD:' : line.kind === 'del' ? 'DEL:' : 'CTX:';
								plainLines.push(`  ${prefix} ${line.text}`);
							}
						}
						pre.textContent = plainLines.join('\n');
						details.appendChild(pre);
					} else {
						const body = document.createElement('div');
						body.className = 'inline-diff-body';
						for (const hunk of card.hunks || []) {
							for (const line of hunk.lines || []) {
								const lineEl = document.createElement('div');
								lineEl.className = `inline-diff-line ${line.kind}`;
								const prefix = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
								lineEl.textContent = `${prefix} ${line.text}`;
								body.appendChild(lineEl);
							}
						}
						details.appendChild(body);
					}
					diffsWrap.appendChild(details);
				}

				wrapper.appendChild(diffsWrap);
			}

			if (msg.role === 'assistant' && msg.fileWriteGate) {
				const fwGate = msg.fileWriteGate;
				const fwEl = document.createElement('div');
				fwEl.className = `file-write-gate-card${fwGate.resolution ? ' resolved' : ''}`;

				const title = document.createElement('div');
				title.className = 'file-write-gate-title';
				title.textContent = t('fileWriteGateTitle');
				fwEl.appendChild(title);

				const list = document.createElement('ul');
				list.className = 'file-write-gate-list';
				for (const relativePath of fwGate.files || []) {
					const item = document.createElement('li');
					item.textContent = relativePath;
					list.appendChild(item);
				}
				fwEl.appendChild(list);

				if (fwGate.resolution) {
					const doneText = document.createElement('span');
					doneText.className = 'file-write-gate-resolved';
					doneText.textContent = fwGate.resolution === 'kept' ? t('fileWriteGateKept') : t('fileWriteGateReverted');
					fwEl.appendChild(doneText);
				} else {
					const actions = document.createElement('div');
					actions.className = 'file-write-gate-actions';

					const keepBtn = document.createElement('button');
					keepBtn.type = 'button';
					keepBtn.className = 'file-write-gate-btn keep';
					keepBtn.textContent = t('fileWriteGateKeep');
					keepBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'resolveFileWriteGate', messageId: msg.id, keep: true });
					});
					actions.appendChild(keepBtn);

					const revertBtn = document.createElement('button');
					revertBtn.type = 'button';
					revertBtn.className = 'file-write-gate-btn revert';
					revertBtn.textContent = t('fileWriteGateRevert');
					revertBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'resolveFileWriteGate', messageId: msg.id, keep: false });
					});
					actions.appendChild(revertBtn);

					fwEl.appendChild(actions);
				}
				wrapper.appendChild(fwEl);
			}

			if (msg.role === 'assistant' && Array.isArray(msg.pendingShellCommands) && msg.pendingShellCommands.length > 0) {
				const cmdsWrap = document.createElement('div');
				cmdsWrap.className = 'pending-shell-cards';
				for (const item of msg.pendingShellCommands) {
					const card = document.createElement('div');
					card.className = `pending-shell-card status-${item.status || 'pending'}`;

					const header = document.createElement('div');
					header.className = 'pending-shell-header';

					const label = document.createElement('span');
					label.className = 'pending-shell-label';
					label.textContent = t('pendingShellTitle');
					header.appendChild(label);

					if (item.status === 'running') {
						const badge = document.createElement('span');
						badge.className = 'pending-shell-status running';
						badge.textContent = t('pendingShellRunning');
						header.appendChild(badge);
					} else if (item.status === 'completed') {
						const badge = document.createElement('span');
						badge.className = 'pending-shell-status completed';
						badge.textContent = t('pendingShellCompleted');
						header.appendChild(badge);
					} else if (item.status === 'failed') {
						const badge = document.createElement('span');
						badge.className = 'pending-shell-status failed';
						badge.textContent = t('pendingShellFailed', String(item.exitCode ?? '?'));
						header.appendChild(badge);
					} else if (item.status === 'denied') {
						const badge = document.createElement('span');
						badge.className = 'pending-shell-status denied';
						badge.textContent = t('pendingShellDenied');
						header.appendChild(badge);
					}
					card.appendChild(header);

					const codeEl = document.createElement('code');
					codeEl.className = 'pending-shell-command';
					codeEl.textContent = item.command;
					card.appendChild(codeEl);

					if (item.outputPreview) {
						const outEl = document.createElement('pre');
						outEl.className = 'pending-shell-output';
						outEl.textContent = item.outputPreview;
						card.appendChild(outEl);
					}

					if (!item.status || item.status === 'pending' || item.status === 'failed') {
						const runBtn = document.createElement('button');
						runBtn.type = 'button';
						runBtn.className = 'pending-shell-run-btn';
						runBtn.textContent = t('pendingShellRun');
						runBtn.addEventListener('click', () => {
							vscode.postMessage({ type: 'runPendingShellCommand', messageId: msg.id, commandId: item.id });
						});
						card.appendChild(runBtn);
					}

					cmdsWrap.appendChild(card);
				}
				wrapper.appendChild(cmdsWrap);
			}

			if (msg.role === 'assistant' && msg.prReview) {
				const reviewWrap = document.createElement('div');
				reviewWrap.className = 'pr-review-card';

				const title = document.createElement('div');
				title.className = 'pr-review-title';
				title.textContent = `${t('prReviewTitle')} (${msg.prReview.findings.length})`;
				reviewWrap.appendChild(title);

				if (msg.prReview.findings.length === 0) {
					const empty = document.createElement('div');
					empty.className = 'pr-review-empty';
					empty.textContent = t('prReviewEmpty');
					reviewWrap.appendChild(empty);
				} else {
					const severityLabel = { high: t('prReviewSeverityHigh'), medium: t('prReviewSeverityMedium'), low: t('prReviewSeverityLow') };
					const categoryLabel = { bug: t('prReviewCategoryBug'), security: t('prReviewCategorySecurity'), quality: t('prReviewCategoryQuality') };
					for (const finding of msg.prReview.findings) {
						const row = document.createElement('div');
						row.className = `pr-review-finding severity-${finding.severity}`;

						const meta = document.createElement('div');
						meta.className = 'pr-review-finding-meta';
						const location = typeof finding.line === 'number' ? `${finding.filePath}:${finding.line}` : finding.filePath;
						meta.textContent = `[${severityLabel[finding.severity] || finding.severity}] [${categoryLabel[finding.category] || finding.category}] ${location}`;
						row.appendChild(meta);

						const summary = document.createElement('div');
						summary.className = 'pr-review-finding-summary';
						summary.textContent = finding.summary;
						row.appendChild(summary);

						const fixBtn = document.createElement('button');
						fixBtn.type = 'button';
						fixBtn.className = 'pr-review-autofix-btn';
						if (finding.autofixStatus === 'running') {
							fixBtn.textContent = t('prReviewAutofixRunning');
							fixBtn.disabled = true;
						} else if (finding.autofixStatus === 'applied') {
							fixBtn.textContent = t('prReviewAutofixApplied');
							fixBtn.disabled = true;
						} else if (finding.autofixStatus === 'failed') {
							fixBtn.textContent = t('prReviewAutofixFailed');
						} else {
							fixBtn.textContent = t('prReviewAutofix');
						}
						fixBtn.addEventListener('click', () => {
							vscode.postMessage({ type: 'autofixPrFinding', messageId: msg.id, findingId: finding.id });
						});
						row.appendChild(fixBtn);

						reviewWrap.appendChild(row);
					}
				}
				wrapper.appendChild(reviewWrap);
			}

			if (msg.role === 'assistant' && (msg.elapsedMs || msg.checkpointId || msg.totalTokens)) {
				const footer = document.createElement('div');
				footer.className = 'msg-footer';

				const elapsed = document.createElement('span');
				const parts = [];
				if (msg.elapsedMs) {
					parts.push(t('elapsedTime', formatElapsed(msg.elapsedMs)));
				}
				if (typeof msg.totalTokens === 'number' && msg.totalTokens > 0) {
					const fmtTokens = msg.totalTokens >= 1000
						? `${(msg.totalTokens / 1000).toFixed(1)}k ${t('tokensUnit')}`
						: `${msg.totalTokens} ${t('tokensUnit')}`;
					parts.push(fmtTokens);
				}
				if (msg.telemetry && typeof msg.telemetry.costUsd === 'number') {
					const fmtCost = formatUsd(msg.telemetry.costUsd);
					parts.push(msg.telemetry.costIsEstimated ? `~${fmtCost}` : fmtCost);
				}
				elapsed.textContent = parts.join(' · ');
				elapsed.title = buildTurnUsageTooltip(msg);
				footer.appendChild(elapsed);

				if (msg.checkpointId) {
					const cpBtn = document.createElement('button');
					cpBtn.type = 'button';
					cpBtn.className = 'checkpoint-btn';
					cpBtn.textContent = t('restoreCheckpoint');
					cpBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'restoreCheckpoint', checkpointId: msg.checkpointId });
					});
					footer.appendChild(cpBtn);
				}

				if (msg.id) {
					const forkBtn = document.createElement('button');
					forkBtn.type = 'button';
					forkBtn.className = 'checkpoint-btn';
					forkBtn.textContent = t('forkConversation');
					forkBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'forkSession', messageId: msg.id });
					});
					footer.appendChild(forkBtn);
				}

				wrapper.appendChild(footer);
			}

			messagesEl.appendChild(wrapper);
		}
		messagesEl.scrollTop = messagesEl.scrollHeight;
	}

	function renderReviewBar() {
		const files = state.changedFiles || [];
		const pendingSet = new Set(state.pendingReviewFiles || []);
		const hasPending = pendingSet.size > 0;
		if (files.length === 0) {
			reviewBarEl.classList.add('hidden');
			reviewUserToggled = false;
			return;
		}
		if (hasPending && !reviewUserToggled) {
			reviewExpanded = true;
		}
		reviewBarEl.classList.remove('hidden');
		if (reviewHeaderActionsEl) {
			reviewHeaderActionsEl.classList.toggle('hidden', !hasPending);
		}
		if (reviewFixErrorsBtn) {
			const errCount = typeof state.pendingDiagnosticErrorCount === 'number' ? state.pendingDiagnosticErrorCount : 0;
			reviewFixErrorsBtn.classList.toggle('hidden', !hasPending || errCount <= 0);
			if (errCount > 0) {
				reviewFixErrorsBtn.textContent = t('reviewFixErrors', String(errCount));
			}
		}
		const totalAdded = files.reduce((acc, f) => acc + (f.added || 0), 0);
		const totalRemoved = files.reduce((acc, f) => acc + (f.removed || 0), 0);
		const arrow = reviewExpanded ? '▾' : '▸';
		reviewSummaryText.textContent = `${arrow} ${files.length} ${files.length === 1 ? t('fileChanged') : t('filesChanged')} (+${totalAdded} -${totalRemoved})`;

		reviewFileListEl.classList.toggle('hidden', !reviewExpanded);
		reviewFileListEl.textContent = '';
		if (!reviewExpanded) {
			return;
		}

		for (const file of files) {
			const isPending = pendingSet.has(file.relativePath);
			const row = document.createElement('div');
			row.className = 'review-file-row';

			const nameBtn = document.createElement('button');
			nameBtn.type = 'button';
			nameBtn.className = 'review-file-link';
			nameBtn.title = t('openDiff', file.relativePath);

			const badge = document.createElement('span');
			badge.className = `review-status status-${(file.status || 'M').toLowerCase()}`;
			badge.textContent = file.status || 'M';
			nameBtn.appendChild(badge);

			const pathSpan = document.createElement('span');
			pathSpan.className = 'review-file-path';
			pathSpan.textContent = file.relativePath;
			nameBtn.appendChild(pathSpan);

			const stats = document.createElement('span');
			stats.className = 'review-file-stats';
			stats.textContent = `+${file.added || 0} -${file.removed || 0}`;
			nameBtn.appendChild(stats);

			nameBtn.addEventListener('click', () => {
				vscode.postMessage({ type: 'openFileDiff', relativePath: file.relativePath, fileStatus: file.status });
			});

			row.appendChild(nameBtn);

			if (isPending) {
				const acceptBtn = document.createElement('button');
				acceptBtn.type = 'button';
				acceptBtn.className = 'review-accept-btn';
				acceptBtn.title = t('reviewAcceptFile', file.relativePath);
				acceptBtn.textContent = '✓';
				acceptBtn.addEventListener('click', () => {
					vscode.postMessage({ type: 'acceptReviewFile', relativePath: file.relativePath });
				});

				const rejectBtn = document.createElement('button');
				rejectBtn.type = 'button';
				rejectBtn.className = 'review-revert-btn';
				rejectBtn.title = t('reviewRejectFile', file.relativePath);
				rejectBtn.textContent = '✕';
				rejectBtn.addEventListener('click', () => {
					vscode.postMessage({ type: 'rejectReviewFile', relativePath: file.relativePath });
				});

				row.appendChild(acceptBtn);
				row.appendChild(rejectBtn);
			} else {
				const revertBtn = document.createElement('button');
				revertBtn.type = 'button';
				revertBtn.className = 'review-revert-btn';
				revertBtn.title = t('revertFile', file.relativePath);
				revertBtn.textContent = '↺';
				revertBtn.addEventListener('click', () => {
					vscode.postMessage({ type: 'revertFile', relativePath: file.relativePath, fileStatus: file.status });
				});
				row.appendChild(revertBtn);
			}

			reviewFileListEl.appendChild(row);
		}
	}

	function toggleContextMenu(force) {
		setOpenPopover(contextMenuEl, force);
	}

	let slashSelectedIndex = 0;
	let slashVisibleItems = [];

	function scoreSlashMatch(item, rawQuery) {
		const cleaned = (rawQuery || '').trim().toLowerCase().replace(/^\/+/, '');
		if (!cleaned) {
			return 1;
		}
		const name = String(item.name || item.command || '').toLowerCase().replace(/^\/+/, '');
		if (name === cleaned) { return 1000; }
		if (name.startsWith(cleaned)) { return 800 - (name.length - cleaned.length); }
		const aliases = Array.isArray(item.aliases) ? item.aliases : [];
		for (const alias of aliases) {
			const a = String(alias || '').toLowerCase().replace(/^\/+/, '');
			if (a === cleaned) { return 950; }
			if (a.startsWith(cleaned)) { return 750 - (a.length - cleaned.length); }
		}
		const subIdx = name.indexOf(cleaned);
		if (subIdx !== -1) { return 600 - subIdx * 5; }
		let qi = 0;
		for (let i = 0; i < name.length && qi < cleaned.length; i++) {
			if (name[i] === cleaned[qi]) { qi++; }
		}
		if (qi === cleaned.length) { return 400 - (name.length - cleaned.length); }
		if (String(item.description || '').toLowerCase().includes(cleaned)) { return 200; }
		return 0;
	}

	function getSlashCatalog() {
		return Array.isArray(state.slashCommands) ? state.slashCommands : [];
	}

	function executeSlashSelection(item, autocompleteOnly) {
		if (!item) { return; }
		toggleSlashMenu(false);
		if (autocompleteOnly && item.takesArgs) {
			promptInput.value = `${item.command} `;
			autoResizeInput();
			updateSendButtonState();
			promptInput.focus();
			return;
		}
		promptInput.value = '';
		autoResizeInput();
		updateSendButtonState();
		vscode.postMessage({ type: 'runSlashCommand', slashCommand: item.command });
	}

	function updateSlashSelectionHighlight() {
		const buttons = slashMenuEl.querySelectorAll('.slash-menu-item');
		buttons.forEach((btn, idx) => {
			const selected = idx === slashSelectedIndex;
			btn.classList.toggle('is-selected', selected);
			btn.setAttribute('aria-selected', selected ? 'true' : 'false');
			if (selected) {
				btn.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	function renderSlashMenuItems(filterText) {
		slashMenuEl.textContent = '';
		const catalog = getSlashCatalog();
		const cleaned = (filterText || '').trim().replace(/^\/+/, '');
		const filtered = cleaned
			? catalog
				.map((item, idx) => ({ item, score: scoreSlashMatch(item, cleaned), idx }))
				.filter(e => e.score > 0)
				.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
				.map(e => e.item)
			: catalog;

		slashVisibleItems = filtered;
		if (slashSelectedIndex >= slashVisibleItems.length) {
			slashSelectedIndex = 0;
		}

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'context-popup-header';
			empty.textContent = t('slashCommandsTitle');
			slashMenuEl.appendChild(empty);
			return;
		}

		let lastCategory = '';
		filtered.forEach((entry, idx) => {
			if (!cleaned && entry.categoryLabel && entry.categoryLabel !== lastCategory) {
				lastCategory = entry.categoryLabel;
				const header = document.createElement('div');
				header.className = 'context-popup-header';
				header.textContent = entry.categoryLabel;
				slashMenuEl.appendChild(header);
			}
			const btn = document.createElement('button');
			btn.className = 'slash-menu-item';
			btn.type = 'button';
			btn.setAttribute('role', 'menuitem');
			btn.dataset.cmd = entry.command;

			const tag = document.createElement('span');
			tag.className = 'ctx-tag';
			tag.textContent = entry.command;

			const desc = document.createElement('span');
			desc.className = 'ctx-desc';
			desc.textContent = entry.description || entry.name;

			btn.appendChild(tag);
			btn.appendChild(desc);
			btn.addEventListener('mouseenter', () => {
				slashSelectedIndex = idx;
				updateSlashSelectionHighlight();
			});
			btn.addEventListener('click', () => executeSlashSelection(entry, false));
			slashMenuEl.appendChild(btn);
		});
		updateSlashSelectionHighlight();
	}

	function toggleSlashMenu(force, filterText) {
		const show = setOpenPopover(slashMenuEl, force);
		if (show) {
			slashSelectedIndex = 0;
			renderSlashMenuItems(filterText || '');
		}
	}

	function renderManualSteeringSlashItems() {
		if (!slashMenuEl.classList.contains('hidden')) {
			renderSlashMenuItems(promptInput.value);
		}
	}

	function isCatalogSlashCommand(rawText) {
		const firstToken = rawText.split(/\s+/, 1)[0].toLowerCase();
		if (!firstToken.startsWith('/')) { return false; }
		const catalog = getSlashCatalog();
		return catalog.some(item =>
			String(item.command || '').toLowerCase() === firstToken
			|| (Array.isArray(item.aliases) && item.aliases.some(a => String(a || '').toLowerCase() === firstToken)),
		);
	}

	function sendPrompt() {
		const text = promptInput.value.trim();
		if (state.isRunning && !text) {
			vscode.postMessage({ type: 'cancel' });
			return;
		}
		if (!text) {
			return;
		}
		toggleContextMenu(false);
		toggleSlashMenu(false);
		closeMentionMenu();

		if (!state.isRunning && isCatalogSlashCommand(text)) {
			promptInput.value = '';
			autoResizeInput();
			updateSendButtonState();
			vscode.postMessage({ type: 'runSlashCommand', slashCommand: text });
			return;
		}

		promptInput.value = '';
		autoResizeInput();
		updateSendButtonState();
		vscode.postMessage({ type: 'send', prompt: text });
	}

	sendBtn.addEventListener('click', sendPrompt);
	newSessionBtn.addEventListener('click', () => vscode.postMessage({ type: 'newSession' }));
	if (historyBtn) {
		historyBtn.addEventListener('click', () => vscode.postMessage({ type: 'openHistory' }));
	}
	if (contextRingEl) {
		contextRingEl.style.cursor = 'pointer';
		contextRingEl.addEventListener('click', () => vscode.postMessage({ type: 'compactSession' }));
	}
	dockEditorBtn.addEventListener('click', () => vscode.postMessage({ type: 'openInEditorTab' }));
	focusModeBtn.addEventListener('click', () => vscode.postMessage({ type: 'toggleFocusMode' }));
	attachBtn.addEventListener('click', () => vscode.postMessage({ type: 'attachActiveFile' }));
	hashBtn.addEventListener('click', () => toggleContextMenu());
	reviewToggleBtn.addEventListener('click', () => {
		reviewUserToggled = true;
		reviewExpanded = !reviewExpanded;
		renderReviewBar();
	});
	if (reviewFixErrorsBtn) {
		reviewFixErrorsBtn.addEventListener('click', () => vscode.postMessage({ type: 'fixReviewDiagnostics' }));
	}
	if (reviewAcceptAllBtn) {
		reviewAcceptAllBtn.addEventListener('click', () => vscode.postMessage({ type: 'acceptAllReview' }));
	}
	if (reviewRejectAllBtn) {
		reviewRejectAllBtn.addEventListener('click', () => vscode.postMessage({ type: 'rejectAllReview' }));
	}
	reviewRefreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshChangedFiles' }));

	for (const item of contextMenuEl.querySelectorAll('.context-menu-item')) {
		item.addEventListener('click', () => {
			const kind = item.dataset.kind;
			toggleContextMenu(false);
			if (promptInput.value.endsWith('#')) {
				promptInput.value = promptInput.value.slice(0, -1);
				autoResizeInput();
			}
			vscode.postMessage({ type: 'pickContextProvider', kind });
		});
	}

	for (const item of slashMenuEl.querySelectorAll('.slash-menu-item')) {
		item.addEventListener('click', () => {
			const cmd = item.dataset.cmd;
			toggleSlashMenu(false);
			promptInput.value = '';
			autoResizeInput();
			updateSendButtonState();
			vscode.postMessage({ type: 'runSlashCommand', slashCommand: cmd });
		});
	}

	modelPickerBtn.addEventListener('click', e => {
		e.stopPropagation();
		toggleModelMenu();
	});

	modePickerBtn.addEventListener('click', e => {
		e.stopPropagation();
		toggleModeMenu();
	});

	for (const item of modeMenuEl.querySelectorAll('.mode-menu-item')) {
		item.addEventListener('click', () => {
			const mode = item.dataset.mode;
			toggleModeMenu(false);
			if (mode) {
				vscode.postMessage({ type: 'setMode', mode });
			}
		});
	}

	autonomyPickerBtn.addEventListener('click', e => {
		e.stopPropagation();
		toggleAutonomyMenu();
	});

	for (const item of autonomyMenuEl.querySelectorAll('.mode-menu-item')) {
		item.addEventListener('click', () => {
			const autonomy = item.dataset.autonomy;
			toggleAutonomyMenu(false);
			if (autonomy) {
				vscode.postMessage({ type: 'setAutonomy', autonomy });
			}
		});
	}

	const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
	const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
	const MAX_DROPPED_TEXT_BYTES = 2 * 1024 * 1024;
	const MAX_DROPPED_BINARY_BYTES = 20 * 1024 * 1024;
	const BINARY_DOC_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|zip|tar|gz|7z|rar|wasm|bmp|ico|avif|tiff?|mp3|mp4|wav|ogg|webm|mov|sqlite|db)$/i;

	function resolveImageMime(file) {
		const raw = String((file && file.type) || '').trim().toLowerCase();
		if (raw === 'image/png' || raw === 'image/x-png') { return 'image/png'; }
		if (raw === 'image/jpeg' || raw === 'image/jpg' || raw === 'image/pjpeg') { return 'image/jpeg'; }
		if (raw === 'image/webp') { return 'image/webp'; }
		if (raw === 'image/gif') { return 'image/gif'; }
		const name = String((file && file.name) || '').trim().toLowerCase();
		if (name.endsWith('.png')) { return 'image/png'; }
		if (name.endsWith('.jpg') || name.endsWith('.jpeg')) { return 'image/jpeg'; }
		if (name.endsWith('.webp')) { return 'image/webp'; }
		if (name.endsWith('.gif')) { return 'image/gif'; }
		return '';
	}

	function isBinaryDocumentFile(file) {
		const mime = String((file && file.type) || '').trim().toLowerCase();
		if (mime === 'application/pdf' || mime.startsWith('audio/') || mime.startsWith('video/') || mime.includes('zip') || mime.includes('officedocument') || mime === 'application/msword') {
			return true;
		}
		return BINARY_DOC_EXT_RE.test(String((file && file.name) || ''));
	}

	function sendBinaryFile(file) {
		if (!file) { return false; }
		if (file.size > MAX_DROPPED_BINARY_BYTES) {
			vscode.postMessage({ type: 'attachDroppedBinaryFile', fileName: file.name || 'file.bin', mimeType: file.type || 'application/octet-stream', base64Data: '' });
			return true;
		}
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === 'string') {
				vscode.postMessage({
					type: 'attachDroppedBinaryFile',
					fileName: file.name || 'file.bin',
					mimeType: file.type || 'application/octet-stream',
					base64Data: reader.result,
				});
			}
		};
		reader.readAsDataURL(file);
		return true;
	}

	function attachNonImageFile(file) {
		if (!file) { return false; }
		if (typeof file.path === 'string' && file.path.trim()) {
			vscode.postMessage({ type: 'attachDroppedUris', uris: [file.path.trim()] });
			return true;
		}
		if (isBinaryDocumentFile(file)) {
			return sendBinaryFile(file);
		}
		if (file.size <= MAX_DROPPED_TEXT_BYTES) {
			const reader = new FileReader();
			reader.onload = () => {
				if (typeof reader.result === 'string') {
					if (reader.result.includes('\u0000')) {
						sendBinaryFile(file);
					} else {
						vscode.postMessage({
							type: 'attachDroppedFile',
							fileName: file.name || 'dropped-file.txt',
							content: reader.result,
						});
					}
				}
			};
			reader.readAsText(file);
			return true;
		}
		return sendBinaryFile(file);
	}

	function readDroppedDirectoryEntry(dirEntry) {
		const reader = dirEntry.createReader();
		const lines = [];
		const readBatch = () => {
			reader.readEntries(entries => {
				if (!entries || entries.length === 0 || lines.length >= 100) {
					vscode.postMessage({
						type: 'attachDroppedFolder',
						folderName: dirEntry.name || 'folder',
						listing: lines.join('\n') || '(empty folder)',
					});
					return;
				}
				for (const entry of entries) {
					if (lines.length >= 100) { break; }
					lines.push(`${entry.isDirectory ? '[dir]' : '[file]'} ${entry.name}`);
				}
				readBatch();
			}, () => {
				vscode.postMessage({
					type: 'attachDroppedFolder',
					folderName: dirEntry.name || 'folder',
					listing: lines.join('\n') || '(empty folder)',
				});
			});
		};
		readBatch();
	}

	function sendImageBlob(blob, mime, fileName) {
		if (!blob || !ALLOWED_IMAGE_MIMES.has(mime)) { return false; }
		const resolvedName = fileName || `paste.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`;
		if (blob.size > MAX_IMAGE_BYTES) {
			vscode.postMessage({ type: 'attachImage', mimeType: mime, base64Data: '', fileName: resolvedName });
			return true;
		}
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === 'string') {
				vscode.postMessage({
					type: 'attachImage',
					mimeType: mime,
					base64Data: reader.result,
					fileName: resolvedName,
				});
			}
		};
		reader.readAsDataURL(blob);
		return true;
	}

	function collectDataTransferFiles(dt) {
		if (!dt) { return []; }
		const files = [];
		if (dt.items && dt.items.length > 0) {
			for (const item of Array.from(dt.items)) {
				if (item.kind === 'file') {
					const f = item.getAsFile();
					if (f) { files.push(f); }
				}
			}
		}
		if (files.length === 0 && dt.files && dt.files.length > 0) {
			for (const f of Array.from(dt.files)) {
				files.push(f);
			}
		}
		return files;
	}

	function handleImageFiles(fileList) {
		if (!fileList || fileList.length === 0) { return false; }
		let handled = false;
		for (const file of Array.from(fileList)) {
			const mime = resolveImageMime(file);
			if (!mime) { continue; }
			if (sendImageBlob(file, mime, file.name)) {
				handled = true;
			}
		}
		return handled;
	}

	async function tryReadImageFromAsyncClipboard() {
		if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') { return false; }
		try {
			const items = await navigator.clipboard.read();
			let attached = false;
			for (const item of items) {
				const mime = item.types.find(t => ALLOWED_IMAGE_MIMES.has(String(t).toLowerCase()));
				if (!mime) { continue; }
				const blob = await item.getType(mime);
				if (sendImageBlob(blob, mime.toLowerCase(), '')) {
					attached = true;
				}
			}
			return attached;
		} catch {
			return false;
		}
	}

	let lastPasteEventAt = 0;
	document.addEventListener('paste', e => {
		lastPasteEventAt = Date.now();
		const dt = e.clipboardData;
		if (!dt) {
			void tryReadImageFromAsyncClipboard();
			return;
		}
		const pastedUris = extractDroppedUris(dt);
		if (pastedUris.length > 0) {
			vscode.postMessage({ type: 'attachDroppedUris', uris: pastedUris });
			e.preventDefault();
			return;
		}
		const files = collectDataTransferFiles(dt);
		if (files.length > 0) {
			let handled = handleImageFiles(files);
			for (const file of files) {
				if (!resolveImageMime(file) && attachNonImageFile(file)) {
					handled = true;
				}
			}
			if (handled) {
				e.preventDefault();
				return;
			}
		}
		const plainText = dt.getData('text/plain');
		if (!plainText) {
			void tryReadImageFromAsyncClipboard();
		}
	});

	document.addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key || '').toLowerCase() === 'v') {
			const triggerTime = Date.now();
			setTimeout(() => {
				if (lastPasteEventAt < triggerTime) {
					void tryReadImageFromAsyncClipboard();
				}
			}, 60);
		}

		// M6.34 — Full keyboard navigation (no mouse) in Plain-Text Accessibility Mode
		if (isPlainTextMode()) {
			const lowerKey = String(e.key || '').toLowerCase();
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'i') {
				e.preventDefault();
				promptInput.focus();
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'm') {
				e.preventDefault();
				focusAccessibleItemByOffset('last');
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'd') {
				e.preventDefault();
				const diffs = Array.from(messagesEl.querySelectorAll('[data-a11y-item="diff"]'));
				if (diffs.length > 0) {
					const current = document.activeElement && document.activeElement.closest('[data-a11y-item="diff"]');
					const nextIdx = current ? (diffs.indexOf(current) + 1) % diffs.length : 0;
					diffs[nextIdx].focus();
					diffs[nextIdx].scrollIntoView({ block: 'nearest' });
				}
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
				e.preventDefault();
				focusAccessibleItemByOffset(e.key === 'ArrowDown' ? 1 : -1);
				return;
			}
			const inMessages = document.activeElement && messagesEl.contains(document.activeElement);
			const isTextInput = document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT');
			if (inMessages && !isTextInput && !e.altKey && !e.ctrlKey && !e.metaKey) {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					focusAccessibleItemByOffset(1);
				} else if (e.key === 'ArrowUp') {
					e.preventDefault();
					focusAccessibleItemByOffset(-1);
				} else if (e.key === 'Home') {
					e.preventDefault();
					focusAccessibleItemByOffset('first');
				} else if (e.key === 'End') {
					e.preventDefault();
					focusAccessibleItemByOffset('last');
				}
			}
		}
	});

	function extractDroppedUris(dt) {
		if (!dt) { return []; }
		const uris = [];
		const seen = new Set();
		const pushUri = raw => {
			const val = String(raw || '').trim();
			if (val && !val.startsWith('#') && !seen.has(val)) {
				seen.add(val);
				uris.push(val);
			}
		};
		for (const listKey of ['application/vnd.code.uri-list', 'text/uri-list']) {
			const uriList = dt.getData(listKey);
			if (uriList) {
				for (const line of uriList.split(/\r?\n/)) {
					pushUri(line);
				}
			}
		}
		for (const key of ['resourceurls', 'codefiles', 'codeeditors']) {
			const rawJson = dt.getData(key);
			if (rawJson) {
				try {
					const parsed = JSON.parse(rawJson);
					if (Array.isArray(parsed)) {
						for (const item of parsed) {
							if (typeof item === 'string') {
								pushUri(item);
							} else if (item && typeof item === 'object' && typeof item.resource === 'string') {
								pushUri(item.resource);
							}
						}
					}
				} catch {
					pushUri(rawJson);
				}
			}
		}
		return uris;
	}

	function isSupportedDragEvent(dt) {
		if (!dt) { return false; }
		const types = Array.from(dt.types || []).map(t => String(t).toLowerCase());
		return types.includes('files')
			|| types.includes('text/uri-list')
			|| types.includes('application/vnd.code.uri-list')
			|| types.includes('resourceurls')
			|| types.includes('codefiles')
			|| types.includes('codeeditors');
	}

	function handleDropDataTransfer(dt) {
		if (!dt) { return false; }
		let handled = false;
		const uris = extractDroppedUris(dt);
		if (uris.length > 0) {
			vscode.postMessage({ type: 'attachDroppedUris', uris });
			return true;
		}
		// Check FileSystemEntry first so OS folders (Nautilus/Dolphin/Finder) are handled cleanly.
		const regularFiles = [];
		if (dt.items && dt.items.length > 0) {
			for (const item of Array.from(dt.items)) {
				if (item.kind !== 'file') { continue; }
				const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
				if (entry && entry.isDirectory) {
					readDroppedDirectoryEntry(entry);
					handled = true;
					continue;
				}
				const f = item.getAsFile();
				if (f) { regularFiles.push(f); }
			}
		} else if (dt.files && dt.files.length > 0) {
			for (const f of Array.from(dt.files)) {
				regularFiles.push(f);
			}
		}
		if (regularFiles.length > 0) {
			if (handleImageFiles(regularFiles)) {
				handled = true;
			}
			for (const file of regularFiles) {
				if (resolveImageMime(file)) { continue; }
				if (attachNonImageFile(file)) {
					handled = true;
				}
			}
		}
		return handled;
	}

	const composerCardEl = document.querySelector('.composer-card');
	let dragDepth = 0;
	document.addEventListener('dragenter', e => {
		if (isSupportedDragEvent(e.dataTransfer)) {
			e.preventDefault();
			dragDepth++;
			if (composerCardEl) { composerCardEl.classList.add('drag-over'); }
		}
	});
	document.addEventListener('dragover', e => {
		if (isSupportedDragEvent(e.dataTransfer)) {
			e.preventDefault();
			if (e.dataTransfer) { e.dataTransfer.dropEffect = 'copy'; }
			if (composerCardEl) { composerCardEl.classList.add('drag-over'); }
		}
	});
	document.addEventListener('dragleave', () => {
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0 && composerCardEl) {
			composerCardEl.classList.remove('drag-over');
		}
	});
	document.addEventListener('drop', e => {
		dragDepth = 0;
		if (composerCardEl) { composerCardEl.classList.remove('drag-over'); }
		if (handleDropDataTransfer(e.dataTransfer)) {
			e.preventDefault();
		}
	});

	let mentionRequestSeq = 0;
	let mentionVisibleItems = [];
	let mentionSelectedIndex = 0;
	let activeMentionRange = null;

	function extractMentionAtCursor(inputEl) {
		const pos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : inputEl.value.length;
		const before = inputEl.value.slice(0, pos);
		const m = /(?:^|\s)([@#])([^\s@#]*)$/.exec(before);
		if (!m) { return null; }
		const trigger = m[1];
		const query = m[2] || '';
		return {
			trigger,
			query,
			startOffset: pos - query.length - 1,
			endOffset: pos,
		};
	}

	function closeMentionMenu() {
		if (mentionMenuEl) {
			mentionMenuEl.classList.add('hidden');
		}
		mentionVisibleItems = [];
		activeMentionRange = null;
	}

	function updateMentionHighlight() {
		if (!mentionMenuEl) { return; }
		const buttons = mentionMenuEl.querySelectorAll('.slash-menu-item');
		buttons.forEach((btn, idx) => {
			const selected = idx === mentionSelectedIndex;
			btn.classList.toggle('is-selected', selected);
			btn.setAttribute('aria-selected', selected ? 'true' : 'false');
			if (selected) {
				btn.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	function selectMentionItem(item) {
		if (!item) { return; }
		if (activeMentionRange) {
			const val = promptInput.value;
			const before = val.slice(0, activeMentionRange.startOffset);
			const after = val.slice(activeMentionRange.endOffset);
			promptInput.value = (before + after).replace(/\s{2,}/g, ' ').trimStart();
			autoResizeInput();
			updateSendButtonState();
		}
		closeMentionMenu();
		vscode.postMessage({
			type: 'attachMention',
			kind: item.kind,
			relativePath: item.relativePath,
			label: item.label,
		});
		promptInput.focus();
	}

	function renderMentionResults(items) {
		if (!mentionMenuEl || !activeMentionRange) { return; }
		mentionMenuEl.textContent = '';
		mentionVisibleItems = Array.isArray(items) ? items : [];
		mentionSelectedIndex = 0;
		if (mentionVisibleItems.length === 0) {
			closeMentionMenu();
			return;
		}
		const header = document.createElement('div');
		header.className = 'context-popup-header';
		header.textContent = 'Files, Folders, Specs & Symbols';
		mentionMenuEl.appendChild(header);

		const kindBadge = { file: '📄', folder: '📁', spec: '✦', symbol: 'λ' };
		mentionVisibleItems.forEach((item, idx) => {
			const btn = document.createElement('button');
			btn.className = 'slash-menu-item';
			btn.type = 'button';
			btn.setAttribute('role', 'menuitem');

			const tag = document.createElement('span');
			tag.className = 'ctx-tag';
			tag.textContent = `${kindBadge[item.kind] || '•'} ${item.label}`;

			const desc = document.createElement('span');
			desc.className = 'ctx-desc';
			desc.textContent = item.detail || item.relativePath;

			btn.appendChild(tag);
			btn.appendChild(desc);
			btn.addEventListener('mouseenter', () => {
				mentionSelectedIndex = idx;
				updateMentionHighlight();
			});
			btn.addEventListener('click', () => selectMentionItem(item));
			mentionMenuEl.appendChild(btn);
		});
		setOpenPopover(mentionMenuEl, true);
		updateMentionHighlight();
	}

	promptInput.addEventListener('input', () => {
		autoResizeInput();
		updateSendButtonState();
		const val = promptInput.value;
		if (val.startsWith('/') && !val.includes(' ')) {
			closeMentionMenu();
			toggleSlashMenu(true, val);
			return;
		} else {
			toggleSlashMenu(false);
		}
		const mention = extractMentionAtCursor(promptInput);
		if (mention && (mention.trigger === '@' || mention.query.length > 0)) {
			toggleContextMenu(false);
			activeMentionRange = mention;
			const reqId = ++mentionRequestSeq;
			vscode.postMessage({ type: 'queryMentions', query: mention.query, requestId: reqId });
		} else {
			closeMentionMenu();
			if (val === '#' || val.endsWith(' #')) {
				toggleContextMenu(true);
			} else if (!val.includes('#')) {
				toggleContextMenu(false);
			}
		}
	});

	promptInput.addEventListener('keydown', e => {
		const mentionOpen = mentionMenuEl && !mentionMenuEl.classList.contains('hidden') && mentionVisibleItems.length > 0;
		if (mentionOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				mentionSelectedIndex = (mentionSelectedIndex + 1) % mentionVisibleItems.length;
				updateMentionHighlight();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				mentionSelectedIndex = (mentionSelectedIndex - 1 + mentionVisibleItems.length) % mentionVisibleItems.length;
				updateMentionHighlight();
				return;
			}
			if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
				e.preventDefault();
				selectMentionItem(mentionVisibleItems[mentionSelectedIndex]);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				closeMentionMenu();
				return;
			}
		}
		const slashOpen = !slashMenuEl.classList.contains('hidden') && slashVisibleItems.length > 0;
		if (slashOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				slashSelectedIndex = (slashSelectedIndex + 1) % slashVisibleItems.length;
				updateSlashSelectionHighlight();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				slashSelectedIndex = (slashSelectedIndex - 1 + slashVisibleItems.length) % slashVisibleItems.length;
				updateSlashSelectionHighlight();
				return;
			}
			if (e.key === 'Tab' && !e.shiftKey) {
				e.preventDefault();
				executeSlashSelection(slashVisibleItems[slashSelectedIndex], true);
				return;
			}
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				executeSlashSelection(slashVisibleItems[slashSelectedIndex], false);
				return;
			}
		}
		if (e.key === 'Escape') {
			toggleContextMenu(false);
			toggleSlashMenu(false);
			toggleModelMenu(false);
			toggleModeMenu(false);
			toggleAutonomyMenu(false);
			return;
		}
		if (e.key === 'Tab' && e.shiftKey) {
			e.preventDefault();
			const order = ['vibe', 'spec', 'plan'];
			const next = order[(order.indexOf(state.mode) + 1) % order.length];
			vscode.postMessage({ type: 'setMode', mode: next });
			return;
		}
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			sendPrompt();
		}
	});

	document.addEventListener('click', e => {
		if (!contextMenuEl.contains(e.target) && e.target !== hashBtn && !hashBtn.contains(e.target)) {
			toggleContextMenu(false);
		}
		if (!slashMenuEl.contains(e.target)) {
			toggleSlashMenu(false);
		}
		if (mentionMenuEl && !mentionMenuEl.contains(e.target) && e.target !== promptInput) {
			closeMentionMenu();
		}
		if (!modelMenuEl.contains(e.target) && !modelPickerBtn.contains(e.target)) {
			toggleModelMenu(false);
		}
		if (!modeMenuEl.contains(e.target) && !modePickerBtn.contains(e.target)) {
			toggleModeMenu(false);
		}
		if (!autonomyMenuEl.contains(e.target) && !autonomyPickerBtn.contains(e.target)) {
			toggleAutonomyMenu(false);
		}
	});

	window.addEventListener('message', event => {
		const msg = event.data;
		if (!msg || typeof msg !== 'object') {
			return;
		}

		switch (msg.type) {
			case 'state':
				state = msg;
				applyAccessibilityModeChrome();
				focusModeBtn.classList.toggle('active-focus', !!state.isFocusMode);
				renderSessionTabs();
				renderModelAndModePickers();
				renderManualSteeringSlashItems();
				renderContextRing();
				renderAttachments();
				renderPromptQueue();
				renderReviewBar();
				updateSendButtonState();
				if (!state.isRunning || (liveSessionId && liveSessionId !== state.activeSessionId)) {
					statusRow.classList.add('hidden');
					statusEl.textContent = '';
				}
				const sessionSwitched = state.activeSessionId !== renderedSessionId;
				const plainModeChanged = isPlainTextMode() !== renderedPlainTextMode;
				const viewingLiveSession = Boolean(liveBubbleEl && (!liveSessionId || liveSessionId === state.activeSessionId));
				if (!viewingLiveSession || sessionSwitched || plainModeChanged) {
					renderMessages();
					renderedSessionId = state.activeSessionId || null;
					renderedPlainTextMode = isPlainTextMode();
					if (viewingLiveSession && liveBubbleEl && !liveBubbleEl.isConnected) {
						messagesEl.appendChild(liveBubbleEl);
						if (liveRawText && liveBodyEl) {
							if (isPlainTextMode()) {
								renderPlainTextContent(liveBodyEl, liveRawText);
							} else {
								renderFormattedContent(liveBodyEl, liveRawText);
							}
						}
						messagesEl.scrollTop = messagesEl.scrollHeight;
					}
				}
				break;
			case 'focusInput':
				promptInput.focus();
				break;
			case 'mentionResults':
				if (msg.requestId === mentionRequestSeq) {
					renderMentionResults(msg.items);
				}
				break;
			case 'streamStart': {
				liveRawText = '';
				liveToolsCount = 0;
				liveSessionId = msg.sessionId || (state && state.activeSessionId) || null;
				const plain = isPlainTextMode();
				const wrapper = document.createElement('article');
				wrapper.className = `msg assistant${plain ? ' plain-text-msg' : ''}`;
				wrapper.setAttribute('data-a11y-item', 'message');
				wrapper.setAttribute('aria-live', 'polite');
				wrapper.setAttribute('aria-label', 'Tarot Assistant streaming response');
				if (plain) {
					wrapper.tabIndex = 0;
					const hdr = document.createElement('div');
					hdr.className = 'plain-text-msg-header';
					hdr.textContent = '[Tarot Assistant · Streaming]';
					wrapper.appendChild(hdr);
				}

				const disc = createDisclosure(t('zeroToolCalls'), []);
				disc.details.classList.add('hidden');
				liveToolsDetails = disc.details;
				liveToolsSummary = disc.summary;
				liveToolsBody = disc.body;
				wrapper.appendChild(disc.details);

				const body = document.createElement('div');
				body.className = 'msg-body';
				body.setAttribute('aria-live', 'polite');
				wrapper.appendChild(body);

				liveBubbleEl = wrapper;
				liveBodyEl = body;
				if (!liveSessionId || !state || liveSessionId === state.activeSessionId) {
					messagesEl.appendChild(wrapper);
					messagesEl.scrollTop = messagesEl.scrollHeight;
					if (plain) {
						announcePolite('Tarot started responding.');
					}
				}
				break;
			}
			case 'streamChunk':
				if (liveBodyEl) {
					liveRawText += msg.content || '';
					if (!liveSessionId || !state || liveSessionId === state.activeSessionId) {
						scheduleLiveRender();
						queueStreamingAnnouncement(msg.content || '');
					}
				}
				break;
			case 'streamTool':
				if (liveToolsDetails && liveToolsSummary && liveToolsBody && msg.toolName) {
					liveToolsCount += 1;
					liveToolsDetails.classList.remove('hidden');
					liveToolsSummary.textContent = liveToolsCount === 1 ? t('toolCall') : t('toolCalls', liveToolsCount);
					liveToolsBody.appendChild(createToolCallCard(msg.toolName));
					if (isPlainTextMode()) {
						announcePolite(`Tool called: ${msg.toolName}`);
					}
				}
				break;
			case 'streamThought':
				if (msg.content && (!liveSessionId || !state || liveSessionId === state.activeSessionId)) {
					statusEl.textContent = String(msg.content).trim().slice(0, 140);
					statusRow.classList.remove('hidden');
				}
				break;
			case 'streamStatus':
				if (msg.content && (!liveSessionId || !state || liveSessionId === state.activeSessionId)) {
					statusEl.textContent = msg.content;
					statusRow.classList.remove('hidden');
				}
				break;
			case 'streamError':
				if (liveBubbleEl) {
					const errEl = document.createElement('div');
					errEl.className = 'msg-error';
					errEl.setAttribute('role', 'alert');
					errEl.textContent = msg.content || t('runAgentError');
					liveBubbleEl.appendChild(errEl);
				}
				if (isPlainTextMode()) {
					announcePolite(`Error: ${msg.content || t('runAgentError')}`);
				}
				break;
			case 'streamEnd':
				if (liveRenderRaf) {
					window.cancelAnimationFrame(liveRenderRaf);
					liveRenderRaf = 0;
				}
				flushStreamingAnnouncement('Tarot finished responding.');
				liveBubbleEl = null;
				liveBodyEl = null;
				liveToolsDetails = null;
				liveToolsSummary = null;
				liveToolsBody = null;
				liveToolsCount = 0;
				liveRawText = '';
				liveSessionId = null;
				statusRow.classList.add('hidden');
				statusEl.textContent = '';
				break;
		}
	});

	autoResizeInput();
	updateSendButtonState();
	vscode.postMessage({ type: 'ready' });
})();
