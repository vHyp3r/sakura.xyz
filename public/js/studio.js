// Client behavior for the Studio pages and the Studio parts of a pack page.
// Every write goes through the CSRF wrapper in csrf-fetch.js, which is loaded
// before this file on pages that include it.
(function () {
  var BUNDLE_KEY = 'sakura_bundle_v1';
  var MAX_BUNDLE = 12;
  var BUNDLE_CAP = 100;

  // The bundle limit follows the account plan. Signed-out visitors keep the
  // member limit; a plan with no bundle limit uses the server's hard cap.
  fetch('/api/account/me', { cache: 'no-store' }).then(function (response) {
    return response.ok ? response.json() : null;
  }).then(function (data) {
    if (!data || !data.authenticated || !data.account || !data.account.limits) return;
    var limit = data.account.limits.bundlePacks;
    if (limit === null || limit === undefined) MAX_BUNDLE = BUNDLE_CAP;
    else if (Number(limit) > 0) MAX_BUNDLE = Math.min(BUNDLE_CAP, Number(limit));
    if (document.getElementById('bundleList')) renderBundle();
  }).catch(function () { /* the member limit stays */ });

  function statusFor(element) {
    var scope = element && element.closest ? element.closest('section, .studio-card') : null;
    return (scope && scope.querySelector('[data-studio-status]')) || document.querySelector('[data-studio-status]');
  }

  function showStatus(element, message, tone) {
    var node = statusFor(element);
    if (!node) return;
    node.textContent = message || '';
    if (tone) node.setAttribute('data-tone', tone);
    else node.removeAttribute('data-tone');
  }

  async function api(url, options) {
    options = options || {};
    var response = await fetch(url, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    var data = await response.json().catch(function () { return {}; });
    if (response.status === 401 && !/^\/api\//.test(url)) {
      window.location.href = '/login?returnTo=' + encodeURIComponent(window.location.pathname + window.location.search);
      throw new Error('Sign in to continue.');
    }
    if (!response.ok) throw new Error(data.error || 'That action could not be completed.');
    return data;
  }

  // ---- Download list (local to this browser) ----

  function readBundle() {
    try {
      var raw = window.localStorage.getItem(BUNDLE_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (item) { return item && item.id; }) : [];
    } catch (error) { return []; }
  }

  function writeBundle(list) {
    try { window.localStorage.setItem(BUNDLE_KEY, JSON.stringify(list.slice(0, MAX_BUNDLE))); return true; }
    catch (error) { return false; }
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (!n) return 'Size shown at download';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  async function refreshBundleItem(item) {
    try {
      var response = await fetch('/api/packs/' + encodeURIComponent(item.id), { cache: 'no-store' });
      if (!response.ok) return;
      var data = await response.json();
      var pack = data.pack;
      if (!pack) return;
      var list = readBundle();
      var found = list.find(function (row) { return row.id === item.id; });
      if (!found) return;
      found.name = pack.name || found.name;
      found.image = pack.thumbnailUrl || found.image;
      found.resolution = pack.resolution || found.resolution || '';
      found.size = Number(pack.fileSize) || found.size || 0;
      writeBundle(list);
      if (document.getElementById('bundleList')) renderBundle();
    } catch (error) { /* the list still works with what it has */ }
  }

  function addBundleItems(items) {
    var list = readBundle();
    var added = 0, full = false;
    items.forEach(function (item) {
      if (!item || !item.id) return;
      if (list.some(function (row) { return row.id === item.id; })) return;
      if (list.length >= MAX_BUNDLE) { full = true; return; }
      list.push({ id: item.id, name: item.name || 'Texture pack', image: item.image || '/images/default-thumbnail.svg', resolution: item.resolution || '', size: Number(item.size) || 0 });
      added += 1;
    });
    if (!writeBundle(list)) return { added: 0, full: true };
    if (added) items.forEach(function (item) { if (item && item.id) refreshBundleItem(item); });
    return { added: added, full: full };
  }

  function bundleCount() { return readBundle().length; }

  function renderBundle() {
    var listNode = document.getElementById('bundleList');
    if (!listNode) return;
    var list = readBundle();
    var empty = document.getElementById('bundleEmpty');
    var count = document.getElementById('bundleCount');
    var size = document.getElementById('bundleSize');
    var download = document.getElementById('bundleDownload');
    if (count) count.textContent = String(list.length);
    if (empty) empty.hidden = list.length > 0;
    if (size) size.textContent = list.length ? formatBytes(list.reduce(function (sum, item) { return sum + (Number(item.size) || 0); }, 0)) : '0 MB';
    if (download) download.disabled = !list.length;
    listNode.replaceChildren();
    list.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'bundle-row';
      var img = document.createElement('img');
      img.src = item.image || '/images/default-thumbnail.svg';
      img.alt = ''; img.loading = 'lazy';
      var nameWrap = document.createElement('div');
      nameWrap.className = 'b-name';
      var strong = document.createElement('strong');
      var link = document.createElement('a');
      link.href = '/packs/' + item.id; link.textContent = item.name || 'Texture pack';
      link.style.color = 'inherit'; link.style.textDecoration = 'none';
      strong.appendChild(link);
      var meta = document.createElement('span');
      meta.textContent = [item.resolution, formatBytes(item.size)].filter(Boolean).join(' · ');
      nameWrap.appendChild(strong); nameWrap.appendChild(meta);
      var remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'st-btn small danger'; remove.textContent = 'Remove';
      remove.addEventListener('click', function () {
        writeBundle(readBundle().filter(function (rowItem) { return rowItem.id !== item.id; }));
        renderBundle();
      });
      row.appendChild(img); row.appendChild(nameWrap); row.appendChild(remove);
      listNode.appendChild(row);
    });
  }

  // Packs passed in the URL (?ids=) are added on arrival, then the URL is
  // cleaned so a refresh does not add them again.
  var initialPacks = Array.isArray(window.bundleInitialPacks) ? window.bundleInitialPacks : [];
  if (initialPacks.length) {
    addBundleItems(initialPacks.map(function (pack) { return { id: pack.id, name: pack.name, image: pack.image, resolution: pack.resolution, size: pack.size }; }));
    if (window.history && window.history.replaceState) window.history.replaceState({}, '', '/studio/download-list');
  }

  document.querySelectorAll('[data-add-bundle], #pvBundle').forEach(function (button) {
    button.addEventListener('click', function () {
      var result = addBundleItems([{
        id: button.getAttribute('data-pack-id') || button.getAttribute('data-add-bundle'),
        name: button.getAttribute('data-pack-name'), image: button.getAttribute('data-pack-image'), resolution: button.getAttribute('data-pack-resolution')
      }]);
      if (result.full && !result.added) showStatus(button, 'Your bundle is full (' + MAX_BUNDLE + ' packs).', 'error');
      else if (!result.added) showStatus(button, 'That pack is already in your bundle.', 'ok');
      else {
        showStatus(button, 'Added to your bundle. ' + bundleCount() + ' of ' + MAX_BUNDLE + ' selected.', 'ok');
        button.classList.add('on');
      }
    });
  });

  document.querySelectorAll('[data-add-bundle-many]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var ids = String(button.getAttribute('data-add-bundle-many') || '').split(',').filter(Boolean);
      var items = [];
      for (var i = 0; i < ids.length; i += 1) {
        try {
          var response = await fetch('/api/packs/' + encodeURIComponent(ids[i]), { cache: 'no-store' });
          if (!response.ok) continue;
          var data = await response.json();
          if (data.pack) items.push({ id: data.pack.id, name: data.pack.name, image: data.pack.thumbnailUrl, resolution: data.pack.resolution, size: data.pack.fileSize });
        } catch (error) { /* skip an unavailable pack */ }
      }
      var result = addBundleItems(items);
      showStatus(button, result.added ? 'Added ' + result.added + ' pack' + (result.added === 1 ? '' : 's') + ' to your bundle.' : (result.full ? 'Your bundle is full (' + MAX_BUNDLE + ' packs).' : 'Those packs are already in your bundle.'), result.added ? 'ok' : 'error');
    });
  });

  var bundleDownload = document.getElementById('bundleDownload');
  if (bundleDownload) {
    bundleDownload.addEventListener('click', async function () {
      var list = readBundle();
      if (!list.length) return;
      bundleDownload.disabled = true;
      showStatus(bundleDownload, 'Building your zip file…');
      try {
        var response = await fetch('/studio/api/bundle', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: list.map(function (item) { return item.id; }) })
        });
        if (!response.ok) {
          var data = await response.json().catch(function () { return {}; });
          throw new Error(data.error || 'The bundle could not be built.');
        }
        var blob = await response.blob();
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url; link.download = 'sakura-pack-bundle.zip';
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        showStatus(bundleDownload, 'Bundle downloaded: ' + list.length + ' pack' + (list.length === 1 ? '' : 's') + ' in one zip.', 'ok');
      } catch (error) {
        showStatus(bundleDownload, error.message, 'error');
      } finally {
        bundleDownload.disabled = false;
      }
    });
  }

  document.getElementById('bundleClear')?.addEventListener('click', function () {
    writeBundle([]);
    renderBundle();
  });

  var quickAdd = document.getElementById('bundleQuickAdd');
  if (quickAdd) {
    quickAdd.addEventListener('submit', async function (event) {
      event.preventDefault();
      var id = String(quickAdd.elements.packId.value || '').trim();
      if (!/^[a-f0-9]{24}$/i.test(id)) { showStatus(quickAdd, 'Pack ids are 24 letters and numbers.', 'error'); return; }
      try {
        var response = await fetch('/api/packs/' + encodeURIComponent(id), { cache: 'no-store' });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok || !data.pack) throw new Error('No approved pack has that id.');
        var result = addBundleItems([{ id: data.pack.id, name: data.pack.name, image: data.pack.thumbnailUrl, resolution: data.pack.resolution, size: data.pack.fileSize }]);
        quickAdd.elements.packId.value = '';
        renderBundle();
        showStatus(quickAdd, result.added ? 'Pack added to your bundle.' : (result.full ? 'Your bundle is full (12 packs).' : 'That pack is already in your bundle.'), result.added ? 'ok' : 'error');
      } catch (error) { showStatus(quickAdd, error.message, 'error'); }
    });
  }
  if (document.getElementById('bundleList')) {
    renderBundle();
    // Fill in sizes for items stored without one, and drop packs that are gone.
    readBundle().forEach(function (item) { if (!item.size) refreshBundleItem(item); });
  }

  // ---- Copy links ----

  document.querySelectorAll('[data-copy-link]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var url = window.location.origin + button.getAttribute('data-copy-link');
      try {
        if (navigator.clipboard) await navigator.clipboard.writeText(url);
        else throw new Error('no clipboard');
        showStatus(button, 'Link copied.', 'ok');
      } catch (error) { showStatus(button, url, 'ok'); }
    });
  });

  // ---- Collections ----

  document.querySelectorAll('[data-studio-form="collection-create"]').forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var data = new FormData(form);
      try {
        await api('/studio/api/collections', { method: 'POST', body: { name: data.get('name'), description: data.get('description'), isPublic: data.get('isPublic') === 'on' } });
        showStatus(form, 'Collection created. Opening it now…', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 400);
      } catch (error) { showStatus(form, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-studio-delete-collection]').forEach(function (button) {
    button.addEventListener('click', async function () {
      if (!window.confirm('Delete this collection? The packs stay on Sakura.')) return;
      try {
        await api('/studio/api/collections/' + button.getAttribute('data-studio-delete-collection'), { method: 'DELETE' });
        var card = button.closest('[data-collection-card]');
        if (card) card.remove(); else window.location.reload();
        showStatus(button, 'Collection deleted.', 'ok');
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-studio-publish-collection]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var isPublic = button.getAttribute('data-public') === 'true';
      try {
        await api('/studio/api/collections/' + button.getAttribute('data-studio-publish-collection'), { method: 'PATCH', body: { isPublic: !isPublic } });
        showStatus(button, !isPublic ? 'Collection is now public. The link works for anyone.' : 'Collection is private again.', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 450);
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-studio-remove-pack]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var collectionId = button.getAttribute('data-collection-id');
      var packId = button.getAttribute('data-studio-remove-pack');
      try {
        await api('/studio/api/collections/' + collectionId + '/packs/' + packId, { method: 'DELETE' });
        window.location.reload();
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  // Add to collection: the pack page fills the select from the account's lists.
  var collectionSelect = document.getElementById('collectionSelect');
  if (collectionSelect) {
    fetch('/studio/api/collections', { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        if (!data) return;
        collectionSelect.replaceChildren();
        if (!data.collections.length) {
          var none = document.createElement('option');
          none.value = ''; none.textContent = 'No collections yet';
          collectionSelect.appendChild(none);
          collectionSelect.disabled = true;
          return;
        }
        data.collections.forEach(function (collection) {
          var option = document.createElement('option');
          option.value = collection.id;
          option.textContent = collection.name + ' (' + collection.packCount + ')';
          collectionSelect.appendChild(option);
        });
      })
      .catch(function () {});
  }
  document.querySelectorAll('[data-add-to-collection]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var select = document.getElementById('collectionSelect');
      if (!select || !select.value) { showStatus(button, 'Create a collection first on the Collections page.', 'error'); return; }
      try {
        var result = await api('/studio/api/collections/' + select.value + '/packs', { method: 'POST', body: { packId: button.getAttribute('data-add-to-collection') } });
        showStatus(button, 'Added to the collection. It now holds ' + result.packCount + ' pack' + (result.packCount === 1 ? '' : 's') + '.', 'ok');
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  // ---- Follow creators ----

  document.querySelectorAll('[data-follow-toggle]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var creator = button.getAttribute('data-creator');
      var following = button.getAttribute('data-following') === 'true';
      button.disabled = true;
      try {
        var result = await api('/studio/api/follow', { method: 'POST', body: { creator: creator, follow: !following } });
        button.setAttribute('data-following', String(result.following));
        button.textContent = result.following ? 'Following' : 'Follow';
        button.classList.toggle('on', result.following);
        button.classList.toggle('primary', !result.following);
        showStatus(button, result.following ? 'You now follow ' + result.creatorName + '. Their new packs appear in your feed.' : 'You stopped following ' + result.creatorName + '.', 'ok');
        var count = document.querySelector('[data-follower-count]');
        if (count) count.textContent = String(result.followers);
        if (button.hasAttribute('data-follow-reload')) window.setTimeout(function () { window.location.reload(); }, 500);
      } catch (error) {
        showStatus(button, error.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  // ---- Saved searches ----

  document.querySelectorAll('[data-studio-form="search-save"]').forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var query = String(new FormData(form).get('query') || '').trim();
      try {
        var result = await api('/studio/api/searches', { method: 'POST', body: { query: query } });
        showStatus(form, result.created ? 'Search saved. Alerts show on this page.' : 'That search was already saved.', 'ok');
        window.setTimeout(function () { window.location.href = '/studio/alerts'; }, 450);
      } catch (error) { showStatus(form, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-search-delete]').forEach(function (button) {
    button.addEventListener('click', async function () {
      try {
        await api('/studio/api/searches/' + button.getAttribute('data-search-delete'), { method: 'DELETE' });
        button.closest('[data-search-card]')?.remove();
        showStatus(button, 'Saved search removed.', 'ok');
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-search-seen]').forEach(function (button) {
    button.addEventListener('click', async function () {
      try {
        await api('/studio/api/searches/' + button.getAttribute('data-search-seen') + '/seen', { method: 'POST' });
        window.location.reload();
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  // Search results page: save this search.
  var saveSearchButton = document.getElementById('saveSearchButton');
  if (saveSearchButton) {
    saveSearchButton.addEventListener('click', async function () {
      var query = saveSearchButton.getAttribute('data-query') || '';
      saveSearchButton.disabled = true;
      try {
        var result = await api('/studio/api/searches', { method: 'POST', body: { query: query } });
        saveSearchButton.textContent = result.created ? '✓ Search saved' : '✓ Already saved';
        saveSearchButton.setAttribute('data-saved', 'true');
        showStatus(saveSearchButton, 'Open Alerts to see new matching packs.', 'ok');
      } catch (error) {
        saveSearchButton.textContent = 'Save this search';
        showStatus(saveSearchButton, error.message, 'error');
      } finally { saveSearchButton.disabled = false; }
    });
  }

  // ---- Pack updates, reports and check on the pack page ----

  document.querySelectorAll('[data-studio-form="pack-update"]').forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var data = new FormData(form);
      try {
        await api('/studio/api/packs/' + form.getAttribute('data-pack-id') + '/updates', { method: 'POST', body: { version: data.get('version'), notes: data.get('notes') } });
        showStatus(form, 'Update posted. Reloading the changelog…', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 450);
      } catch (error) { showStatus(form, error.message, 'error'); }
    });
  });

  document.querySelectorAll('.report-chips').forEach(function (group) {
    group.querySelectorAll('.report-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        group.querySelectorAll('.report-chip').forEach(function (other) { other.classList.toggle('active', other === chip); });
        var form = group.closest('form');
        var input = form && form.querySelector('input[name="category"]');
        if (input) input.value = chip.getAttribute('data-category') || 'other';
      });
    });
  });

  document.querySelectorAll('[data-studio-form="pack-report"]').forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var data = new FormData(form);
      try {
        await api('/studio/api/packs/' + form.getAttribute('data-pack-id') + '/reports', { method: 'POST', body: { category: data.get('category'), body: data.get('body') } });
        showStatus(form, 'Report sent to the pack owner and moderators. Thank you.', 'ok');
        form.elements.body.value = '';
      } catch (error) { showStatus(form, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-report-resolve]').forEach(function (button) {
    button.addEventListener('click', async function () {
      try {
        await api('/studio/api/reports/' + button.getAttribute('data-report-resolve') + '/resolve', { method: 'POST' });
        button.closest('[data-report-item]')?.remove();
        showStatus(button, 'Report closed.', 'ok');
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  var checkCard = document.getElementById('packCheckCard');
  if (checkCard) {
    var packId = checkCard.getAttribute('data-pack-id');
    fetch('/studio/api/packs/' + encodeURIComponent(packId) + '/check', { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        var list = checkCard.querySelector('[data-check-list]');
        var pill = checkCard.querySelector('[data-check-pill]');
        var extra = checkCard.querySelector('[data-check-extra]');
        if (!list || !data) { if (extra) extra.textContent = 'The check could not read this pack file.'; return; }
        list.replaceChildren();
        (data.checks || []).forEach(function (item) {
          var li = document.createElement('li');
          if (!item.ok) li.className = 'bad';
          var label = document.createElement('span');
          label.textContent = (item.ok ? '✓ ' : '! ') + item.label;
          var detail = document.createElement('span');
          detail.textContent = item.detail || '';
          li.appendChild(label); li.appendChild(detail);
          list.appendChild(li);
        });
        var failed = (data.checks || []).filter(function (item) { return !item.ok; }).length;
        if (pill) {
          pill.textContent = failed ? failed + ' to review' : '✓ Compatible';
          pill.className = 'st-chip ' + (failed ? 'amber' : 'green');
        }
        if (extra) {
          var bits = [];
          if (data.manifest && data.manifest.version) bits.push('Pack ' + data.manifest.version);
          if (data.textureCount) bits.push(data.textureCount + ' textures');
          if (data.resolutions && data.resolutions[0]) bits.push(data.resolutions[0]);
          extra.textContent = bits.join(' · ') || 'No manifest details found.';
        }
      })
      .catch(function () { var extra = checkCard.querySelector('[data-check-extra]'); if (extra) extra.textContent = 'The check could not load.'; });
  }

  // Installed version hint: set when the visitor downloads this pack.
  var installedNote = document.querySelector('[data-installed-note]');
  var detailPage = document.querySelector('[data-pack-detail]');
  if (installedNote && detailPage) {
    var detailId = detailPage.getAttribute('data-pack-id');
    var latestVersion = installedNote.getAttribute('data-latest-version') || '';
    var downloadLink = document.querySelector('.detail-download');
    try {
      var installed = window.localStorage.getItem('sakura_installed_' + detailId);
      if (installed && latestVersion) {
        if (installed === latestVersion) installedNote.textContent = 'You have the latest version (' + installed + ').';
        else installedNote.textContent = 'You have version ' + installed + '. The latest is ' + latestVersion + '. Download again to update.';
      }
      if (downloadLink) downloadLink.addEventListener('click', function () {
        if (latestVersion) { try { window.localStorage.setItem('sakura_installed_' + detailId, latestVersion); } catch (error) { /* private mode */ } }
      });
    } catch (error) { /* storage may be blocked */ }
  }

  // ---- Request board ----

  document.querySelectorAll('[data-studio-form="request-create"]').forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var data = new FormData(form);
      try {
        await api('/studio/api/requests', { method: 'POST', body: { title: data.get('title'), description: data.get('description'), resolution: data.get('resolution'), tags: data.get('tags') } });
        showStatus(form, 'Request posted.', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 400);
      } catch (error) { showStatus(form, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-request-vote]').forEach(function (button) {
    button.addEventListener('click', async function () {
      if (button.disabled) return;
      try {
        var result = await api('/studio/api/requests/' + button.getAttribute('data-request-vote') + '/vote', { method: 'POST' });
        var count = button.querySelector('[data-vote-count]');
        if (count) count.textContent = String(result.votes);
        button.classList.toggle('on', result.voted);
        button.setAttribute('aria-pressed', String(result.voted));
      } catch (error) { showStatus(button, error.message, 'error'); }
    });
  });

  document.querySelectorAll('[data-request-claim]').forEach(function (button) {
    button.addEventListener('click', async function () {
      button.disabled = true;
      try {
        await api('/studio/api/requests/' + button.getAttribute('data-request-claim') + '/claim', { method: 'POST' });
        showStatus(button, 'Request claimed. Mark it fulfilled when your pack is ready.', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 450);
      } catch (error) { showStatus(button, error.message, 'error'); button.disabled = false; }
    });
  });

  document.querySelectorAll('[data-request-fulfill]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var card = button.closest('[data-request-card]');
      var select = card && card.querySelector('[data-request-pack]');
      button.disabled = true;
      try {
        await api('/studio/api/requests/' + button.getAttribute('data-request-fulfill') + '/fulfill', { method: 'POST', body: { packId: select ? select.value : '' } });
        showStatus(button, 'Request marked fulfilled.', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 450);
      } catch (error) { showStatus(button, error.message, 'error'); button.disabled = false; }
    });
  });

  // ---- Compare suggestions ----

  var suggestions = document.getElementById('compareSuggestions');
  if (suggestions) {
    var ids = String(suggestions.getAttribute('data-compare-ids') || '').split(',').filter(Boolean);
    fetch('/api/packs?limit=48', { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        suggestions.replaceChildren();
        var packs = (data && data.packs) || [];
        if (!packs.length) {
          var none = document.createElement('span');
          none.className = 'st-muted'; none.textContent = 'No approved packs are listed yet.';
          suggestions.appendChild(none);
          return;
        }
        packs.slice(0, 16).forEach(function (pack) {
          var inList = ids.indexOf(String(pack.id)) !== -1;
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'st-chip' + (inList ? ' green' : '');
          button.textContent = (inList ? '✓ ' : '+ ') + pack.name;
          button.disabled = inList || ids.length >= 4;
          button.addEventListener('click', function () {
            if (ids.length >= 4) return;
            ids.push(String(pack.id));
            // Keep the current pair and 3D switches while adding a pack.
            var url = new URL(window.location.href);
            url.searchParams.set('ids', ids.join(','));
            window.location.href = url.pathname + url.search + url.hash;
          });
          suggestions.appendChild(button);
        });
        if (ids.length >= 4) {
          var note = document.createElement('span');
          note.className = 'st-muted'; note.textContent = 'Four packs is the limit. Remove one to add another.';
          suggestions.appendChild(note);
        }
      })
      .catch(function () { suggestions.replaceChildren(); });
  }
})();
