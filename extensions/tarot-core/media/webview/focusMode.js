(function () {
	const vscode = acquireVsCodeApi();
	const L10N = window.__tarotFocusL10n || {};

	function t(key, ...args) {
		const tpl = L10N[key] || key;
		return tpl.replace(/\{(\d+)\}/g, (m, idx) => (args[Number(idx)] === undefined ? m : String(args[Number(idx)])));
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

	const leftPane = document.getElementById('pane-sessions');
	const rightPane = document.getElementById('pane-inspector');
	const sessionsFullEl = document.getElementById('sessions-full');
	const sessionsStripEl = document.getElementById('sessions-strip');
	const stripSessionListEl = document.getElementById('strip-session-list');
	const leftResizer = document.getElementById('resizer-left');
	const rightResizer = document.getElementById('resizer-right');
	const collapseLeftBtn = document.getElementById('btn-collapse-left');
	const expandLeftBtn = document.getElementById('btn-expand-left');
	const stripExpandBtn = document.getElementById('btn-strip-expand');
	const stripNewBtn = document.getElementById('btn-strip-new');
	const stripQuickOpenBtn = document.getElementById('btn-strip-quickopen');
	const quickOpenBtn = document.getElementById('btn-quick-open');
	const toggleRightBtn = document.getElementById('btn-toggle-right');
	const exitFocusBtn = document.getElementById('btn-exit-focus');
	const refreshBtn = document.getElementById('btn-refresh');
	const newSessionBtn = document.getElementById('btn-new-session');
	const searchInput = document.getElementById('session-search');
	const filtersEl = document.getElementById('session-filters');
	const sessionListEl = document.getElementById('session-list');
	const activeTitleEl = document.getElementById('active-session-title');
	const transcriptEl = document.getElementById('transcript');
	const promptInput = document.getElementById('focus-prompt');
	const sendBtn = document.getElementById('btn-send');
	const contextBtn = document.getElementById('btn-context');
	const repoSelect = document.getElementById('select-repo');
	const worktreeSelect = document.getElementById('select-worktree');
	const agentSelect = document.getElementById('select-agent');
	const modeSelect = document.getElementById('select-mode');
	const autonomySelect = document.getElementById('select-autonomy');
	const specsListEl = document.getElementById('inspector-specs');
	const filesListEl = document.getElementById('inspector-files');
	const runsListEl = document.getElementById('inspector-runs');

	let state = null;
	let currentFilter = 'all';
	let searchQuery = '';
	let layoutInitialized = false;
	const PANE_MIN_WIDTH = 200;
	const PANE_MAX_WIDTH = 480;
	const CENTER_MIN_WIDTH = 360;
	const STRIP_WIDTH = 48;
	const layoutState = {
		leftWidth: 280,
		rightWidth: 270,
		leftMode: 'expanded',
		rightCollapsed: false,
	};

	function clampPaneWidth(raw, otherWidth) {
		const vw = window.innerWidth || 1280;
		const maxByViewport = Math.max(PANE_MIN_WIDTH, vw - otherWidth - CENTER_MIN_WIDTH);
		const upper = Math.min(PANE_MAX_WIDTH, maxByViewport);
		return Math.round(Math.min(upper, Math.max(PANE_MIN_WIDTH, raw)));
	}

	function applyLayout() {
		const isStrip = layoutState.leftMode === 'strip';
		leftPane.classList.toggle('strip-mode', isStrip);
		leftPane.classList.remove('collapsed');
		if (sessionsStripEl && sessionsFullEl) {
			sessionsStripEl.classList.toggle('hidden', !isStrip);
			sessionsFullEl.classList.toggle('hidden', isStrip);
		}
		if (isStrip) {
			leftPane.style.width = `${STRIP_WIDTH}px`;
		} else {
			leftPane.style.width = `${layoutState.leftWidth}px`;
		}
		if (leftResizer) {
			leftResizer.classList.toggle('hidden', isStrip);
		}
		expandLeftBtn.classList.add('hidden');

		rightPane.classList.toggle('collapsed', layoutState.rightCollapsed);
		rightPane.style.width = `${layoutState.rightWidth}px`;
		if (rightResizer) {
			rightResizer.classList.toggle('hidden', layoutState.rightCollapsed);
		}
	}

	function persistLayout() {
		vscode.postMessage({
			type: 'saveLayout',
			layout: {
				leftWidth: layoutState.leftWidth,
				rightWidth: layoutState.rightWidth,
				leftMode: layoutState.leftMode,
				rightCollapsed: layoutState.rightCollapsed,
			},
		});
	}

	function renderStripSessions() {
		if (!stripSessionListEl || !state) {
			return;
		}
		stripSessionListEl.textContent = '';
		const activeCards = (state.sessions || []).slice(0, 12);
		for (const card of activeCards) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'strip-icon-btn' + (card.id === state.activeSessionId ? ' active' : '');
			btn.title = `${card.title}${card.repoName ? ` · ${card.repoName}` : ''}`;
			btn.setAttribute('aria-label', btn.title);
			const initial = (card.title || 'S').trim().charAt(0).toUpperCase() || 'S';
			btn.textContent = initial;
			if (card.status === 'running' || card.status === 'needsInput' || card.status === 'parked') {
				const dot = document.createElement('span');
				dot.className = 'strip-status-dot' + (card.status === 'running' ? '' : ' warn');
				btn.appendChild(dot);
			}
			btn.addEventListener('click', () => {
				vscode.postMessage({ type: 'selectSession', sessionId: card.id });
			});
			stripSessionListEl.appendChild(btn);
		}
	}

	function attachResizer(handleEl, side) {
		if (!handleEl) {
			return;
		}
		let startX = 0;
		let startWidth = 0;
		let dragging = false;

		handleEl.addEventListener('pointerdown', e => {
			if (e.button !== 0) {
				return;
			}
			dragging = true;
			startX = e.clientX;
			startWidth = side === 'left' ? layoutState.leftWidth : layoutState.rightWidth;
			handleEl.classList.add('dragging');
			document.body.classList.add('resizing');
			try { handleEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
			e.preventDefault();
		});

		handleEl.addEventListener('pointermove', e => {
			if (!dragging) {
				return;
			}
			const delta = e.clientX - startX;
			if (side === 'left') {
				const other = layoutState.rightCollapsed ? 0 : layoutState.rightWidth;
				layoutState.leftWidth = clampPaneWidth(startWidth + delta, other);
			} else {
				const other = layoutState.leftMode === 'strip' ? STRIP_WIDTH : layoutState.leftWidth;
				layoutState.rightWidth = clampPaneWidth(startWidth - delta, other);
			}
			applyLayout();
		});

		const finishDrag = e => {
			if (!dragging) {
				return;
			}
			dragging = false;
			handleEl.classList.remove('dragging');
			document.body.classList.remove('resizing');
			try { handleEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
			persistLayout();
		};
		handleEl.addEventListener('pointerup', finishDrag);
		handleEl.addEventListener('pointercancel', finishDrag);

		handleEl.addEventListener('dblclick', () => {
			if (side === 'left') {
				layoutState.leftWidth = 280;
			} else {
				layoutState.rightWidth = 270;
			}
			applyLayout();
			persistLayout();
		});

		handleEl.addEventListener('keydown', e => {
			if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') {
				return;
			}
			e.preventDefault();
			const step = e.key === 'ArrowRight' ? 16 : -16;
			if (side === 'left') {
				const other = layoutState.rightCollapsed ? 0 : layoutState.rightWidth;
				layoutState.leftWidth = clampPaneWidth(layoutState.leftWidth + step, other);
			} else {
				const other = layoutState.leftMode === 'strip' ? STRIP_WIDTH : layoutState.leftWidth;
				layoutState.rightWidth = clampPaneWidth(layoutState.rightWidth - step, other);
			}
			applyLayout();
			persistLayout();
		});
	}

	function formatTime(iso) {
		if (!iso) { return ''; }
		const d = new Date(iso);
		return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function matchesFilter(card) {
		if (currentFilter === 'active' && card.status !== 'running') { return false; }
		if (currentFilter === 'needsInput' && card.status !== 'needsInput' && card.status !== 'parked') { return false; }
		if (currentFilter === 'spec' && card.mode !== 'spec') { return false; }
		if (!searchQuery) { return true; }
		const q = searchQuery.toLowerCase();
		return (card.title || '').toLowerCase().includes(q)
			|| (card.summary || '').toLowerCase().includes(q)
			|| (card.repoName || '').toLowerCase().includes(q)
			|| (card.activeAgentId || '').toLowerCase().includes(q);
	}

	let olderSessionsOpen = false;

	function renderSessionCard(card, isActive) {
		const btn = document.createElement('div');
		btn.setAttribute('role', 'button');
		btn.tabIndex = 0;
		btn.className = 'session-card' + (isActive ? ' active' : '');
		btn.title = card.summary ? `${card.title}\n${card.summary}` : (card.title || '');

		const top = document.createElement('div');
		top.className = 'session-card-top';
		const title = document.createElement('span');
		title.className = 'session-card-title';
		title.textContent = card.title;
		const right = document.createElement('span');
		right.className = 'session-card-right';
		const time = document.createElement('span');
		time.className = 'session-card-time';
		time.textContent = formatTime(card.updatedAt);
		const delBtn = document.createElement('button');
		delBtn.type = 'button';
		delBtn.className = 'session-card-delete';
		delBtn.textContent = '×';
		delBtn.title = t('deleteSession');
		delBtn.setAttribute('aria-label', `${t('deleteSession')}: ${card.title || card.id}`);
		delBtn.addEventListener('click', e => {
			e.stopPropagation();
			vscode.postMessage({ type: 'deleteSession', sessionId: card.id });
		});
		right.appendChild(time);
		right.appendChild(delBtn);
		top.appendChild(title);
		top.appendChild(right);
		btn.appendChild(top);

		if (card.summary) {
			const summary = document.createElement('div');
			summary.className = 'session-card-summary';
			summary.textContent = card.summary;
			btn.appendChild(summary);
		}

		const meta = document.createElement('div');
		meta.className = 'session-card-meta';
		const repoBadge = document.createElement('span');
		repoBadge.className = 'meta-badge repo-badge';
		repoBadge.textContent = card.repoName || 'workspace';
		meta.appendChild(repoBadge);

		if (card.worktreeBranch) {
			const wtBadge = document.createElement('span');
			wtBadge.className = 'meta-badge wt-badge';
			wtBadge.textContent = `⎇ ${card.worktreeBranch}`;
			meta.appendChild(wtBadge);
		}

		if (card.status === 'parked') {
			const b = document.createElement('span');
			b.className = 'meta-badge warn-badge';
			b.textContent = t('parkedLabel', card.parkedApprovals || 1);
			meta.appendChild(b);
		} else if (card.status === 'needsInput') {
			const b = document.createElement('span');
			b.className = 'meta-badge warn-badge';
			b.textContent = t('needsInputBadge');
			meta.appendChild(b);
		} else if (card.status === 'running') {
			const b = document.createElement('span');
			b.className = 'meta-badge running-badge';
			b.textContent = t('runningBadge');
			meta.appendChild(b);
		}
		btn.appendChild(meta);

		const openCard = () => {
			vscode.postMessage({ type: 'selectSession', sessionId: card.id });
		};
		btn.addEventListener('click', openCard);
		btn.addEventListener('keydown', e => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				openCard();
			}
		});
		return btn;
	}

	function renderSessions() {
		sessionListEl.textContent = '';
		if (!state) { return; }
		const active = (state.sessions || []).filter(matchesFilter);
		const older = (state.olderSessions || []).filter(matchesFilter);

		if (active.length === 0 && older.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'empty-note';
			empty.textContent = t('emptySessions');
			sessionListEl.appendChild(empty);
			return;
		}

		for (const card of active) {
			sessionListEl.appendChild(renderSessionCard(card, card.id === state.activeSessionId));
		}

		if (older.length > 0) {
			const details = document.createElement('details');
			details.className = 'older-sessions-group';
			details.open = olderSessionsOpen;
			details.addEventListener('toggle', () => {
				olderSessionsOpen = details.open;
			});
			const summary = document.createElement('summary');
			summary.textContent = `${t('olderSessions')} (${older.length})`;
			details.appendChild(summary);
			for (const card of older) {
				details.appendChild(renderSessionCard(card, false));
			}
			sessionListEl.appendChild(details);
		}
	}

	function renderTranscript() {
		transcriptEl.textContent = '';
		const activeSession = state && state.activeSession;
		if (!activeSession) { return; }
		activeTitleEl.textContent = activeSession.title || 'Tarot Agent';

		const messages = activeSession.messages || [];
		if (messages.length === 0) {
			const emptyWrap = document.createElement('div');
			emptyWrap.className = 'empty-transcript';
			const heading = document.createElement('div');
			heading.className = 'empty-heading';
			heading.textContent = t('emptyTranscript');
			emptyWrap.appendChild(heading);

			const grid = document.createElement('div');
			grid.className = 'mode-picker-grid';
			const starters = [
				{ mode: 'spec', title: 'Spec', desc: 'Structured EARS requirements, design & tasks' },
				{ mode: 'plan', title: 'Plan', desc: 'Read-only investigation & architecture plan' },
				{ mode: 'vibe', title: 'Bug Fix', desc: 'Diagnose root cause, patch & verify tests', promptPrefix: 'Investigue e corrija o bug: ' },
				{ mode: 'spec', title: 'Quick Spec', desc: 'Fast requirements + tasks in a single pass', promptPrefix: 'Crie uma Quick Spec para: ' },
			];
			for (const st of starters) {
				const card = document.createElement('button');
				card.type = 'button';
				card.className = 'mode-card';
				const ct = document.createElement('div');
				ct.className = 'mode-card-title';
				ct.textContent = st.title;
				const cd = document.createElement('div');
				cd.className = 'mode-card-desc';
				cd.textContent = st.desc;
				card.appendChild(ct);
				card.appendChild(cd);
				card.addEventListener('click', () => {
					vscode.postMessage({ type: 'setMode', mode: st.mode });
					if (st.promptPrefix) {
						promptInput.value = st.promptPrefix;
					}
					promptInput.focus();
				});
				grid.appendChild(card);
			}
			emptyWrap.appendChild(grid);
			transcriptEl.appendChild(emptyWrap);
			return;
		}

		const plainMode = isFocusPlainTextMode();
		let msgNum = 0;
		for (const msg of messages) {
			msgNum += 1;
			const item = document.createElement('article');
			item.className = `msg-item ${msg.role}${plainMode ? ' plain-text-msg' : ''}`;
			item.setAttribute('data-a11y-item', 'message');
			const roleName = msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Tarot Assistant' : 'System';
			item.setAttribute('aria-label', `Message ${msgNum}, ${roleName}`);
			if (plainMode) {
				item.tabIndex = 0;
				const hdr = document.createElement('div');
				hdr.className = 'plain-text-msg-header';
				hdr.textContent = `[Message ${msgNum} · ${roleName}]`;
				item.appendChild(hdr);
			}

			if (msg.thought) {
				const d = document.createElement('details');
				d.className = 'disclosure';
				const s = document.createElement('summary');
				s.textContent = t('thoughtLabel');
				const b = document.createElement('pre');
				b.className = 'disclosure-content';
				b.textContent = msg.thought;
				d.appendChild(s);
				d.appendChild(b);
				item.appendChild(d);
			}

			if (Array.isArray(msg.tools) && msg.tools.length > 0) {
				const d = document.createElement('details');
				d.className = 'disclosure';
				const s = document.createElement('summary');
				s.textContent = t('stepsLabel', msg.tools.length);
				const ul = document.createElement('ul');
				ul.className = 'tools-list';
				for (const tool of msg.tools) {
					const li = document.createElement('li');
					li.textContent = tool;
					ul.appendChild(li);
				}
				d.appendChild(s);
				d.appendChild(ul);
				item.appendChild(d);
			}

			const body = document.createElement('div');
			body.className = 'msg-content';
			if (plainMode) {
				const pre = document.createElement('pre');
				pre.className = 'plain-text-body';
				pre.textContent = toFocusPlainText(msg.content || '');
				body.appendChild(pre);
			} else if (msg.role === 'assistant' && window.TarotSafeMarkdown) {
				window.TarotSafeMarkdown.render(body, msg.content || '');
			} else {
				body.textContent = msg.content || '';
			}
			item.appendChild(body);

			if (plainMode && Array.isArray(msg.inlineDiffs) && msg.inlineDiffs.length > 0) {
				for (const card of msg.inlineDiffs) {
					const diffSec = document.createElement('section');
					diffSec.className = 'inline-diff-card plain-text-diff';
					diffSec.tabIndex = 0;
					diffSec.setAttribute('data-a11y-item', 'diff');
					diffSec.setAttribute('aria-label', `Diff for ${card.relativePath} (${card.status}, +${card.added} additions, -${card.removed} deletions)`);
					const pre = document.createElement('pre');
					pre.className = 'plain-text-diff-body';
					const lines = [`Diff: ${card.relativePath} (${card.status}, +${card.added} additions, -${card.removed} deletions)`];
					for (const hunk of card.hunks || []) {
						if (hunk.header) { lines.push(`Hunk: ${hunk.header}`); }
						for (const dl of hunk.lines || []) {
							const pfx = dl.kind === 'add' ? 'ADD:' : dl.kind === 'del' ? 'DEL:' : 'CTX:';
							lines.push(`  ${pfx} ${dl.text}`);
						}
					}
					pre.textContent = lines.join('\n');
					diffSec.appendChild(pre);
					item.appendChild(diffSec);
				}
			}

			if (msg.role === 'assistant' && (msg.elapsedMs || msg.totalTokens)) {
				const footer = document.createElement('div');
				footer.className = 'msg-footer';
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
				footer.textContent = parts.join(' · ');
				footer.title = buildTurnUsageTooltip(msg);
				item.appendChild(footer);
			}

			transcriptEl.appendChild(item);
		}

		// Inline expandable Changed Files / Diffs summary card inside Focus Mode transcript
		const changed = (state && Array.isArray(state.changedFiles)) ? state.changedFiles : [];
		if (changed.length > 0) {
			const diffDetails = document.createElement('details');
			diffDetails.className = `inline-diff-card${plainMode ? ' plain-text-diff' : ''}`;
			diffDetails.setAttribute('data-a11y-item', 'diff');
			diffDetails.setAttribute('aria-label', `Changed Files (${changed.length})`);
			if (plainMode) {
				diffDetails.tabIndex = 0;
			}
			diffDetails.open = true;
			const summary = document.createElement('summary');
			summary.textContent = `Changed Files (${changed.length})`;
			diffDetails.appendChild(summary);
			const list = document.createElement('div');
			list.className = 'inline-diff-list';
			for (const f of changed.slice(0, 12)) {
				const row = document.createElement('button');
				row.type = 'button';
				row.className = 'inline-diff-row';
				const pathSpan = document.createElement('span');
				pathSpan.className = 'inline-diff-path';
				pathSpan.textContent = `[${f.status}] ${f.relativePath}`;
				row.appendChild(pathSpan);
				const statSpan = document.createElement('span');
				statSpan.className = 'inline-diff-stats';
				statSpan.textContent = plainMode
					? `+${f.added || 0} additions, -${f.removed || 0} deletions`
					: `+${f.added || 0} / -${f.removed || 0}`;
				row.appendChild(statSpan);
				row.setAttribute('aria-label', `Open diff for ${f.relativePath}, status ${f.status}, +${f.added || 0} additions, -${f.removed || 0} deletions`);
				row.addEventListener('click', () => vscode.postMessage({ type: 'openDiff', relativePath: f.relativePath }));
				list.appendChild(row);
			}
			diffDetails.appendChild(list);
			transcriptEl.appendChild(diffDetails);
		}
		transcriptEl.scrollTop = transcriptEl.scrollHeight;
	}

	function renderComposerControls() {
		if (!state) { return; }
		const activeSession = state.activeSession || {};

		repoSelect.textContent = '';
		for (const r of state.repos || []) {
			const opt = document.createElement('option');
			opt.value = r.path;
			opt.textContent = r.name;
			opt.selected = r.path === activeSession.repoRoot;
			repoSelect.appendChild(opt);
		}

		worktreeSelect.textContent = '';
		const baseOpt = document.createElement('option');
		baseOpt.value = '';
		baseOpt.textContent = t('currentBranch');
		baseOpt.selected = !activeSession.worktreePath;
		worktreeSelect.appendChild(baseOpt);
		for (const wt of state.worktrees || []) {
			const opt = document.createElement('option');
			opt.value = wt.path;
			opt.dataset.branch = wt.branch;
			opt.textContent = `⎇ ${wt.branch}`;
			opt.selected = wt.path === activeSession.worktreePath;
			worktreeSelect.appendChild(opt);
		}
		const createOpt = document.createElement('option');
		createOpt.value = '__create__';
		createOpt.textContent = t('createWorktree');
		worktreeSelect.appendChild(createOpt);

		agentSelect.textContent = '';
		for (const a of state.agents || []) {
			const opt = document.createElement('option');
			opt.value = a.id;
			opt.disabled = !a.available;
			opt.textContent = a.available ? a.displayName : `${a.displayName} (off)`;
			opt.selected = a.id === state.activeAgentId;
			agentSelect.appendChild(opt);
		}

		modeSelect.value = activeSession.mode || 'vibe';
		const rawAutonomy = activeSession.autonomy || 'acceptFileChanges';
		autonomySelect.value = rawAutonomy === 'autopilot' ? 'acceptFileChanges' : rawAutonomy;
		if (!autonomySelect.value) {
			autonomySelect.value = 'acceptFileChanges';
		}
		updateFocusSendButton();
	}

	function updateFocusSendButton() {
		// `state.isRunning` already means "the pane's own active session is running" (M6.21);
		// other sessions may be streaming concurrently in the background without affecting this.
		const isAnyRunning = Boolean(state && state.isRunning);
		const isActiveRunning = isAnyRunning;
		const hasText = promptInput.value.trim().length > 0;
		const queueCount = (state && typeof state.queueCount === 'number') ? state.queueCount : 0;

		promptInput.placeholder = isAnyRunning ? t('composerQueuePlaceholder') : t('composerPlaceholder');
		if (isActiveRunning && !hasText) {
			sendBtn.textContent = t('stop');
			sendBtn.classList.add('is-stop');
		} else if (isAnyRunning) {
			sendBtn.textContent = queueCount > 0 ? t('queueWithCount', queueCount) : t('queue');
			sendBtn.classList.remove('is-stop');
		} else {
			sendBtn.textContent = t('send');
			sendBtn.classList.remove('is-stop');
		}
	}

	function renderInspector() {
		if (!state) { return; }

		specsListEl.textContent = '';
		for (const sp of state.specs || []) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'inspector-row';
			btn.textContent = `${sp.slug} · ${sp.done}/${sp.total}`;
			btn.title = btn.textContent;
			btn.addEventListener('click', () => vscode.postMessage({ type: 'openSpec', dirPath: sp.dirPath }));
			specsListEl.appendChild(btn);
		}

		filesListEl.textContent = '';
		for (const f of state.changedFiles || []) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'inspector-row';
			btn.textContent = `[${f.status}] ${f.relativePath}`;
			btn.title = f.relativePath;
			btn.addEventListener('click', () => vscode.postMessage({ type: 'openDiff', relativePath: f.relativePath }));
			filesListEl.appendChild(btn);
		}

		runsListEl.textContent = '';
		for (const r of state.workflowRuns || []) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'inspector-row';
			btn.textContent = `${r.recipeName} · ${r.status}`;
			btn.title = btn.textContent;
			btn.addEventListener('click', () => vscode.postMessage({ type: 'openWorkflowRun', runId: r.id }));
			runsListEl.appendChild(btn);
		}
	}

	collapseLeftBtn.addEventListener('click', () => {
		layoutState.leftMode = 'strip';
		applyLayout();
		persistLayout();
	});
	expandLeftBtn.addEventListener('click', () => {
		layoutState.leftMode = 'expanded';
		applyLayout();
		persistLayout();
	});
	if (stripExpandBtn) {
		stripExpandBtn.addEventListener('click', () => {
			layoutState.leftMode = 'expanded';
			applyLayout();
			persistLayout();
		});
	}
	if (stripNewBtn) {
		stripNewBtn.addEventListener('click', () => vscode.postMessage({ type: 'newSession' }));
	}
	if (stripQuickOpenBtn) {
		stripQuickOpenBtn.addEventListener('click', () => vscode.postMessage({ type: 'openQuickOpen' }));
	}
	if (quickOpenBtn) {
		quickOpenBtn.addEventListener('click', () => vscode.postMessage({ type: 'openQuickOpen' }));
	}
	toggleRightBtn.addEventListener('click', () => {
		layoutState.rightCollapsed = !layoutState.rightCollapsed;
		applyLayout();
		persistLayout();
	});
	exitFocusBtn.addEventListener('click', () => vscode.postMessage({ type: 'exitFocusMode' }));
	refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
	newSessionBtn.addEventListener('click', () => vscode.postMessage({ type: 'newSession' }));
	contextBtn.addEventListener('click', () => vscode.postMessage({ type: 'pickContext' }));

	document.getElementById('btn-shortcut-schedule').addEventListener('click', () => vscode.postMessage({ type: 'openSchedule' }));
	document.getElementById('btn-shortcut-config').addEventListener('click', () => vscode.postMessage({ type: 'openAgentConfig' }));
	document.getElementById('btn-shortcut-settings').addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
	const stripScheduleBtn = document.getElementById('btn-strip-schedule');
	const stripConfigBtn = document.getElementById('btn-strip-config');
	const stripSettingsBtn = document.getElementById('btn-strip-settings');
	if (stripScheduleBtn) { stripScheduleBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSchedule' })); }
	if (stripConfigBtn) { stripConfigBtn.addEventListener('click', () => vscode.postMessage({ type: 'openAgentConfig' })); }
	if (stripSettingsBtn) { stripSettingsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' })); }

	attachResizer(leftResizer, 'left');
	attachResizer(rightResizer, 'right');

	searchInput.addEventListener('input', () => {
		searchQuery = searchInput.value.trim();
		renderSessions();
	});

	for (const pill of filtersEl.querySelectorAll('.filter-pill')) {
		pill.addEventListener('click', () => {
			currentFilter = pill.dataset.filter || 'all';
			for (const p of filtersEl.querySelectorAll('.filter-pill')) {
				p.classList.toggle('active', p === pill);
			}
			renderSessions();
		});
	}

	for (const chip of document.querySelectorAll('.chip-btn')) {
		chip.addEventListener('click', () => {
			const text = chip.dataset.followup || chip.textContent || '';
			if (text) {
				vscode.postMessage({ type: 'send', prompt: text });
			}
		});
	}

	repoSelect.addEventListener('change', () => vscode.postMessage({ type: 'selectRepo', repoRoot: repoSelect.value }));
	worktreeSelect.addEventListener('change', () => {
		const selected = worktreeSelect.options[worktreeSelect.selectedIndex];
		vscode.postMessage({
			type: 'selectWorktree',
			worktreePath: worktreeSelect.value,
			branch: selected ? selected.dataset.branch : undefined,
		});
	});
	agentSelect.addEventListener('change', () => vscode.postMessage({ type: 'selectAgent', agentId: agentSelect.value }));
	modeSelect.addEventListener('change', () => vscode.postMessage({ type: 'setMode', mode: modeSelect.value }));
	autonomySelect.addEventListener('change', () => vscode.postMessage({ type: 'setAutonomy', autonomy: autonomySelect.value }));

	const focusAttachmentsEl = document.getElementById('focus-attachments');
	const focusComposerBoxEl = document.querySelector('.composer-box');
	const FOCUS_ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
	const FOCUS_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
	const FOCUS_MAX_DROPPED_TEXT_BYTES = 2 * 1024 * 1024;
	const FOCUS_MAX_DROPPED_BINARY_BYTES = 20 * 1024 * 1024;
	const FOCUS_BINARY_DOC_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|zip|tar|gz|7z|rar|wasm|bmp|ico|avif|tiff?|mp3|mp4|wav|ogg|webm|mov|sqlite|db)$/i;

	function renderFocusAttachments() {
		if (!focusAttachmentsEl) { return; }
		focusAttachmentsEl.textContent = '';
		const list = (state && Array.isArray(state.attachments)) ? state.attachments : [];
		focusAttachmentsEl.classList.toggle('hidden', list.length === 0);
		list.forEach((att, idx) => {
			const chip = document.createElement('span');
			const isImage = att.kind === 'image' && typeof att.previewDataUrl === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(att.previewDataUrl);
			chip.className = isImage ? 'focus-att-chip image-chip' : 'focus-att-chip';
			if (isImage) {
				const img = document.createElement('img');
				img.className = 'focus-att-thumb';
				img.src = att.previewDataUrl;
				img.alt = att.label || 'image';
				chip.appendChild(img);
			}
			const lbl = document.createElement('span');
			lbl.textContent = isImage ? att.label : `#${att.label}`;
			chip.appendChild(lbl);
			const rm = document.createElement('button');
			rm.type = 'button';
			rm.className = 'focus-att-remove';
			rm.textContent = '×';
			rm.addEventListener('click', () => vscode.postMessage({ type: 'removeAttachment', index: idx }));
			chip.appendChild(rm);
			focusAttachmentsEl.appendChild(chip);
		});
	}

	function resolveFocusImageMime(file) {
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

	function isFocusBinaryDocumentFile(file) {
		const mime = String((file && file.type) || '').trim().toLowerCase();
		if (mime === 'application/pdf' || mime.startsWith('audio/') || mime.startsWith('video/') || mime.includes('zip') || mime.includes('officedocument') || mime === 'application/msword') {
			return true;
		}
		return FOCUS_BINARY_DOC_EXT_RE.test(String((file && file.name) || ''));
	}

	function sendFocusBinaryFile(file) {
		if (!file) { return false; }
		if (file.size > FOCUS_MAX_DROPPED_BINARY_BYTES) {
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

	function attachFocusNonImageFile(file) {
		if (!file) { return false; }
		if (typeof file.path === 'string' && file.path.trim()) {
			vscode.postMessage({ type: 'attachDroppedUris', uris: [file.path.trim()] });
			return true;
		}
		if (isFocusBinaryDocumentFile(file)) {
			return sendFocusBinaryFile(file);
		}
		if (file.size <= FOCUS_MAX_DROPPED_TEXT_BYTES) {
			const reader = new FileReader();
			reader.onload = () => {
				if (typeof reader.result === 'string') {
					if (reader.result.includes('\u0000')) {
						sendFocusBinaryFile(file);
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
		return sendFocusBinaryFile(file);
	}

	function readFocusDroppedDirectoryEntry(dirEntry) {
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

	function sendFocusImageBlob(blob, mime, fileName) {
		if (!blob || !FOCUS_ALLOWED_IMAGE_MIMES.has(mime)) { return false; }
		const resolvedName = fileName || `paste.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`;
		if (blob.size > FOCUS_MAX_IMAGE_BYTES) {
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

	function collectFocusDataTransferFiles(dt) {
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

	function handleFocusImageFiles(fileList) {
		if (!fileList || fileList.length === 0) { return false; }
		let handled = false;
		for (const file of Array.from(fileList)) {
			const mime = resolveFocusImageMime(file);
			if (!mime) { continue; }
			if (sendFocusImageBlob(file, mime, file.name)) {
				handled = true;
			}
		}
		return handled;
	}

	async function tryReadFocusImageFromAsyncClipboard() {
		if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') { return false; }
		try {
			const items = await navigator.clipboard.read();
			let attached = false;
			for (const item of items) {
				const mime = item.types.find(t => FOCUS_ALLOWED_IMAGE_MIMES.has(String(t).toLowerCase()));
				if (!mime) { continue; }
				const blob = await item.getType(mime);
				if (sendFocusImageBlob(blob, mime.toLowerCase(), '')) {
					attached = true;
				}
			}
			return attached;
		} catch {
			return false;
		}
	}

	let focusLastPasteEventAt = 0;
	document.addEventListener('paste', e => {
		focusLastPasteEventAt = Date.now();
		const dt = e.clipboardData;
		if (!dt) {
			void tryReadFocusImageFromAsyncClipboard();
			return;
		}
		const pastedUris = extractFocusDroppedUris(dt);
		if (pastedUris.length > 0) {
			vscode.postMessage({ type: 'attachDroppedUris', uris: pastedUris });
			e.preventDefault();
			return;
		}
		const files = collectFocusDataTransferFiles(dt);
		if (files.length > 0) {
			let handled = handleFocusImageFiles(files);
			for (const file of files) {
				if (!resolveFocusImageMime(file) && attachFocusNonImageFile(file)) {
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
			void tryReadFocusImageFromAsyncClipboard();
		}
	});

	document.addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key || '').toLowerCase() === 'v') {
			const triggerTime = Date.now();
			setTimeout(() => {
				if (focusLastPasteEventAt < triggerTime) {
					void tryReadFocusImageFromAsyncClipboard();
				}
			}, 60);
		}

		// M6.34 — Full keyboard navigation in Plain-Text Accessibility Mode
		if (isFocusPlainTextMode()) {
			const lowerKey = String(e.key || '').toLowerCase();
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'i') {
				e.preventDefault();
				promptInput.focus();
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'm') {
				e.preventDefault();
				focusAccessibleTranscriptItem('last');
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'd') {
				e.preventDefault();
				const diffs = Array.from(transcriptEl.querySelectorAll('[data-a11y-item="diff"]'));
				if (diffs.length > 0) {
					const cur = document.activeElement && document.activeElement.closest('[data-a11y-item="diff"]');
					const nextIdx = cur ? (diffs.indexOf(cur) + 1) % diffs.length : 0;
					diffs[nextIdx].focus();
					diffs[nextIdx].scrollIntoView({ block: 'nearest' });
				}
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
				e.preventDefault();
				focusAccessibleTranscriptItem(e.key === 'ArrowDown' ? 1 : -1);
				return;
			}
			const inTranscript = document.activeElement && transcriptEl.contains(document.activeElement);
			const isTextInput = document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT');
			if (inTranscript && !isTextInput && !e.altKey && !e.ctrlKey && !e.metaKey) {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					focusAccessibleTranscriptItem(1);
				} else if (e.key === 'ArrowUp') {
					e.preventDefault();
					focusAccessibleTranscriptItem(-1);
				} else if (e.key === 'Home') {
					e.preventDefault();
					focusAccessibleTranscriptItem('first');
				} else if (e.key === 'End') {
					e.preventDefault();
					focusAccessibleTranscriptItem('last');
				}
			}
		}
	});
	function extractFocusDroppedUris(dt) {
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
				for (const line of uriList.split(/\r?\n/)) { pushUri(line); }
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

	function isFocusSupportedDrag(dt) {
		if (!dt) { return false; }
		const types = Array.from(dt.types || []).map(t => String(t).toLowerCase());
		return types.includes('files')
			|| types.includes('text/uri-list')
			|| types.includes('application/vnd.code.uri-list')
			|| types.includes('resourceurls')
			|| types.includes('codefiles')
			|| types.includes('codeeditors');
	}

	let focusDragDepth = 0;
	document.addEventListener('dragenter', e => {
		if (isFocusSupportedDrag(e.dataTransfer)) {
			e.preventDefault();
			focusDragDepth++;
			if (focusComposerBoxEl) { focusComposerBoxEl.classList.add('drag-over'); }
		}
	});
	document.addEventListener('dragover', e => {
		if (isFocusSupportedDrag(e.dataTransfer)) {
			e.preventDefault();
			if (e.dataTransfer) { e.dataTransfer.dropEffect = 'copy'; }
			if (focusComposerBoxEl) { focusComposerBoxEl.classList.add('drag-over'); }
		}
	});
	document.addEventListener('dragleave', () => {
		focusDragDepth = Math.max(0, focusDragDepth - 1);
		if (focusDragDepth === 0 && focusComposerBoxEl) {
			focusComposerBoxEl.classList.remove('drag-over');
		}
	});
	document.addEventListener('drop', e => {
		focusDragDepth = 0;
		if (focusComposerBoxEl) { focusComposerBoxEl.classList.remove('drag-over'); }
		const dt = e.dataTransfer;
		if (!dt) { return; }
		let handled = false;
		const uris = extractFocusDroppedUris(dt);
		if (uris.length > 0) {
			vscode.postMessage({ type: 'attachDroppedUris', uris });
			e.preventDefault();
			return;
		}
		const regularFiles = [];
		if (dt.items && dt.items.length > 0) {
			for (const item of Array.from(dt.items)) {
				if (item.kind !== 'file') { continue; }
				const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
				if (entry && entry.isDirectory) {
					readFocusDroppedDirectoryEntry(entry);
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
			if (handleFocusImageFiles(regularFiles)) { handled = true; }
			for (const file of regularFiles) {
				if (resolveFocusImageMime(file)) { continue; }
				if (attachFocusNonImageFile(file)) { handled = true; }
			}
		}
		if (handled) { e.preventDefault(); }
	});

	const focusSlashMenuEl = document.getElementById('focus-slash-menu');
	let focusSlashSelectedIndex = 0;
	let focusSlashVisibleItems = [];

	function scoreFocusSlashMatch(item, rawQuery) {
		const cleaned = (rawQuery || '').trim().toLowerCase().replace(/^\/+/, '');
		if (!cleaned) { return 1; }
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

	function getFocusSlashCatalog() {
		return (state && Array.isArray(state.slashCommands)) ? state.slashCommands : [];
	}

	function closeFocusSlashMenu() {
		if (focusSlashMenuEl) {
			focusSlashMenuEl.classList.add('hidden');
		}
		focusSlashVisibleItems = [];
	}

	function updateFocusSlashHighlight() {
		if (!focusSlashMenuEl) { return; }
		const buttons = focusSlashMenuEl.querySelectorAll('.slash-menu-item');
		buttons.forEach((btn, idx) => {
			const selected = idx === focusSlashSelectedIndex;
			btn.classList.toggle('is-selected', selected);
			btn.setAttribute('aria-selected', selected ? 'true' : 'false');
			if (selected) {
				btn.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	function executeFocusSlashItem(item, autocompleteOnly) {
		if (!item) { return; }
		closeFocusSlashMenu();
		if (autocompleteOnly && item.takesArgs) {
			promptInput.value = `${item.command} `;
			promptInput.focus();
			return;
		}
		promptInput.value = '';
		vscode.postMessage({ type: 'runSlashCommand', slashCommand: item.command });
	}

	function renderFocusSlashMenu(filterText) {
		if (!focusSlashMenuEl) { return; }
		const catalog = getFocusSlashCatalog();
		const cleaned = (filterText || '').trim().replace(/^\/+/, '');
		const filtered = cleaned
			? catalog
				.map((item, idx) => ({ item, score: scoreFocusSlashMatch(item, cleaned), idx }))
				.filter(e => e.score > 0)
				.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
				.map(e => e.item)
			: catalog;

		focusSlashVisibleItems = filtered;
		focusSlashSelectedIndex = 0;
		focusSlashMenuEl.textContent = '';

		if (filtered.length === 0) {
			closeFocusSlashMenu();
			return;
		}

		let lastCategory = '';
		filtered.forEach((entry, idx) => {
			if (!cleaned && entry.categoryLabel && entry.categoryLabel !== lastCategory) {
				lastCategory = entry.categoryLabel;
				const header = document.createElement('div');
				header.className = 'slash-popup-header';
				header.textContent = entry.categoryLabel;
				focusSlashMenuEl.appendChild(header);
			}
			const btn = document.createElement('button');
			btn.className = 'slash-menu-item';
			btn.type = 'button';
			btn.setAttribute('role', 'menuitem');

			const tag = document.createElement('span');
			tag.className = 'slash-menu-tag';
			tag.textContent = entry.command;

			const desc = document.createElement('span');
			desc.className = 'slash-menu-desc';
			desc.textContent = entry.description || entry.name;

			btn.appendChild(tag);
			btn.appendChild(desc);
			btn.addEventListener('mouseenter', () => {
				focusSlashSelectedIndex = idx;
				updateFocusSlashHighlight();
			});
			btn.addEventListener('click', () => executeFocusSlashItem(entry, false));
			focusSlashMenuEl.appendChild(btn);
		});
		focusSlashMenuEl.classList.remove('hidden');
		updateFocusSlashHighlight();
	}

	function isFocusSlashCommand(rawText) {
		const firstToken = rawText.split(/\s+/, 1)[0].toLowerCase();
		if (!firstToken.startsWith('/')) { return false; }
		return getFocusSlashCatalog().some(item =>
			String(item.command || '').toLowerCase() === firstToken
			|| (Array.isArray(item.aliases) && item.aliases.some(a => String(a || '').toLowerCase() === firstToken)),
		);
	}

	function submit() {
		const text = promptInput.value.trim();
		// `state.isRunning` already means "the pane's own active session is running" (M6.21).
		const isAnyRunning = Boolean(state && state.isRunning);
		const isActiveRunning = isAnyRunning;
		if (isActiveRunning && !text) {
			vscode.postMessage({ type: 'cancel' });
			return;
		}
		if (!text) { return; }
		closeFocusSlashMenu();
		promptInput.value = '';
		updateFocusSendButton();
		if (!isAnyRunning && isFocusSlashCommand(text)) {
			vscode.postMessage({ type: 'runSlashCommand', slashCommand: text });
			return;
		}
		vscode.postMessage({ type: 'send', prompt: text });
	}

	const focusMentionMenuEl = document.getElementById('focus-mention-menu');
	let focusMentionSeq = 0;
	let focusMentionItems = [];
	let focusMentionIndex = 0;
	let focusMentionRange = null;

	function extractFocusMentionAtCursor() {
		const pos = typeof promptInput.selectionStart === 'number' ? promptInput.selectionStart : promptInput.value.length;
		const before = promptInput.value.slice(0, pos);
		const m = /(?:^|\s)([@#])([^\s@#]*)$/.exec(before);
		if (!m) { return null; }
		const query = m[2] || '';
		return { trigger: m[1], query, startOffset: pos - query.length - 1, endOffset: pos };
	}

	function closeFocusMentionMenu() {
		if (focusMentionMenuEl) {
			focusMentionMenuEl.classList.add('hidden');
		}
		focusMentionItems = [];
		focusMentionRange = null;
	}

	function updateFocusMentionHighlight() {
		if (!focusMentionMenuEl) { return; }
		const buttons = focusMentionMenuEl.querySelectorAll('.slash-menu-item');
		buttons.forEach((btn, idx) => {
			const selected = idx === focusMentionIndex;
			btn.classList.toggle('is-selected', selected);
			btn.setAttribute('aria-selected', selected ? 'true' : 'false');
			if (selected) {
				btn.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	function selectFocusMentionItem(item) {
		if (!item) { return; }
		if (focusMentionRange) {
			const val = promptInput.value;
			promptInput.value = (val.slice(0, focusMentionRange.startOffset) + val.slice(focusMentionRange.endOffset)).replace(/\s{2,}/g, ' ').trimStart();
		}
		closeFocusMentionMenu();
		vscode.postMessage({
			type: 'attachMention',
			kind: item.kind,
			relativePath: item.relativePath,
			label: item.label,
		});
		promptInput.focus();
	}

	function renderFocusMentionResults(items) {
		if (!focusMentionMenuEl || !focusMentionRange) { return; }
		focusMentionMenuEl.textContent = '';
		focusMentionItems = Array.isArray(items) ? items : [];
		focusMentionIndex = 0;
		if (focusMentionItems.length === 0) {
			closeFocusMentionMenu();
			return;
		}
		const header = document.createElement('div');
		header.className = 'slash-popup-header';
		header.textContent = 'Files, Folders, Specs & Symbols';
		focusMentionMenuEl.appendChild(header);

		const kindBadge = { file: '📄', folder: '📁', spec: '✦', symbol: 'λ' };
		focusMentionItems.forEach((item, idx) => {
			const btn = document.createElement('button');
			btn.className = 'slash-menu-item';
			btn.type = 'button';
			btn.setAttribute('role', 'menuitem');

			const tag = document.createElement('span');
			tag.className = 'slash-menu-tag';
			tag.textContent = `${kindBadge[item.kind] || '•'} ${item.label}`;

			const desc = document.createElement('span');
			desc.className = 'slash-menu-desc';
			desc.textContent = item.detail || item.relativePath;

			btn.appendChild(tag);
			btn.appendChild(desc);
			btn.addEventListener('mouseenter', () => {
				focusMentionIndex = idx;
				updateFocusMentionHighlight();
			});
			btn.addEventListener('click', () => selectFocusMentionItem(item));
			focusMentionMenuEl.appendChild(btn);
		});
		focusMentionMenuEl.classList.remove('hidden');
		updateFocusMentionHighlight();
	}

	sendBtn.addEventListener('click', submit);
	promptInput.addEventListener('input', () => {
		updateFocusSendButton();
		const val = promptInput.value;
		if (val.startsWith('/') && !val.includes(' ')) {
			closeFocusMentionMenu();
			renderFocusSlashMenu(val);
			return;
		} else {
			closeFocusSlashMenu();
		}
		const mention = extractFocusMentionAtCursor();
		if (mention) {
			focusMentionRange = mention;
			const reqId = ++focusMentionSeq;
			vscode.postMessage({ type: 'queryMentions', query: mention.query, requestId: reqId });
		} else {
			closeFocusMentionMenu();
		}
	});
	promptInput.addEventListener('keydown', e => {
		const mentionOpen = focusMentionMenuEl && !focusMentionMenuEl.classList.contains('hidden') && focusMentionItems.length > 0;
		if (mentionOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				focusMentionIndex = (focusMentionIndex + 1) % focusMentionItems.length;
				updateFocusMentionHighlight();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				focusMentionIndex = (focusMentionIndex - 1 + focusMentionItems.length) % focusMentionItems.length;
				updateFocusMentionHighlight();
				return;
			}
			if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
				e.preventDefault();
				selectFocusMentionItem(focusMentionItems[focusMentionIndex]);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				closeFocusMentionMenu();
				return;
			}
		}
		const slashOpen = focusSlashMenuEl && !focusSlashMenuEl.classList.contains('hidden') && focusSlashVisibleItems.length > 0;
		if (slashOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				focusSlashSelectedIndex = (focusSlashSelectedIndex + 1) % focusSlashVisibleItems.length;
				updateFocusSlashHighlight();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				focusSlashSelectedIndex = (focusSlashSelectedIndex - 1 + focusSlashVisibleItems.length) % focusSlashVisibleItems.length;
				updateFocusSlashHighlight();
				return;
			}
			if (e.key === 'Tab' && !e.shiftKey) {
				e.preventDefault();
				executeFocusSlashItem(focusSlashVisibleItems[focusSlashSelectedIndex], true);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				closeFocusSlashMenu();
				return;
			}
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				executeFocusSlashItem(focusSlashVisibleItems[focusSlashSelectedIndex], false);
				return;
			}
		}
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			submit();
		}
	});
	document.addEventListener('click', e => {
		if (focusSlashMenuEl && !focusSlashMenuEl.contains(e.target) && e.target !== promptInput) {
			closeFocusSlashMenu();
		}
		if (focusMentionMenuEl && !focusMentionMenuEl.contains(e.target) && e.target !== promptInput) {
			closeFocusMentionMenu();
		}
	});

	let liveArticle = null;
	let liveBodyEl = null;
	let liveToolsEl = null;
	let liveBuffer = '';
	let liveRenderRaf = 0;
	let liveSessionId = null;
	let renderedSessionId = null;
	let renderedPlainTextMode = false;
	let focusSrAnnouncerEl = null;
	let focusSrPendingText = '';
	let focusSrTimer = 0;

	function isFocusPlainTextMode() {
		return Boolean(state && state.plainTextMode);
	}

	function ensureFocusSrAnnouncer() {
		if (focusSrAnnouncerEl && focusSrAnnouncerEl.isConnected) {
			return focusSrAnnouncerEl;
		}
		const el = document.createElement('div');
		el.id = 'focus-sr-live-announcer';
		el.className = 'sr-only';
		el.setAttribute('role', 'status');
		el.setAttribute('aria-live', 'polite');
		el.setAttribute('aria-atomic', 'false');
		document.body.appendChild(el);
		focusSrAnnouncerEl = el;
		return el;
	}

	function announceFocusPolite(text) {
		const trimmed = String(text || '').trim();
		if (!trimmed) { return; }
		const el = ensureFocusSrAnnouncer();
		el.textContent = '';
		window.setTimeout(() => {
			if (el.isConnected) { el.textContent = trimmed; }
		}, 16);
	}

	function toFocusPlainText(markdown) {
		const normalized = String(markdown || '').replace(/\r\n/g, '\n');
		if (!normalized.trim()) { return ''; }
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
			if (inFence) { out.push(line); continue; }
			let text = line;
			const hm = text.match(/^#{1,6}\s+(.*)$/);
			if (hm) { text = `${hm[1].trim()}:`; }
			text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
			text = text.replace(/`([^`]+)`/g, '$1');
			text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
			text = text.replace(/__([^_]+)__/g, '$1');
			out.push(text);
		}
		if (inFence) { out.push('--- End Code ---'); }
		return out.join('\n').trim();
	}

	function focusAccessibleTranscriptItem(delta) {
		const items = Array.from(transcriptEl.querySelectorAll('[data-a11y-item]'));
		if (items.length === 0) { return false; }
		const active = document.activeElement;
		let idx = items.indexOf(active);
		if (idx === -1 && active) {
			const parentItem = active.closest('[data-a11y-item]');
			idx = parentItem ? items.indexOf(parentItem) : -1;
		}
		let nextIdx;
		if (delta === 'first') { nextIdx = 0; }
		else if (delta === 'last') { nextIdx = items.length - 1; }
		else if (idx === -1) { nextIdx = delta > 0 ? 0 : items.length - 1; }
		else { nextIdx = Math.max(0, Math.min(items.length - 1, idx + delta)); }
		const target = items[nextIdx];
		if (target) {
			target.focus();
			target.scrollIntoView({ block: 'nearest' });
			return true;
		}
		return false;
	}

	function applyFocusAccessibilityChrome() {
		const plain = isFocusPlainTextMode();
		document.body.classList.toggle('tarot-plain-text-mode', plain);
		transcriptEl.setAttribute('role', 'log');
		transcriptEl.setAttribute('aria-live', 'polite');
		transcriptEl.setAttribute('aria-relevant', 'additions text');
		transcriptEl.setAttribute('aria-label', 'Tarot conversation transcript');
		if (plain) {
			ensureFocusSrAnnouncer();
		}
	}

	function isNearBottom(el) {
		return el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
	}

	function flushLiveRender() {
		liveRenderRaf = 0;
		if (!liveBodyEl) { return; }
		if (liveSessionId && state && state.activeSessionId && liveSessionId !== state.activeSessionId) { return; }
		const stickBottom = isNearBottom(transcriptEl);
		if (isFocusPlainTextMode()) {
			liveBodyEl.textContent = '';
			const pre = document.createElement('pre');
			pre.className = 'plain-text-body';
			pre.textContent = toFocusPlainText(liveBuffer);
			liveBodyEl.appendChild(pre);
		} else if (window.TarotSafeMarkdown) {
			window.TarotSafeMarkdown.render(liveBodyEl, liveBuffer);
		} else {
			liveBodyEl.textContent = liveBuffer;
		}
		if (stickBottom) {
			transcriptEl.scrollTop = transcriptEl.scrollHeight;
		}
	}

	function scheduleLiveRender() {
		if (!liveRenderRaf) {
			liveRenderRaf = requestAnimationFrame(flushLiveRender);
		}
	}

	function attachLiveBubble() {
		const plain = isFocusPlainTextMode();
		liveArticle = document.createElement('article');
		liveArticle.className = `msg-item assistant streaming${plain ? ' plain-text-msg' : ''}`;
		liveArticle.setAttribute('data-a11y-item', 'message');
		liveArticle.setAttribute('aria-live', 'polite');
		liveArticle.setAttribute('aria-label', 'Tarot Assistant streaming response');
		if (plain) {
			liveArticle.tabIndex = 0;
			const hdr = document.createElement('div');
			hdr.className = 'plain-text-msg-header';
			hdr.textContent = '[Tarot Assistant · Streaming]';
			liveArticle.appendChild(hdr);
		}
		liveToolsEl = document.createElement('div');
		liveToolsEl.className = 'live-tools-strip';
		liveBodyEl = document.createElement('div');
		liveBodyEl.className = 'msg-content';
		liveBodyEl.setAttribute('aria-live', 'polite');
		if (plain) {
			const pre = document.createElement('pre');
			pre.className = 'plain-text-body';
			pre.textContent = toFocusPlainText(liveBuffer || '…');
			liveBodyEl.appendChild(pre);
		} else if (liveBuffer && window.TarotSafeMarkdown) {
			window.TarotSafeMarkdown.render(liveBodyEl, liveBuffer);
		} else {
			liveBodyEl.textContent = liveBuffer || '…';
		}
		liveArticle.appendChild(liveToolsEl);
		liveArticle.appendChild(liveBodyEl);
		transcriptEl.appendChild(liveArticle);
		transcriptEl.scrollTop = transcriptEl.scrollHeight;
	}

	function handleLiveStream(payload) {
		if (!payload || typeof payload.type !== 'string') { return; }
		if (payload.type === 'streamStart') {
			if (liveRenderRaf) { cancelAnimationFrame(liveRenderRaf); liveRenderRaf = 0; }
			liveBuffer = '';
			liveSessionId = payload.sessionId || (state && state.activeSessionId) || null;
			sendBtn.textContent = t('stop');
			if (!liveSessionId || !state || liveSessionId === state.activeSessionId) {
				attachLiveBubble();
				if (isFocusPlainTextMode()) {
					announceFocusPolite('Tarot started responding.');
				}
			} else {
				liveArticle = null;
				liveBodyEl = null;
				liveToolsEl = null;
			}
		} else if (payload.type === 'streamChunk' && payload.content) {
			liveBuffer += String(payload.content);
			if (liveBodyEl && (!liveSessionId || !state || liveSessionId === state.activeSessionId)) {
				scheduleLiveRender();
				if (isFocusPlainTextMode()) {
					focusSrPendingText += String(payload.content);
					if (!focusSrTimer) {
						focusSrTimer = window.setTimeout(() => {
							focusSrTimer = 0;
							const batch = toFocusPlainText(focusSrPendingText);
							focusSrPendingText = '';
							if (batch) { announceFocusPolite(batch); }
						}, 450);
					}
				}
			}
		} else if (payload.type === 'streamTool' && liveToolsEl && payload.toolName) {
			if (!liveSessionId || !state || liveSessionId === state.activeSessionId) {
				const stickBottom = isNearBottom(transcriptEl);
				const pill = document.createElement('span');
				pill.className = 'meta-badge running-badge';
				pill.textContent = `⚙ ${payload.toolName}`;
				liveToolsEl.appendChild(pill);
				if (isFocusPlainTextMode()) {
					announceFocusPolite(`Tool called: ${payload.toolName}`);
				}
				if (stickBottom) {
					transcriptEl.scrollTop = transcriptEl.scrollHeight;
				}
			}
		} else if (payload.type === 'streamEnd') {
			if (liveRenderRaf) { cancelAnimationFrame(liveRenderRaf); liveRenderRaf = 0; }
			if (focusSrTimer) { window.clearTimeout(focusSrTimer); focusSrTimer = 0; }
			const tail = toFocusPlainText(focusSrPendingText);
			focusSrPendingText = '';
			if (isFocusPlainTextMode()) {
				announceFocusPolite([tail, 'Tarot finished responding.'].filter(Boolean).join('. '));
			}
			liveArticle = null;
			liveBodyEl = null;
			liveToolsEl = null;
			liveBuffer = '';
			liveSessionId = null;
		}
	}

	window.addEventListener('message', event => {
		const msg = event.data;
		if (!msg || typeof msg !== 'object') { return; }
		if (msg.type === 'state') {
			state = msg;
			applyFocusAccessibilityChrome();
			if (!layoutInitialized && msg.layout && typeof msg.layout === 'object') {
				layoutState.leftWidth = typeof msg.layout.leftWidth === 'number' ? msg.layout.leftWidth : 280;
				layoutState.rightWidth = typeof msg.layout.rightWidth === 'number' ? msg.layout.rightWidth : 270;
				layoutState.leftMode = msg.layout.leftMode === 'strip' ? 'strip' : 'expanded';
				layoutState.rightCollapsed = Boolean(msg.layout.rightCollapsed);
				layoutInitialized = true;
				applyLayout();
			}
			const sessionSwitched = msg.activeSessionId !== renderedSessionId;
			const plainModeChanged = isFocusPlainTextMode() !== renderedPlainTextMode;
			renderSessions();
			renderStripSessions();
			// Always re-render when the user switches to a different session or toggles plainTextMode;
			// only preserve the live streaming bubble when staying on the same running session.
			if (sessionSwitched || plainModeChanged || !liveArticle || liveSessionId !== msg.activeSessionId) {
				liveArticle = null;
				liveBodyEl = null;
				liveToolsEl = null;
				renderTranscript();
				renderedSessionId = msg.activeSessionId;
				renderedPlainTextMode = isFocusPlainTextMode();
				if (msg.isRunning && liveSessionId && liveSessionId === msg.activeSessionId) {
					attachLiveBubble();
				}
			}
			renderComposerControls();
			renderFocusAttachments();
			renderInspector();
		} else if (msg.type === 'mentionResults') {
			if (msg.requestId === focusMentionSeq) {
				renderFocusMentionResults(msg.items);
			}
		} else if (msg.type === 'stream') {
			handleLiveStream(msg.payload);
		}
	});

	vscode.postMessage({ type: 'ready' });
})();
