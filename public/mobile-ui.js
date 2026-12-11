(() => {
  const content = document.querySelector('#mobile-content');
  const shell = document.querySelector('.phone-shell');
  const profileBtn = document.querySelector('#profile-button');

  // Every card is a link to a real page. The shop and profile views ignore
  // these fixed cards and show what the server says instead.
  const views = {
    home: {
      eyebrow: 'Sakura mobile',
      title: 'Welcome back',
      description: 'The newest packs, ready to download.',
      cards: [
        { heading: 'Discover packs', text: 'Browse fresh Minecraft designs from the community.', href: '/discover', icon: '♧' },
        { heading: 'Banner maker', text: 'Design a banner with real Minecraft patterns.', href: '/banner-maker', icon: '✎' },
        { heading: 'Sakura shop', text: 'Ranks, cosmetics, and creator items.', href: '/shop', icon: '♛' },
        { heading: 'Your profile', text: 'Cosmetics, rank, and settings.', href: '/profile', icon: '☺' },
      ],
    },
    discover: {
      eyebrow: 'Browse designs',
      title: 'Discover',
      description: 'Find packs, creators, and something new to try in game.',
      cards: [
        { heading: 'All packs', text: 'Every texture pack in the library.', href: '/packs', icon: '▣' },
        { heading: 'Search packs', text: 'Search by name, tag, or creator.', href: '/search', icon: '⌕' },
        { heading: 'Random pack', text: 'Open a random pack from the library.', href: '/random', icon: '⚄' },
        { heading: 'Validate a pack', text: 'Check a pack before you share it.', href: '/validate', icon: '↔' },
      ],
    },
    create: {
      eyebrow: 'Creative tools',
      title: 'Create',
      description: 'Make a banner, check a pack, or share your own work.',
      cards: [
        { heading: 'Banner maker', text: 'Design a Minecraft banner with real patterns.', href: '/banner-maker', icon: '✎' },
        { heading: 'Upload a pack', text: 'Share a texture pack with the community.', href: '/upload', icon: '↥' },
        { heading: 'Validate a pack', text: 'Check pack data before you share it.', href: '/validate', icon: '↔' },
        { heading: 'Redeem a key', text: 'Turn a rank key into a rank.', href: '/redeem', icon: '⌘' },
      ],
    },
    shop: {
      eyebrow: 'Sakura shop',
      title: 'Shop',
      description: 'Items and prices come from the shop server.',
      load: 'shop',
    },
    profile: {
      eyebrow: 'Your account',
      title: 'Profile',
      description: 'Your favorites and the items you own.',
      load: 'profile',
    },
  };

  const tabViews = ['home', 'discover', 'create', 'shop', 'profile'];

  // The server renders the newest packs into the page as data, so the home tab
  // shows real covers without a second request. A broken block just means an
  // empty list, never an error.
  function readRecentPacks() {
    const block = document.getElementById('mobile-packs');
    if (!block) return [];
    try {
      const list = JSON.parse(block.textContent);
      return Array.isArray(list) ? list.filter((pack) => pack && pack.id) : [];
    } catch (error) {
      return [];
    }
  }

  const slotLabels = {
    avatarCosmetic: 'Avatar cosmetic',
    profileBackground: 'Background',
    profileTheme: 'Theme',
  };

  function makeCard(card) {
    const link = document.createElement('a');
    link.className = 'card';
    link.href = card.href;

    if (card.icon) {
      const icon = document.createElement('span');
      icon.className = 'card-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = card.icon;
      link.append(icon);
    }

    const heading = document.createElement('strong');
    heading.textContent = card.heading;
    link.append(heading);

    if (card.text) {
      const text = document.createElement('small');
      text.textContent = card.text;
      link.append(text);
    }

    if (card.meta) {
      const meta = document.createElement('span');
      meta.className = 'card-meta';
      meta.textContent = card.meta;
      link.append(meta);
    }

    link.insertAdjacentHTML(
      'beforeend',
      '<svg class="card-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>'
    );
    return link;
  }

  function note(text) {
    const line = document.createElement('p');
    line.className = 'card-note';
    line.textContent = text;
    return line;
  }

  function makeSection(title, href) {
    const row = document.createElement('div');
    row.className = 'flex items-baseline justify-between gap-3';

    const heading = document.createElement('h2');
    heading.className = 'text-sm font-semibold text-white';
    heading.textContent = title;
    row.append(heading);

    if (href) {
      const link = document.createElement('a');
      link.className = 'text-xs font-medium text-pink-300';
      link.href = href;
      link.textContent = 'View all';
      row.append(link);
    }
    return row;
  }

  function makePackTile(pack) {
    const link = document.createElement('a');
    link.className = 'block overflow-hidden rounded-2xl border border-white/10 bg-white/5';
    link.href = `/packs/${pack.id}`;

    if (pack.image) {
      const image = document.createElement('img');
      image.className = 'h-40 w-full object-cover';
      image.src = pack.image;
      image.alt = '';
      image.width = 400;
      image.height = 225;
      image.loading = 'lazy';
      image.addEventListener('error', () => {
        image.src = '/images/default-thumbnail.svg';
      }, { once: true });
      link.append(image);
    }

    const body = document.createElement('div');
    body.className = 'p-3';

    const name = document.createElement('strong');
    name.className = 'block truncate text-sm font-semibold text-white';
    name.textContent = pack.name || 'Untitled pack';

    const meta = document.createElement('small');
    meta.className = 'mt-0.5 block truncate text-xs text-gray-400';
    meta.textContent = `by ${pack.uploader || 'Anonymous'}${pack.resolution ? ` · ${pack.resolution}` : ''}`;

    body.append(name, meta);

    // The average and the count come with the page data, so a card shows them
    // before any tap and asks for no second request.
    const ratingCount = Number(pack.ratingCount) || 0;
    if (ratingCount) {
      const rating = document.createElement('small');
      rating.className = 'mt-0.5 block truncate text-xs text-amber-300';
      rating.textContent = `★ ${Number(pack.ratingAverage || 0).toFixed(1)} · ${ratingCount} rating${ratingCount === 1 ? '' : 's'}`;
      body.append(rating);
    }

    link.append(body);
    return link;
  }

  // One column on a phone, two where the content is wide (the iPad app, a wide
  // window), so a cover never stretches across the whole screen.
  function makePackList(packs) {
    const list = document.createElement('div');
    list.className = 'pack-list';
    packs.forEach((pack) => list.append(makePackTile(pack)));
    return list;
  }

  // The four tab shortcuts sit in one small grid, so the pack list stays the
  // first thing on the screen.
  function makeShortcuts(cards) {
    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-2 gap-2';

    cards.forEach((card) => {
      const link = document.createElement('a');
      link.className = 'flex h-14 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-sm text-gray-200';
      link.href = card.href;

      const icon = document.createElement('span');
      icon.className = 'text-base leading-none text-pink-300';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = card.icon || '›';

      const label = document.createElement('span');
      label.className = 'min-w-0 truncate font-medium';
      label.textContent = card.heading;

      link.append(icon, label);
      grid.append(link);
    });
    return grid;
  }

  async function loadShopCards() {
    const response = await fetch('/api/shop/catalog', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load the shop.');
    const data = await response.json();
    const items = Array.isArray(data.items) ? data.items : [];
    const cards = items.map((item) => ({
      heading: item.name || 'Shop item',
      text: item.type || 'Shop item',
      meta: item.price === null || item.price === undefined
        ? 'Open the shop'
        : `${Number(item.price).toLocaleString()} coins`,
      icon: item.icon || '✦',
      href: '/shop',
    }));
    cards.push({ heading: 'Your keys', text: 'Redeem a rank key you own.', href: '/redeem', icon: '⌘' });
    return cards;
  }

  async function loadLockerCards(me) {

    if (!me.authenticated) {
      return [
        { heading: 'Sign in', text: 'Your locker shows the items you own after you sign in.', href: '/login', icon: '⇥' },
        { heading: 'Open the shop', text: 'Browse ranks and cosmetics.', href: '/shop', icon: '♛' },
      ];
    }

    const response = await fetch('/api/shop/purchases', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load your locker.');
    const data = await response.json();
    const items = Array.isArray(data.items) ? data.items : [];

    const cards = items.map((item) => {
      const cosmetic = item.cosmetic || null;
      return {
        heading: item.name || (cosmetic ? cosmetic.label : 'Shop item'),
        text: cosmetic ? slotLabels[cosmetic.group] || 'Cosmetic' : 'Not equippable',
        meta: 'Equip on your profile',
        icon: (cosmetic && cosmetic.icon) || '✦',
        href: '/profile',
      };
    });

    if (!cards.length) {
      cards.push({ heading: 'Your locker is empty', text: 'Items you buy in the shop appear here.', href: '/shop', icon: '♛' });
    }
    cards.push({ heading: 'Your keys', text: 'Redeem a rank key you own.', href: '/redeem', icon: '⌘' });
    return cards;
  }

  // A favorite is a saved pack, so the list comes from the same endpoint the
  // pack page writes to. The profile tab shows it above the locker.
  async function loadFavoriteNodes(me) {
    if (!me.authenticated) {
      return [note('Sign in to keep a list of your favorite packs.')];
    }

    const response = await fetch('/api/account/library', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load your favorites.');
    const data = await response.json();
    const packs = (Array.isArray(data.packs) ? data.packs : []).filter((pack) => pack && pack.id);

    if (!packs.length) {
      return [note('No favorites yet. Tap Favorite on a pack to add it here.')];
    }

    const list = document.createElement('div');
    list.className = 'pack-list';
    packs.forEach((pack) => list.append(makeFavoriteTile(pack)));
    return [list];
  }

  // A tile in the favorites list carries its own remove button, so a pack can
  // leave the list without a visit to the pack page.
  function makeFavoriteTile(pack) {
    const wrap = document.createElement('div');
    wrap.className = 'relative';
    wrap.append(makePackTile(pack));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'absolute right-2 top-2 z-10 h-9 rounded-full border border-white/20 bg-black bg-opacity-60 px-3 text-xs font-medium text-white';
    remove.textContent = '♥ Remove';
    remove.setAttribute('aria-label', `Remove ${pack.name || 'this pack'} from favorites`);
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      remove.textContent = 'Removing…';
      try {
        const response = await fetch(`/api/packs/${pack.id}/library`, { method: 'POST' });
        if (!response.ok) throw new Error('Unable to remove that favorite.');
        // The tab reloads the list, so the count and the empty line stay right.
        render('profile');
      } catch (error) {
        remove.disabled = false;
        remove.textContent = 'Try again';
      }
    });

    wrap.append(remove);
    return wrap;
  }

  async function loadProfileNodes() {
    const meResponse = await fetch('/api/account/me', { cache: 'no-store' });
    const me = meResponse.ok ? await meResponse.json() : {};

    const nodes = [makeSection('Favorites')];
    nodes.push(...(await loadFavoriteNodes(me)));
    nodes.push(makeSection('Locker'));
    nodes.push(...(await loadLockerCards(me)).map(makeCard));
    return nodes;
  }

  let renderToken = 0;

  function paint(view, viewName, nodes) {
    const wrap = document.createElement('div');
    wrap.className = `view stagger ${viewName === 'home' ? 'welcome' : ''}`;

    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = view.eyebrow;

    const heading = document.createElement('h1');
    heading.textContent = view.title;

    const description = document.createElement('p');
    description.textContent = view.description;

    const grid = document.createElement('div');
    grid.className = 'cards';
    grid.append(...nodes);

    wrap.append(eyebrow, heading, description, grid);
    content.replaceChildren(wrap);
  }

  function render(viewName) {
    const view = views[viewName];
    if (!view) return;

    const token = ++renderToken;

    document.querySelectorAll('.nav-item').forEach((item) => {
      const active = item.dataset.view === viewName;
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', String(active));
      // Only the active tab stays in the Tab key order, as a tab list expects.
      item.tabIndex = active ? 0 : -1;
      if (active) content.setAttribute('aria-labelledby', item.id);
    });

    if (viewName === 'home') {
      const packs = readRecentPacks();
      const nodes = [];

      if (packs.length) {
        nodes.push(makeSection('Recent packs', '/packs'));
        nodes.push(makePackList(packs));
      } else {
        nodes.push(note('No packs yet. Open Discover to see what is new.'));
      }

      nodes.push(makeSection('Shortcuts'));
      nodes.push(makeShortcuts(view.cards));
      paint(view, viewName, nodes);
      restoreScroll(viewName);
      return;
    }

    if (!view.load) {
      paint(view, viewName, view.cards.map(makeCard));
      restoreScroll(viewName);
      return;
    }

    paint(view, viewName, [note('Loading…')]);

    // The shop and the profile tab each build their own list of sections.
    const loadNodes = view.load === 'shop'
      ? () => loadShopCards().then((cards) => cards.map(makeCard))
      : loadProfileNodes;

    loadNodes()
      .then((nodes) => {
        if (token !== renderToken) return;
        paint(view, viewName, nodes);
        restoreScroll(viewName);
      })
      .catch(() => {
        if (token !== renderToken) return;
        paint(view, viewName, [
          makeCard({
            heading: 'Could not load the list',
            text: 'Open the page to see the latest data.',
            href: view.load === 'shop' ? '/shop' : '/profile',
          }),
        ]);
        restoreScroll(viewName);
      });
  }

  function restoreScroll(viewName) {
    var saved = 0;
    try { saved = Number(localStorage.getItem('sakura-scroll-' + viewName)) || 0; } catch (e) {}
    requestAnimationFrame(function () { content.scrollTop = saved; });
  }

  // Each tab has its own URL, so Back returns to the tab you were on instead
  // of leaving the page. A tab change adds a history entry; Back and Forward
  // only re-render.
  function viewFromPath() {
    const name = location.pathname.split('/').filter(Boolean)[1];
    return tabViews.indexOf(name) !== -1 ? name : 'home';
  }

  function tabUrl(viewName) {
    const path = viewName === 'home' ? '/mobile-ui' : `/mobile-ui/${viewName}`;
    // In the app the flag must stay in the URL, so a reload after Back keeps the
    // app layout instead of showing the site bar.
    return document.documentElement.dataset.shell === 'app' ? `${path}?app=1` : path;
  }

  function go(viewName, replace) {
    if (!views[viewName]) return;
    const url = tabUrl(viewName);
    if (location.pathname !== url) {
      if (replace) history.replaceState({ view: viewName }, '', url);
      else history.pushState({ view: viewName }, '', url);
    }
    try { localStorage.setItem('sakura-tab', viewName); } catch (e) {}
    try { localStorage.setItem('sakura-last-url', url); } catch (e) {}
    render(viewName);
  }

  function updateDeviceMode() {
    const isLandscape = window.matchMedia('(orientation: landscape)').matches;
    const isWide = window.innerWidth / window.innerHeight > 1.35;
    shell.dataset.deviceMode = isLandscape && isWide ? 'duo' : 'phone';
    shell.dataset.orientation = isLandscape ? 'landscape' : 'portrait';
  }

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => go(item.dataset.view));
  });

  // A tab list moves between tabs with the arrow keys, Home and End. The tab
  // under the keys opens at once, and the other tabs are skipped by Tab.
  document.querySelector('.mobile-nav').addEventListener('keydown', (event) => {
    const tabs = [...document.querySelectorAll('.nav-item')];
    const current = tabs.indexOf(document.activeElement);
    if (current === -1) return;

    let next = null;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;

    event.preventDefault();
    tabs[next].focus();
    go(tabs[next].dataset.view);
  });

  profileBtn.addEventListener('click', () => go('profile'));

  content.addEventListener('scroll', function () {
    try { localStorage.setItem('sakura-scroll-' + viewFromPath(), String(content.scrollTop)); } catch (e) {}
  }, { passive: true });

  window.addEventListener('popstate', () => render(viewFromPath()));
  window.addEventListener('resize', updateDeviceMode, { passive: true });
  window.addEventListener('orientationchange', updateDeviceMode, { passive: true });

  updateDeviceMode();
  // Reopen the tab and the scroll position from the last visit, so a restart
  // does not put you back on Home. A shared link still opens on its tab.
  var startView = viewFromPath();
  try {
    var savedTab = localStorage.getItem('sakura-tab');
    if (savedTab && views[savedTab]) startView = savedTab;
  } catch (e) {}
  go(startView, true);
  restoreScroll(startView);
})();
