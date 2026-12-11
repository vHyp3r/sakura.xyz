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
      description: 'Your Sakura space is ready. Open a page or pick up where you left off.',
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
      description: 'Your locker shows every item you own.',
      load: 'locker',
    },
  };

  const tabViews = ['home', 'discover', 'create', 'shop', 'profile'];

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

  async function loadLockerCards() {
    const meResponse = await fetch('/api/account/me', { cache: 'no-store' });
    const me = meResponse.ok ? await meResponse.json() : {};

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

    if (!view.load) {
      paint(view, viewName, view.cards.map(makeCard));
      restoreScroll(viewName);
      return;
    }

    paint(view, viewName, [note('Loading…')]);

    const loader = view.load === 'shop' ? loadShopCards : loadLockerCards;
    loader()
      .then((cards) => {
        if (token !== renderToken) return;
        paint(view, viewName, cards.map(makeCard));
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
