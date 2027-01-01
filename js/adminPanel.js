const state = { summary: null, collections: [], activeCollection: null, view: 'overview', orders: [], ranksLoaded: false, rankLoadedFor: null, rankEditVersion: 0, rankDirty: false, rankLookupSeq: 0 };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const VIEW_LABELS = {
	overview: 'Overview',
	collections: 'Collections',
	activity: 'Activity log',
	balances: 'User balances',
	orders: 'Rank orders',
	shop: 'Shop rotation',
};

const ORDER_STATUS_LABELS = {
	pending_payment: 'Pending payment',
	paid: 'Paid',
	cancelled: 'Cancelled',
	expired: 'Expired',
	refunded: 'Refunded',
	needs_review: 'Needs review',
};

const ORDER_STATUS_CLASSES = {
	paid: 'is-on',
	needs_review: 'is-off',
	pending_payment: 'is-off',
	refunded: 'is-neutral',
	cancelled: 'is-neutral',
	expired: 'is-neutral',
};

const PLAN_LABELS = {
	member: 'Member',
	donator: 'Donator',
	vip: 'VIP',
	'vip+': 'VIP+',
	mvp: 'MVP',
	'mvp+': 'MVP+',
	gold: 'Gold',
	'gold+': 'Gold+',
};

const ACTION_LABELS = {
	'balance.set': 'Balance updated',
	'account.password.reset': 'Password reset',
	'account.rank.update': 'Rank updated',
	'rank.giveaway.create': 'Giveaway keys generated',
	'shop.item.create': 'Shop item created',
	'shop.item.update': 'Shop item updated',
	'shop.item.delete': 'Shop item deleted',
	'donation.approve': 'Donation approved',
	'rank.order.refund': 'Rank order refunded',
	'account.plan.update': 'Plan override updated',
};

const ACTION_ICONS = {
	'balance.set': '◉',
	'account.password.reset': '⚿',
	'account.rank.update': '★',
	'rank.giveaway.create': '✦',
	'shop.item.create': '＋',
	'shop.item.update': '✎',
	'shop.item.delete': '✕',
	'donation.approve': '✓',
	'rank.order.refund': '↩',
	'account.plan.update': '◈',
};

function formatUsdMinor(value) {
	const amount = Number(value);
	return Number.isFinite(amount) ? `$${(amount / 100).toFixed(2)}` : '—';
}

function formatWhen(value) {
	if (!value) return '—';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return '—';
	return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(value) {
	return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}

function showToast(message) {
	const toast = $('#toast');
	if (!toast) return;
	toast.textContent = message;
	toast.classList.add('is-visible');
	window.clearTimeout(showToast.timer);
	showToast.timer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

function redirectToLogin() {
	window.location.href = `/admin/login?returnTo=${encodeURIComponent(window.location.pathname)}`;
	return true;
}

function checkAuth(response) {
	if (response.status === 401) return redirectToLogin();
	return false;
}

function greetingForNow() {
	const hour = new Date().getHours();
	if (hour < 12) return 'Good morning, admin.';
	if (hour < 18) return 'Good afternoon, admin.';
	return 'Good evening, admin.';
}

function setConnectionState(summary) {
	const status = summary?.status || {};
	const connected = Boolean(status.connected);
	const kind = status.kind || 'database';
	$('#dataSource').textContent = connected ? kind === 'mongodb' ? 'MongoDB' : 'Firebase' : 'Offline';
	$('#dataSourceDetail').textContent = connected ? 'Connected and responding' : 'No live connection';
	$('#databaseKind').textContent = connected ? `${kind === 'mongodb' ? 'MongoDB' : 'Firebase'} data service` : status.message || 'Not configured';
	$('#databaseStatus').textContent = connected ? 'Online' : 'Offline';
	$('#databaseBullet').classList.toggle('off', !connected);
	$('#healthPill').textContent = connected ? 'All systems normal' : 'Needs attention';
	const notice = $('#connectionNotice');
	notice.hidden = connected;
	if (!connected) notice.textContent = status.message || 'No database connection is configured. Site tools remain available, but collection data cannot be loaded.';
}

function renderActivityChart(days) {
	const chart = $('#activityChart');
	const labels = $('#activityLabels');
	const note = $('#activityNote');
	if (!chart || !labels || !note) return;
	const list = Array.isArray(days) ? days : [];
	if (!list.length) {
		chart.innerHTML = '';
		labels.innerHTML = '';
		note.textContent = 'No activity data is available yet.';
		return;
	}
	const max = Math.max(1, ...list.map((day) => Number(day.count) || 0));
	const total = list.reduce((sum, day) => sum + (Number(day.count) || 0), 0);
	const dayLabels = list.map((day) => new Date(`${day.date}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' }));
	chart.innerHTML = list.map((day, index) => {
		const count = Number(day.count) || 0;
		const size = count ? Math.max(6, Math.round((count / max) * 100)) : 2;
		const suffix = count === 1 ? 'action' : 'actions';
		return `<i style="--size:${size}%" title="${count} ${suffix} on ${escapeHtml(dayLabels[index])}"></i>`;
	}).join('');
	labels.innerHTML = dayLabels.map((label) => `<span>${escapeHtml(label)}</span>`).join('');
	note.textContent = total ? `${total} admin ${total === 1 ? 'action' : 'actions'} in the last 7 days.` : 'No admin actions in the last 7 days.';
}

function applyCollectionFilter() {
	const query = String($('#globalSearch').value || '').trim().toLowerCase();
	const items = $$('.browser-item');
	let visible = 0;
	items.forEach((item) => {
		const match = !query || item.dataset.collection.toLowerCase().includes(query);
		item.hidden = !match;
		if (match) visible += 1;
	});
	$('#browserCount').textContent = query ? `${visible} of ${state.collections.length}` : String(state.collections.length);
	const browser = $('#collectionBrowser');
	let empty = browser.querySelector('.filter-empty');
	if (items.length && !visible) {
		if (!empty) {
			empty = document.createElement('div');
			empty.className = 'loading-row filter-empty';
			browser.appendChild(empty);
		}
		empty.textContent = `No collections match "${query}".`;
	} else if (empty) {
		empty.remove();
	}
}

function renderCollections() {
	const collections = state.collections;
	$('#collectionCount').textContent = collections.length;
	const empty = '<div class="empty-state"><span class="empty-icon">◌</span><strong>No collections found</strong><p>Connect Firebase or MongoDB to inspect site data.</p></div>';
	const rows = collections.length
		? collections.slice(0, 5).map((collection) => `<button class="collection-row" type="button" data-open-collection="${escapeHtml(collection.id)}"><span class="collection-symbol">▦</span><span><strong>${escapeHtml(collection.id)}</strong><small>Database collection</small></span><span class="collection-count">${collection.documentCount ?? 0}</span></button>`).join('')
		: empty;
	$('#collectionList').innerHTML = rows;
	$$('[data-open-collection]').forEach((row) => row.addEventListener('click', () => {
		switchView('collections');
		selectCollection(row.dataset.openCollection);
	}));
	$('#collectionBrowser').innerHTML = collections.length
		? collections.map((collection) => `<button class="browser-item" type="button" data-collection="${escapeHtml(collection.id)}"><strong>${escapeHtml(collection.id)}</strong><span>${collection.documentCount ?? 0}</span></button>`).join('')
		: empty;
	$$('.browser-item').forEach((item) => item.addEventListener('click', () => selectCollection(item.dataset.collection)));
	applyCollectionFilter();
}

async function loadSummary() {
	$('#lastUpdated').textContent = 'Refreshing...';
	try {
		const response = await fetch('/api/admin/summary');
		if (checkAuth(response)) return;
		if (!response.ok) throw new Error('Summary unavailable');
		state.summary = await response.json();
	} catch (error) {
		state.summary = { status: { connected: false, message: error.message === 'Summary unavailable' ? 'Admin authentication is required. Sign in again to continue.' : 'The admin API is unavailable. Start the server to view live data.' }, collections: [], totalDocuments: 0, activity: [] };
	}
	state.collections = state.summary.collections || [];
	$('#totalDocuments').textContent = (state.summary.totalDocuments || 0).toLocaleString();
	setConnectionState(state.summary);
	renderCollections();
	renderActivityChart(state.summary.activity || []);
	$('#lastUpdated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

async function selectCollection(name) {
	state.activeCollection = name;
	$$('.browser-item').forEach((item) => item.classList.toggle('is-active', item.dataset.collection === name));
	$('#documentTitle').textContent = name;
	$('#documentCount').textContent = '...';
	$('#documentTable').innerHTML = '<div class="loading-row">Loading documents</div>';
	try {
		const limit = $('#documentLimit').value;
		const response = await fetch(`/api/admin/collections/${encodeURIComponent(name)}?limit=${limit}`);
		if (checkAuth(response)) return;
		if (!response.ok) throw new Error('Documents unavailable');
		const result = await response.json();
		$('#documentCount').textContent = `${result.count} shown`;
		const documents = result.documents || [];
		if (!documents.length) {
			$('#documentTable').innerHTML = '<div class="empty-state"><span class="empty-icon">◌</span><strong>Collection is empty</strong><p>No documents were returned.</p></div>';
			return;
		}
		const keys = [...new Set(documents.flatMap((document) => Object.keys(document)))].slice(0, 5);
		$('#documentTable').innerHTML = `<table class="document-table"><thead><tr>${keys.map((key) => `<th>${escapeHtml(key)}</th>`).join('')}</tr></thead><tbody>${documents.map((document) => `<tr>${keys.map((key) => `<td title="${escapeHtml(JSON.stringify(document[key] ?? ''))}">${escapeHtml(typeof document[key] === 'object' ? JSON.stringify(document[key]) : document[key] ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
	} catch (error) {
		$('#documentCount').textContent = 'Unavailable';
		$('#documentTable').innerHTML = `<div class="empty-state"><span class="empty-icon">!</span><strong>Could not load documents</strong><p>${escapeHtml(error.message)}</p></div>`;
	}
}

function switchView(view, updateUrl = true) {
	if (!VIEW_LABELS[view]) view = 'overview';
	state.view = view;
	$$('.nav-item[data-view]').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
	$$('.mobile-view-tab[data-view]').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
	$$('.view-panel').forEach((panel) => panel.classList.toggle('is-visible', panel.dataset.panel === view));
	$('#viewCrumb').textContent = VIEW_LABELS[view];
	$('#pageTitle').textContent = view === 'overview' ? greetingForNow() : VIEW_LABELS[view];
	if (updateUrl && window.location.pathname !== `/admin/${view}`) window.history.pushState({}, '', `/admin/${view}`);
	if (view === 'activity') loadActivity();
	if (view === 'orders') loadRankOrders();
	if (view === 'balances') {
		if (!state.ranksLoaded) loadRankOptions();
		loadBalances();
	}
	if (view === 'shop') loadShopItems();
	if (view === 'collections') applyCollectionFilter();
}

function describeLog(log) {
	const details = log.details || {};
	const target = log.targetId || '';
	switch (log.action) {
		case 'balance.set':
			return `${target}: new balance ${Number(details.newBalance || 0).toLocaleString()}.`;
		case 'account.password.reset':
			return `Password reset for ${target}.`;
		case 'account.rank.update':
			return `${target}: rank set to ${details.newRank?.label || details.newRank || 'member'}.`;
		case 'rank.giveaway.create':
			return `${details.keysGenerated || details.count || 1} ${String(details.rank || '').toUpperCase()} key(s) generated for giveaways.`;
		case 'shop.item.create':
			return `${details.name || target} created (${details.period || 'weekly'}, price ${details.price ?? '—'}).`;
		case 'shop.item.update':
			return `Updated ${target}${details.changes ? `: ${Object.keys(details.changes).join(', ')}` : ''}.`;
		case 'shop.item.delete':
			return `Deleted shop item ${target}.`;
		case 'donation.approve':
			return `Approved donation ${target}.`;
		case 'rank.order.refund':
			return `${target}: ${details.username ? `${details.username} ` : ''}${String(details.rank || '').toUpperCase()} refunded (${formatUsdMinor(details.amountMinor)}).${details.refundReason ? ` Reason: ${details.refundReason}.` : ''}`;
		case 'account.plan.update':
			return `${target}: plan override ${details.planOverride || 'cleared'}; plan ${details.plan || 'member'}.`;
		default: {
			const entries = Object.entries(details).filter(([, value]) => value !== null && value !== undefined && value !== '');
			return entries.length ? `${target ? `${target}: ` : ''}${entries.map(([key, value]) => `${key} ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ')}` : target;
		}
	}
}

async function loadActivity() {
	const container = $('#activityList');
	if (!container) return;
	container.innerHTML = '<div class="loading-row">Loading activity</div>';
	try {
		const response = await fetch('/api/admin/activity?limit=50');
		if (checkAuth(response)) return;
		if (!response.ok) throw new Error('Could not load activity log.');
		const result = await response.json();
		const logs = result.logs || [];
		if (!logs.length) {
			container.innerHTML = '<div class="empty-state"><span class="empty-icon">◷</span><strong>No activity recorded yet</strong><p>Admin actions will appear here as they happen.</p></div>';
			return;
		}
		container.innerHTML = logs.map((log) => {
			const title = ACTION_LABELS[log.action] || String(log.action || 'Admin action').replace(/\./g, ' ');
			const time = log.createdAt ? new Date(log.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
			return `<div class="activity-item"><span class="activity-icon">${ACTION_ICONS[log.action] || '✓'}</span><div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(describeLog(log))}${log.actor ? ` · by ${escapeHtml(log.actor)}` : ''}</p></div><time>${escapeHtml(time)}</time></div>`;
		}).join('');
	} catch (error) {
		container.innerHTML = `<div class="empty-state"><span class="empty-icon">!</span><strong>Could not load activity</strong><p>${escapeHtml(error.message)}</p></div>`;
	}
}

function setShopStatus(message, type = '') {
	const status = $('#shopItemStatus');
	if (!status) return;
	status.textContent = message;
	status.className = `balance-status${type ? ` is-${type}` : ''}`;
}

async function toggleShopItem(id, active) {
	const response = await fetch(`/api/admin/shop/items/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ active: !active }),
	});
	if (checkAuth(response)) return;
	const result = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(result.error || 'Could not update shop item.');
	await setShopStatus(`${result.item?.name || 'Item'} is now ${result.item?.active === false ? 'inactive' : 'active'}.`, 'success');
	await loadShopItems();
	showToast('Shop rotation updated');
}

async function deleteShopItem(id) {
	if (!window.confirm('Delete this shop item? Accounts that bought it keep the cosmetic.')) return;
	const response = await fetch(`/api/admin/shop/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
	if (checkAuth(response)) return;
	const result = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(result.error || 'Could not delete shop item.');
	await setShopStatus('Shop item deleted.', 'success');
	await loadShopItems();
	showToast('Shop item deleted');
}

async function loadShopItems() {
	const rows = $('#shopItemRows');
	if (!rows) return;
	try {
		const response = await fetch('/api/admin/shop/items');
		if (checkAuth(response)) return;
		const result = await response.json();
		if (!response.ok) throw new Error(result.error || 'Could not load shop items.');
		const items = result.items || [];
		rows.innerHTML = items.length
			? items.map((item) => {
				const active = item.active !== false;
				return `<tr><td>${escapeHtml(item.icon || '')} ${escapeHtml(item.name)}<small>${escapeHtml(item.type)}${item.cosmeticId ? ` · ${escapeHtml(item.cosmeticId)}` : ''}</small></td><td class="cell-capitalize">${escapeHtml(item.period)}</td><td>${item.price === null || item.price === undefined ? '—' : Number(item.price).toLocaleString()}</td><td>${item.rotationLimit ?? 3}</td><td><span class="status-pill ${active ? 'is-on' : 'is-off'}">${active ? 'Active' : 'Inactive'}</span></td><td class="row-actions"><button class="shop-toggle" type="button" data-id="${escapeHtml(item.id)}" data-active="${active ? 'true' : 'false'}">${active ? 'Deactivate' : 'Activate'}</button><button class="shop-delete" type="button" data-id="${escapeHtml(item.id)}">Delete</button></td></tr>`;
			}).join('')
			: '<tr><td colspan="6">No custom shop items yet.</td></tr>';
	} catch (error) {
		rows.innerHTML = `<tr><td colspan="6">${escapeHtml(error.message)}</td></tr>`;
	}
}

async function loadRankOrders() {
	const rows = $('#orderRows');
	if (!rows) return;
	const status = $('#ordersStatus');
	const summary = $('#ordersSummary');
	if (status) {
		status.textContent = '';
		status.className = 'balance-status';
	}
	try {
		const response = await fetch('/api/admin/rank-orders?limit=100');
		if (checkAuth(response)) return;
		const result = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(result.error || 'Could not load rank orders.');
		const orders = Array.isArray(result.orders) ? result.orders : [];
		state.orders = orders;
		const paidCount = orders.filter((order) => order.status === 'paid').length;
		const reviewCount = orders.filter((order) => order.status === 'needs_review').length;
		if (summary) {
			summary.textContent = `${orders.length} order${orders.length === 1 ? '' : 's'}${reviewCount ? ` · ${reviewCount} need review` : ''}${paidCount ? ` · ${paidCount} paid` : ''}`;
		}
		rows.innerHTML = orders.length
			? orders.map((order) => {
				const orderStatus = String(order.status || '');
				const refundable = ['paid', 'needs_review'].includes(orderStatus) && Boolean(order.providerPaymentId);
				const statusLabel = ORDER_STATUS_LABELS[orderStatus] || orderStatus.replace(/_/g, ' ') || 'Unknown';
				const statusClass = ORDER_STATUS_CLASSES[orderStatus] || 'is-neutral';
				const payment = order.providerPaymentId || order.providerRef || '';
				const notes = [order.reviewReason, order.refundReason].filter(Boolean);
				return `<tr><td><span class="order-id" title="${escapeHtml(order._id)}">${escapeHtml(String(order._id || '').slice(-8))}</span><small>${escapeHtml(order.provider || 'provider')}${payment ? ` · ${escapeHtml(payment)}` : ''}</small></td><td>${escapeHtml(order.username || '—')}<small>${escapeHtml(order.accountId || '')}</small></td><td>${escapeHtml(String(order.rank || '').toUpperCase())}</td><td>${escapeHtml(formatUsdMinor(order.amountMinor))}<small>${escapeHtml(order.currency || 'USD')}</small></td><td><span class="status-pill ${statusClass}">${escapeHtml(statusLabel)}</span>${notes.length ? `<small>${escapeHtml(notes.join(' · '))}</small>` : ''}</td><td>${escapeHtml(formatWhen(order.createdAt))}</td><td class="row-actions">${refundable ? `<button class="shop-delete order-refund" type="button" data-id="${escapeHtml(order._id)}" data-username="${escapeHtml(order.username || '')}" data-rank="${escapeHtml(order.rank || '')}">Refund</button>` : `<span class="order-note">${orderStatus === 'refunded' ? 'Refunded' : '—'}</span>`}</td></tr>`;
			}).join('')
			: '<tr><td colspan="7">No rank orders yet.</td></tr>';
	} catch (error) {
		if (summary) summary.textContent = 'Unavailable';
		rows.innerHTML = `<tr><td colspan="7">${escapeHtml(error.message)}</td></tr>`;
	}
}

async function refundRankOrder(id, username, rank) {
	try {
		const response = await fetch(`/api/admin/rank-orders/${encodeURIComponent(id)}/refund`, { method: 'POST' });
		if (checkAuth(response)) return;
		const result = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(result.error || 'Could not refund order.');
		await loadRankOrders();
		const status = $('#ordersStatus');
		if (status) {
			status.textContent = `Refunded ${String(result.order?.rank || rank || '').toUpperCase()} order for ${result.order?.username || username || 'account'}. The rank stays if it came from a higher rank.`;
			status.className = 'balance-status is-success';
		}
		loadSummary();
		showToast('Rank order refunded');
	} catch (error) {
		const status = $('#ordersStatus');
		if (status) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		}
		showToast(error.message);
	}
}

function setPlanStatus(message, type = '') {
	const status = $('#planStatus');
	if (!status) return;
	status.textContent = message;
	status.className = `balance-status${type ? ` is-${type}` : ''}`;
}

function applyPlanAccount(account) {
	const planSelect = $('#planSelect');
	const current = $('#planCurrent');
	if (planSelect) planSelect.value = account.planOverride || '';
	if (!current) return;
	const rankLabel = account.rank?.label || account.rankId || 'Member';
	const planText = account.planLabel || PLAN_LABELS[account.plan] || account.plan || 'Member';
	const overrideText = account.planOverride ? `override ${PLAN_LABELS[account.planOverride] || account.planOverride}` : 'follows rank';
	current.textContent = `${account.username}: rank ${rankLabel}, plan ${planText} (${overrideText}).`;
}

function describePlanLimits(account) {
	const limits = account && account.limits;
	if (!limits) return '';
	const bundle = limits.bundlePacks === null || limits.bundlePacks === undefined ? 'unlimited' : String(limits.bundlePacks);
	const searches = limits.savedSearches === null || limits.savedSearches === undefined ? 'unlimited' : String(limits.savedSearches);
	const vault = limits.vaultAccess ? `${limits.memberPicksPerWeek} picks/week` : 'VIP+ only';
	return ` Upload ${limits.uploadMaxMb} MB, bundle ${bundle}, saved searches ${searches}, vault ${vault}.`;
}

async function lookupPlanAccount() {
	const input = $('#planIdentifier');
	const identifier = String(input?.value || '').trim();
	if (!identifier) {
		setPlanStatus('Enter a username or email first.', 'error');
		if (input) input.focus();
		return null;
	}
	setPlanStatus('Loading account...');
	try {
		const response = await fetch(`/api/admin/accounts/lookup?identifier=${encodeURIComponent(identifier)}`);
		if (checkAuth(response)) return null;
		const result = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(result.error || 'Could not load account.');
		applyPlanAccount(result.account);
		setPlanStatus(`Loaded ${result.account.username}. Choose a plan and save.`, 'success');
		return result.account;
	} catch (error) {
		setPlanStatus(error.message, 'error');
		return null;
	}
}

function setInitialView() {
	const routeView = window.location.pathname.split('/').filter(Boolean).pop();
	if (['collections', 'activity', 'balances', 'orders', 'shop'].includes(routeView)) switchView(routeView, false);
	else switchView('overview', false);
}

async function loadBalances() {
	const rows = $('#balanceRows');
	if (!rows) return;
	try {
		const response = await fetch('/api/admin/balances');
		if (checkAuth(response)) return;
		if (!response.ok) throw new Error('Could not load balances.');
		const result = await response.json();
		rows.innerHTML = result.balances.length
			? result.balances.map((record) => `<tr><td>${escapeHtml(record.username)}</td><td>${Number(record.balance || 0).toLocaleString()}</td><td>${record.updatedAt ? new Date(record.updatedAt).toLocaleString() : '—'}</td></tr>`).join('')
			: '<tr><td colspan="3">No server balances have been set.</td></tr>';
	} catch (error) {
		rows.innerHTML = `<tr><td colspan="3">${escapeHtml(error.message)}</td></tr>`;
	}
}

async function loadRankOptions() {
	const rankSelect = $('#rankSelect');
	const badgeSelect = $('#badgeSelect');
	if (!rankSelect || !badgeSelect) return;
	try {
		const response = await fetch('/api/admin/ranks');
		if (checkAuth(response)) return;
		if (!response.ok) throw new Error('Could not load ranks.');
		const result = await response.json();
		rankSelect.innerHTML = Object.entries(result.ranks).map(([id, rank]) => `<option value="${escapeHtml(id)}">${escapeHtml(rank.label)}</option>`).join('');
		badgeSelect.innerHTML = Object.entries(result.badges).map(([id, badge]) => `<button type="button" class="badge-toggle" data-badge="${escapeHtml(id)}" aria-pressed="false">${escapeHtml(badge.icon || '')} ${escapeHtml(badge.label)}</button>`).join('');
		state.ranksLoaded = true;
		if (!rankSelect.dataset.bound) {
			rankSelect.dataset.bound = '1';
			rankSelect.addEventListener('change', () => { state.rankEditVersion += 1; state.rankDirty = true; });
		}
		if (!badgeSelect.dataset.bound) {
			badgeSelect.dataset.bound = '1';
			badgeSelect.addEventListener('click', (event) => {
				const button = event.target.closest('.badge-toggle');
				if (!button) return;
				const selected = button.getAttribute('aria-pressed') === 'true';
				button.setAttribute('aria-pressed', String(!selected));
				button.classList.toggle('is-selected', !selected);
				state.rankEditVersion += 1;
				state.rankDirty = true;
			});
		}
	} catch (error) {
		$('#rankStatus').textContent = error.message;
		$('#rankStatus').className = 'balance-status is-error';
	}
}

function applyRankAccount(account) {
	const rankSelect = $('#rankSelect');
	const badgeSelect = $('#badgeSelect');
	if (rankSelect && account.rankId && [...rankSelect.options].some((option) => option.value === account.rankId)) {
		rankSelect.value = account.rankId;
	}
	const badges = Array.isArray(account.badges) ? account.badges.map((badge) => (typeof badge === 'string' ? badge : badge.id)) : [];
	$$('.badge-toggle').forEach((button) => {
		const selected = badges.includes(button.dataset.badge);
		button.setAttribute('aria-pressed', String(selected));
		button.classList.toggle('is-selected', selected);
	});
}

async function lookupRankAccount(identifier, { quiet = false, force = false } = {}) {
	const value = String(identifier || '').trim();
	const status = $('#rankStatus');
	if (!value) return null;
	if (!state.ranksLoaded) await loadRankOptions();
	const seq = ++state.rankLookupSeq;
	const editVersion = state.rankEditVersion;
	try {
		const response = await fetch(`/api/admin/accounts/lookup?identifier=${encodeURIComponent(value)}`);
		if (checkAuth(response)) return null;
		const result = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(result.error || 'Could not load account.');
		// Do not overwrite choices the admin made while the lookup was in flight.
		if (seq !== state.rankLookupSeq || (!force && state.rankEditVersion !== editVersion)) return null;
		applyRankAccount(result.account);
		state.rankLoadedFor = value.toLowerCase();
		state.rankDirty = false;
		if (!quiet) {
			const badgeLabels = (result.account.badges || []).map((badge) => badge.label || badge);
			status.textContent = `Loaded ${result.account.username}: ${result.account.rank?.label || 'Member'}${badgeLabels.length ? `, badges: ${badgeLabels.join(', ')}` : ', no badges'}.`;
			status.className = 'balance-status';
		}
		return result.account;
	} catch (error) {
		if (!quiet) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		}
		return null;
	}
}

async function refreshActiveView() {
	await loadSummary();
	if (state.view === 'balances') await loadBalances();
	if (state.view === 'orders') await loadRankOrders();
	if (state.view === 'shop') await loadShopItems();
	if (state.view === 'activity') await loadActivity();
	if (state.view === 'collections' && state.activeCollection) await selectCollection(state.activeCollection);
}

function setupInteractions() {
	$$('.nav-item[data-view], .mobile-view-tab[data-view]').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.view)));
	$$('[data-go="collections"]').forEach((item) => item.addEventListener('click', () => switchView('collections')));
	$('#refreshButton').addEventListener('click', async () => { await refreshActiveView(); showToast('Dashboard refreshed'); });
	$('#refreshCta').addEventListener('click', async () => { await refreshActiveView(); showToast('Dashboard refreshed'); });
	$('#activityButton').addEventListener('click', () => switchView('activity'));
	$('#reloadCollections').addEventListener('click', async () => {
		await loadSummary();
		if (state.activeCollection) await selectCollection(state.activeCollection);
		showToast('Collections reloaded');
	});
	$$('#logoutButton, #mobileLogoutButton').forEach((button) => button.addEventListener('click', async () => {
		try {
			await fetch('/api/admin/logout', { method: 'POST' });
		} finally {
			window.location.href = '/admin/login';
		}
	}));
	$('#documentLimit').addEventListener('change', () => { if (state.activeCollection) selectCollection(state.activeCollection); });
	$('#reloadOrders')?.addEventListener('click', async (event) => {
		const button = event.currentTarget;
		button.disabled = true;
		try {
			await loadRankOrders();
			showToast('Rank orders reloaded');
		} finally {
			button.disabled = false;
		}
	});
	$('#orderRows')?.addEventListener('click', async (event) => {
		const button = event.target.closest('.order-refund');
		if (!button) return;
		const username = button.dataset.username || 'this account';
		const rank = String(button.dataset.rank || '').toUpperCase();
		if (!window.confirm(`Refund this ${rank} order for ${username}? The rank is removed only when it came from this order.`)) return;
		button.disabled = true;
		try {
			await refundRankOrder(button.dataset.id, username, rank);
		} finally {
			button.disabled = false;
		}
	});
	$('#planLookupButton')?.addEventListener('click', () => lookupPlanAccount());
	$('#planForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const form = event.currentTarget;
		const buttons = [...form.querySelectorAll('button')];
		const values = Object.fromEntries(new FormData(form));
		const identifier = String(values.identifier || '').trim();
		const plan = String(values.plan || '');
		buttons.forEach((button) => { button.disabled = true; });
		setPlanStatus('Saving plan...');
		try {
			const response = await fetch('/api/admin/accounts/plan', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ identifier, plan }),
			});
			if (checkAuth(response)) return;
			const result = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(result.error || 'Could not save plan.');
			applyPlanAccount(result.account);
			const overrideText = result.account.planOverride ? `override ${PLAN_LABELS[result.account.planOverride] || result.account.planOverride}` : 'follows rank';
			setPlanStatus(`${result.account.username}: plan ${result.account.planLabel}.${describePlanLimits(result.account)} (${overrideText})`, 'success');
			loadSummary();
			showToast('Plan updated');
		} catch (error) {
			setPlanStatus(error.message, 'error');
		} finally {
			buttons.forEach((button) => { button.disabled = false; });
		}
	});
	$('#shopItemRows')?.addEventListener('click', async (event) => {
		const toggleButton = event.target.closest('.shop-toggle');
		const deleteButton = event.target.closest('.shop-delete');
		if (!toggleButton && !deleteButton) return;
		const button = toggleButton || deleteButton;
		button.disabled = true;
		try {
			if (toggleButton) await toggleShopItem(toggleButton.dataset.id, toggleButton.dataset.active === 'true');
			else await deleteShopItem(deleteButton.dataset.id);
		} catch (error) {
			await setShopStatus(error.message, 'error');
			showToast(error.message);
		} finally {
			button.disabled = false;
		}
	});
	$('#balanceForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const status = $('#balanceStatus');
		const submit = event.currentTarget.querySelector('button');
		const formData = new FormData(event.currentTarget);
		submit.disabled = true;
		status.textContent = 'Saving balance...';
		status.className = 'balance-status';
		try {
			const response = await fetch('/api/admin/balances', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(formData)) });
			if (checkAuth(response)) return;
			const result = await response.json();
			if (!response.ok) throw new Error(result.retryAfterSeconds ? `${result.error} Try again in ${result.retryAfterSeconds}s.` : result.error || 'Could not save balance.');
			status.textContent = `${result.username} now has ${Number(result.balance).toLocaleString()} Sakura coins.`;
			status.className = 'balance-status is-success';
			loadBalances();
			loadSummary();
		} catch (error) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		} finally {
			submit.disabled = false;
		}
	});
	$('#shopItemForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const form = event.currentTarget;
		const status = $('#shopItemStatus');
		const submit = form.querySelector('button');
		const values = Object.fromEntries(new FormData(form));
		submit.disabled = true;
		status.textContent = 'Creating shop item...';
		status.className = 'balance-status';
		try {
			const response = await fetch('/api/admin/shop/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
			if (checkAuth(response)) return;
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not create shop item.');
			status.textContent = `${result.item.name} added. Rotation is automatic.`;
			status.className = 'balance-status is-success';
			form.reset();
			await loadShopItems();
			loadSummary();
			showToast('Shop item created');
		} catch (error) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		} finally {
			submit.disabled = false;
		}
	});
	$('#passwordResetForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const form = event.currentTarget;
		const status = $('#passwordResetStatus');
		const submit = form.querySelector('button');
		const formData = new FormData(form);
		submit.disabled = true;
		status.textContent = 'Resetting password...';
		status.className = 'balance-status';
		try {
			const response = await fetch('/api/admin/accounts/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(formData)) });
			if (checkAuth(response)) return;
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not reset password.');
			status.textContent = `Password reset for ${result.account.username}.`;
			status.className = 'balance-status is-success';
			form.reset();
		} catch (error) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		} finally {
			submit.disabled = false;
		}
	});
	$('#rankIdentifier')?.addEventListener('input', (event) => {
		state.rankEditVersion += 1;
		state.rankDirty = false;
		if (state.rankLoadedFor && event.target.value.trim().toLowerCase() !== state.rankLoadedFor) state.rankLoadedFor = null;
	});
	$('#rankIdentifier')?.addEventListener('change', (event) => {
		const value = event.target.value.trim();
		if (value) lookupRankAccount(value);
	});
	$('#rankForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const form = event.currentTarget;
		const status = $('#rankStatus');
		const submit = form.querySelector('button');
		submit.disabled = true;
		status.textContent = 'Loading account and saving rank...';
		status.className = 'balance-status';
					try {
			const identifier = String(new FormData(form).get('identifier') || '').trim();
			if (identifier.toLowerCase() !== state.rankLoadedFor && !state.rankDirty) {
				await lookupRankAccount(identifier, { quiet: true, force: true });
			}
			const values = Object.fromEntries(new FormData(form));
			const badges = $$('.badge-toggle[aria-pressed="true"]').map((button) => button.dataset.badge);
			const response = await fetch('/api/admin/accounts/rank', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, badges }) });
			if (checkAuth(response)) return;
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not save rank.');
			const badgeLabels = (result.account.badges || []).map((badge) => badge.label || badge);
			status.textContent = `${result.account.username} is now ${result.account.rank.label}${badgeLabels.length ? ` with badges: ${badgeLabels.join(', ')}` : ''}.`;
			status.className = 'balance-status is-success';
			state.rankLoadedFor = null;
			form.reset();
			$$('.badge-toggle').forEach((button) => {
				button.setAttribute('aria-pressed', 'false');
				button.classList.remove('is-selected');
			});
		} catch (error) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		} finally {
			submit.disabled = false;
		}
	});
	$('#giveawayKeyForm')?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const form = event.currentTarget;
		const status = $('#giveawayKeyStatus');
		const output = $('#giveawayKeyOutput');
		const submit = form.querySelector('button');
		submit.disabled = true;
		status.textContent = 'Generating keys...';
		status.className = 'balance-status';
		output.hidden = true;
		try {
			const response = await fetch('/api/admin/ranks/giveaway-keys', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(Object.fromEntries(new FormData(form))),
			});
			if (checkAuth(response)) return;
			const responseText = await response.text();
			let result;
			try {
				result = JSON.parse(responseText);
			} catch (_) {
				throw new Error(`The admin API returned HTML instead of JSON (HTTP ${response.status}). Restart the server and try again.`);
			}
			if (!response.ok) throw new Error(result.error || 'Could not generate keys.');
			const keys = Array.isArray(result.keys) ? result.keys : [];
			status.textContent = `${keys.length} ${String(result.rank || '').toUpperCase()} key(s) generated.`;
			status.className = 'balance-status is-success';
			output.textContent = keys.join('\n');
			output.hidden = !keys.length;
			loadSummary();
			showToast('Giveaway keys generated');
		} catch (error) {
			status.textContent = error.message;
			status.className = 'balance-status is-error';
		} finally {
			submit.disabled = false;
		}
	});
	$('#globalSearch').addEventListener('input', () => {
		if (state.view !== 'collections') switchView('collections');
		applyCollectionFilter();
	});
	window.addEventListener('keydown', (event) => {
		if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
			event.preventDefault();
			$('#globalSearch').focus();
		}
	});
}

setupInteractions();
setInitialView();
window.addEventListener('popstate', setInitialView);
loadRankOptions();
loadSummary();
