// Studio pack tools: texture viewer, recolor, shrinker, mixer and PvP tweaks.
// Every write uses the CSRF wrapper loaded before this file, which adds the
// X-CSRF-Token header to same-origin POST calls.
(function () {
  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (!n) return '0 B';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  function setStatus(node, message, tone) {
    if (!node) return;
    node.textContent = message || '';
    if (tone) node.setAttribute('data-tone', tone);
    else node.removeAttribute('data-tone');
  }

  function filenameFrom(response, fallback) {
    var header = response.headers.get('Content-Disposition') || '';
    var match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(header);
    return match ? decodeURIComponent(match[1].replace(/"/g, '')) : fallback;
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename || 'sakura-pack.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  // POST JSON, expect a zip back. Returns the response so callers can read
  // the stats headers the server adds.
  async function postZip(url, body, fallbackName) {
    var response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    if (!response.ok) {
      var data = await response.json().catch(function () { return {}; });
      throw new Error(data.error || 'The tool could not build your pack.');
    }
    var blob = await response.blob();
    var name = filenameFrom(response, fallbackName);
    saveBlob(blob, name);
    return { response: response, blob: blob, filename: name };
  }

  function readStat(response, header) {
    try { return JSON.parse(response.headers.get(header) || 'null'); }
    catch (error) { return null; }
  }

  // ---- Texture viewer ----

  var viewerPanel = document.getElementById('viewerPanel');
  if (viewerPanel) {
    var packId = viewerPanel.getAttribute('data-viewer-pack');
    var grid = document.getElementById('viewerGrid');
    var groupBox = document.getElementById('viewerGroups');
    var searchInput = document.getElementById('viewerSearch');
    var summary = document.getElementById('viewerSummary');
    var moreNote = document.getElementById('viewerMore');
    var errorBox = document.getElementById('viewerError');
    var detail = document.getElementById('viewerDetail');
    var state = { textures: [], groups: {}, group: 'all', search: '' };
    var LIMIT = 240;

    var GROUP_LABELS = {
      all: 'All', items: 'Items', armor: 'Armour', blocks: 'Blocks',
      entity: 'Entities', gui: 'GUI', particles: 'Particles', other: 'Other'
    };

    function textureUrl(name) {
      return '/studio/api/packs/' + encodeURIComponent(packId) + '/texture?name=' + encodeURIComponent(name);
    }

    function openDetail(texture) {
      if (!detail || !texture) return;
      var big = document.getElementById('viewerBig');
      var nameNode = document.getElementById('viewerName');
      var metaNode = document.getElementById('viewerMeta');
      var pathNode = document.getElementById('viewerPath');
      var download = document.getElementById('viewerDownload');
      var url = textureUrl(texture.name);
      if (big) big.src = url;
      if (nameNode) nameNode.textContent = texture.base;
      if (metaNode) metaNode.textContent = texture.width + ' × ' + texture.height + ' pixels · ' + formatBytes(texture.bytes) + ' · ' + (GROUP_LABELS[texture.group] || texture.group);
      if (pathNode) pathNode.textContent = texture.name;
      if (download) {
        download.href = url;
        download.setAttribute('download', texture.base);
      }
      detail.hidden = false;
      detail.setAttribute('data-texture-name', texture.name);
      if (detail.scrollIntoView) detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function renderGrid() {
      if (!grid) return;
      var query = state.search.trim().toLowerCase();
      var matched = state.textures.filter(function (item) {
        if (state.group !== 'all' && item.group !== state.group) return false;
        if (query && item.name.toLowerCase().indexOf(query) === -1) return false;
        return true;
      });
      grid.replaceChildren();
      if (!matched.length) {
        var none = document.createElement('p');
        none.className = 'st-muted';
        none.style.gridColumn = '1 / -1';
        none.textContent = state.textures.length ? 'No textures match that filter.' : 'No PNG textures were found in this pack archive.';
        grid.appendChild(none);
      } else {
        matched.slice(0, LIMIT).forEach(function (texture) {
          var card = document.createElement('button');
          card.type = 'button';
          card.className = 'viewer-card';
          var thumb = document.createElement('span');
          thumb.className = 'thumb';
          var img = document.createElement('img');
          img.loading = 'lazy';
          img.alt = texture.base;
          img.src = textureUrl(texture.name);
          thumb.appendChild(img);
          var strong = document.createElement('strong');
          strong.textContent = texture.base;
          var small = document.createElement('small');
          small.textContent = texture.width + '×' + texture.height + ' · ' + (GROUP_LABELS[texture.group] || texture.group);
          card.appendChild(thumb);
          card.appendChild(strong);
          card.appendChild(small);
          card.addEventListener('click', function () { openDetail(texture); });
          grid.appendChild(card);
        });
      }
      if (moreNote) {
        moreNote.textContent = matched.length > LIMIT
          ? 'Showing ' + LIMIT + ' of ' + matched.length + ' matching textures. Use the search box to narrow the list.'
          : '';
      }
    }

    function renderGroups() {
      if (!groupBox) return;
      groupBox.replaceChildren();
      ['all'].concat(Object.keys(state.groups)).forEach(function (key) {
        var count = key === 'all'
          ? (state.groups.all || 0)
          : (state.groups[key] || 0);
        if (key !== 'all' && !count) return;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'st-chip' + (state.group === key ? ' pink' : '');
        button.textContent = (GROUP_LABELS[key] || key) + ' (' + count + ')';
        button.addEventListener('click', function () {
          state.group = key;
          renderGroups();
          renderGrid();
        });
        groupBox.appendChild(button);
      });
    }

    fetch('/studio/api/packs/' + encodeURIComponent(packId) + '/textures', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) return response.json().then(function (data) { throw new Error(data.error || 'The pack could not be read.'); });
        return response.json();
      })
      .then(function (data) {
        state.textures = Array.isArray(data.textures) ? data.textures : [];
        state.groups = Object.assign({}, data.groups || {}, { all: state.textures.length });
        if (summary) summary.textContent = state.textures.length + ' PNG texture' + (state.textures.length === 1 ? '' : 's') + ' in the archive.';
        renderGroups();
        renderGrid();
      })
      .catch(function (error) {
        if (summary) summary.textContent = 'Could not read the textures.';
        if (errorBox) errorBox.textContent = error.message;
      });

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        state.search = searchInput.value || '';
        renderGrid();
      });
    }
    var closeButton = document.getElementById('viewerClose');
    if (closeButton) {
      closeButton.addEventListener('click', function () { if (detail) detail.hidden = true; });
    }
    var copyButton = document.getElementById('viewerCopy');
    if (copyButton) {
      copyButton.addEventListener('click', async function () {
        var pathNode = document.getElementById('viewerPath');
        var text = pathNode ? pathNode.textContent : '';
        try {
          if (navigator.clipboard) await navigator.clipboard.writeText(text);
          else throw new Error('no clipboard');
          copyButton.textContent = 'Path copied';
          window.setTimeout(function () { copyButton.textContent = 'Copy texture path'; }, 1600);
        } catch (error) {
          copyButton.textContent = 'Copy failed';
        }
      });
    }
  }

  // ---- Recolor controls ----

  var colorPicker = document.getElementById('recolorColor');
  var hexInput = document.getElementById('recolorHex');
  if (colorPicker && hexInput) {
    colorPicker.addEventListener('input', function () {
      hexInput.value = colorPicker.value;
    });
    hexInput.addEventListener('input', function () {
      if (/^#[0-9a-f]{6}$/i.test(hexInput.value)) colorPicker.value = hexInput.value;
    });
    document.querySelectorAll('[data-recolor-preset]').forEach(function (button) {
      button.addEventListener('click', function () {
        var colour = button.getAttribute('data-recolor-preset');
        colorPicker.value = colour;
        hexInput.value = colour;
      });
    });
  }

  // ---- Tool forms ----

  document.querySelectorAll('[data-tool-form]').forEach(function (form) {
    var kind = form.getAttribute('data-tool-form');
    var localPackId = form.getAttribute('data-pack-id');
    var statusNode = form.querySelector('[data-tool-status]');
    var submit = form.querySelector('[data-tool-submit]');

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (submit) submit.disabled = true;
      try {
        if (kind === 'recolor') {
          var colour = (hexInput ? hexInput.value : '#ec4899').trim();
          if (colour && colour.charAt(0) !== '#') colour = '#' + colour;
          var groups = [];
          form.querySelectorAll('input[name="groups"]:checked').forEach(function (input) { groups.push(input.value); });
          if (!groups.length) throw new Error('Pick at least one texture group.');
          setStatus(statusNode, 'Recoloring the pack textures…');
          var recolored = await postZip('/studio/api/tools/recolor', { packId: localPackId, color: colour, groups: groups }, 'sakura-recolor.mcpack');
          setStatus(statusNode, 'Recolored pack downloaded: ' + recolored.filename + '. Put it above or below your pack in Minecraft.', 'ok');
        } else if (kind === 'shrink') {
          var width = Number(form.querySelector('[name="width"]').value) || 0;
          var compactJson = Boolean(form.querySelector('[name="compactJson"]').checked);
          var dropJunk = Boolean(form.querySelector('[name="dropJunk"]').checked);
          setStatus(statusNode, 'Shrinking the pack…');
          var shrunk = await postZip('/studio/api/tools/shrink', { packId: localPackId, width: width, compactJson: compactJson, dropJunk: dropJunk }, 'sakura-shrunk.mcpack');
          var stats = readStat(shrunk.response, 'X-Shrink-Stats');
          if (stats) {
            var saved = stats.beforeBytes - stats.afterBytes;
            var percent = stats.beforeBytes > 0 ? Math.round((saved / stats.beforeBytes) * 100) : 0;
            setStatus(statusNode, 'New pack: ' + formatBytes(stats.beforeBytes) + ' → ' + formatBytes(stats.afterBytes) + ' (' + (saved >= 0 ? percent : -percent) + '% ' + (saved >= 0 ? 'smaller' : 'larger') + '). Resized ' + stats.resized + ', recompressed ' + stats.recompressed + ', dropped ' + stats.dropped + '. File: ' + stats.filename, 'ok');
          } else {
            setStatus(statusNode, 'Shrunk pack downloaded: ' + shrunk.filename + '.', 'ok');
          }
        } else if (kind === 'tweaks') {
          var tweaks = [];
          form.querySelectorAll('input[name="tweaks"]:checked').forEach(function (input) { tweaks.push(input.value); });
          if (!tweaks.length) throw new Error('Pick at least one tweak.');
          setStatus(statusNode, 'Building the tweaked pack…');
          var tweaked = await postZip('/studio/api/tools/tweaks', { packId: localPackId, tweaks: tweaks }, 'sakura-pvp.mcpack');
          var tweakStats = readStat(tweaked.response, 'X-Tweak-Stats');
          if (tweakStats) {
            var parts = Object.keys(tweakStats.counts || {}).map(function (key) {
              return ({ lowfire: 'low fire', nofire: 'no fire', smalltotem: 'small totem', clearwater: 'clear water', clearglass: 'clear glass' }[key] || key) + ' (' + tweakStats.counts[key] + ')';
            });
            var skipped = tweaks.filter(function (id) { return !(tweakStats.counts || {})[id]; });
            setStatus(statusNode, 'Changed ' + tweakStats.changed + ' texture' + (tweakStats.changed === 1 ? '' : 's') + ': ' + parts.join(', ') + '.' + (skipped.length ? ' Skipped (no matching texture in this pack): ' + skipped.join(', ') + '.' : '') + ' File: ' + tweakStats.filename, skipped.length ? '' : 'ok');
          } else {
            setStatus(statusNode, 'Tweaked pack downloaded: ' + tweaked.filename + '.', 'ok');
          }
        }
      } catch (error) {
        setStatus(statusNode, error.message || 'That action could not be completed.', 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  });

  // ---- Mixer ----

  var mixSelect = document.getElementById('mixPackSelect');
  if (mixSelect) {
    var packs = Array.isArray(window.toolPacks) ? window.toolPacks : [];
    var mix = [];
    var mixList = document.getElementById('mixList');
    var mixEmpty = document.getElementById('mixEmpty');
    var mixRun = document.getElementById('mixRun');
    var mixClear = document.getElementById('mixClear');
    var mixStatus = document.getElementById('mixStatus');
    var mixName = document.getElementById('mixName');

    function renderMix() {
      if (!mixList) return;
      mixList.replaceChildren();
      if (mixEmpty) mixEmpty.hidden = mix.length > 0;
      if (mixRun) mixRun.disabled = mix.length < 2;
      mix.forEach(function (id, index) {
        var pack = packs.find(function (row) { return row.id === id; });
        if (!pack) return;
        var row = document.createElement('div');
        row.className = 'mix-row';
        var pos = document.createElement('span');
        pos.className = 'pos';
        pos.textContent = String(index + 1);
        var img = document.createElement('img');
        img.src = pack.thumbnail;
        img.alt = '';
        var name = document.createElement('span');
        name.className = 'name';
        var strong = document.createElement('strong');
        strong.textContent = pack.name;
        var small = document.createElement('small');
        small.textContent = index === 0 ? pack.uploader + ' · top of the mix (wins)' : pack.uploader;
        name.appendChild(strong);
        name.appendChild(small);
        function actionButton(label, aria, disabled, handler) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'st-btn small';
          button.textContent = label;
          button.setAttribute('aria-label', aria);
          button.disabled = disabled;
          button.addEventListener('click', handler);
          return button;
        }
        var up = actionButton('↑', 'Move ' + pack.name + ' up', index === 0, function () {
          var tmp = mix[index - 1]; mix[index - 1] = mix[index]; mix[index] = tmp; renderMix();
        });
        var down = actionButton('↓', 'Move ' + pack.name + ' down', index === mix.length - 1, function () {
          var tmp = mix[index + 1]; mix[index + 1] = mix[index]; mix[index] = tmp; renderMix();
        });
        var remove = actionButton('Remove', 'Remove ' + pack.name, false, function () {
          mix = mix.filter(function (item) { return item !== id; });
          renderMix();
        });
        remove.classList.add('danger');
        row.appendChild(pos);
        row.appendChild(img);
        row.appendChild(name);
        row.appendChild(up);
        row.appendChild(down);
        row.appendChild(remove);
        mixList.appendChild(row);
      });
    }

    var addButton = document.getElementById('mixAdd');
    if (addButton) {
      addButton.addEventListener('click', function () {
        var id = mixSelect.value;
        if (!id) return;
        if (mix.indexOf(id) !== -1) { setStatus(mixStatus, 'That pack is already in the mix.', 'error'); return; }
        if (mix.length >= 6) { setStatus(mixStatus, 'Six packs is the limit for one mix.', 'error'); return; }
        mix.push(id);
        setStatus(mixStatus, '');
        renderMix();
      });
    }
    if (mixClear) {
      mixClear.addEventListener('click', function () { mix = []; setStatus(mixStatus, ''); renderMix(); });
    }
    if (mixRun) {
      mixRun.addEventListener('click', async function () {
        mixRun.disabled = true;
        setStatus(mixStatus, 'Mixing the packs…');
        try {
          var mixNameValue = mixName ? String(mixName.value || '').trim() : '';
          var output = await postZip('/studio/api/tools/mix', { ids: mix, name: mixNameValue }, 'sakura-mix.mcpack');
          var stats = readStat(output.response, 'X-Mix-Stats');
          if (stats) {
            var details = (stats.stats || []).map(function (item) {
              return item.name + ': ' + item.contributed + ' files' + (item.overridden ? ', ' + item.overridden + ' covered' : '');
            });
            setStatus(mixStatus, 'Mixed ' + stats.files + ' files into ' + stats.filename + '. ' + details.join(' · '), 'ok');
          } else {
            setStatus(mixStatus, 'Mixed pack downloaded: ' + output.filename + '.', 'ok');
          }
        } catch (error) {
          setStatus(mixStatus, error.message || 'The mix could not be built.', 'error');
        } finally {
          mixRun.disabled = mix.length < 2;
        }
      });
    }
    renderMix();
  }
})();
