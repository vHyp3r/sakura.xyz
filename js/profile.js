(() => {
	'use strict';

	const init = () => {
		const form = document.querySelector('#profile form');
		if (!form) return;

		const photoButton = form.querySelector('.avatar-row .button');
		const avatar = form.querySelector('.avatar');
		const username = form.querySelector('input[type="text"]');
		const displayName = form.querySelectorAll('input[type="text"]')[1];
		const saveButton = form.querySelector('.primary');
		const storageKey = 'sakura-profile';
		const avatarPhotoKey = 'sakura-avatar-photo';
		const bannerPhotoKey = 'sakura-profile-banner';
		const settingsKey = 'sakura-profile-settings';
		const appearanceKey = 'sakura-appearance';
		let currentUsername = '';
		const adminAccess = document.querySelector('#adminAccess');
		const adminAccessButton = document.querySelector('#adminAccessButton');
		const accountIdentity = document.querySelector('#accountIdentity');
		const accountRank = document.querySelector('#accountRank');
		const accountBadges = document.querySelector('#accountBadges');
		const logoutButton = document.querySelector('#logoutButton');
		const heroLogoutButton = document.querySelector('#heroLogoutButton');
		const profileHeroName = document.querySelector('#profileHeroName');
		const profileHeroHandle = document.querySelector('#profileHeroHandle');
		const profileHeroAvatar = document.querySelector('#profileHeroAvatar');
		const profileHeroCover = document.querySelector('#profileHeroCover');
		const bannerInput = document.querySelector('#bannerInput');
		const consoleName = document.querySelector('#consoleName');
		const accountSearch = document.querySelector('#accountSearch');
		const accountSearchResults = document.querySelector('#accountSearchResults');
		const discordLinkList = document.querySelector('#discordLinkList');
		const discordLinkStatus = document.querySelector('#discordLinkStatus');
		const discordLinkButton = document.querySelector('#discordLinkButton');
		let cosmeticCatalog = {
			'rose-crown': { group: 'avatarCosmetic', label: 'Rose Crown', icon: '🌹' },
			'moon-glasses': { group: 'avatarCosmetic', label: 'Moon Glasses', icon: '🌙' },
			'cloud-room': { group: 'profileBackground', label: 'Cloud Room', color: '#c7e8f5' },
			'sakura-garden': { group: 'profileBackground', label: 'Sakura Garden', color: '#f4c2d7' },
			'lavender': { group: 'profileTheme', label: 'Lavender Dream', accent: '#7857e8', soft: '#f0edff' },
			'sunset': { group: 'profileTheme', label: 'Soft Sunset', accent: '#c96b4c', soft: '#fff0e9' },
			'starlight': { group: 'profileTheme', label: 'Starlight', accent: '#3389aa', soft: '#e9f8fc' },
			'sakura-classic': { group: 'profileTheme', label: 'Sakura Classic', accent: '#ec4899', soft: '#ffe4f0' }
		};

		async function loadCosmeticCatalog() {
			try {
				const response = await fetch('/api/shop/catalog', { cache: 'no-store' });
				if (!response.ok) return;
				const result = await response.json();
				if (!Array.isArray(result.items)) return;
				result.items.forEach((item) => {
					if (item.cosmeticId && !cosmeticCatalog[item.cosmeticId]) {
						cosmeticCatalog[item.cosmeticId] = {
							group: item.type === 'Avatar cosmetics' ? 'avatarCosmetic' :
								   item.type === 'Backgrounds' ? 'profileBackground' :
								   item.type === 'Themes' ? 'profileTheme' : 'avatarCosmetic',
							label: item.name,
							icon: item.icon,
							color: item.color,
						};
					}
				});
			} catch (_) {
				// Fallback to built-in catalog
			}
		}

		const fields = {
			username,
			displayName,
			bio: form.querySelector('textarea'),
			pronouns: form.querySelector('select'),
			location: form.querySelectorAll('input[type="text"]')[2],
			website: form.querySelector('input[type="url"]')
		};

		const updateAvatar = () => {
			const name = (fields.displayName.value.trim() || fields.username.value.trim() || 'SK')
				.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();
			const equipped = readJson(appearanceKey, {});
			const cosmetic = cosmeticCatalog[equipped.avatarCosmetic];
			const photo = readStorage(avatarPhotoKey, '');
			avatar.style.background = photo ? `url("${photo}") center/cover` : '';
			avatar.textContent = photo ? '' : cosmetic ? `${cosmetic.icon} ${name || 'SK'}` : name || 'SK';
			avatar.title = cosmetic ? `${cosmetic.label} equipped` : 'Avatar preview';
			if (profileHeroAvatar) {
				profileHeroAvatar.textContent = photo ? '' : (cosmetic ? `${cosmetic.icon} ${name || 'SK'}` : name || 'SK');
				profileHeroAvatar.style.background = photo ? `url("${photo}") center/cover` : '';
			}
		};

		const readStorage = (key, fallback = '') => {
			try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; }
		};

		const saveStorage = (key, value) => {
			try { localStorage.setItem(key, value); } catch (_) { /* Browser storage may be unavailable. */ }
		};

		const readJson = (key, fallback) => {
			try {
				const value = JSON.parse(localStorage.getItem(key));
				return value && typeof value === 'object' ? value : fallback;
			} catch (_) {
				return fallback;
			}
		};

		const accountStorageKey = (key) => `sakura:${currentUsername || 'guest'}:${key}`;

		const saveJson = (key, value) => {
			try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* Browser storage may be unavailable. */ }
		};

		const applyAppearance = () => {
			const equipped = readJson(appearanceKey, {});
			const background = cosmeticCatalog[equipped.profileBackground];
			const theme = cosmeticCatalog[equipped.profileTheme];
			document.body.style.setProperty('background-color', '#0b0b10', 'important');
			document.body.style.setProperty('background-image', 'none', 'important');
			document.documentElement.style.setProperty('--accent', theme?.accent || '#ec4899');
			document.documentElement.style.setProperty('--accent-soft', theme?.soft || 'rgba(236,72,153,.12)');
			if (profileHeroCover) {
				const banner = readStorage(bannerPhotoKey, '');
				const defaultBanner = 'linear-gradient(120deg,rgba(236,72,153,.7),rgba(86,25,78,.6) 45%,rgba(8,12,14,.95)), repeating-linear-gradient(135deg,rgba(255,255,255,.06) 0 1px,transparent 1px 28px)';
				profileHeroCover.style.backgroundColor = background?.color || '#14141c';
				profileHeroCover.style.backgroundImage = banner
					? `linear-gradient(120deg, rgba(8,12,14,.34), rgba(8,12,14,.55)), url("${banner}")`
					: defaultBanner;
			}
			updateAvatar();
		};

		// Every appearance slot lives on the account, so a bought cosmetic follows
		// the user between browsers instead of staying in localStorage.
		const appearanceFields = { avatarCosmetic: 'equippedCosmetic', profileBackground: 'profileBackground', profileTheme: 'profileTheme' };
		const saveAppearance = async (field, value) => {
			const response = await fetch('/api/account/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: value }) });
			if (!response.ok) {
				const result = await response.json().catch(() => ({}));
				throw new Error(result.error || 'Could not save that cosmetic.');
			}
		};

		// The locker is built from what the server says the account owns, so an
		// item bought in another browser shows up here too.
		let ownedItems = [];
		let ownedCosmetics = [];
		const slotLabels = { avatarCosmetic: 'Avatar cosmetic', profileBackground: 'Background', profileTheme: 'Theme' };

		const renderLocker = () => {
			const grid = document.querySelector('#lockerGrid');
			if (!grid) return;
			grid.replaceChildren();
			if (!ownedItems.length) {
				const empty = document.createElement('p');
				empty.className = 'cosmetic-empty';
				empty.textContent = 'You do not own any cosmetics yet. Items you buy in the Shop appear here.';
				grid.appendChild(empty);
				return;
			}
			const equipped = readJson(appearanceKey, {});
			ownedItems.forEach(item => {
				const cosmetic = item.cosmetic;
				const tile = document.createElement('div');
				tile.className = 'locker-item';
				const icon = document.createElement('span');
				icon.className = 'locker-icon';
				icon.textContent = cosmetic?.icon || '✦';
				if (cosmetic?.color) icon.style.borderColor = cosmetic.color;
				const text = document.createElement('div');
				const name = document.createElement('strong');
				name.textContent = item.name || (cosmetic ? cosmetic.label : 'Shop item');
				const note = document.createElement('small');
				if (!cosmetic) note.textContent = 'Not equippable';
				else if (equipped[cosmetic.group] === cosmetic.id) note.textContent = `Equipped · ${slotLabels[cosmetic.group] || 'Cosmetic'}`;
				else note.textContent = slotLabels[cosmetic.group] || 'Cosmetic';
				text.append(name, note);
				tile.append(icon, text);
				grid.appendChild(tile);
			});
		};

		const renderCosmetics = () => {
			const equipped = readJson(appearanceKey, {});
			const selects = ['avatarCosmetic', 'profileBackground', 'profileTheme'];
			selects.forEach(group => {
				const select = document.querySelector(`#${group}`);
				if (!select) return;
				select.replaceChildren(new Option(group === 'avatarCosmetic' ? 'Default initials' : `Default ${group === 'profileBackground' ? 'background' : 'theme'}`, ''));
				ownedCosmetics.filter(item => item.group === group).forEach(item => select.add(new Option(item.label, item.id)));
				select.value = equipped[group] || '';
				if (select.dataset.bound) return;
				select.dataset.bound = '1';
				select.addEventListener('change', async () => {
					const next = readJson(appearanceKey, {});
					if (select.value) next[group] = select.value;
					else delete next[group];
					saveJson(appearanceKey, next);
					const status = document.querySelector('#cosmeticStatus');
					try {
						// The server accepts only a cosmetic the account owns for that slot.
						await saveAppearance(appearanceFields[group], select.value || null);
					} catch (error) {
						if (status) status.textContent = error.message;
						return;
					}
					applyAppearance();
					renderLocker();
					if (status) status.textContent = select.value ? `${cosmeticCatalog[select.value]?.label || 'Cosmetic'} equipped.` : 'Cosmetic removed.';
				});
			});
			const status = document.querySelector('#cosmeticStatus');
			if (status) status.textContent = ownedItems.length ? 'Your owned items are shown below.' : 'Visit the Shop to unlock cosmetics.';
			renderLocker();
		};

		const renderPackGrid = (container, packs, emptyMessage) => {
			if (!container) return;
			container.replaceChildren();
			if (!packs.length) {
				const empty = document.createElement('p');
				empty.className = 'cosmetic-empty';
				empty.textContent = emptyMessage;
				container.appendChild(empty);
				return;
			}
			packs.forEach((pack) => {
				const link = document.createElement('a');
				link.className = 'saved-pack';
				link.href = `/packs/${encodeURIComponent(pack._id)}`;
				link.innerHTML = `<img src="${escapeHtml(pack.thumbnail || '/images/default-thumbnail.svg')}" alt=""><strong>${escapeHtml(pack.name)}</strong><span>${escapeHtml(pack.uploader || 'Anonymous')}</span>`;
				container.appendChild(link);
			});
		};

		const loadProfileSummary = async () => {
			const response = await fetch('/api/account/summary', { cache: 'no-store' });
			if (!response.ok) throw new Error('Unable to load profile activity.');
			const summary = await response.json();
			renderPackGrid(document.querySelector('#savedPacks'), summary.savedPacks || [], 'No favorites yet.');
			renderPackGrid(document.querySelector('#profilePacks'), summary.packs || [], 'You have not published any packs yet.');
			renderPackGrid(document.querySelector('#profileLiked'), summary.likedPacks || [], 'You have not liked any packs yet.');
			const stats = summary.stats || {};
			const statMap = {
				downloads: '#profileDownloads',
				views: '#profileViews',
				packs: '#profilePackCount',
				likes: '#profileLikes',
			};
			Object.entries(statMap).forEach(([key, selector]) => {
				const element = document.querySelector(selector);
				if (element) element.textContent = Number(stats[key] || 0).toLocaleString();
			});
			const metrics = document.querySelector('#profileMetrics');
			if (metrics) {
				metrics.innerHTML = [['packs', 'Packs'], ['downloads', 'Downloads'], ['views', 'Views'], ['likes', 'Likes']]
					.map(([key, label]) => `<div class="profile-metric"><strong>${Number(stats[key] || 0).toLocaleString()}</strong><span>${label}</span></div>`).join('');
			}
			const comments = document.querySelector('#profileComments');
			if (comments) {
				comments.replaceChildren();
				const items = summary.comments || [];
				if (!items.length) {
					comments.textContent = 'You have not commented on any packs yet.';
				} else {
					items.forEach((comment) => {
						const item = document.createElement('div');
						item.className = 'profile-list-item';
						item.innerHTML = `<strong>${escapeHtml(comment.packName)}</strong>${escapeHtml(comment.body)}`;
						comments.appendChild(item);
					});
				}
			}
		};

		// How the account's own packs rate: the votes of the last 30 days for each
		// pack, and how many votes each star got. The votes carry their date, so
		// the server can count both from the stored list.
		const renderRatingPanel = (panel, data) => {
			panel.replaceChildren();
			const days = Number(data.days || 30);
			const total = Number(data.totalVotes || 0);
			const recent = Number(data.recentVotes || 0);

			const line = document.createElement('p');
			line.className = 'rating-total';
			line.textContent = total
				? `${total.toLocaleString()} vote${total === 1 ? '' : 's'} · ${recent.toLocaleString()} in the last ${days} days`
				: 'No votes yet. A rating on one of your packs appears here.';
			panel.appendChild(line);

			const histogram = Array.isArray(data.histogram) ? data.histogram : [];
			const peak = Math.max(1, ...histogram.map((row) => Number(row.count || 0)));
			const bars = document.createElement('div');
			bars.className = 'rating-bars';
			histogram.forEach((row) => {
				const bar = document.createElement('div');
				bar.className = 'rating-bar';
				const star = document.createElement('span');
				star.className = 'rating-star';
				star.textContent = `${row.value} ★`;
				const track = document.createElement('span');
				track.className = 'rating-track';
				const fill = document.createElement('span');
				fill.className = 'rating-fill';
				fill.style.width = `${Math.round((Number(row.count || 0) / peak) * 100)}%`;
				track.appendChild(fill);
				const count = document.createElement('span');
				count.className = 'rating-count';
				count.textContent = Number(row.count || 0).toLocaleString();
				bar.append(star, track, count);
				bars.appendChild(bar);
			});
			panel.appendChild(bars);

			const packs = Array.isArray(data.packs) ? data.packs : [];
			if (!packs.length) return;
			const list = document.createElement('div');
			list.className = 'rating-packs';
			packs.forEach((pack) => {
				const row = document.createElement('div');
				row.className = 'rating-pack';
				const link = document.createElement('a');
				link.href = `/packs/${encodeURIComponent(pack.id)}`;
				link.textContent = pack.name;
				const meta = document.createElement('span');
				meta.textContent = `${Number(pack.recentVotes || 0)} in ${days} days · ${Number(pack.votes || 0)} total`;
				row.append(link, meta);
				list.appendChild(row);
			});
			panel.appendChild(list);
		};

		const loadRatingPanel = async () => {
			const panel = document.querySelector('#profileRatings');
			if (!panel) return;
			try {
				const response = await fetch('/api/account/rating-summary', { cache: 'no-store' });
				if (!response.ok) throw new Error('Could not load your ratings.');
				renderRatingPanel(panel, await response.json());
			} catch (error) {
				panel.textContent = error.message;
			}
		};

		const setupProfileTabs = () => {
			const tabs = document.querySelectorAll('[data-profile-tab]');
			const panels = document.querySelectorAll('[data-profile-panel]');
			const activate = (tab) => {
				tabs.forEach((link) => link.classList.toggle('active', link.dataset.profileTab === tab));
				panels.forEach((panel) => { panel.hidden = !panel.dataset.profilePanel.split(/\s+/).includes(tab); });
			};
			tabs.forEach((link) => link.addEventListener('click', (event) => {
				event.preventDefault();
				activate(link.dataset.profileTab);
				history.replaceState(null, '', link.hash);
			}));
			const initial = [...tabs].find((link) => link.hash === window.location.hash)?.dataset.profileTab || 'overview';
			activate(initial);
		};

		const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
		const renderAccountResults = (accounts) => {
			if (!accountSearchResults) return;
			accountSearchResults.replaceChildren();
			if (!accounts.length) {
				accountSearchResults.textContent = 'No discoverable profiles found.';
				return;
			}
			accounts.forEach((account) => {
				const result = document.createElement('article');
				result.className = 'account-result';
				const emoji = account.cosmetic?.emoji ? `${account.cosmetic.emoji} ` : '';
				result.innerHTML = `<strong>${emoji}${escapeHtml(account.displayName)}</strong><span>@${escapeHtml(account.username)}</span><p>${escapeHtml(account.bio || 'No bio yet.')}</p>`;
				accountSearchResults.appendChild(result);
			});
		};
		let searchTimer;
		accountSearch?.addEventListener('input', () => {
			window.clearTimeout(searchTimer);
			const query = accountSearch.value.trim();
			if (query.length < 2) return renderAccountResults([]);
			searchTimer = window.setTimeout(async () => {
				const response = await fetch(`/api/account/search?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
				if (response.ok) renderAccountResults((await response.json()).accounts || []);
			}, 250);
		});

		const restoreSettings = () => {
			const settings = readJson(settingsKey, { discoverable: true });
			document.querySelectorAll('[data-setting]').forEach(input => { input.checked = settings[input.dataset.setting] ?? input.checked; });
		};

		const updateAdminAccess = async () => {
			if (!adminAccess || !adminAccessButton) return;
			try {
				// Derive admin access from the admin session instead of asking the server
				// whether an arbitrary username is an admin (which would enumerate admins).
				const sessionResponse = await fetch('/api/admin/session');
				const session = await sessionResponse.json();
				const viewingSelf = Boolean(
					session.username &&
					fields.username.value.trim().toLowerCase() === session.username.toLowerCase()
				);
				const isAdmin = Boolean(session.authenticated && viewingSelf);
				adminAccess.hidden = !isAdmin;
				if (isAdmin) adminAccessButton.textContent = 'Open admin panel';
			} catch (_) {
				adminAccess.hidden = true;
			}
		};

		const setStatus = message => {
			let status = form.querySelector('.form-status');
			if (!status) {
				status = document.createElement('span');
				status.className = 'form-status hint';
				form.querySelector('.actions').prepend(status);
			}
			status.textContent = message;
			window.clearTimeout(setStatus.timer);
			setStatus.timer = window.setTimeout(() => { status.textContent = ''; }, 3000);
		};

		const discordStatusMessages = {
			linked: 'Discord account linked. Uploads from that Discord account now go to this Sakura account.',
			'already-linked': 'That Discord account is already linked to another Sakura account.',
			cancelled: 'Discord linking was cancelled.',
			state: 'The linking request expired. Try again.',
			'not-configured': 'Discord linking is not set up on this server yet.',
			error: 'Could not link Discord. Try again.',
		};

		const renderDiscordLinks = (links) => {
			if (!discordLinkList) return;
			discordLinkList.replaceChildren();
			if (!links.length) {
				const empty = document.createElement('li');
				empty.className = 'discord-link-item';
				empty.textContent = 'No Discord account is linked yet.';
				discordLinkList.appendChild(empty);
				return;
			}
			links.forEach((link) => {
				const item = document.createElement('li');
				item.className = 'discord-link-item';
				const copy = document.createElement('div');
				const title = document.createElement('strong');
				title.textContent = link.displayName ? `${link.displayName} (@${link.username})` : `@${link.username}`;
				const meta = document.createElement('small');
				meta.textContent = `Discord ID ${link.id}${link.linkedAt ? ` · linked ${new Date(link.linkedAt).toLocaleDateString()}` : ''}`;
				copy.append(title, meta);
				const unlink = document.createElement('button');
				unlink.type = 'button';
				unlink.className = 'button danger';
				unlink.textContent = 'Unlink';
				unlink.addEventListener('click', async () => {
					unlink.disabled = true;
					try {
						const response = await fetch('/api/account/discord/unlink', {
							method: 'POST',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ id: link.id }),
						});
						const result = await response.json().catch(() => ({}));
						if (!response.ok) throw new Error(result.error || 'Could not unlink that Discord account.');
						renderDiscordLinks(Array.isArray(result.links) ? result.links : []);
						if (discordLinkStatus) discordLinkStatus.textContent = 'Discord account unlinked.';
					} catch (error) {
						if (discordLinkStatus) discordLinkStatus.textContent = error.message || 'Could not unlink that Discord account.';
						unlink.disabled = false;
					}
				});
				item.append(copy, unlink);
				discordLinkList.appendChild(item);
			});
		};

		const loadDiscordLinks = async () => {
			if (!discordLinkList) return;
			const status = new URLSearchParams(window.location.search).get('discord');
			if (status && discordLinkStatus && discordStatusMessages[status]) {
				discordLinkStatus.textContent = discordStatusMessages[status];
			}
			try {
				const response = await fetch('/api/account/discord', { cache: 'no-store' });
				if (!response.ok) return;
				const result = await response.json();
				renderDiscordLinks(Array.isArray(result.links) ? result.links : []);
				if (discordLinkButton && result.configured === false) {
					discordLinkButton.title = 'Discord linking is not set up on this server yet.';
				}
			} catch (_) {
				// Keep the section quiet when the server cannot be read.
			}
		};

		const loadAccount = async () => {
			const response = await fetch('/api/account/me');
			const result = await response.json();
			if (!response.ok || !result.authenticated) {
				window.location.href = `/login?returnTo=${encodeURIComponent('/profile')}`;
				return false;
			}
			const account = result.account;
			currentUsername = String(account.username || '').trim().toLowerCase();
			saveJson(storageKey, account);
			const accountName = account.displayName || account.username;
			if (profileHeroName) profileHeroName.textContent = accountName;
			if (profileHeroHandle) profileHeroHandle.textContent = `@${account.username}`;
			const publicProfileLink = document.querySelector('#publicProfileLink');
			if (publicProfileLink) {
				publicProfileLink.href = `/u/${encodeURIComponent(account.username)}`;
				publicProfileLink.hidden = false;
			}
			if (consoleName) consoleName.textContent = accountName;
			if (accountRank && account.rank) {
				accountRank.textContent = account.rank.label;
				accountRank.style.backgroundColor = account.rank.color;
			}
			if (accountBadges) accountBadges.innerHTML = (account.badges || []).map((badge) => {
				const label = typeof badge === 'string' ? badge : badge.label;
				const icon = typeof badge === 'string' ? '' : `${badge.icon} `;
				return `<span class="profile-badge">${icon}${label}</span>`;
			}).join('');
			// The account is the source of truth for all three appearance slots.
			const appearance = readJson(appearanceKey, {});
			const savedAppearance = {
				avatarCosmetic: account.equippedCosmetic,
				profileBackground: account.profileBackground,
				profileTheme: account.profileTheme,
			};
			Object.entries(savedAppearance).forEach(([slot, value]) => {
				if (value) appearance[slot] = value;
				else delete appearance[slot];
			});
			saveJson(appearanceKey, appearance);
			Object.entries(fields).forEach(([key, field]) => { if (field && account[key] !== undefined) field.value = account[key]; });
			if (accountIdentity) accountIdentity.textContent = `Signed in as ${account.email}`;
			await loadCosmeticCatalog();
			await loadServerPurchases();
			await loadDiscordLinks();
			renderCosmetics();
			return true;
		};

		async function loadServerPurchases() {
			ownedItems = [];
			ownedCosmetics = [];
			try {
				const response = await fetch('/api/shop/purchases', { cache: 'no-store' });
				if (!response.ok) return;
				const result = await response.json();
				// The server describes every owned item, including admin-created
				// ones that are not in the built-in catalogue.
				if (Array.isArray(result.items)) {
					ownedItems = result.items;
				} else if (Array.isArray(result.cosmeticIds)) {
					const cosmetics = Array.isArray(result.cosmetics) ? result.cosmetics : [];
					ownedItems = result.cosmeticIds.map(id => ({ itemId: id, name: id, cosmetic: cosmetics.find(entry => entry.id === id) || null }));
				}
				const seen = new Set();
				ownedItems.forEach(item => {
					const cosmetic = item.cosmetic;
					if (!cosmetic || !cosmetic.id || !cosmetic.group || seen.has(cosmetic.id)) return;
					seen.add(cosmetic.id);
					cosmeticCatalog[cosmetic.id] = {
						group: cosmetic.group,
						label: cosmetic.label,
						icon: cosmetic.icon,
						color: cosmetic.color,
						accent: cosmetic.accent,
						soft: cosmetic.soft,
					};
					ownedCosmetics.push({ ...cosmetic });
				});
			} catch (_) {
				// The locker stays empty when the server cannot be read.
			}
		}

		loadAccount().then(async (authenticated) => {
			if (!authenticated) return;
			updateAvatar();
			applyAppearance();
			updateAdminAccess();
			try {
				await loadProfileSummary();
			} catch (error) {
				setStatus(error.message);
			}
			await loadRatingPanel();
		});
		updateAvatar();
		applyAppearance();
		setupProfileTabs();
		renderCosmetics();
		restoreSettings();
		updateAdminAccess();

		form.addEventListener('submit', async event => {
			event.preventDefault();
			if (!form.reportValidity()) return;
			const data = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value.trim()]));
			const response = await fetch('/api/account/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
			if (!response.ok) return setStatus('Unable to save changes');
			saveJson(storageKey, data);
			Object.entries(data).forEach(([key, value]) => { if (fields[key]) fields[key].value = value; });
			updateAvatar();
			updateAdminAccess();
			setStatus('Changes saved');
		});

		form.addEventListener('reset', event => {
			event.preventDefault();
			const saved = readJson(storageKey, {});
			Object.entries(fields).forEach(([key, field]) => { if (saved[key] !== undefined) field.value = saved[key]; });
			updateAvatar();
			setStatus('Changes discarded');
		});
		displayName.addEventListener('input', updateAvatar);
		username.addEventListener('input', updateAvatar);
		username.addEventListener('input', updateAdminAccess);
		document.querySelectorAll('[data-setting]').forEach(input => input.addEventListener('change', () => {
			const settings = readJson(settingsKey, {});
			settings[input.dataset.setting] = input.checked;
			saveJson(settingsKey, settings);
			if (input.dataset.setting === 'discoverable') {
				fetch('/api/account/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ discoverable: input.checked }) });
			}
		}));

		adminAccessButton?.addEventListener('click', async () => {
			const sessionResponse = await fetch('/api/admin/session');
			const session = await sessionResponse.json();
			window.location.href = session.authenticated
				? '/admin'
				: `/admin/login?username=${encodeURIComponent(fields.username.value.trim())}&returnTo=/admin`;
		});

		logoutButton?.addEventListener('click', async () => {
			await fetch('/api/account/logout', { method: 'POST' });
			window.location.href = '/login';
		});

		heroLogoutButton?.addEventListener('click', async () => {
			await fetch('/api/account/logout', { method: 'POST' });
			window.location.href = '/login';
		});

		const chooseImage = (accept, maxSize, onLoad, message) => {
			const input = document.createElement('input');
			input.type = 'file';
			input.accept = accept;
			input.addEventListener('change', () => {
				const file = input.files[0];
				if (!file) return;
				if (!file.type.startsWith('image/')) return setStatus('Choose a JPG, PNG, or GIF image');
				if (file.size > maxSize) return setStatus(message);
				const reader = new FileReader();
				reader.onload = () => onLoad(reader.result);
				reader.readAsDataURL(file);
			});
			input.click();
		};

		photoButton.addEventListener('click', () => chooseImage('image/jpeg,image/png,image/gif', 5 * 1024 * 1024, (image) => {
			saveStorage(avatarPhotoKey, image);
			updateAvatar();
			setStatus('Profile picture updated');
		}, 'Choose an image under 5 MB'));

		bannerInput?.addEventListener('change', () => {
			const file = bannerInput.files[0];
			if (!file) return;
			if (!file.type.startsWith('image/')) return setStatus('Choose a JPG, PNG, or GIF image');
			if (file.size > 8 * 1024 * 1024) return setStatus('Choose a banner image under 8 MB');
			const reader = new FileReader();
			reader.onload = () => {
				saveStorage(bannerPhotoKey, reader.result);
				applyAppearance();
				setStatus('Profile banner updated');
			};
			reader.readAsDataURL(file);
		});

		document.querySelector('.danger')?.addEventListener('click', () => {
			if (window.confirm('Delete your profile? This cannot be undone.')) {
				localStorage.removeItem(storageKey);
				localStorage.removeItem(settingsKey);
				localStorage.removeItem(appearanceKey);
				localStorage.removeItem(avatarPhotoKey);
				localStorage.removeItem(bannerPhotoKey);
				applyAppearance();
				setStatus('Profile data cleared');
			}
		});
	};

	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
	else init();
})();
