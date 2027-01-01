// Two-pack 3D comparison for the Studio compare page. It creates two real
// preview renderer instances (the same WebGL renderer used by the preview
// page) and clips one canvas over the other with a reveal slider. Scene,
// skin, armour material, and held item group switches apply to both sides.
// The current switches, pair, reveal split, and model angle stay in the URL.

(function () {
  var root = document.getElementById('compareVisual');
  if (!root || !window.PackPreview || typeof window.PackPreview.create !== 'function') return;

  var leftCanvas = document.getElementById('compareLeftCanvas');
  var rightCanvas = document.getElementById('compareRightCanvas');
  var stage = document.getElementById('compareVisualStage');
  var reveal = document.getElementById('compareReveal');
  var output = document.getElementById('compareRevealValue');
  var status = document.getElementById('compareVisualStatus');
  var actionStatus = document.getElementById('compareActionStatus');
  var leftId = root.getAttribute('data-pack-left');
  var rightId = root.getAttribute('data-pack-right');
  var leftName = root.getAttribute('data-pack-left-name') || 'Left pack';
  var rightName = root.getAttribute('data-pack-right-name') || 'Right pack';
  if (!leftCanvas || !rightCanvas || !reveal || !leftId || !rightId) return;

  var SCENE_NAMES = { hotbar: 'Hotbar', armour: 'Armour', items: 'Items', blocks: 'Blocks', squad: 'Squad' };
  var SKINS = ['steve', 'alex'];
  var MATERIALS = ['diamond', 'netherite', 'iron', 'gold', 'chain', 'leather', 'turtle', 'block'];
  var HELD = ['swords', 'tools', 'utility', 'more'];
  var captions = {};
  var errors = {};
  var params = new URLSearchParams(window.location.search);
  var scene = SCENE_NAMES[params.get('scene')] ? params.get('scene') : 'hotbar';
  var skin = SKINS.indexOf(params.get('skin')) !== -1 ? params.get('skin') : 'steve';
  var material = MATERIALS.indexOf(params.get('armour')) !== -1 ? params.get('armour') : 'diamond';
  var held = HELD.indexOf(params.get('held')) !== -1 ? params.get('held') : 'swords';
  var angleParam = params.get('angle');
  var parsedAngle = angleParam === null || angleParam === '' ? NaN : Number(angleParam);
  var angle = Number.isFinite(parsedAngle) ? parsedAngle : -0.35;
  var revealParam = params.get('reveal');
  var parsedReveal = revealParam === null || revealParam === '' ? NaN : Number(revealParam);
  var revealValue = Number.isFinite(parsedReveal) ? Math.max(0, Math.min(100, Math.round(parsedReveal))) : 50;

  function syncUrl() {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    var url = new URL(window.location.href);
    url.searchParams.set('scene', scene);
    url.searchParams.set('skin', skin);
    url.searchParams.set('armour', material);
    url.searchParams.set('held', held);
    url.searchParams.set('reveal', String(Math.round(revealValue)));
    url.searchParams.set('angle', Number(angle).toFixed(3));
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }

  function setStatus(message) {
    if (status) status.textContent = message || '';
  }

  var actionTimer = 0;
  function setActionStatus(message) {
    if (!actionStatus) return;
    actionStatus.textContent = message || '';
    window.clearTimeout(actionTimer);
    if (message) actionTimer = window.setTimeout(function () { actionStatus.textContent = ''; }, 8000);
  }

  function notesFor(side, name) {
    if (errors[side]) return name + ': ' + errors[side];
    var info = captions[side];
    if (!info) return '';
    if (!info.actual) return name + ' has no textures for this view, so sample art is shown on its side.';
    return '';
  }

  function refreshStatus() {
    var notes = [notesFor('left', leftName), notesFor('right', rightName)].filter(Boolean);
    if (notes.length) {
      setStatus(notes.join(' '));
      return;
    }
    if (captions.left && captions.right) {
      setStatus('Both sides show the same ' + SCENE_NAMES[scene] + ' scene. Each side uses its pack\'s own textures where the pack has them. Drag the slider or the stage to compare.');
    }
  }

  // Show how much of each side is real pack art in the current scene.
  function updateCoverage(side, info) {
    var node = root.querySelector('[data-compare-coverage="' + side + '"]');
    if (!node) return;
    if (!info) {
      node.textContent = errors[side] ? 'Textures not available.' : 'Reading textures…';
      return;
    }
    var needed = Number(info.needed) || 0;
    var matched = Number(info.matched) || 0;
    var percent = needed ? Math.round((matched / needed) * 100) : 0;
    node.textContent = matched + ' of ' + needed + ' textures are real (' + percent + '%)';
  }

  function textureGroup(label, names, missing) {
    var wrap = document.createElement('div');
    wrap.className = 'compare-texture-group';
    var title = document.createElement('strong');
    title.textContent = label + ' (' + names.length + ')';
    wrap.appendChild(title);
    if (!names.length) {
      var none = document.createElement('span');
      none.className = 'st-muted';
      none.textContent = 'None';
      wrap.appendChild(none);
      return wrap;
    }
    names.forEach(function (name) {
      var chip = document.createElement('span');
      chip.className = 'st-chip' + (missing ? ' compare-texture-missing' : ' green');
      chip.textContent = name;
      wrap.appendChild(chip);
    });
    return wrap;
  }

  function renderTextureList(side, info) {
    var body = root.querySelector('[data-compare-texture-body="' + side + '"]');
    if (!body) return;
    body.replaceChildren();
    if (errors[side]) {
      var error = document.createElement('span');
      error.className = 'st-muted';
      error.textContent = 'The texture list is not available for this pack.';
      body.appendChild(error);
      return;
    }
    if (!info) {
      var waiting = document.createElement('span');
      waiting.className = 'st-muted';
      waiting.textContent = 'Waiting for the scene…';
      body.appendChild(waiting);
      return;
    }
    body.appendChild(textureGroup('Real from pack', info.used || [], false));
    body.appendChild(textureGroup('Sample art for missing files', info.missing || [], true));
  }

  function applyReveal() {
    var value = Math.max(0, Math.min(100, Number(reveal.value) || 0));
    revealValue = value;
    // Value 0 shows only the left pack. Value 100 shows only the right pack.
    // The right canvas sits on top, so its visible area starts at the split.
    var split = 100 - value;
    rightCanvas.style.clipPath = 'inset(0 0 0 ' + split + '%)';
    if (stage) stage.style.setProperty('--compare-split', split + '%');
    if (output) output.textContent = value + '%';
  }

  reveal.value = String(revealValue);
  applyReveal();
  reveal.addEventListener('input', function () {
    applyReveal();
    syncUrl();
  });

  function createRenderer(targetCanvas, packId, side) {
    return window.PackPreview.create({
      canvas: targetCanvas,
      packId: packId,
      scene: scene,
      material: material,
      held: held,
      skin: skin,
      autoRotate: false,
      angle: angle,
      standalone: false,
      onCaption: function (info) {
        captions[side] = info;
        updateCoverage(side, info);
        renderTextureList(side, info);
        refreshStatus();
      },
      onError: function (message) {
        errors[side] = message;
        updateCoverage(side, null);
        renderTextureList(side, null);
        refreshStatus();
      }
    });
  }

  var leftRenderer = createRenderer(leftCanvas, leftId, 'left');
  var rightRenderer = createRenderer(rightCanvas, rightId, 'right');
  if (!leftRenderer || !rightRenderer) {
    setStatus('The two 3D comparisons could not start in this browser.');
    return;
  }

  // Every switch sets the same value on both renderers.
  function setBoth(method, value) {
    leftRenderer[method](value);
    rightRenderer[method](value);
  }

  function applyButtons(attribute, value) {
    root.querySelectorAll('[' + attribute + ']').forEach(function (button) {
      var on = button.getAttribute(attribute) === value;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
  }

  function setScene(next) {
    if (!SCENE_NAMES[next] || next === scene) return;
    scene = next;
    captions = {};
    errors = {};
    applyButtons('data-compare-scene', scene);
    setStatus('Loading both pack textures…');
    setBoth('setScene', scene);
    refreshStatus();
    syncUrl();
  }

  function setSkin(next) {
    if (next !== 'steve' && next !== 'alex') return;
    skin = next;
    applyButtons('data-compare-skin', skin);
    setBoth('setSkin', skin);
    if (scene === 'items' || scene === 'blocks') setScene('armour');
    else refreshStatus();
    syncUrl();
  }

  function setMaterial(next) {
    if (!next) return;
    material = next;
    applyButtons('data-compare-armour', material);
    setBoth('setMaterial', material);
    if (scene === 'items' || scene === 'blocks') setScene('armour');
    else refreshStatus();
    syncUrl();
  }

  function setHeld(next) {
    if (!next) return;
    held = next;
    applyButtons('data-compare-held', held);
    setBoth('setHeld', held);
    if (scene !== 'squad') setScene('squad');
    else refreshStatus();
    syncUrl();
  }

  function bindButtons(attribute, handler) {
    root.querySelectorAll('[' + attribute + ']').forEach(function (button) {
      button.addEventListener('click', function () {
        handler(button.getAttribute(attribute));
      });
    });
  }

  bindButtons('data-compare-scene', setScene);
  bindButtons('data-compare-skin', setSkin);
  bindButtons('data-compare-armour', setMaterial);
  bindButtons('data-compare-held', setHeld);

  applyButtons('data-compare-scene', scene);
  applyButtons('data-compare-skin', skin);
  applyButtons('data-compare-armour', material);
  applyButtons('data-compare-held', held);
  syncUrl();

  // Arrow keys move between buttons in each switch group, then press the
  // button the user lands on.
  root.querySelectorAll('.compare-control').forEach(function (group) {
    var buttons = Array.prototype.slice.call(group.querySelectorAll('button'));
    if (buttons.length < 2) return;
    group.addEventListener('keydown', function (event) {
      var index = buttons.indexOf(document.activeElement);
      if (index === -1) return;
      var next = -1;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % buttons.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = buttons.length - 1;
      if (next === -1) return;
      event.preventDefault();
      buttons[next].focus();
      buttons[next].click();
    });
  });

  // Pick which packs sit on each side. Changing a side reloads the page with
  // left and right in the URL; the other switches come along in the URL.
  var leftSelect = root.querySelector('[data-compare-left]');
  var rightSelect = root.querySelector('[data-compare-right]');
  var swapButton = root.querySelector('[data-compare-swap]');
  function navigatePair(nextLeft, nextRight) {
    var url = new URL(window.location.href);
    url.searchParams.set('left', nextLeft);
    url.searchParams.set('right', nextRight);
    window.location.href = url.pathname + url.search + url.hash;
  }
  if (leftSelect) {
    leftSelect.addEventListener('change', function () {
      var nextLeft = leftSelect.value;
      var nextRight = rightSelect ? rightSelect.value : rightId;
      if (nextLeft === nextRight) nextRight = leftId;
      navigatePair(nextLeft, nextRight);
    });
  }
  if (rightSelect) {
    rightSelect.addEventListener('change', function () {
      var nextRight = rightSelect.value;
      var nextLeft = leftSelect ? leftSelect.value : leftId;
      if (nextRight === nextLeft) nextLeft = rightId;
      navigatePair(nextLeft, nextRight);
    });
  }
  if (swapButton) {
    swapButton.addEventListener('click', function () {
      navigatePair(rightId, leftId);
    });
  }

  // Drag the stage or use the arrow keys to turn both models by the same angle.
  var dragging = false;
  var lastX = 0;
  if (stage) {
    stage.addEventListener('pointerdown', function (event) {
      if (event.button !== undefined && event.button !== 0) return;
      dragging = true;
      lastX = event.clientX;
      stage.classList.add('dragging');
      try { stage.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
    });
    stage.addEventListener('pointermove', function (event) {
      if (!dragging) return;
      angle += (event.clientX - lastX) * 0.008;
      lastX = event.clientX;
      setBoth('setAngle', angle);
    });
    function endStageDrag() {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove('dragging');
      syncUrl();
    }
    stage.addEventListener('pointerup', endStageDrag);
    stage.addEventListener('pointercancel', endStageDrag);
    stage.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home') return;
      event.preventDefault();
      if (event.key === 'Home') angle = -0.35;
      else angle += (event.key === 'ArrowRight' ? 1 : -1) * 0.15;
      setBoth('setAngle', angle);
      syncUrl();
    });
  }

  var copyBtn = document.getElementById('compareCopyLink');
  if (copyBtn) {
    copyBtn.addEventListener('click', async function () {
      try {
        if (!navigator.clipboard) throw new Error('no clipboard');
        await navigator.clipboard.writeText(window.location.href);
        setActionStatus('Link copied with the current pair, switches, angle, and reveal.');
      } catch (error) {
        setActionStatus('Copy the link from the address bar.');
      }
    });
  }

  function clip(text, max) {
    text = String(text || '');
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  var saveBtn = document.getElementById('compareSavePicture');
  if (saveBtn) {
    saveBtn.addEventListener('click', function () {
      if (!leftRenderer.isReady() || !rightRenderer.isReady()) {
        setActionStatus('Both packs are still loading.');
        return;
      }
      try {
        var out = document.createElement('canvas');
        out.width = 1280;
        out.height = 720;
        var g = out.getContext('2d');
        var bg = g.createLinearGradient(0, 0, 0, 720);
        bg.addColorStop(0, '#19161f');
        bg.addColorStop(1, '#0b0a0f');
        g.fillStyle = bg;
        g.fillRect(0, 0, 1280, 720);
        g.drawImage(leftCanvas, 0, 0, 1280, 720);
        var split = (100 - revealValue) / 100;
        var sx = Math.round(split * 1280);
        if (sx < 1280) {
          var sourceX = split * rightCanvas.width;
          var sourceW = rightCanvas.width - sourceX;
          if (sourceW > 0) g.drawImage(rightCanvas, sourceX, 0, sourceW, rightCanvas.height, sx, 0, 1280 - sx, 720);
        }
        if (sx > 0 && sx < 1280) {
          g.fillStyle = 'rgba(255,255,255,0.9)';
          g.fillRect(sx - 1, 0, 2, 720);
        }
        var fade = g.createLinearGradient(0, 540, 0, 720);
        fade.addColorStop(0, 'rgba(8,7,12,0)');
        fade.addColorStop(1, 'rgba(8,7,12,0.88)');
        g.fillStyle = fade;
        g.fillRect(0, 540, 1280, 180);
        g.font = '700 22px "Space Grotesk", Arial, sans-serif';
        g.fillStyle = '#ffffff';
        g.textAlign = 'left';
        g.fillText('Left · ' + clip(leftName, 32), 44, 640);
        g.textAlign = 'right';
        g.fillText('Right · ' + clip(rightName, 32), 1236, 640);
        g.textAlign = 'left';
        g.fillStyle = '#f9a8d4';
        g.font = '600 15px Arial, sans-serif';
        var leftInfo = captions.left;
        var rightInfo = captions.right;
        var leftText = leftInfo ? leftInfo.matched + ' of ' + leftInfo.needed + ' real' : 'loading';
        var rightText = rightInfo ? rightInfo.matched + ' of ' + rightInfo.needed + ' real' : 'loading';
        g.fillText('Sakura.xyz · Compare · ' + SCENE_NAMES[scene] + ' · left ' + leftText + ' · right ' + rightText + ' · reveal ' + Math.round(revealValue) + '%', 46, 674);
        var link = document.createElement('a');
        link.download = 'sakura-compare-' + scene + '.png';
        link.href = out.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
        setActionStatus('Picture saved at 1280 × 720 with the current reveal split.');
      } catch (error) {
        setActionStatus('The picture could not be saved in this browser.');
      }
    });
  }

  leftRenderer.load();
  rightRenderer.load();
})();
