// Two-pack 3D comparison for the Studio compare page. It creates two real
// preview renderer instances (the same WebGL renderer used by the preview
// page) and clips one canvas over the other with a reveal slider. Scene,
// skin, armour material, and held item group switches apply to both sides.

(function () {
  var root = document.getElementById('compareVisual');
  if (!root || !window.PackPreview || typeof window.PackPreview.create !== 'function') return;

  var leftCanvas = document.getElementById('compareLeftCanvas');
  var rightCanvas = document.getElementById('compareRightCanvas');
  var stage = document.getElementById('compareVisualStage');
  var reveal = document.getElementById('compareReveal');
  var output = document.getElementById('compareRevealValue');
  var status = document.getElementById('compareVisualStatus');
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

  function syncUrl() {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    var url = new URL(window.location.href);
    url.searchParams.set('scene', scene);
    url.searchParams.set('skin', skin);
    url.searchParams.set('armour', material);
    url.searchParams.set('held', held);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }

  function setStatus(message) {
    if (status) status.textContent = message || '';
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
      setStatus('Both sides show the same ' + SCENE_NAMES[scene] + ' scene. Each side uses its pack\'s own textures where the pack has them. Drag the slider to compare.');
    }
  }

  function applyReveal() {
    var value = Math.max(0, Math.min(100, Number(reveal.value) || 0));
    // Value 0 shows only the left pack. Value 100 shows only the right pack.
    // The right canvas sits on top, so its visible area starts at the split.
    var split = 100 - value;
    rightCanvas.style.clipPath = 'inset(0 0 0 ' + split + '%)';
    if (stage) stage.style.setProperty('--compare-split', split + '%');
    if (output) output.textContent = value + '%';
  }

  reveal.addEventListener('input', applyReveal);
  applyReveal();

  function createRenderer(targetCanvas, packId, side) {
    return window.PackPreview.create({
      canvas: targetCanvas,
      packId: packId,
      scene: scene,
      material: material,
      held: held,
      skin: skin,
      autoRotate: false,
      angle: -0.35,
      standalone: false,
      onCaption: function (info) { captions[side] = info; refreshStatus(); },
      onError: function (message) { errors[side] = message; refreshStatus(); }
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

  leftRenderer.load();
  rightRenderer.load();
})();
