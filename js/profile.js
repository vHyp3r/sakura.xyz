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
		let currentAccount = null;
		let profilePerks = null;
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
		const nameFontSelect = document.querySelector('#nameFont');
		const profileBannerInput = document.querySelector('#profileBannerInput');
		const profileBannerPreview = document.querySelector('#profileBannerPreview');
		const profileBannerRemove = document.querySelector('#profileBannerRemove');
		const perksStatus = document.querySelector('#perksStatus');
		const perksPlanLabel = document.querySelector('#perksPlanLabel');
		const nameFontHint = document.querySelector('#nameFontHint');
		const profileBannerHint = document.querySelector('#profileBannerHint');
		const NAME_FONT_CSS = {
			serif: "Georgia, 'Times New Roman', serif",
			mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
			rounded: "'Trebuchet MS', 'DM Sans', sans-serif"
		};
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
			'mint-burst': { group: 'profileTheme', label: 'Mint Burst', accent: '#00ff2a', soft: '#bfffca', image: '/images/themes/mint-burst.webp' },
			'ocean-blue': { group: 'profileTheme', label: 'Ocean Blue', accent: '#3059fd', soft: '#cbd6fe', image: '/images/themes/ocean-blue.webp' },
			'violet-haze': { group: 'profileTheme', label: 'Violet Haze', accent: '#d765e6', soft: '#f5d8f9', image: '/images/themes/violet-haze.webp' },
			'coral-red': { group: 'profileTheme', label: 'Coral Red', accent: '#e66565', soft: '#f9d8d8', image: '/images/themes/coral-red.webp' },
			'amber-sun': { group: 'profileTheme', label: 'Amber Sun', accent: '#fdb230', soft: '#feeccb', image: '/images/themes/amber-sun.webp' },
			'blush-pink': { group: 'profileTheme', label: 'Blush Pink', accent: '#ffd1ec', soft: '#fff4fa', image: '/images/themes/blush-pink.webp' },
			'lemon-drop': { group: 'profileTheme', label: 'Electric Shine', accent: '#ffe042', soft: '#fff7d0', image: '/images/themes/lemon-drop.webp' },
			'snow-white': { group: 'profileTheme', label: 'Snow White', accent: '#ffffff', soft: '#f2f2f2', image: '/images/themes/snow-white.webp' }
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
							image: item.theme && item.theme.background ? item.theme.background.image : undefined,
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

		const DEFAULT_ACCENT = { r: 236, g: 72, b: 153 };
		const DEFAULT_SOFT = { r: 255, g: 228, b: 240 };

		// Reads #rgb, #rrggbb, #rrggbbaa and rgba(...) colours into channels.
		const colorToRgb = (value) => {
			const text = String(value || '').trim();
			const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
			if (hex) {
				let digits = hex[1];
				if (digits.length === 3) digits = digits.split('').map(ch => ch + ch).join('');
				return { r: parseInt(digits.slice(0, 2), 16), g: parseInt(digits.slice(2, 4), 16), b: parseInt(digits.slice(4, 6), 16) };
			}
			const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text);
			if (rgba) return { r: Math.min(255, Number(rgba[1])), g: Math.min(255, Number(rgba[2])), b: Math.min(255, Number(rgba[3])) };
			return null;
		};
		const rgbText = ({ r, g, b }) => `${r}, ${g}, ${b}`;
		const rgbaText = ({ r, g, b }, alpha) => `rgba(${r}, ${g}, ${b}, ${alpha})`;
		const lighten = ({ r, g, b }, amount) => ({
			r: Math.round(r + (255 - r) * amount),
			g: Math.round(g + (255 - g) * amount),
			b: Math.round(b + (255 - b) * amount),
		});
		const themeMeta = document.querySelector('meta[name="theme-color"]');

		// The same palette variables the server writes on rendered pages. They let
		// the shared theme CSS recolor the background, buttons and surfaces.
		const SITE_THEME_VARS = [
			'--accent', '--accent-rgb', '--soft-rgb', '--bg-base', '--bg-base-top', '--bg-image',
			'--bg-size', '--bg-position', '--bg-repeat', '--bg-scrim-user', '--bg-blur', '--bg-blur-scale',
			'--bg-radial-stop', '--bg-linear-accent-stop', '--bg-linear-soft-stop', '--bg-linear-base-stop',
			'--btn-fill', '--btn-border', '--btn-text', '--btn-fill-hover', '--btn-border-hover',
			'--card', '--input', '--input-border', '--input-focus-border', '--input-focus-ring',
			'--muted', '--line', '--ink'
		];
		const applySiteTheme = (theme, themeId) => {
			const root = document.documentElement;
			const set = (name, value) => {
				if (value !== undefined && value !== null && value !== '') root.style.setProperty(name, String(value));
				else root.style.removeProperty(name);
			};
			if (!theme) {
				SITE_THEME_VARS.forEach(name => root.style.removeProperty(name));
				root.removeAttribute('data-theme');
				document.body.removeAttribute('data-theme');
				return;
			}
			const palette = theme.palette && theme.palette.background && theme.palette.surfaces ? theme.palette : null;
			const bg = palette ? palette.background : null;
			const surfaces = palette ? palette.surfaces : null;
			const accentRgb = colorToRgb(theme.accent) || DEFAULT_ACCENT;
			const softRgb = colorToRgb(theme.soft) || DEFAULT_SOFT;
			set('--accent', (palette && palette.accent) || theme.accent || '#ec4899');
			set('--accent-rgb', (bg && bg.accentRgb) || rgbText(accentRgb));
			set('--soft-rgb', (bg && bg.softRgb) || rgbText(softRgb));
			set('--bg-base', (bg && bg.base) || '#0b0b10');
			set('--bg-base-top', (bg && bg.base) || '#0b0b10');
			const image = (bg && bg.image) || theme.image || '';
			set('--bg-image', image ? `url("${image}")` : 'none');
			set('--bg-radial-stop', bg ? bg.radialStop : '');
			set('--bg-linear-accent-stop', bg ? bg.linearAccentStop : '');
			set('--bg-linear-soft-stop', bg ? bg.linearSoftStop : '');
			set('--bg-linear-base-stop', bg ? bg.linearBaseStop : '');
			set('--btn-fill', surfaces ? surfaces.buttonFill : '');
			set('--btn-border', surfaces ? surfaces.buttonBorder : '');
			set('--btn-text', surfaces ? surfaces.buttonText : '');
			set('--btn-fill-hover', surfaces ? surfaces.buttonFillHover : '');
			set('--btn-border-hover', surfaces ? surfaces.buttonBorderHover : '');
			set('--card', surfaces ? surfaces.card : '');
			set('--input', surfaces ? surfaces.input : '');
			set('--input-border', surfaces ? surfaces.inputBorder : '');
			set('--input-focus-border', surfaces ? surfaces.inputFocusBorder : '');
			set('--input-focus-ring', surfaces ? surfaces.inputFocusRing : '');
			set('--muted', surfaces ? surfaces.mutedText : '');
			set('--line', surfaces ? surfaces.subtleLine : '');
			set('--ink', palette && palette.surfaceTone === 'light' ? '#1a1a22' : '#f9fafb');
			if (themeId && /^[a-z0-9_-]{1,50}$/i.test(themeId)) {
				root.setAttribute('data-theme', themeId);
				document.body.setAttribute('data-theme', themeId);
			} else {
				root.removeAttribute('data-theme');
				document.body.removeAttribute('data-theme');
			}
		};

		// Profile background controls. The account stores these, so the chosen
		// image, fit, dim and blur follow the user to every page and browser.
		let backgroundSettings = null;
		let backgroundSaveTimer;
		const BACKGROUND_FITS = {
			fill: { size: 'cover', position: 'center', repeat: 'no-repeat' },
			fit: { size: 'contain', position: 'center', repeat: 'no-repeat' },
			tile: { size: 'auto', position: 'top left', repeat: 'repeat' },
			center: { size: 'auto', position: 'center', repeat: 'no-repeat' },
		};
		const BACKGROUND_PRESETS = [
			{ id: 'mint-burst', name: 'Mint Burst', image: '/images/themes/mint-burst.webp' },
			{ id: 'ocean-blue', name: 'Ocean Blue', image: '/images/themes/ocean-blue.webp' },
			{ id: 'violet-haze', name: 'Violet Haze', image: '/images/themes/violet-haze.webp' },
			{ id: 'coral-red', name: 'Coral Red', image: '/images/themes/coral-red.webp' },
			{ id: 'amber-sun', name: 'Amber Sun', image: '/images/themes/amber-sun.webp' },
			{ id: 'blush-pink', name: 'Blush Pink', image: '/images/themes/blush-pink.webp' },
			{ id: 'lemon-drop', name: 'Electric Shine', image: '/images/themes/lemon-drop.webp' },
			{ id: 'snow-white', name: 'Snow White', image: '/images/themes/snow-white.webp' },
		];
		const BACKGROUND_DIM_DEFAULTS = { 'mint-burst': 42, 'blush-pink': 46, 'snow-white': 58 };
		const themeDefaultDim = (themeId) => Object.prototype.hasOwnProperty.call(BACKGROUND_DIM_DEFAULTS, themeId) ? BACKGROUND_DIM_DEFAULTS[themeId] : 32;
		const normalizeBackgroundSettings = (value) => {
			if (!value || typeof value !== 'object') return null;
			const mode = ['theme', 'image', 'off'].includes(value.mode) ? value.mode : 'theme';
			const fit = Object.prototype.hasOwnProperty.call(BACKGROUND_FITS, value.fit) ? value.fit : 'fill';
			const dim = value.dim === null || value.dim === undefined || value.dim === '' || !Number.isFinite(Number(value.dim))
				? null : Math.min(90, Math.max(0, Math.round(Number(value.dim))));
			const blur = value.blur === null || value.blur === undefined || value.blur === '' || !Number.isFinite(Number(value.blur))
				? 0 : Math.min(30, Math.max(0, Math.round(Number(value.blur))));
			return { mode, image: typeof value.image === 'string' ? value.image.trim() : '', fit, dim, blur };
		};

		const applyBackground = (theme) => {
			const root = document.documentElement;
			const set = (name, value) => {
				if (value !== undefined && value !== null && value !== '') root.style.setProperty(name, String(value));
				else root.style.removeProperty(name);
			};
			if (!theme) {
				['--bg-image', '--bg-size', '--bg-position', '--bg-repeat', '--bg-scrim-user', '--bg-blur', '--bg-blur-scale'].forEach(name => root.style.removeProperty(name));
				return;
			}
			const themeImage = theme.image || (theme.palette && theme.palette.background && theme.palette.background.image) || '';
			if (!backgroundSettings) {
				['--bg-size', '--bg-position', '--bg-repeat', '--bg-scrim-user', '--bg-blur', '--bg-blur-scale'].forEach(name => root.style.removeProperty(name));
				set('--bg-image', themeImage ? `url("${themeImage}")` : 'none');
				return;
			}
			const settings = backgroundSettings;
			let image = themeImage;
			if (settings.mode === 'off') image = '';
			else if (settings.mode === 'image' && settings.image) image = settings.image;
			set('--bg-image', image ? `url("${image}")` : 'none');
			const fit = BACKGROUND_FITS[settings.fit] || BACKGROUND_FITS.fill;
			set('--bg-size', fit.size);
			set('--bg-position', fit.position);
			set('--bg-repeat', fit.repeat);
			if (settings.dim !== null) set('--bg-scrim-user', `rgba(8,8,12,${(settings.dim / 100).toFixed(2)})`);
			else root.style.removeProperty('--bg-scrim-user');
			const blur = Number(settings.blur) || 0;
			set('--bg-blur', `${blur}px`);
			set('--bg-blur-scale', blur > 0 ? '1.08' : '1');
		};

		const setBackgroundStatus = (message) => {
			const status = document.querySelector('#bgStatus');
			if (status) status.textContent = message;
		};

		const renderBackgroundControls = () => {
			const panel = document.querySelector('#backgroundPanel');
			if (!panel) return;
			const equipped = readJson(appearanceKey, {});
			const themeId = equipped.profileTheme || '';
			const theme = cosmeticCatalog[themeId];
			const themeImage = theme && theme.image ? theme.image : '';
			const settings = backgroundSettings || { mode: 'theme', image: '', fit: 'fill', dim: null, blur: 0 };
			const hint = document.querySelector('#backgroundHint');
			if (hint) hint.textContent = theme ? 'Shown behind every page. Pick what fills the theme background.' : 'Equip a theme to show these settings on every page.';
			panel.querySelectorAll('[data-bg-mode]').forEach(button => {
				const active = button.dataset.bgMode === settings.mode;
				button.classList.toggle('active', active);
				button.setAttribute('aria-pressed', active ? 'true' : 'false');
			});
			panel.querySelectorAll('[data-bg-fit]').forEach(button => {
				const active = button.dataset.bgFit === settings.fit;
				button.classList.toggle('active', active);
				button.setAttribute('aria-pressed', active ? 'true' : 'false');
			});
			const imageRow = document.querySelector('#bgImageRow');
			if (imageRow) imageRow.hidden = settings.mode !== 'image';
			const presetRow = document.querySelector('#bgPresetRow');
			if (presetRow) presetRow.hidden = settings.mode !== 'image';
			const presets = document.querySelector('#bgPresets');
			if (presets) {
				if (!presets.dataset.built) {
					presets.dataset.built = '1';
					BACKGROUND_PRESETS.forEach(preset => {
						const button = document.createElement('button');
						button.type = 'button';
						button.className = 'bg-preset';
						button.dataset.bgPreset = preset.image;
						button.title = preset.name;
						button.setAttribute('aria-label', `${preset.name} background`);
						const thumb = document.createElement('img');
						thumb.src = preset.image;
						thumb.alt = '';
						button.appendChild(thumb);
						presets.appendChild(button);
					});
				}
				presets.querySelectorAll('[data-bg-preset]').forEach(button => {
					const active = settings.mode === 'image' && settings.image === button.dataset.bgPreset;
					button.classList.toggle('active', active);
					button.setAttribute('aria-pressed', active ? 'true' : 'false');
				});
			}
			const preview = document.querySelector('#bgPreview');
			if (preview) {
				const source = settings.mode === 'image' && settings.image ? settings.image : themeImage;
				if (source) { preview.src = source; preview.hidden = false; }
				else { preview.removeAttribute('src'); preview.hidden = true; }
			}
			const urlInput = document.querySelector('#bgImageUrl');
			if (urlInput && document.activeElement !== urlInput) urlInput.value = settings.image || '';
			const dim = settings.dim === null ? themeDefaultDim(themeId) : settings.dim;
			const dimInput = document.querySelector('#bgDim');
			const dimValue = document.querySelector('#bgDimValue');
			if (dimInput) dimInput.value = String(dim);
			if (dimValue) dimValue.textContent = `${dim}%`;
			const blur = Number(settings.blur) || 0;
			const blurInput = document.querySelector('#bgBlur');
			const blurValue = document.querySelector('#bgBlurValue');
			if (blurInput) blurInput.value = String(blur);
			if (blurValue) blurValue.textContent = `${blur}px`;
		};

		const applyAppearance = () => {
			const equipped = readJson(appearanceKey, {});
			const background = cosmeticCatalog[equipped.profileBackground];
			const theme = cosmeticCatalog[equipped.profileTheme];
			const accentRgb = colorToRgb(theme?.accent) || DEFAULT_ACCENT;
			const softRgb = colorToRgb(theme?.soft) || DEFAULT_SOFT;
			const root = document.documentElement;
			root.style.setProperty('--accent', theme?.accent || '#ec4899');
			root.style.setProperty('--accent-soft', theme ? rgbaText(accentRgb, 0.18) : 'rgba(236,72,153,.12)');
			root.style.setProperty('--accent-text', theme ? `rgb(${rgbText(lighten(accentRgb, 0.42))})` : '#f9a8d4');
			if (themeMeta) themeMeta.setAttribute('content', theme ? theme.accent : '#0b0b10');

			// The stylesheet paints the page background from these channels.
			if (theme) {
				root.style.setProperty('--accent-rgb', rgbText(accentRgb));
				root.style.setProperty('--soft-rgb', rgbText(softRgb));
				document.body.classList.add('has-theme-background');
			} else {
				root.style.removeProperty('--accent-rgb');
				root.style.removeProperty('--soft-rgb');
				document.body.classList.remove('has-theme-background');
			}

			// Apply the full site palette so buttons and surfaces recolor too.
			applySiteTheme(theme || null, theme ? equipped.profileTheme : '');
			applyBackground(theme || null);
			renderBackgroundControls();

			if (profileHeroCover) {
				const serverBanner = currentAccount && currentAccount.profileBanner ? String(currentAccount.profileBanner) : '';
				const banner = serverBanner || readStorage(bannerPhotoKey, '');
				const defaultBanner = theme
					? `linear-gradient(120deg, ${rgbaText(accentRgb, 0.8)}, ${rgbaText(accentRgb, 0.32)} 48%, rgba(8,12,14,.95)), repeating-linear-gradient(135deg, rgba(255,255,255,.06) 0 1px, transparent 1px 28px)`
					: 'linear-gradient(120deg,rgba(236,72,153,.7),rgba(86,25,78,.6) 45%,rgba(8,12,14,.95)), repeating-linear-gradient(135deg,rgba(255,255,255,.06) 0 1px,transparent 1px 28px)';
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

		const updateBackground = (patch, message) => {
			const current = backgroundSettings || { mode: 'theme', image: '', fit: 'fill', dim: null, blur: 0 };
			backgroundSettings = normalizeBackgroundSettings({ ...current, ...patch });
			applyAppearance();
			window.clearTimeout(backgroundSaveTimer);
			backgroundSaveTimer = window.setTimeout(async () => {
				try {
					await saveAppearance('profileBackgroundSettings', backgroundSettings);
					if (message) setBackgroundStatus(message);
				} catch (error) {
					setBackgroundStatus(error.message || 'Could not save the background.');
				}
			}, 200);
		};

		const bindBackgroundControls = () => {
			const panel = document.querySelector('#backgroundPanel');
			if (!panel || panel.dataset.bound) return;
			panel.dataset.bound = '1';
			panel.querySelectorAll('[data-bg-mode]').forEach(button => button.addEventListener('click', () => {
				const mode = button.dataset.bgMode;
				if (mode === (backgroundSettings && backgroundSettings.mode)) return;
				updateBackground({ mode }, mode === 'off' ? 'Background turned off.' : mode === 'image' ? 'Custom image selected.' : 'Theme background restored.');
			}));
			const presets = document.querySelector('#bgPresets');
			presets?.addEventListener('click', (event) => {
				const button = event.target.closest('[data-bg-preset]');
				if (!button) return;
				const preset = BACKGROUND_PRESETS.find(entry => entry.image === button.dataset.bgPreset);
				if (!preset) return;
				updateBackground({ mode: 'image', image: preset.image }, `${preset.name} background saved.`);
			});
			panel.querySelectorAll('[data-bg-fit]').forEach(button => button.addEventListener('click', () => {
				const fit = button.dataset.bgFit;
				if (fit === ((backgroundSettings && backgroundSettings.fit) || 'fill')) return;
				updateBackground({ fit }, 'Background fit saved.');
			}));
			const urlInput = document.querySelector('#bgImageUrl');
			urlInput?.addEventListener('change', () => {
				const value = urlInput.value.trim();
				if (value && !/^https?:\/\/\S+$/i.test(value)) {
					setBackgroundStatus('Enter an image link that starts with http:// or https://.');
					urlInput.value = (backgroundSettings && backgroundSettings.image) || '';
					return;
				}
				if (value) updateBackground({ mode: 'image', image: value }, 'Background image link saved.');
				else updateBackground({ image: '' }, 'Custom image link removed.');
			});
			const uploadInput = document.querySelector('#bgImageUpload');
			uploadInput?.addEventListener('change', async () => {
				const file = uploadInput.files && uploadInput.files[0];
				if (!file) return;
				if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
					setBackgroundStatus('Choose a PNG, JPEG, WebP or GIF image.');
					uploadInput.value = '';
					return;
				}
				if (file.size > 8 * 1024 * 1024) {
					setBackgroundStatus('Choose an image under 8 MB.');
					uploadInput.value = '';
					return;
				}
				setBackgroundStatus('Uploading image…');
				try {
					const data = new FormData();
					data.append('image', file);
					const response = await fetch('/api/account/profile/background', { method: 'POST', body: data });
					const result = await response.json().catch(() => ({}));
					if (!response.ok) throw new Error(result.error || 'Could not upload that image.');
					updateBackground({ mode: 'image', image: result.url }, 'Background image saved.');
				} catch (error) {
					setBackgroundStatus(error.message || 'Could not upload that image.');
				}
				uploadInput.value = '';
			});
			const dimInput = document.querySelector('#bgDim');
			dimInput?.addEventListener('input', () => {
				const value = Math.min(90, Math.max(0, Math.round(Number(dimInput.value) || 0)));
				const output = document.querySelector('#bgDimValue');
				if (output) output.textContent = `${value}%`;
				updateBackground({ dim: value });
			});
			const blurInput = document.querySelector('#bgBlur');
			blurInput?.addEventListener('input', () => {
				const value = Math.min(30, Math.max(0, Math.round(Number(blurInput.value) || 0)));
				const output = document.querySelector('#bgBlurValue');
				if (output) output.textContent = `${value}px`;
				updateBackground({ blur: value });
			});
		};

		// The locker is built from what the server says the account owns, so an
		// item bought in another browser shows up here too.
		let ownedItems = [];
		let ownedCosmetics = [];
		let equipBusy = false;
		const slotLabels = { avatarCosmetic: 'Avatar cosmetic', profileBackground: 'Background', profileTheme: 'Theme' };

		const setCosmeticStatus = (message) => {
			const status = document.querySelector('#cosmeticStatus');
			if (status) status.textContent = message;
			const live = document.querySelector('#themeSwitcherStatus');
			if (live) live.textContent = message;
		};

		const setEquipBusy = (busy) => {
			equipBusy = busy;
			document.querySelectorAll('.theme-swatch, .locker-item').forEach(button => { button.disabled = busy || button.dataset.equippable === 'no'; });
			document.querySelectorAll('#avatarCosmetic, #profileBackground, #profileTheme').forEach(select => { select.disabled = busy; });
		};

		const updateLockerStatus = () => {
			setCosmeticStatus(ownedItems.length ? 'Click an item to equip it on your profile.' : 'Visit the Shop to unlock cosmetics.');
		};

		// One equip path for the dropdowns, the quick theme buttons and the locker tiles.
		const equipCosmetic = async (group, value) => {
			const field = appearanceFields[group];
			if (!field || equipBusy) return;
			const selected = value || '';
			setEquipBusy(true);
			try {
				// The server accepts only a cosmetic the account owns for that slot.
				await saveAppearance(field, selected || null);
			} catch (error) {
				setEquipBusy(false);
				renderCosmetics();
				setCosmeticStatus(error.message || 'Could not save that cosmetic.');
				return;
			}
			const next = readJson(appearanceKey, {});
			if (selected) next[group] = selected;
			else delete next[group];
			saveJson(appearanceKey, next);
			setEquipBusy(false);
			applyAppearance();
			renderCosmetics();
			if (selected) setCosmeticStatus(`${cosmeticCatalog[selected]?.label || 'Cosmetic'} equipped.`);
			else setCosmeticStatus(group === 'profileTheme' ? 'Default theme restored.' : group === 'profileBackground' ? 'Default background restored.' : 'Avatar cosmetic removed.');
		};

		const renderThemeSwitcher = () => {
			const bar = document.querySelector('#themeSwitcher');
			if (!bar) return;
			const equipped = readJson(appearanceKey, {});
			const current = equipped.profileTheme || '';
			bar.replaceChildren();

			const label = document.createElement('span');
			label.className = 'theme-switcher-label';
			label.textContent = 'Theme';
			bar.appendChild(label);

			const addButton = (id, name, accent, soft) => {
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'theme-swatch' + (current === id ? ' active' : '');
				button.setAttribute('aria-pressed', current === id ? 'true' : 'false');
				const dot = document.createElement('span');
				dot.className = 'theme-swatch-dot';
				dot.setAttribute('aria-hidden', 'true');
				if (accent) {
					const from = colorToRgb(accent) || DEFAULT_ACCENT;
					const to = colorToRgb(soft) || DEFAULT_SOFT;
					dot.style.background = `linear-gradient(135deg, rgb(${rgbText(from)}), rgb(${rgbText(to)}))`;
				}
				const text = document.createElement('span');
				text.textContent = name;
				button.append(dot, text);
				button.disabled = equipBusy;
				button.addEventListener('click', () => {
					if (current === id) return;
					equipCosmetic('profileTheme', id);
				});
				bar.appendChild(button);
			};

			addButton('', 'Default', null, null);
			const themes = ownedCosmetics.filter(item => item.group === 'profileTheme');
			themes.forEach(theme => addButton(theme.id, theme.label, theme.accent || theme.color, theme.soft));
			if (!themes.length) {
				const note = document.createElement('span');
				note.className = 'theme-switcher-note';
				note.append('No themes yet. ');
				const link = document.createElement('a');
				link.href = '/shop';
				link.textContent = 'Get one in the Shop';
				note.appendChild(link);
				bar.appendChild(note);
			}
			const status = document.createElement('span');
			status.className = 'theme-switcher-status';
			status.id = 'themeSwitcherStatus';
			status.setAttribute('role', 'status');
			bar.appendChild(status);
		};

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
				const equippable = Boolean(cosmetic && cosmetic.group && cosmetic.id);
				const tile = document.createElement('button');
				tile.type = 'button';
				tile.className = 'locker-item';
				if (!equippable) {
					tile.disabled = true;
					tile.dataset.equippable = 'no';
				}
				const isEquipped = equippable && equipped[cosmetic.group] === cosmetic.id;
				if (isEquipped) tile.classList.add('is-equipped');
				if (equippable) {
					tile.setAttribute('aria-pressed', isEquipped ? 'true' : 'false');
					tile.title = isEquipped ? 'Equipped' : `Equip ${cosmetic.label}`;
					tile.addEventListener('click', () => {
						if (!equipBusy && !isEquipped) equipCosmetic(cosmetic.group, cosmetic.id);
					});
				}
				const icon = document.createElement('span');
				icon.className = 'locker-icon';
				icon.textContent = cosmetic?.icon || '✦';
				if (cosmetic?.accent) icon.style.borderColor = cosmetic.accent;
				else if (cosmetic?.color) icon.style.borderColor = cosmetic.color;
				const text = document.createElement('div');
				const name = document.createElement('strong');
				name.textContent = item.name || (cosmetic ? cosmetic.label : 'Shop item');
				const note = document.createElement('small');
				if (!cosmetic) note.textContent = 'Not equippable';
				else if (isEquipped) note.textContent = `Equipped · ${slotLabels[cosmetic.group] || 'Cosmetic'}`;
				else note.textContent = `Click to equip · ${slotLabels[cosmetic.group] || 'Cosmetic'}`;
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
				select.disabled = equipBusy;
				if (select.dataset.bound) return;
				select.dataset.bound = '1';
				select.addEventListener('change', () => {
					equipCosmetic(group, select.value);
				});
			});
			renderThemeSwitcher();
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

		const applyProfilePerks = (perks) => {
			profilePerks = perks || null;
			if (!profilePerks || !Array.isArray(profilePerks.themes)) return;
			profilePerks.themes.forEach(theme => {
				if (!theme || !theme.id) return;
				if (!cosmeticCatalog[theme.id]) {
					cosmeticCatalog[theme.id] = {
						group: 'profileTheme',
						label: theme.label || 'Rank theme',
						accent: theme.accent,
						soft: theme.soft,
						rankTheme: Boolean(theme.rankTheme)
					};
				}
				if (!ownedCosmetics.some(item => item.id === theme.id)) {
					ownedCosmetics.push({
						id: theme.id,
						group: 'profileTheme',
						label: (theme.label || 'Rank theme') + (theme.rankTheme ? ' · Rank' : ' · Plan'),
						accent: theme.accent,
						soft: theme.soft,
						entitled: true
					});
				}
			});
		};

		const setPerksStatus = (message) => {
			if (perksStatus) perksStatus.textContent = message || '';
		};

		const renderPerkControls = () => {
			const perks = profilePerks || {};
			if (perksPlanLabel) perksPlanLabel.textContent = (perks.planLabel || (currentAccount && currentAccount.planLabel)) || 'Member';
			const account = currentAccount || {};
			if (nameFontSelect) {
				nameFontSelect.value = account.nameFont || '';
				nameFontSelect.disabled = !perks.nameFont;
			}
			if (nameFontHint) {
				nameFontHint.textContent = perks.nameFont ? 'Included with your plan.' : 'Name fonts are for VIP+ and higher.';
			}
			if (profileBannerInput) profileBannerInput.disabled = !perks.banner;
			if (profileBannerHint) {
				profileBannerHint.textContent = perks.banner
					? 'Resized to 1280 x 360. PNG, JPEG, WebP or GIF up to 8 MB.'
					: 'Banners are for MVP and higher.';
			}
			const banner = account.profileBanner || '';
			if (profileBannerPreview) {
				if (banner) {
					profileBannerPreview.src = banner;
					profileBannerPreview.hidden = false;
				} else {
					profileBannerPreview.removeAttribute('src');
					profileBannerPreview.hidden = true;
				}
			}
			if (profileBannerRemove) profileBannerRemove.hidden = !banner;
		};

		const loadAccount = async () => {
			const response = await fetch('/api/account/me');
			const result = await response.json();
			if (!response.ok || !result.authenticated) {
				window.location.href = `/login?returnTo=${encodeURIComponent('/profile')}`;
				return false;
			}
			const account = result.account;
			currentAccount = account;
			backgroundSettings = normalizeBackgroundSettings(account.profileBackgroundSettings);
			currentUsername = String(account.username || '').trim().toLowerCase();
			saveJson(storageKey, account);
			const accountName = account.displayName || account.username;
			if (profileHeroName) {
				profileHeroName.textContent = accountName;
				profileHeroName.style.fontFamily = NAME_FONT_CSS[account.nameFont] || '';
			}
			if (profileHeroHandle) profileHeroHandle.textContent = `@${account.username}`;
			const publicProfileLink = document.querySelector('#publicProfileLink');
			if (publicProfileLink) {
				publicProfileLink.href = `/u/${encodeURIComponent(account.username)}`;
				publicProfileLink.hidden = false;
			}
			if (consoleName) consoleName.textContent = accountName;
			if (accountRank && account.rank) {
				accountRank.textContent = account.crown ? '♛ ' + account.rank.label + ' · ' + account.crown.label + ' crown' : account.rank.label;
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
			applyProfilePerks(result.profilePerks);
			renderPerkControls();
			applyAppearance();
			await loadDiscordLinks();
			renderCosmetics();
			updateLockerStatus();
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
						palette: cosmetic.palette,
					};
					ownedCosmetics.push({ ...cosmetic });
				});
			} catch (_) {
				// The locker stays empty when the server cannot be read.
			}
		}

		// Keep the theme the server painted until the account loads. Clearing it
		// from an empty local store makes the background flash and disappear.
		const hasStoredAppearance = (() => {
			try { return localStorage.getItem(appearanceKey) !== null; } catch (_) { return false; }
		})();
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
		bindBackgroundControls();
		updateAvatar();
		if (hasStoredAppearance) applyAppearance();
		setupProfileTabs();
		renderCosmetics();
		updateLockerStatus();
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
			window.location.href = '/login?logout=1';
		});

		heroLogoutButton?.addEventListener('click', async () => {
			await fetch('/api/account/logout', { method: 'POST' });
			window.location.href = '/login?logout=1';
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

		nameFontSelect?.addEventListener('change', async () => {
			if (!currentAccount) return;
			const value = nameFontSelect.value || '';
			const previous = currentAccount.nameFont || '';
			setPerksStatus('Saving name font…');
			try {
				const response = await fetch('/api/account/profile', {
					method: 'PATCH',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ nameFont: value })
				});
				const result = await response.json().catch(() => ({}));
				if (!response.ok) throw new Error(result.error || 'Could not save the name font.');
				currentAccount = result.account || { ...currentAccount, nameFont: value };
				if (profileHeroName) profileHeroName.style.fontFamily = NAME_FONT_CSS[currentAccount.nameFont] || '';
				renderPerkControls();
				setPerksStatus(currentAccount.nameFont ? 'Name font saved.' : 'Default name font restored.');
			} catch (error) {
				nameFontSelect.value = previous;
				renderPerkControls();
				setPerksStatus(error.message || 'Could not save the name font.');
			}
		});

		profileBannerInput?.addEventListener('change', async () => {
			const file = profileBannerInput.files && profileBannerInput.files[0];
			if (!file) return;
			if (!file.type.startsWith('image/')) {
				profileBannerInput.value = '';
				return setPerksStatus('Choose a PNG, JPEG, WebP or GIF image.');
			}
			if (file.size > 8 * 1024 * 1024) {
				profileBannerInput.value = '';
				return setPerksStatus('Choose a banner image under 8 MB.');
			}
			setPerksStatus('Uploading banner…');
			profileBannerInput.disabled = true;
			try {
				const formData = new FormData();
				formData.append('image', file);
				const uploadResponse = await fetch('/api/account/profile/banner', { method: 'POST', body: formData });
				const uploaded = await uploadResponse.json().catch(() => ({}));
				if (!uploadResponse.ok) throw new Error(uploaded.error || 'Banner upload failed.');
				const saveResponse = await fetch('/api/account/profile', {
					method: 'PATCH',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ profileBanner: uploaded.url })
				});
				const saved = await saveResponse.json().catch(() => ({}));
				if (!saveResponse.ok) throw new Error(saved.error || 'Could not save the banner.');
				currentAccount = saved.account || { ...currentAccount, profileBanner: uploaded.url };
				profileBannerInput.value = '';
				renderPerkControls();
				applyAppearance();
				setPerksStatus('Profile banner saved.');
			} catch (error) {
				profileBannerInput.value = '';
				renderPerkControls();
				setPerksStatus(error.message || 'Banner upload failed.');
			} finally {
				profileBannerInput.disabled = !(profilePerks && profilePerks.banner);
			}
		});

		profileBannerRemove?.addEventListener('click', async () => {
			if (!currentAccount) return;
			setPerksStatus('Removing banner…');
			try {
				const response = await fetch('/api/account/profile', {
					method: 'PATCH',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ profileBanner: '' })
				});
				const result = await response.json().catch(() => ({}));
				if (!response.ok) throw new Error(result.error || 'Could not remove the banner.');
				currentAccount = result.account || { ...currentAccount, profileBanner: '' };
				renderPerkControls();
				applyAppearance();
				setPerksStatus('Profile banner removed.');
			} catch (error) {
				setPerksStatus(error.message || 'Could not remove the banner.');
			}
		});

		// Re-run the page-background cover whenever appearance already changed
		// through other means (for example after a theme equip from another tab).
		window.addEventListener('storage', (event) => {
			if (event.key === appearanceKey || event.key === null) {
				applyAppearance();
			}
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
