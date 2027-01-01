(() => {
	// The catalogue, prices and ownership all come from the server. This file
	// used to carry its own copy of the items and its own rotation, which meant
	// built-in purchases were rejected ("Invalid item ID") and a reload forgot
	// what had been bought.
	const periodLabels = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", seasonal: "Seasonal", permanent: "Permanent" };
	const state = { account: null, rankId: null, plan: null, pendingRank: false, paymentsEnabled: false, balance: null, owned: new Set(), items: [], filter: "All", nextClaimAt: null, loadError: false };
	let dailyTimer = null;

	const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		'"': "&quot;",
		"'": "&#39;",
	}[character]));

	const root = document.createElement("section");
	root.className = "sakura-shop";
	root.innerHTML = `<h1>🌸 Sakura Shop</h1><p class="shop-sub">Make your space feel like yours.</p><div class="shop-bar"><div class="shop-tabs"></div><div class="shop-balance"></div></div><div class="shop-plan" aria-live="polite"></div><p class="shop-plan-rule">Ranks are one-time and permanent. An upgrade adds every lower perk, with no credit for the rank you already hold.</p><div class="shop-message" aria-live="polite"></div><div class="shop-grid"></div>`;
	(document.querySelector("#shop") || document.body).appendChild(root);

	const showMessage = (text) => { root.querySelector(".shop-message").textContent = text; };

	const tabs = ["All", "Daily", "Weekly", "Monthly", "Seasonal", "Permanent", "Avatar cosmetics", "Backgrounds", "Themes", "Ranks"];
	const tabsEl = root.querySelector(".shop-tabs");
	tabs.forEach(tab => {
		const button = document.createElement("button");
		button.textContent = tab;
		button.onclick = () => { state.filter = tab; render(); };
		tabsEl.appendChild(button);
	});

	function getEstDayKey(timestamp = Date.now()) {
		return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(timestamp));
	}

	function getNextEstMidnight() {
		const currentKey = getEstDayKey();
		let low = Date.now();
		let high = low + 36 * 60 * 60 * 1000;
		while (getEstDayKey(high) === currentKey) high += 12 * 60 * 60 * 1000;
		while (high - low > 1000) {
			const middle = Math.floor((low + high) / 2);
			if (getEstDayKey(middle) === currentKey) low = middle;
			else high = middle;
		}
		return high;
	}

	function formatDuration(milliseconds) {
		const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
		const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
		const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
		const seconds = String(totalSeconds % 60).padStart(2, "0");
		return `${hours}:${minutes}:${seconds}`;
	}

	const rankPower = (rank) => ({ member: 0, donator: 1, vip: 2, "vip+": 3, mvp: 4, "mvp+": 5, gold: 6, "gold+": 7 })[rank] ?? null;

	function isOwned(item) {
		// A rank card is owned once the account has that rank or a higher sold one.
		if (item.rank) {
			const current = rankPower(state.rankId);
			const wanted = rankPower(item.rank);
			return wanted !== null && current !== null && current >= wanted;
		}
		return state.owned.has(item.id) || Boolean(item.cosmeticId && state.owned.has(item.cosmeticId));
	}

	function visibleItems() {
		if (state.filter === "All") return state.items;
		const period = periodLabels[state.filter.toLowerCase()] ? state.filter.toLowerCase() : null;
		if (period) return state.items.filter(item => item.period === period);
		return state.items.filter(item => item.type === state.filter);
	}

	function renderProductCard(item) {
		const owned = isOwned(item);
		// A rank request in flight disables every rank button, so a second click
		// cannot start another purchase.
		const busy = Boolean(item.rank && state.pendingRank && !owned);
		const card = document.createElement("article");
		card.className = "shop-card";
		const benefits = Array.isArray(item.benefits) && item.benefits.length
			? `<ul class="shop-benefits">${item.benefits.map((benefit) => `<li>${escapeHtml(benefit)}</li>`).join("")}</ul>`
			: "";
		const usd = Number.isInteger(item.priceUsdMinor) && item.priceUsdMinor > 0
			? `$${(item.priceUsdMinor / 100).toFixed(2)}`
			: "";
		const hasCoins = item.price !== null && item.price !== undefined;
		const canPay = Boolean(item.rank && usd && state.paymentsEnabled && !item.donation);
		const price = item.donation
			? "Crypto donation"
			: item.rank
				? [usd ? `${usd} USD` : "", hasCoins ? `🪙 ${Number(item.price).toLocaleString()}` : ""].filter(Boolean).join(" · ") || "Not for sale"
				: hasCoins ? `🪙 ${Number(item.price).toLocaleString()}` : "Not for sale";
		const buttons = [];
		if (owned) {
			buttons.push(`<button class="shop-buy" disabled>Owned ✓</button>`);
		} else if (item.donation) {
			buttons.push(`<button class="shop-buy" data-action="donate">Donate crypto</button>`);
		} else {
			if (canPay) {
				buttons.push(`<button class="shop-buy" data-action="pay" ${busy ? "disabled" : ""}>${busy ? "Starting…" : `Pay ${usd}`}</button>`);
			}
			if (hasCoins) {
				const coinLabel = item.rank ? `Buy with coins (🪙 ${Number(item.price).toLocaleString()})` : "Buy now";
				buttons.push(`<button class="shop-buy${canPay ? " shop-buy-alt" : ""}" data-action="coins" ${busy ? "disabled" : ""}>${coinLabel}</button>`);
			}
			if (!buttons.length) {
				buttons.push(`<button class="shop-buy" disabled>Not for sale</button>`);
			}
		}
		card.innerHTML = `<div class="shop-art" style="background:${escapeHtml(item.color)}">${escapeHtml(item.icon)}</div><div class="shop-card-body"><div class="shop-meta"><span class="shop-type">${escapeHtml(item.type)}</span><span class="shop-period">${periodLabels[item.period] || ""}</span></div><h3>${escapeHtml(item.name)}</h3>${item.rank ? `<span class="shop-rank" style="--rank-color:${escapeHtml(item.color)}">${escapeHtml(String(item.rank).toUpperCase())} rank</span>` : ""}${benefits}<strong>${price}</strong>${buttons.join("")}</div>`;
		if (!owned) {
			card.querySelectorAll("button[data-action]").forEach((button) => {
				button.onclick = () => {
					const action = button.getAttribute("data-action");
					if (action === "donate") window.location.href = "/donate";
					else if (action === "pay") startCheckout(item);
					else if (action === "coins") buyRank(item);
				};
			});
		}
		return card;
	}

	async function startCheckout(item) {
		if (state.pendingRank) return;
		if (!state.account) {
			window.location.href = "/login?returnTo=" + encodeURIComponent("/shop");
			return;
		}
		state.pendingRank = true;
		render();
		showMessage("Opening checkout…");
		try {
			const response = await fetch("/api/ranks/checkout", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ rank: item.rank }),
			});
			const result = await response.json().catch(() => ({}));
			if (response.status === 401) throw new Error("Sign in to buy a rank.");
			if (!response.ok) throw new Error(result.error || "Could not start checkout.");
			if (!result.checkoutUrl) throw new Error("The payment provider did not return a checkout page.");
			window.location.href = result.checkoutUrl;
		} catch (error) {
			showMessage(error.message);
			state.pendingRank = false;
			render();
		}
	}

	async function buyRank(item) {
		if (state.pendingRank) return;
		state.pendingRank = true;
		render();
		showMessage("Activating your rank…");
		try {
			const response = await fetch("/api/ranks/purchase", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ rank: item.rank }),
			});
			const result = await response.json().catch(() => ({}));
			if (response.status === 401) throw new Error("Sign in to buy a rank.");
			if (!response.ok) throw new Error(result.error || "Could not activate your rank.");
			if (Number.isInteger(result.balance)) state.balance = result.balance;
			if (result.rankId) state.rankId = result.rankId;
			state.owned.add(item.id);
			render();
			showMessage(`${result.rank?.label || item.name} is now active on your account.`);
		} catch (error) {
			showMessage(error.message);
		} finally {
			state.pendingRank = false;
			render();
		}
	}

	async function buyItem(item) {
		showMessage("Purchasing…");
		try {
			const response = await fetch("/api/shop/purchase", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ itemId: item.id }),
			});
			const result = await response.json().catch(() => ({}));
			if (response.status === 401) throw new Error("Sign in to buy items.");
			if (!response.ok) throw new Error(result.error || "Could not purchase this item.");
			if (Number.isInteger(result.balance)) state.balance = result.balance;
			state.owned = new Set([...state.owned, result.itemId, result.cosmeticId].filter(Boolean));
			render();
			showMessage(`${result.itemName || item.name} added to your collection!`);
		} catch (error) {
			showMessage(error.message);
			render();
		}
	}

	async function claimDaily() {
		const button = root.querySelector(".daily-claim");
		if (button) button.disabled = true;
		try {
			const response = await fetch("/api/shop/daily-claim", { method: "POST" });
			const result = await response.json().catch(() => ({}));
			if (response.status === 401) throw new Error("Sign in to claim your daily coins.");
			if (!response.ok) {
				if (Number.isFinite(result.retryAfterSeconds)) {
					state.nextClaimAt = new Date(Date.now() + result.retryAfterSeconds * 1000).toISOString();
				}
				throw new Error(result.error || "Could not claim your coins.");
			}
			if (Number.isInteger(result.balance)) state.balance = result.balance;
			if (result.nextClaimAt) state.nextClaimAt = result.nextClaimAt;
			render();
			showMessage(`${result.amount || 400} Sakura coins added to your balance!`);
		} catch (error) {
			showMessage(error.message);
			render();
		}
	}

	function updateDailyPanel(panel) {
		const claimButton = panel.querySelector(".daily-claim");
		const timer = panel.querySelector(".daily-timer");
		if (!claimButton || !timer) return;

		timer.textContent = `Items refresh in ${formatDuration(getNextEstMidnight() - Date.now())}`;

		const nextClaim = state.nextClaimAt ? new Date(state.nextClaimAt).getTime() : 0;
		const waitMs = Math.max(0, nextClaim - Date.now());
		if (!state.account) {
			claimButton.disabled = true;
			claimButton.textContent = "Sign in to claim";
			return;
		}
		claimButton.disabled = waitMs > 0;
		claimButton.textContent = waitMs > 0 ? `Available in ${formatDuration(waitMs)}` : "Claim 400 coins";
	}

	function renderDaily() {
		const grid = root.querySelector(".shop-grid");
		grid.replaceChildren();
		const panel = document.createElement("section");
		panel.className = "daily-panel";
		panel.innerHTML = `<div class="daily-head"><div><p class="daily-kicker">Daily rotation</p><h2>Small joys, every day</h2><span class="daily-timer"></span></div><div class="daily-reset">Eastern Time<br><strong>${new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date())}</strong></div></div><div class="daily-reward"><div><strong>Daily Sakura coins</strong><small>Claim 400 coins once every 24 hours.</small></div><button class="daily-claim"></button></div><p class="daily-label">Today's items</p><div class="daily-items"></div>`;
		const items = panel.querySelector(".daily-items");
		state.items.filter(item => item.period === "daily").forEach(item => items.appendChild(renderProductCard(item)));
		panel.querySelector(".daily-claim").onclick = claimDaily;
		grid.appendChild(panel);
		updateDailyPanel(panel);
		dailyTimer = window.setInterval(() => {
			if (state.filter === "Daily") updateDailyPanel(panel);
		}, 1000);
	}

	function render() {
		if (dailyTimer) { window.clearInterval(dailyTimer); dailyTimer = null; }

		root.querySelector(".shop-balance").textContent = state.account && Number.isInteger(state.balance)
			? `🪙 ${state.balance.toLocaleString()} coins`
			: "Sign in to buy";
		const planEl = root.querySelector(".shop-plan");
		if (planEl) {
			if (state.plan && state.plan.limits) {
				const limit = state.plan.limits;
				const bundle = limit.bundlePacks === null || limit.bundlePacks === undefined ? "unlimited" : String(limit.bundlePacks);
				const searches = limit.savedSearches === null || limit.savedSearches === undefined ? "unlimited" : String(limit.savedSearches);
				const vault = limit.vaultAccess ? `${Number(limit.memberPicksPerWeek) || 0} picks/week` : "VIP+ only";
				planEl.innerHTML = `<span>Your plan: <strong>${escapeHtml(state.plan.label)}</strong>${state.plan.crown ? ` · ♛ ${escapeHtml(state.plan.crown.label)} crown` : ""}</span><span>Upload ${Number(limit.uploadMaxMb) || 0} MB · Bundle ${escapeHtml(bundle)} packs · Saved searches ${escapeHtml(searches)} · Vault ${escapeHtml(vault)}</span>`;
			} else {
				planEl.replaceChildren();
			}
		}
		tabsEl.querySelectorAll("button").forEach(button => button.classList.toggle("active", button.textContent === state.filter));

		if (state.filter === "Daily") return renderDaily();

		const grid = root.querySelector(".shop-grid");
		grid.replaceChildren();
		const items = visibleItems();
		if (!items.length) {
			const empty = document.createElement("p");
			empty.className = "shop-sub";
			empty.textContent = state.loadError ? "The shop could not load. Try refreshing the page." : "Nothing on the shelf here yet.";
			grid.appendChild(empty);
			return;
		}
		items.forEach(item => grid.appendChild(renderProductCard(item)));
	}

	async function loadSession() {
		try {
			const accountResponse = await fetch("/api/account/me", { cache: "no-store" });
			const accountResult = accountResponse.ok ? await accountResponse.json() : {};
			state.account = accountResult.authenticated
				? String(accountResult.account?.username || "").trim().toLowerCase() || null
				: null;
			state.rankId = accountResult.authenticated
				? String(accountResult.account?.rankId || "").trim().toLowerCase() || null
				: null;
			state.plan = accountResult.authenticated
				? {
					label: accountResult.account?.planLabel || accountResult.account?.rank?.label || "",
					crown: accountResult.account?.crown || null,
					limits: accountResult.account?.limits || null,
				}
				: null;
			if (!state.account) return;

			const [coinsResponse, purchasesResponse] = await Promise.all([
				fetch("/api/coins", { cache: "no-store" }),
				fetch("/api/shop/purchases", { cache: "no-store" }),
			]);
			if (coinsResponse.ok) {
				const coins = await coinsResponse.json();
				if (Number.isInteger(coins.balance)) state.balance = coins.balance;
				state.nextClaimAt = coins.nextDailyClaimAt || null;
			}
			if (purchasesResponse.ok) {
				const purchases = await purchasesResponse.json();
				state.owned = new Set([...(purchases.itemIds || []), ...(purchases.cosmeticIds || [])]);
			}
		} catch (_) {
			// Keep the shop browsable when the session lookup fails.
		}
	}

	async function loadCatalog() {
		try {
			const response = await fetch("/api/shop/catalog", { cache: "no-store" });
			if (!response.ok) throw new Error("catalog");
			const result = await response.json();
			if (!Array.isArray(result.items)) throw new Error("catalog");
			state.items = result.items;
			state.paymentsEnabled = Boolean(result.paymentsEnabled);
		} catch (_) {
			state.loadError = true;
		}
	}

	Promise.all([loadSession(), loadCatalog()]).finally(render);
})();
