// Pack Preview Studio renderer.
//
// This file reads the texture data returned by /studio/api/packs/:id/preview
// and draws real cuboid models with WebGL. The player and armour models use
// the standard 64x32 armour texture layout, so the pack's own PNG files land
// on the head, body, arms and legs.
(function () {
  function createPackPreview(options) {
    options = options || {};
    var standalone = options.standalone === true;
    var page = options.page || (standalone ? document.getElementById('previewPage') : null);
    var canvas = options.canvas || (standalone ? document.getElementById('previewCanvas') : null);
    if (!canvas) return null;

    var packId = options.packId || (page && page.getAttribute('data-pack-id')) || canvas.getAttribute('data-pack-id') || '';
    var stage = options.stage || (standalone ? document.getElementById('previewStage') : null);
    var loading = standalone ? document.getElementById('previewLoading') : null;
    var errorBox = standalone ? document.getElementById('previewError') : null;
    var errorMessage = standalone ? document.getElementById('previewErrorMessage') : null;
    var captionTitle = standalone ? document.getElementById('pvCaption') : null;
    var captionText = standalone ? document.getElementById('pvCaptionText') : null;
    var techBox = standalone ? document.getElementById('pvTech') : null;
    var itemBox = standalone ? document.getElementById('previewItems') : null;
    var modelLabel = standalone ? document.getElementById('previewModelLabel') : null;
    var statusEl = options.statusEl || (standalone ? document.getElementById('pvStatus') : null);
    var rotateBtn = standalone ? document.getElementById('pvRotate') : null;

  var ITEM_SPRITES = {
    diamond_sword: [32, 20], diamond_pickaxe: [28, 20], diamond_axe: [16, 20],
    diamond_shovel: [28, 12], diamond_hoe: [16, 12], diamond_helmet: [16, 28],
    golden_apple: [28, 0], apple: [40, 0], ender_pearl: [32, 12], bow: [0, 0],
    arrow: [20, 0], golden_carrot: [44, 12]
  };
  var ITEM_ROLES = [
    'diamond_sword', 'diamond_pickaxe', 'diamond_axe', 'diamond_shovel', 'diamond_hoe', 'diamond_helmet', 'bow',
    'arrow', 'apple', 'golden_apple', 'golden_carrot', 'bread', 'cooked_beef', 'ender_pearl'
  ];
  // Item groups that the squad models can hold. Each group fills the six places.
  var HELD_SETS = {
    swords: { caption: 'six sword tiers', roles: ['wood_sword', 'stone_sword', 'iron_sword', 'gold_sword', 'diamond_sword', 'netherite_sword'] },
    tools: { caption: 'six tools', roles: ['wood_pickaxe', 'stone_axe', 'iron_pickaxe', 'gold_shovel', 'diamond_hoe', 'netherite_axe'] },
    utility: { caption: 'six utility items', roles: ['apple', 'golden_apple', 'ender_pearl', 'diamond_helmet', 'bow', 'arrow'] },
    more: { caption: 'six more items', roles: ['bucket', 'water_bucket', 'lava_bucket', 'fishing_rod', 'shears', 'flint_and_steel'] }
  };
  var ARMOUR_LABELS = { diamond: 'Diamond', netherite: 'Netherite', iron: 'Iron', gold: 'Gold', chain: 'Chainmail', leather: 'Leather', turtle: 'Turtle', block: 'Block' };
  var ARMOUR_COLORS = {
    diamond: [0.45, 0.92, 1.0], netherite: [0.55, 0.46, 0.55], iron: [0.88, 0.9, 0.94],
    gold: [1.0, 0.82, 0.32], chain: [0.72, 0.74, 0.8], leather: [0.72, 0.46, 0.3], turtle: [0.36, 0.72, 0.38], block: [1, 1, 1]
  };
  var LINE_TINTS = [
    [1, 1, 1], [0.92, 0.48, 0.5], [0.8, 0.82, 0.86], [1, 0.88, 0.72],
    [0.72, 0.74, 0.8], [0.86, 0.58, 0.42], [0.62, 0.2, 0.22]
  ];

  // The standalone Preview page keeps its switches in the URL, the same way
  // Compare does. Invalid values fall back to the defaults.
  var PREVIEW_SCENES = ['hotbar', 'armour', 'items', 'blocks', 'squad'];
  var previewQuery = standalone ? new URLSearchParams(window.location.search) : null;
  function previewParam(name) {
    if (!previewQuery) return null;
    var value = previewQuery.get(name);
    return value === null || value === '' ? null : value;
  }
  function initialScene() {
    var value = previewParam('scene');
    if (value !== null) return PREVIEW_SCENES.indexOf(value) !== -1 ? value : 'hotbar';
    return options.scene || 'hotbar';
  }
  function initialSkin() {
    var value = previewParam('skin');
    if (value !== null) return value === 'steve' || value === 'alex' ? value : 'auto';
    return options.skin || 'auto';
  }
  function initialMaterial() {
    var value = previewParam('armour');
    if (value !== null) return ARMOUR_LABELS[value] ? value : 'diamond';
    return options.material || 'diamond';
  }
  function initialHeld() {
    var value = previewParam('held');
    if (value !== null) return HELD_SETS[value] ? value : 'swords';
    return options.held || 'swords';
  }
  function initialAngle() {
    var value = previewParam('angle');
    if (value !== null) {
      var parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return options.angle === undefined ? -0.12 : options.angle;
  }
  function initialAutoRotate() {
    var value = previewParam('rotate');
    if (value !== null) return value !== '0';
    return options.autoRotate === undefined ? true : Boolean(options.autoRotate);
  }

  var state = {
    info: null,
    actual: {},          // role -> { url, name }
    sources: {},         // role -> canvas or image (actual pack texture)
    images: {},          // role -> loaded image or canvas, actual or sample
    textures: {},        // role -> { texture, actual }
    scene: initialScene(),
    material: initialMaterial(),
    skin: initialSkin(),
    held: initialHeld(),
    autoRotate: initialAutoRotate(),
    angle: initialAngle(),
    dragging: false,
    lastX: 0,
    calls: [],
    ready: false
  };

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
    if (typeof options.onStatus === 'function') options.onStatus(message || '');
    window.clearTimeout(setStatus.timer);
    if (message) setStatus.timer = window.setTimeout(function () { if (statusEl) statusEl.textContent = ''; }, 3200);
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error('Image failed to load')); };
      image.src = src;
    });
  }

  // ---- Sample textures, used only where the pack has no file for a part ----

  function pixelCanvas(width, height) {
    var c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  // A plain classic Steve skin. It sits under the pack's armour layers, so the
  // face and gaps in the helmet show skin instead of empty space.
  function sampleSteveCanvas() {
    var c = pixelCanvas(64, 32);
    var g = c.getContext('2d');
    var skin = '#b98668', skinDark = '#96664f', hair = '#3a2518', shirt = '#0e9d92', shirtDark = '#0b8178';
    var pants = '#343b91', shoes = '#4b4b52', eyeWhite = '#f4f4f4', eyeBlue = '#3c56a5';
    g.fillStyle = skin; g.fillRect(0, 0, 64, 32);
    // Head (0,0) 32x16: top, bottom, right, front, left, back.
    g.fillStyle = hair;
    g.fillRect(8, 0, 8, 8);
    g.fillRect(0, 8, 8, 2);
    g.fillRect(8, 8, 8, 1);
    g.fillRect(16, 8, 8, 2);
    g.fillRect(24, 8, 8, 3);
    g.fillRect(8, 8, 1, 8);
    g.fillRect(15, 8, 1, 4);
    g.fillStyle = eyeWhite; g.fillRect(9, 11, 2, 1); g.fillRect(13, 11, 2, 1);
    g.fillStyle = eyeBlue; g.fillRect(10, 11, 1, 1); g.fillRect(13, 11, 1, 1);
    g.fillStyle = skinDark; g.fillRect(11, 12, 2, 2);
    g.fillStyle = hair; g.fillRect(10, 14, 4, 1); g.fillRect(9, 15, 1, 1); g.fillRect(14, 15, 1, 1);
    // Body (16,16): front, back, sides, top.
    g.fillStyle = shirt;
    g.fillRect(20, 20, 8, 12); g.fillRect(32, 20, 8, 12); g.fillRect(16, 20, 4, 12); g.fillRect(28, 20, 4, 12);
    g.fillRect(20, 16, 8, 4);
    g.fillStyle = shirtDark; g.fillRect(20, 20, 8, 1); g.fillRect(20, 30, 8, 2);
    // Arms (40,16): sleeves on top, skin below.
    g.fillStyle = shirt; g.fillRect(44, 16, 4, 4); g.fillRect(44, 20, 4, 4); g.fillRect(52, 20, 4, 4); g.fillRect(40, 20, 4, 4); g.fillRect(48, 20, 4, 4);
    g.fillStyle = skin; g.fillRect(44, 24, 4, 8); g.fillRect(52, 24, 4, 8); g.fillRect(40, 24, 4, 8); g.fillRect(48, 24, 4, 8);
    // Legs (0,16): pants with dark shoes.
    g.fillStyle = pants; g.fillRect(4, 20, 4, 10); g.fillRect(12, 20, 4, 10); g.fillRect(0, 20, 4, 10); g.fillRect(8, 20, 4, 10);
    g.fillRect(4, 16, 4, 4); g.fillRect(8, 16, 4, 4);
    g.fillStyle = shoes; g.fillRect(4, 30, 4, 2); g.fillRect(12, 30, 4, 2); g.fillRect(0, 30, 4, 2); g.fillRect(8, 30, 4, 2); g.fillRect(8, 16, 4, 4);
    return c;
  }

  // A plain slim (Alex) skin: 64x64 with 3-pixel arms. The arm columns past
  // the slim layout stay clear, so slim detection sees the narrow arms.
  function sampleAlexCanvas() {
    var c = pixelCanvas(64, 64);
    var g = c.getContext('2d');
    var skin = '#e3b598', skinDark = '#c58e72', hair = '#c86b2d', shirt = '#62a845', shirtDark = '#4d8c36';
    var pants = '#5b4636', shoes = '#3b3b40', eyeWhite = '#f4f4f4', eyeBlue = '#3c56a5';
    function fill(x, y, w, h, color) { g.fillStyle = color; g.fillRect(x, y, w, h); }
    // Head base: top, bottom, right, front, left, back.
    fill(8, 0, 8, 8, hair); fill(16, 0, 8, 8, skinDark);
    fill(0, 8, 8, 8, hair); fill(8, 8, 8, 8, skin); fill(16, 8, 8, 8, hair); fill(24, 8, 8, 8, hair);
    fill(8, 8, 8, 2, hair); fill(8, 10, 1, 3, hair); fill(15, 10, 1, 3, hair);
    fill(9, 11, 2, 1, eyeWhite); fill(13, 11, 2, 1, eyeWhite);
    fill(10, 11, 1, 1, eyeBlue); fill(13, 11, 1, 1, eyeBlue);
    fill(11, 13, 2, 1, skinDark); fill(10, 14, 4, 1, '#b98269');
    // Body base: top, bottom, right, front, left, back.
    fill(20, 16, 8, 4, shirt); fill(28, 16, 8, 4, shirtDark);
    fill(16, 20, 4, 12, shirt); fill(20, 20, 8, 12, shirt); fill(28, 20, 4, 12, shirt); fill(32, 20, 8, 12, shirt);
    fill(20, 20, 8, 2, shirtDark);
    function slimArm(u, v) {
      fill(u, v + 4, 4, 12, shirt); fill(u + 4, v + 4, 3, 12, shirt); fill(u + 7, v + 4, 4, 12, shirt); fill(u + 11, v + 4, 3, 12, shirt);
      fill(u + 4, v, 3, 4, shirt); fill(u + 7, v, 3, 4, shirtDark);
      fill(u, v + 9, 4, 7, skin); fill(u + 4, v + 9, 3, 7, skin); fill(u + 7, v + 9, 4, 7, skin); fill(u + 11, v + 9, 3, 7, skin);
      fill(u, v + 9, 4, 1, shirtDark); fill(u + 4, v + 9, 3, 1, shirtDark); fill(u + 7, v + 9, 4, 1, shirtDark); fill(u + 11, v + 9, 3, 1, shirtDark);
    }
    slimArm(40, 16); slimArm(32, 48);
    function leg(u, v) {
      fill(u, v + 4, 4, 12, pants); fill(u + 4, v + 4, 4, 12, pants); fill(u + 8, v + 4, 4, 12, pants); fill(u + 12, v + 4, 4, 12, pants);
      fill(u + 4, v, 4, 4, pants); fill(u + 8, v, 4, 4, shoes);
      fill(u, v + 14, 4, 2, shoes); fill(u + 4, v + 14, 4, 2, shoes); fill(u + 8, v + 14, 4, 2, shoes); fill(u + 12, v + 14, 4, 2, shoes);
    }
    leg(0, 16); leg(16, 48);
    return c;
  }

  function sampleArmourCanvas(layer) {
    var c = pixelCanvas(64, 32);
    var g = c.getContext('2d');
    g.clearRect(0, 0, 64, 32);
    function plate(x, y, w, h, base, edge, shine) {
      g.fillStyle = edge; g.fillRect(x, y, w, h);
      g.fillStyle = base; g.fillRect(x + 1, y + 1, w - 2, h - 2);
      g.fillStyle = shine;
      g.fillRect(x + 2, y + 2, Math.max(1, w - 8), 1);
      g.fillRect(x + 2, y + 3, 1, Math.max(1, h - 7));
    }
    if (layer === 2) {
      // Layer 2 holds the leggings; the body region stays clear on the sample.
      plate(0, 16, 16, 16, '#8a9099', '#494e58', '#eef1f5');
      return c;
    }
    // Layer 1: helmet (0,0) 32x16, body (16,16) 24x16, arms (40,16) 16x16,
    // boots (0,16) 16x16.
    plate(0, 0, 32, 16, '#9aa0aa', '#545965', '#eef1f5');
    plate(16, 16, 40, 16, '#9aa0aa', '#545965', '#eef1f5');
    plate(0, 16, 16, 16, '#9aa0aa', '#545965', '#eef1f5');
    return c;
  }

  function sampleBlockCanvas(kind) {
    var c = pixelCanvas(16, 16);
    var g = c.getContext('2d');
    var palettes = {
      grass: ['#5c9b34', '#6eb33f', '#4c882d', '#7bc24a'], stone: ['#7c7f84', '#8c8f94', '#6f7277', '#989b9f'],
      planks: ['#a98246', '#b99251', '#96723c', '#c39d5c'], dirt: ['#75533a', '#856044', '#654630', '#947051'],
      sand: ['#d5c58a', '#e0d199', '#c9b97d', '#e8dba8'], cobble: ['#6c6e72', '#818387', '#585b5f', '#929499'],
      log: ['#5b4930', '#6b5639', '#4d3d28', '#776042'], glass: ['#bfe3ef', '#d7f1f8', '#a8d6e5', '#e9f9fd']
    };
    var palette = palettes[kind] || palettes.stone;
    for (var y = 0; y < 16; y += 1) {
      for (var x = 0; x < 16; x += 1) {
        var seed = (x * 7 + y * 13 + (kind || 'x').length * 3) % 9;
        g.fillStyle = palette[seed % palette.length];
        g.fillRect(x, y, 1, 1);
      }
    }
    if (kind === 'grass') {
      g.fillStyle = '#6a4d33';
      for (var i = 0; i < 16; i += 1) {
        if ((i * 5) % 3 !== 0) g.fillRect(i, 11 + (i % 3), 1, 5);
      }
    }
    if (kind === 'planks' || kind === 'log') {
      g.fillStyle = 'rgba(60, 36, 16, 0.45)';
      for (var row = 3; row < 16; row += 4) g.fillRect(0, row, 16, 1);
    }
    return c;
  }

  function sampleItemCanvas(role) {
    var c = pixelCanvas(16, 16);
    var g = c.getContext('2d');
    function line(points, color) {
      g.fillStyle = color;
      points.forEach(function (p) { g.fillRect(p[0], p[1], 1, 1); });
    }
    function rect(x, y, w, h, color) { g.fillStyle = color; g.fillRect(x, y, w, h); }
    var tiers = {
      wood: ['#9a6b3b', '#c08a52', '#6b4420'], stone: ['#8f949b', '#c2c7cd', '#64686e'],
      iron: ['#d8dce2', '#ffffff', '#9aa0aa'], gold: ['#ffd95a', '#fff4b0', '#d9a520'],
      diamond: ['#5ee6f0', '#c7fbff', '#2f9aa8'], netherite: ['#514b55', '#7b7280', '#2e2a31']
    };
    var tool = role.match(/^(wood|stone|iron|gold|diamond|netherite)_(sword|pickaxe|axe|shovel|hoe)$/);
    if (tool) {
      var t = tiers[tool[1]];
      var kind = tool[2];
      var handle = '#8a5a2b', handleDark = '#5f3d1c';
      if (kind === 'sword') {
        line([[10, 3], [9, 4], [8, 5], [7, 6], [6, 7], [5, 8], [4, 9]], t[0]);
        line([[11, 2], [10, 3], [9, 4], [8, 5], [7, 6], [6, 7], [5, 8]], t[1]);
        line([[12, 1], [11, 2], [10, 3], [4, 9], [3, 10]], t[1]);
        line([[4, 9], [3, 10]], t[2]);
        rect(1, 11, 1, 4, handleDark); rect(2, 12, 2, 2, handle); rect(2, 11, 2, 1, handle);
      } else if (kind === 'pickaxe') {
        line([[4, 11], [5, 10], [6, 9], [7, 8], [8, 7], [9, 6]], handle);
        line([[2, 12], [3, 11]], handleDark);
        rect(5, 3, 7, 2, t[0]); rect(6, 2, 5, 1, t[1]); rect(4, 5, 2, 2, t[2]); rect(11, 5, 2, 2, t[2]);
      } else if (kind === 'axe') {
        line([[4, 12], [5, 11], [6, 10], [7, 9], [8, 8], [9, 7]], handle);
        line([[2, 13], [3, 12]], handleDark);
        rect(8, 3, 5, 4, t[0]); rect(9, 2, 3, 1, t[1]); rect(12, 4, 1, 2, t[1]); rect(7, 5, 2, 3, t[2]); rect(8, 7, 4, 1, t[2]);
      } else if (kind === 'shovel') {
        line([[4, 12], [5, 11], [6, 10], [7, 9], [8, 8], [9, 7]], handle);
        line([[2, 13], [3, 12]], handleDark);
        rect(9, 4, 4, 3, t[0]); rect(10, 3, 3, 1, t[1]); rect(8, 7, 3, 2, t[0]); rect(12, 5, 1, 1, t[2]); rect(9, 8, 2, 1, t[2]);
      } else {
        line([[4, 12], [5, 11], [6, 10], [7, 9], [8, 8]], handle);
        line([[2, 13], [3, 12]], handleDark);
        rect(7, 4, 6, 2, t[0]); rect(8, 3, 4, 1, t[1]); rect(11, 4, 2, 1, t[1]); rect(7, 6, 3, 2, t[2]);
      }
      return c;
    }
    if (role === 'golden_apple' || role === 'apple') {
      var main = role === 'golden_apple' ? '#ffd95a' : '#e33b3b';
      var light = role === 'golden_apple' ? '#fff4b0' : '#ff8a8a';
      rect(8, 2, 1, 3, '#5b3a1e');
      rect(5, 5, 7, 7, main); rect(4, 6, 9, 5, main); rect(6, 4, 5, 9, main);
      rect(6, 6, 2, 2, light); rect(6, 11, 5, 1, 'rgba(0,0,0,0.2)');
    } else if (role === 'golden_carrot') {
      line([[4, 12], [5, 11], [6, 10], [7, 9], [8, 8], [9, 7]], '#ffb733');
      line([[5, 10], [6, 9], [7, 8], [8, 7], [9, 6]], '#ffd95a');
      line([[4, 12], [3, 13], [9, 6]], '#c9861c');
      rect(10, 3, 2, 2, '#5c9b34'); rect(12, 2, 2, 2, '#73b845'); rect(9, 4, 2, 1, '#73b845');
    } else if (role === 'ender_pearl') {
      rect(5, 4, 6, 8, '#145e50'); rect(4, 6, 8, 4, '#145e50');
      rect(6, 5, 4, 5, '#2ea890'); rect(5, 6, 6, 3, '#2ea890');
      rect(6, 5, 2, 2, '#a9ffe9');
    } else if (role === 'bow') {
      line([[5, 2], [4, 3], [3, 4], [3, 5], [3, 6], [3, 7], [3, 8], [3, 9], [3, 10], [3, 11], [4, 12], [5, 13]], '#b07a42');
      line([[4, 4], [4, 5], [4, 6], [4, 7], [4, 8], [4, 9], [4, 10], [4, 11]], '#6b4420');
      line([[5, 2], [6, 2], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6], [7, 7], [7, 8], [7, 9], [7, 10], [7, 11], [7, 12], [7, 13], [6, 13], [5, 13]], '#d8d8d8');
    } else if (role === 'arrow') {
      line([[4, 11], [5, 10], [6, 9], [7, 8], [8, 7], [9, 6], [10, 5]], '#8a5a2b');
      rect(9, 3, 2, 2, '#d8d8d8'); rect(11, 2, 2, 2, '#f1f1f1'); rect(10, 4, 2, 2, '#b0b0b0');
      rect(2, 12, 2, 2, '#f1f1f1'); rect(3, 13, 2, 1, '#d8d8d8'); rect(2, 10, 1, 2, '#b0b0b0');
    } else if (role === 'diamond_helmet') {
      rect(5, 4, 6, 1, '#c7fbff'); rect(4, 5, 8, 3, '#5ee6f0');
      rect(3, 7, 2, 4, '#5ee6f0'); rect(11, 7, 2, 4, '#2f9aa8');
      rect(5, 9, 1, 2, '#2f9aa8'); rect(10, 9, 1, 2, '#5ee6f0'); rect(6, 6, 2, 1, '#c7fbff');
    } else if (role === 'bread') {
      rect(4, 5, 8, 1, '#c98f4a'); rect(3, 6, 10, 5, '#c98f4a'); rect(4, 11, 8, 1, '#9a642e');
      rect(5, 6, 2, 1, '#e6b877'); rect(9, 7, 2, 1, '#e6b877'); rect(6, 9, 1, 1, '#7a4a20'); rect(9, 10, 1, 1, '#7a4a20');
    } else if (role === 'cooked_beef') {
      rect(4, 5, 8, 1, '#8a4a32'); rect(3, 6, 10, 5, '#8a4a32'); rect(4, 11, 8, 1, '#6b3524');
      rect(5, 6, 2, 1, '#c07a55'); rect(9, 8, 2, 1, '#c07a55'); rect(6, 9, 1, 1, '#5a2a1c');
    } else if (role === 'bucket' || role === 'water_bucket' || role === 'lava_bucket' || role === 'milk_bucket') {
      var fill = role === 'water_bucket' ? '#3f7fe0' : role === 'lava_bucket' ? '#ff8a1f' : role === 'milk_bucket' ? '#f4f4f4' : '#c9ced6';
      rect(3, 5, 10, 2, '#7f858e'); rect(4, 7, 8, 6, '#7f858e'); rect(4, 5, 8, 1, '#a9afb8');
      rect(5, 7, 6, 2, fill); rect(4, 13, 8, 1, '#5d626b'); rect(12, 7, 1, 6, '#5d626b');
    } else if (role === 'fishing_rod') {
      line([[3, 13], [4, 12], [5, 11], [6, 10], [7, 9], [8, 8], [9, 7], [10, 6], [11, 5]], '#8a5a2b');
      rect(11, 3, 1, 2, '#8a5a2b');
      line([[12, 4], [12, 5], [12, 6], [12, 7], [12, 8], [12, 9], [12, 10]], '#d8d8d8');
      rect(11, 10, 2, 2, '#e33b3b'); rect(12, 12, 1, 1, '#f1f1f1');
    } else if (role === 'shears') {
      line([[5, 4], [6, 5], [7, 6], [8, 7], [9, 8]], '#d8dce2');
      line([[11, 4], [10, 5], [9, 6], [8, 7], [7, 8]], '#a9afb8');
      rect(7, 7, 2, 2, '#7f858e');
      line([[7, 9], [6, 10], [5, 11], [5, 12]], '#8a5a2b'); line([[9, 9], [10, 10], [11, 11], [11, 12]], '#8a5a2b');
      rect(4, 12, 2, 2, '#6b4420'); rect(10, 12, 2, 2, '#6b4420');
    } else if (role === 'flint_and_steel') {
      rect(4, 5, 3, 2, '#3b3b42'); rect(3, 7, 4, 3, '#56565f'); rect(4, 10, 3, 2, '#2e2e34'); rect(5, 6, 1, 1, '#8a8a94');
      line([[11, 4], [12, 5], [12, 6], [12, 7], [12, 8], [12, 9], [11, 10], [10, 11]], '#c9ced6');
      rect(8, 6, 3, 1, '#c9ced6'); rect(8, 9, 3, 1, '#a9afb8'); rect(10, 4, 2, 2, '#e2e6ec');
    } else {
      rect(4, 5, 8, 7, '#9aa0aa'); rect(5, 4, 6, 9, '#c9ced6'); rect(6, 6, 2, 2, '#ffffff');
    }
    return c;
  }

  // ---- WebGL setup ----

  var gl = null;
  var program = null;
  var attr = {};
  var uni = {};
  var meshCache = {};
  var textureCache = {};
  var textureIds = new WeakMap();
  var textureSeq = 0;
  var glowTexture = null;
  var glowMesh = null;

  function compile(type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader compile failed');
    return shader;
  }

  function initGL() {
    try {
      gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false }) || canvas.getContext('experimental-webgl');
    } catch (error) { gl = null; }
    if (!gl) return false;

    var vs = 'attribute vec3 aPosition;attribute vec3 aNormal;attribute vec2 aUv;uniform mat4 uProj;uniform mat4 uView;uniform mat4 uModel;varying vec2 vUv;varying vec3 vNormal;' +
      'void main(){vUv=aUv;vNormal=mat3(uModel)*aNormal;gl_Position=uProj*uView*uModel*vec4(aPosition,1.0);}';
    var fs = 'precision mediump float;varying vec2 vUv;varying vec3 vNormal;uniform sampler2D uTex;uniform vec4 uTint;uniform float uLight;' +
      'void main(){vec4 tex=texture2D(uTex,vUv);if(tex.a<0.08)discard;vec3 n=normalize(vNormal);vec3 ld=normalize(vec3(0.35,0.85,0.55));float lit=mix(1.0,0.58+0.42*max(dot(n,ld),0.0),uLight);gl_FragColor=vec4(tex.rgb*lit*uTint.rgb,tex.a*uTint.a);}';
    try {
      program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Program link failed');
    } catch (error) {
      gl = null;
      return false;
    }
    gl.useProgram(program);
    attr.position = gl.getAttribLocation(program, 'aPosition');
    attr.normal = gl.getAttribLocation(program, 'aNormal');
    attr.uv = gl.getAttribLocation(program, 'aUv');
    uni.proj = gl.getUniformLocation(program, 'uProj');
    uni.view = gl.getUniformLocation(program, 'uView');
    uni.model = gl.getUniformLocation(program, 'uModel');
    uni.tex = gl.getUniformLocation(program, 'uTex');
    uni.tint = gl.getUniformLocation(program, 'uTint');
    uni.light = gl.getUniformLocation(program, 'uLight');
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0.055, 0.05, 0.07, 1);
    return true;
  }

  function createMesh(vertices, indices) {
    var vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    var ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    return { vbo: vbo, ibo: ibo, count: indices.length };
  }

  // A box part mapped from a Minecraft-style texture layout. `u`, `v` and the
  // sizes are in texture pixels; the faces are unwrapped the way a skin is.
  // `inflate` adds a rim around the box (armour shells sit outside the skin)
  // while the face UVs keep the original cube size. `mirror` mirrors the UVs
  // for the left arm and the left leg, as the player model does.
  function boxMesh(w, h, d, u, v, tw, th, inflate, mirror) {
    inflate = inflate || 0;
    var key = [w, h, d, u, v, tw, th, inflate, mirror ? 1 : 0].join(',');
    if (meshCache[key]) return meshCache[key];
    var hx = (w + inflate * 2) / 2, hy = (h + inflate * 2) / 2, hz = (d + inflate * 2) / 2;
    var vertices = [];
    var indices = [];
    function face(corners, uv) {
      if (mirror) uv = [uv[2], uv[1], uv[0], uv[3]];
      var nx = 0, ny = 0, nz = 0;
      // Normal from the first triangle's cross product.
      var ax = corners[1][0] - corners[0][0], ay = corners[1][1] - corners[0][1], az = corners[1][2] - corners[0][2];
      var bx = corners[2][0] - corners[0][0], by = corners[2][1] - corners[0][1], bz = corners[2][2] - corners[0][2];
      nx = ay * bz - az * by; ny = az * bx - ax * bz; nz = ax * by - ay * bx;
      var len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      var start = vertices.length / 8;
      // Corners are BL, BR, TR, TL in the face's own view. UV is given as
      // [uLeft, vTop, uRight, vBottom] in pixels.
      var uvPx = [[uv[0], uv[3]], [uv[2], uv[3]], [uv[2], uv[1]], [uv[0], uv[1]]];
      corners.forEach(function (corner, index) {
        vertices.push(corner[0], corner[1], corner[2], nx, ny, nz, uvPx[index][0] / tw, uvPx[index][1] / th);
      });
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
    // Side rects. +X is the character's left side (texture right of the front
    // face), -X is the character's right side. Mirroring swaps the two and
    // flips U on every face, like the vanilla mirrored cube.
    var sidePosX = [u + d + w, v + d, u + d + w + d, v + d + h];
    var sideNegX = [u, v + d, u + d, v + d + h];
    var right = mirror ? sideNegX : sidePosX;
    var left = mirror ? sidePosX : sideNegX;
    // front (+Z)
    face([[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [u + d, v + d, u + d + w, v + d + h]);
    // back (-Z)
    face([[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], [u + d + w + d, v + d, u + d + w + d + w, v + d + h]);
    // +X (character's left side)
    face([[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], right);
    // -X (character's right side)
    face([[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], left);
    // top (+Y)
    face([[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [u + d, v, u + d + w, v + d]);
    // bottom (-Y)
    face([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], [u + d + w, v, u + d + w + w, v + d]);
    var mesh = createMesh(vertices, indices);
    meshCache[key] = mesh;
    return mesh;
  }

  // A cube whose every face shows the whole texture, for block previews.
  function fullCubeMesh(size) {
    var key = 'fullcube,' + size;
    if (meshCache[key]) return meshCache[key];
    var h = size / 2;
    var vertices = [];
    var indices = [];
    function face(corners, normal) {
      var start = vertices.length / 8;
      var uvs = [[0, 1], [1, 1], [1, 0], [0, 0]];
      corners.forEach(function (corner, index) {
        vertices.push(corner[0], corner[1], corner[2], normal[0], normal[1], normal[2], uvs[index][0], uvs[index][1]);
      });
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
    face([[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]], [0, 0, 1]);
    face([[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]], [0, 0, -1]);
    face([[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]], [1, 0, 0]);
    face([[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]], [-1, 0, 0]);
    face([[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]], [0, 1, 0]);
    face([[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]], [0, -1, 0]);
    var mesh = createMesh(vertices, indices);
    meshCache[key] = mesh;
    return mesh;
  }

  // A flat quad that faces the camera (+Z), for item sprites.
  function planeMesh(size) {
    var key = 'plane,' + size;
    if (meshCache[key]) return meshCache[key];
    var h = size / 2;
    var vertices = [
      -h, -h, 0, 0, 0, 1, 0, 1, h, -h, 0, 0, 0, 1, 1, 1,
      h, h, 0, 0, 0, 1, 1, 0, -h, h, 0, 0, 0, 1, 0, 0
    ];
    var mesh = createMesh(vertices, [0, 1, 2, 0, 2, 3]);
    meshCache[key] = mesh;
    return mesh;
  }

  // Build a real 3D item from its pixel sprite. Each opaque pixel becomes a
  // thin cube, so the sword has a front, a back and visible edges. Animated
  // item files (16x48 pearls, 16x128 apples) keep several frames in a column;
  // only the first square frame is used. Tools pivot at the bottom of the
  // handle, while upright items pivot at the bottom centre of the sprite.
  function heldItemMesh(source, texture, pose) {
    var sw = source.naturalWidth || source.width || 16;
    var sh = source.naturalHeight || source.height || 16;
    var frame = Math.min(sw, sh);
    var grid = frame >= 32 ? 32 : 16;
    pose = pose === 'item' ? 'item' : 'tool';
    var key = 'helditem,' + (textureIds.get(texture) || 0) + ',' + grid + ',' + pose;
    if (meshCache[key]) return meshCache[key];
    var sample = pixelCanvas(grid, grid);
    var sg = sample.getContext('2d');
    sg.imageSmoothingEnabled = false;
    try { sg.drawImage(source, 0, 0, frame, frame, 0, 0, grid, grid); } catch (error) { /* ignore */ }
    var pixels = null;
    try { pixels = sg.getImageData(0, 0, grid, grid).data; } catch (error) { pixels = null; }
    var solid = [];
    var maxY = -1, minX = grid, maxX = -1;
    if (pixels) {
      for (var py = 0; py < grid; py += 1) {
        for (var px = 0; px < grid; px += 1) {
          if (pixels[(py * grid + px) * 4 + 3] > 32) {
            solid.push([px, py]);
            if (py > maxY) maxY = py;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
          }
        }
      }
    }
    if (!solid.length) {
      solid.push([grid - 1, 0], [0, grid - 1]);
      maxY = grid - 1; minX = 0; maxX = grid - 1;
    }
    var pivotX = grid / 2;
    if (pose === 'tool') {
      var pivotCount = 0;
      pivotX = 0;
      solid.forEach(function (cellPos) {
        if (cellPos[1] >= maxY - 1) { pivotX += cellPos[0] + 0.5; pivotCount += 1; }
      });
      pivotX = pivotCount ? pivotX / pivotCount : grid / 2;
    } else {
      pivotX = (minX + maxX + 1) / 2;
    }
    var size = 12;
    var cell = size / grid;
    var depth = size / 16;
    var hz = depth / 2;
    var vertices = [];
    var indices = [];
    function quad(points, normal, u, v) {
      var start = vertices.length / 8;
      points.forEach(function (p) {
        vertices.push(p[0], p[1], p[2], normal[0], normal[1], normal[2], u, v);
      });
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
    solid.forEach(function (cellPos) {
      var cx = cellPos[0], cy = cellPos[1];
      var x0 = (cx - pivotX) * cell, x1 = x0 + cell;
      var y0 = (maxY - cy) * cell, y1 = y0 + cell;
      var z0 = -hz, z1 = hz;
      // UVs cover only the first frame, not the whole animation strip.
      var u = ((cx + 0.5) / grid) * (frame / sw);
      var v = ((cy + 0.5) / grid) * (frame / sh);
      quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], u, v);
      quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], u, v);
      quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], u, v);
      quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], u, v);
      quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], u, v);
      quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], u, v);
    });
    var mesh = createMesh(vertices, indices);
    meshCache[key] = mesh;
    return mesh;
  }

  function groundMesh(width, depth) {
    var key = 'ground,' + width + ',' + depth;
    if (meshCache[key]) return meshCache[key];
    var vertices = [
      -width / 2, 0, depth / 2, 0, 1, 0, 0, 1, width / 2, 0, depth / 2, 0, 1, 0, 1, 1,
      width / 2, 0, -depth / 2, 0, 1, 0, 1, 0, -width / 2, 0, -depth / 2, 0, 1, 0, 0, 0
    ];
    var mesh = createMesh(vertices, [0, 1, 2, 0, 2, 3]);
    meshCache[key] = mesh;
    return mesh;
  }

  function makeTexture(source) {
    var texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // UVs in this file are top-down, the same way PNG rows are stored, so the
    // image is uploaded without a vertical flip. Flipping here moved every
    // armour face onto the transparent atlas margin.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textureIds.set(texture, ++textureSeq);
    return texture;
  }

  function glowPlaneTexture() {
    if (glowTexture) return glowTexture;
    var c = pixelCanvas(128, 128);
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.2)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    glowTexture = makeTexture(c);
    glowMesh = groundMesh(120, 80);
    return glowTexture;
  }

  // ---- Matrices ----

  function perspective(fieldOfView, aspect, near, far) {
    var f = 1 / Math.tan(fieldOfView / 2);
    var nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }

  function normalize3(v) {
    var len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  function lookAt(eye, center, up) {
    var z = normalize3([eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]]);
    var x = normalize3(cross(up, z));
    var y = cross(z, x);
    return [
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
    ];
  }

  function modelMatrix(x, y, z, rotY, scale, rotX, rotZ) {
    var s = scale || 1;
    var cy = Math.cos(rotY || 0), sy = Math.sin(rotY || 0);
    var cx = Math.cos(rotX || 0), sx = Math.sin(rotX || 0);
    var cz = Math.cos(rotZ || 0), sz = Math.sin(rotZ || 0);
    // R = Ry * Rx * Rz, written column-major for WebGL.
    var m00 = (cy * cz + sy * sx * sz) * s;
    var m01 = (-cy * sz + sy * sx * cz) * s;
    var m02 = (sy * cx) * s;
    var m10 = (cx * sz) * s;
    var m11 = (cx * cz) * s;
    var m12 = (-sx) * s;
    var m20 = (-sy * cz + cy * sx * sz) * s;
    var m21 = (sy * sz + cy * sx * cz) * s;
    var m22 = (cy * cx) * s;
    return [m00, m10, m20, 0, m01, m11, m21, 0, m02, m12, m22, 0, x, y, z, 1];
  }

  function bindMesh(mesh) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    var stride = 8 * 4;
    gl.enableVertexAttribArray(attr.position);
    gl.vertexAttribPointer(attr.position, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(attr.normal);
    gl.vertexAttribPointer(attr.normal, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(attr.uv);
    gl.vertexAttribPointer(attr.uv, 2, gl.FLOAT, false, stride, 24);
  }

  function drawCall(mesh, texture, tint, x, y, z, rotY, scale, light, rotX, rotZ) {
    gl.useProgram(program);
    gl.uniformMatrix4fv(uni.model, false, new Float32Array(modelMatrix(x, y, z, rotY, scale, rotX, rotZ)));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uni.tex, 0);
    gl.uniform4f(uni.tint, tint[0], tint[1], tint[2], tint[3] === undefined ? 1 : tint[3]);
    gl.uniform1f(uni.light, light === undefined ? 1 : light);
    bindMesh(mesh);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  // ---- Texture lookup ----

  function actualRole(role) { return Boolean(state.actual[role]); }

  function getTex(role, sampleFactory) {
    var key = role;
    if (state.textures[key]) return state.textures[key];
    var source = state.sources[key];
    var isActual = Boolean(source);
    if (!source) source = sampleFactory ? sampleFactory() : sampleBlockCanvas('stone');
    var entry = { texture: makeTexture(source), actual: isActual, source: source };
    state.textures[key] = entry;
    return entry;
  }

  function armorTextures(material) {
    if (material === 'block') {
      var blockRole = Object.keys(state.actual).filter(function (role) { return role.indexOf('block_') === 0; })[0];
      var blockSource = blockRole ? state.sources[blockRole] : sampleBlockCanvas('stone');
      var actual = Boolean(blockRole);
      var key = 'armorblock';
      if (!state.textures[key]) {
        var tiled = pixelCanvas(64, 32);
        var g = tiled.getContext('2d');
        for (var y = 0; y < 32; y += 16) for (var x = 0; x < 64; x += 16) g.drawImage(blockSource, x, y, 16, 16);
        state.textures[key] = { texture: makeTexture(tiled), actual: actual, source: tiled };
      }
      var entry = state.textures[key];
      return { one: entry, two: entry, actual: entry.actual };
    }
    var roleOne = 'armor_' + material + '_1';
    var roleTwo = 'armor_' + material + '_2';
    var hasOne = actualRole(roleOne);
    var hasTwo = actualRole(roleTwo);
    if (!hasOne && !hasTwo) {
      // Use sample art only when the pack has no layer for this material.
      var sampleOne = getTex(roleOne, function () { return sampleArmourCanvas(1); });
      var sampleTwo = getTex(roleTwo, function () { return sampleArmourCanvas(2); });
      return { one: sampleOne, two: sampleTwo, actual: false };
    }
    // Draw only the layers the pack provides, so one-layer armour never mixes
    // in sample leggings or a sample chestplate.
    var one = hasOne ? getTex(roleOne) : null;
    var two = hasTwo ? getTex(roleTwo) : null;
    return { one: one, two: two, actual: true };
  }

  // A part of a figure, given as an offset from the figure centre. The frame
  // loop adds the figure angle and orbits these offsets around that centre.
  function partCall(base, mesh, texture, tint, ox, oy, oz) {
    return {
      part: true, fx: base.x || 0, fz: base.z || 0, lx: ox, ly: oy, lz: oz,
      mesh: mesh, texture: texture, tint: tint,
      rot: base.rot || 0, scale: base.scale || 1
    };
  }

  function figureCalls(base) {
    var calls = [];
    function add(mesh, texture, tint, ox, oy, oz) {
      calls.push(partCall(base, mesh, texture, tint, ox, oy, oz));
    }
    var t = base.tint || [1, 1, 1];
    var tint = [t[0], t[1], t[2], 1];
    // HD armour PNGs (for example 128x64 in 32x packs) map their full image
    // onto the standard 64x32 layout, so the UVs stay in 64x32 units.
    var tw = 64, th = 32;
    var one = base.one && base.one.texture;
    var two = base.two && base.two.texture;
    // Draw only the layers this material has. One-layer armour shows just its
    // own pieces; a missing layer never borrows grey sample armour.
    if (one) {
      // Head: layer 1 helmet (0,0), inflated 1 px like the vanilla armour rig.
      add(boxMesh(8, 8, 8, 0, 0, tw, th, 1), one, tint, 0, 28, 0);
      // Body: layer 1 chestplate (16,16) inflated 1 px.
      add(boxMesh(8, 12, 4, 16, 16, tw, th, 1), one, tint, 0, 18, 0);
      // Arms: layer 1 (40,16) inflated 1 px; the left arm is mirrored.
      add(boxMesh(4, 12, 4, 40, 16, tw, th, 1), one, tint, -6, 18, 0);
      add(boxMesh(4, 12, 4, 40, 16, tw, th, 1, true), one, tint, 6, 18, 0);
      // Boots: layer 1 (0,16) inflated 1 px; the left leg is mirrored.
      add(boxMesh(4, 12, 4, 0, 16, tw, th, 1), one, tint, -2, 6, 0);
      add(boxMesh(4, 12, 4, 0, 16, tw, th, 1, true), one, tint, 2, 6, 0);
    }
    if (two) {
      // Layer 2 body trim sits at 0.5 px, inside the layer 1 chestplate.
      add(boxMesh(8, 12, 4, 16, 16, tw, th, 0.5), two, tint, 0, 18, 0);
      // Layer 2 leggings (0,16) at 0.5 px; the left leg is mirrored.
      add(boxMesh(4, 12, 4, 0, 16, tw, th, 0.5), two, tint, -2, 6, 0);
      add(boxMesh(4, 12, 4, 0, 16, tw, th, 0.5, true), two, tint, 2, 6, 0);
    }
    return calls;
  }

  // A full Steve player skin, normalised to 64x64 (modern) or 64x32 (classic).
  function steveCalls(base) {
    var calls = [];
    var source = base.source;
    var tw = source.width || 64, th = source.height || 64;
    var modern = th >= 64;
    // Slim (Alex) skins use 3-pixel arms; classic skins use 4-pixel arms.
    var armW = base.slim ? 3 : 4;
    var armX = 4 + armW / 2;
    var tint = [1, 1, 1, 1];
    function add(mesh, ox, oy, oz) {
      calls.push(partCall(base, mesh, base.texture, tint, ox, oy, oz));
    }
    add(boxMesh(8, 8, 8, 0, 0, tw, th), 0, 28, 0);
    add(boxMesh(8, 12, 4, 16, 16, tw, th), 0, 18, 0);
    add(boxMesh(armW, 12, 4, 40, 16, tw, th), -armX, 18, 0);
    // Classic 64x32 skins share the right-limb UVs for the left limbs, so those
    // must be mirrored. 64x64 skins have their own left-limb regions.
    add(boxMesh(armW, 12, 4, modern ? 32 : 40, modern ? 48 : 16, tw, th, 0, !modern), armX, 18, 0);
    add(boxMesh(4, 12, 4, 0, 16, tw, th), -2, 6, 0);
    add(boxMesh(4, 12, 4, modern ? 16 : 0, modern ? 48 : 16, tw, th, 0, !modern), 2, 6, 0);
    if (modern) {
      // Outer skin layer (hat, jacket, sleeves, trousers), 0.25 px shells.
      add(boxMesh(8, 8, 8, 32, 0, tw, th, 0.5), 0, 28, 0);
      add(boxMesh(8, 12, 4, 16, 32, tw, th, 0.25), 0, 18, 0);
      add(boxMesh(armW, 12, 4, 40, 32, tw, th, 0.25), -armX, 18, 0);
      add(boxMesh(armW, 12, 4, 48, 48, tw, th, 0.25), armX, 18, 0);
      add(boxMesh(4, 12, 4, 0, 32, tw, th, 0.25), -2, 6, 0);
      add(boxMesh(4, 12, 4, 0, 48, tw, th, 0.25), 2, 6, 0);
    }
    return calls;
  }

  // Scale a skin to the standard size so HD skins map with 64-unit UVs.
  function normalizedSkin(source) {
    var w = source.naturalWidth || source.width || 64;
    var h = source.naturalHeight || source.height || 32;
    // Modern skins are square (64x64 or 128x128); classic skins are 2:1.
    var modern = h >= w;
    var height = modern ? 64 : 32;
    var c = pixelCanvas(64, height);
    var g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(source, 0, 0, 64, height);
    return c;
  }

  // Slim 64x64 skins leave columns 54-55 of the right arm unwrap clear.
  // Classic skins fill those 24 pixels.
  function detectSlimSkin(canvas) {
    if (canvas.height < 64) return false;
    try {
      var pixels = canvas.getContext('2d').getImageData(54, 20, 2, 12).data;
      var clear = 0;
      for (var i = 3; i < pixels.length; i += 4) {
        if (pixels[i] < 16) clear += 1;
      }
      return clear >= 18;
    } catch (error) {
      return false;
    }
  }

  function resolvedSkin() {
    if (state.skin === 'steve' || state.skin === 'alex') return state.skin;
    if (state.sources.entity_steve) return 'steve';
    if (state.sources.entity_alex) return 'alex';
    return 'steve';
  }

  // Player skin shown under the armour: Steve or Alex. The pack's own skin is
  // used when it has one; otherwise a built-in sample skin fills the gap.
  function baseSkinEntry() {
    var choice = resolvedSkin();
    var key = 'base_skin_' + choice;
    if (state.textures[key]) return state.textures[key];
    var own = choice === 'alex' ? state.sources.entity_alex : state.sources.entity_steve;
    var source = own || (choice === 'alex' ? sampleAlexCanvas() : sampleSteveCanvas());
    var flatSkin = normalizedSkin(source);
    // entity_alex is slim by definition; another skin file counts as slim only
    // when its arm texture has the narrow layout.
    var slim = choice === 'alex' ? true : (own ? detectSlimSkin(flatSkin) : false);
    var label = own
      ? (choice === 'alex' ? 'this pack\'s Alex skin' : (slim ? 'this pack\'s slim player skin' : 'this pack\'s Steve skin'))
      : (choice === 'alex' ? 'sample Alex skin' : 'sample Steve skin');
    state.textures[key] = { texture: makeTexture(flatSkin), actual: Boolean(own), source: flatSkin, slim: slim, label: label };
    return state.textures[key];
  }

  function syncPreviewUrl() {
    if (!standalone || !window.history || typeof window.history.replaceState !== 'function') return;
    var url = new URL(window.location.href);
    url.searchParams.set('scene', state.scene);
    url.searchParams.set('skin', state.skin);
    url.searchParams.set('armour', state.material);
    url.searchParams.set('held', state.held);
    url.searchParams.set('angle', Number(state.angle).toFixed(3));
    url.searchParams.set('rotate', state.autoRotate ? '1' : '0');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }

  function updateRotateButton() {
    if (!rotateBtn) return;
    rotateBtn.classList.toggle('on', state.autoRotate);
    rotateBtn.setAttribute('aria-pressed', String(state.autoRotate));
    rotateBtn.textContent = 'Auto-rotate ' + (state.autoRotate ? 'on' : 'off');
  }

  function stopAutoRotate() {
    if (!state.autoRotate) return;
    state.autoRotate = false;
    updateRotateButton();
  }

  // Update the selected state of one button group on the standalone preview.
  function updateButtons(attribute, active) {
    if (!standalone) return;
    document.querySelectorAll('[' + attribute + ']').forEach(function (button) {
      var on = button.getAttribute(attribute) === active;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
  }

  function applySkin(skin) {
    state.skin = skin;
    updateButtons('data-skin', resolvedSkin());
    syncPreviewUrl();
  }

  function applyMaterial(material) {
    state.material = material;
    updateButtons('data-armour', material);
    syncPreviewUrl();
  }

  function applyHeld(held) {
    state.held = held;
    updateButtons('data-held', held);
    syncPreviewUrl();
  }

  // Tools and diagonal sprites turn with the handle. Upright items (food,
  // pearls, buckets, helmets and bows) stay upright in the hand.
  function heldItemPose(role) {
    if (/_(sword|pickaxe|axe|shovel|hoe)$/.test(role)) return 'tool';
    return role === 'arrow' || role === 'golden_carrot' || role === 'fishing_rod' || role === 'shears' ? 'tool' : 'item';
  }

  function heldCall(figureX, scale, role, entry) {
    var pose = heldItemPose(role);
    var tool = pose === 'tool';
    var call = partCall(
      { x: figureX, z: 0, rot: 0, scale: scale },
      heldItemMesh(entry.source, entry.texture, pose), entry.texture, [1, 1, 1, 1],
      (tool ? -4.95 : -5.25) / scale,
      (tool ? 9.5 : 8.8) / scale,
      (tool ? 2.7 : 3.0) / scale
    );
    if (tool) {
      call.localRot = 0.42; call.rx = 0.14; call.rz = 0.95;
    } else {
      call.localRot = 0.22; call.rx = 0.06; call.rz = 0.12;
    }
    call.meshScale = 1; call.light = 1;
    return call;
  }

  // ---- Build the draw list for a scene ----

  function buildScene() {
    if (!gl || !state.ready) return;
    state.calls = [];
    var scene = state.scene;
    var material = state.material;
    var armour = armorTextures(material);
    var needed = 0, matched = 0;
    var actualNames = [];
    var missingNames = [];
    var label = '';
    var table = [];
    var captionTitleValue = '';
    var captionBodyValue = '';

    function figure(x, z, rot, scale, tint) {
      var skin = baseSkinEntry();
      var skinCalls = steveCalls({ texture: skin.texture, source: skin.source, slim: skin.slim, x: x, z: z, rot: rot, scale: scale });
      var shells = figureCalls({ one: armour.one, two: armour.two, x: x, z: z, rot: rot, scale: scale, tint: tint });
      return skinCalls.concat(shells);
    }

    function countArmour() {
      needed += 2;
      if (armour.actual && armour.one) { matched += 1; actualNames.push('armour layer 1'); }
      else missingNames.push('armour layer 1');
      if (armour.actual && armour.two) { matched += 1; actualNames.push('armour layer 2'); }
      else missingNames.push('armour layer 2');
    }

    if (scene === 'hotbar') {
      // Each figure is 18 units wide with inflated armour arms. At 0.64 scale
      // that is 11.5 units; 12.6 units of spacing leaves a clear gap between
      // every model and keeps the outer two inside the stage.
      var xs = [-37.8, -25.2, -12.6, 0, 12.6, 25.2, 37.8];
      var zs = [1.2, -0.6, 0.4, 0, -0.4, 0.4, 1.0];
      for (var i = 0; i < xs.length; i += 1) {
        var tint = armour.actual ? (i === 3 ? [1, 1, 1] : LINE_TINTS[i].map(function (v) { return 0.62 + v * 0.38; })) : [ARMOUR_COLORS[material][0] * (i === 3 ? 1 : 0.7), ARMOUR_COLORS[material][1] * (i === 3 ? 1 : 0.7), ARMOUR_COLORS[material][2] * (i === 3 ? 1 : 0.7)];
        state.calls = state.calls.concat(figure(xs[i], zs[i], (i - 3) * 0.05, 0.64, tint));
      }
      countArmour();
      ITEM_ROLES.forEach(function (role) {
        needed += 1;
        if (actualRole('item_' + role)) { matched += 1; actualNames.push(role.replace(/_/g, ' ')); }
        else missingNames.push(role.replace(/_/g, ' '));
      });
      label = ARMOUR_LABELS[material] + ' armour and the hotbar';
      captionTitleValue = label + ' from this pack';
      captionBodyValue = (matched ? matched + ' of ' + needed + ' textures in this scene come from the pack.' : 'No model textures for this scene were found in the pack. Sample art is shown.') + ' Drag the stage to turn the models.';
    } else if (scene === 'armour') {
      // Three models, spaced by more than their 18-unit arm span at 1.15
      // scale (20.7 units), so the inflated armour shells do not touch.
      [-26, 0, 26].forEach(function (x, index) {
        var t = [1, 1, 1];
        if (!armour.actual) t = ARMOUR_COLORS[material];
        if (index !== 1 && armour.actual) t = [0.88 + index * 0.04, 0.88 + index * 0.04, 0.9];
        state.calls = state.calls.concat(figure(x, index === 1 ? 0 : -1, index === 1 ? 0 : (index - 1) * 0.22, 1.15, t));
      });
      countArmour();
      captionTitleValue = ARMOUR_LABELS[material] + ' armour model';
      captionBodyValue = armour.actual
        ? 'The head, body, arms and legs use this pack\'s armour textures where its archive has them.'
        : 'This material was not found in the pack, so sample art is shown with the material colour.';
    } else if (scene === 'items') {
      // Two rows of sprites: tools and gear on top, food and useful items below.
      var cols = 7;
      var spacing = 10.5;
      ITEM_ROLES.forEach(function (role, index) {
        var row = Math.floor(index / cols);
        var col = index % cols;
        var rowCount = Math.min(cols, ITEM_ROLES.length - row * cols);
        var startX = -((rowCount - 1) * spacing) / 2;
        var key = 'item_' + role;
        var entry = getTex(key, function () { return sampleItemCanvas(role); });
        if (entry.actual) { matched += 1; actualNames.push(role.replace(/_/g, ' ')); }
        else missingNames.push(role.replace(/_/g, ' '));
        needed += 1;
        state.calls.push({
          mesh: planeMesh(8.6), texture: entry.texture, tint: [1, 1, 1, 1],
          x: startX + col * spacing, y: 21.5 - row * 9.5, z: 0,
          rot: (col - (rowCount - 1) / 2) * -0.04, scale: 1, light: 0
        });
      });
      captionTitleValue = 'Items from this pack';
      captionBodyValue = matched + ' of ' + ITEM_ROLES.length + ' item textures were found in the pack. Missing items use sample sprites.';
    } else if (scene === 'squad') {
      // Six models in a row. Every model wears the selected armour material
      // and holds one item from the selected held group.
      var squadXs = [-41.25, -24.75, -8.25, 8.25, 24.75, 41.25];
      var squadScale = 0.78;
      var heldSet = HELD_SETS[state.held] || HELD_SETS.swords;
      countArmour();
      squadXs.forEach(function (x, index) {
        // Base skin sits inside the inflated armour shells. Transparent helmet
        // and armour pixels show the face and skin through them.
        state.calls = state.calls.concat(figure(x, 0, 0, squadScale, [1, 1, 1]));
        var role = heldSet.roles[index];
        var entry = getTex('item_' + role, function () { return sampleItemCanvas(role); });
        needed += 1;
        if (entry.actual) { matched += 1; actualNames.push(role.replace(/_/g, ' ')); }
        else missingNames.push(role.replace(/_/g, ' '));
        state.calls.push(heldCall(x, squadScale, role, entry));
      });
      label = ARMOUR_LABELS[material] + ' armour squad';
      captionTitleValue = label + ' from this pack';
      captionBodyValue = matched + ' of ' + needed + ' textures in this scene come from the pack. Six models wear ' + ARMOUR_LABELS[material].toLowerCase() + ' armour and hold ' + heldSet.caption + '. Pick an armour material or held item group to swap the textures. Drag the stage to turn the models.';
    } else {
      var blockRoles = Object.keys(state.actual).filter(function (role) { return role.indexOf('block_') === 0; }).slice(0, 5);
      var samples = ['grass', 'stone', 'planks', 'dirt', 'cobble'];
      if (!blockRoles.length) blockRoles = samples.map(function (name) { return 'block_' + name; });
      while (blockRoles.length < 5) blockRoles.push('sample_' + blockRoles.length);
      blockRoles.forEach(function (role, index) {
        var isActual = actualRole(role);
        var entry;
        if (isActual) entry = getTex(role);
        else entry = { texture: makeTexture(sampleBlockCanvas(samples[index % samples.length])), actual: false };
        if (isActual) { matched += 1; actualNames.push(role.replace(/^block_/, '').replace(/_/g, ' ')); }
        else { missingNames.push(samples[index % samples.length] + ' block'); }
        needed += 1;
        state.calls.push({ mesh: fullCubeMesh(11), texture: entry.texture, tint: [1, 1, 1, 1], x: (index - 2) * 15, y: 5.5, z: 0, rot: -0.35, scale: 1, light: 1, spin: true });
      });
      captionTitleValue = 'Blocks from this pack';
      captionBodyValue = matched + ' of 5 block textures in this scene come from the pack. Other slots use sample blocks.';
    }

    if (techBox) {
      table = [
        ['Pack textures', actualNames.length ? actualNames.slice(0, 6).join(', ') + (actualNames.length > 6 ? ' +' + (actualNames.length - 6) + ' more' : '') : 'None used in this scene'],
        ['Matched', matched + ' / ' + needed],
        ['Scene', scene]
      ];
      if (scene === 'hotbar' || scene === 'armour' || scene === 'squad') {
        table.push(['Skin', baseSkinEntry().label]);
      }
      techBox.replaceChildren();
      table.forEach(function (row) {
        var chip = document.createElement('span');
        chip.textContent = row[0] + ': ' + row[1];
        techBox.appendChild(chip);
      });
    }
    if (captionTitle) captionTitle.textContent = captionTitleValue;
    if (captionText) captionText.textContent = captionBodyValue;
    if (typeof options.onCaption === 'function') {
      options.onCaption({ title: captionTitleValue, text: captionBodyValue, matched: matched, needed: needed, actual: matched > 0, scene: scene, used: actualNames.slice(), missing: missingNames.slice() });
    }
    updateOverlay();
    updateButtons('data-skin', resolvedSkin());
  }

  // The item strip that sits over the hotbar scene. It only shows item files
  // that really came from the pack.
  function updateOverlay() {
    if (!itemBox) return;
    var top = itemBox.querySelector('[data-item-row="top"]');
    var bottom = itemBox.querySelector('[data-item-row="bottom"]');
    top.replaceChildren(); bottom.replaceChildren();
    var urls = [];
    ITEM_ROLES.forEach(function (role) { if (state.actual['item_' + role]) urls.push(state.actual['item_' + role].url); });
    urls.slice(0, 10).forEach(function (url, index) {
      var img = document.createElement('img');
      img.src = url; img.alt = '';
      img.style.transform = 'rotate(' + ((index % 3) - 1) * 22 + 'deg)';
      top.appendChild(img);
    });
    urls.slice(0, 7).forEach(function (url, index) {
      var img = document.createElement('img');
      img.src = url; img.alt = '';
      img.style.transform = 'rotate(' + ((index % 3) - 1) * 10 + 'deg)';
      bottom.appendChild(img);
    });
  }

  // ---- Camera and frame loop ----

  var cameraByScene = {
    hotbar: { target: [0, 11.2, 0], dist: 101, elev: 0.1, fov: 28 },
    armour: { target: [0, 18.4, 0], dist: 108, elev: 0.1, fov: 28 },
    items: { target: [0, 17, 0], dist: 95, elev: 0.02, fov: 28 },
    blocks: { target: [0, 7, 0], dist: 92, elev: 0.28, fov: 28 },
    squad: { target: [-1.3, 12.6, 0], dist: 116, elev: 0.12, fov: 28 }
  };

  function resizeCanvas() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    var h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function frame() {
    if (gl && state.ready) {
      resizeCanvas();
      var width = canvas.width, height = canvas.height;
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      var cam = cameraByScene[state.scene] || cameraByScene.hotbar;
      var aspect = width / Math.max(1, height);
      // Narrow portrait stages need the camera further back to keep the row in frame.
      var dist = cam.dist * (aspect < 1.45 ? 1.18 : 1);
      if (canvas.clientWidth < 560) dist *= 1.12;
      var eye = [cam.target[0], cam.target[1] + Math.sin(cam.elev) * dist, cam.target[2] + Math.cos(cam.elev) * dist];
      var view = lookAt(eye, cam.target, [0, 1, 0]);
      var proj = perspective((cam.fov * Math.PI) / 180, aspect, 1, 400);
      gl.useProgram(program);
      gl.uniformMatrix4fv(uni.proj, false, new Float32Array(proj));
      gl.uniformMatrix4fv(uni.view, false, new Float32Array(view));

      // Soft floor glow first, under the models.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      var glow = glowPlaneTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, glow);
      gl.uniform4f(uni.tint, 0.75, 0.72, 0.8, 0.75);
      gl.uniform1f(uni.light, 0);
      gl.uniformMatrix4fv(uni.model, false, new Float32Array(modelMatrix(0, 0.15, 0, 0, state.scene === 'armour' ? 0.72 : 1)));
      bindMesh(glowMesh);
      gl.drawElements(gl.TRIANGLES, glowMesh.count, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      state.calls.forEach(function (call) {
        if (call.part) {
          // Rigid figure rotation: every part orbits the figure centre and then
          // turns by the same angle, so head, armour and weapon stay together.
          var figRot = call.rot + state.angle;
          var c = Math.cos(figRot), s = Math.sin(figRot);
          var x = call.fx + (call.lx * c + call.lz * s) * call.scale;
          var y = call.ly * call.scale;
          var z = call.fz + (-call.lx * s + call.lz * c) * call.scale;
          drawCall(call.mesh, call.texture, call.tint, x, y, z, figRot + (call.localRot || 0), call.meshScale || call.scale, call.light, call.rx, call.rz);
        } else {
          drawCall(call.mesh, call.texture, call.tint, call.x, call.y, call.z, (call.rot || 0) + (call.spin ? state.angle : 0), call.scale, call.light, call.rx, call.rz);
        }
      });
      if (state.autoRotate && !state.dragging) state.angle += 0.006;
    }
    window.requestAnimationFrame(frame);
  }

  // ---- Data loading and texture preparation ----

  function cropItemSheet(image) {
    Object.keys(ITEM_SPRITES).forEach(function (name) {
      var role = 'item_' + name;
      if (state.sources[role]) return;
      var c = pixelCanvas(16, 16);
      var g = c.getContext('2d');
      var sprite = ITEM_SPRITES[name];
      // Legacy sheets are 256x256 with 16px sprites. A larger sheet scales by
      // its real cell size so the right square is cut.
      var cell = image.width / 16;
      g.imageSmoothingEnabled = false;
      try { g.drawImage(image, sprite[0] * cell, sprite[1] * cell, cell, cell, 0, 0, 16, 16); } catch (error) { return; }
      state.sources[role] = c;
      state.actual[role] = { url: c.toDataURL('image/png'), name: name };
    });
  }

  async function prepareTextures(info) {
    var actual = info.textures || [];
    actual.forEach(function (item) {
      if (!item || !item.role || !item.url) return;
      state.actual[item.role] = { url: item.url, name: item.name || item.role };
    });
    var roles = Object.keys(state.actual);
    for (var i = 0; i < roles.length; i += 1) {
      var role = roles[i];
      if (role === 'items_sheet') continue;
      try {
        var image = await loadImage(state.actual[role].url);
        state.sources[role] = image;
      } catch (error) {
        delete state.actual[role];
      }
    }
    if (state.sources.items_sheet) cropItemSheet(state.sources.items_sheet);
    // If the sheet was the only item source, add roles to the actual map.
    if (state.sources.items_sheet) {
      Object.keys(ITEM_SPRITES).forEach(function (name) {
        if (state.sources['item_' + name] && !state.actual['item_' + name]) {
          state.actual['item_' + name] = { url: state.sources['item_' + name].toDataURL('image/png'), name: name };
        }
      });
    }
    // Ground glow texture is built once.
    glowPlaneTexture();
    state.textures = {};
  }

  function updateFacts(info) {
    document.getElementById('pvTextureCount').textContent = info.textureCount ? Number(info.textureCount).toLocaleString() : '0';
    // The pack's own stated resolution wins over the most common PNG width,
    // because item textures are usually 16x even in a 32x pack.
    document.getElementById('pvResolution').textContent = state.info.pack.resolution || (info.resolutions && info.resolutions[0]) || '—';
    document.getElementById('pvPackVersion').textContent = (info.manifest && info.manifest.version) || 'Not set';
    document.getElementById('pvGameVersion').textContent = (info.manifest && info.manifest.minEngine) ? info.manifest.minEngine + '+' : 'Not set';
    var failed = (info.checks || []).filter(function (check) { return !check.ok; });
    var checkEl = document.getElementById('pvCheckState');
    checkEl.textContent = failed.length ? failed.length + ' item' + (failed.length === 1 ? '' : 's') + ' to review' : '✓ Compatible';
    checkEl.style.color = failed.length ? '#fde68a' : '#86efac';
  }

  function showError(message) {
    if (loading) loading.hidden = true;
    if (errorBox) errorBox.hidden = false;
    if (errorMessage) errorMessage.textContent = message;
    if (captionTitle) captionTitle.textContent = 'Preview is not available';
    if (captionText) captionText.textContent = message;
    if (typeof options.onError === 'function') options.onError(message);
  }

  async function start() {
    if (!initGL()) {
      showError('This browser could not start WebGL, so the 3D models cannot draw here. The pack page still has the thumbnail and download.');
      return false;
    }
    window.requestAnimationFrame(frame);

    var response;
    try {
      response = await fetch('/studio/api/packs/' + encodeURIComponent(packId) + '/preview', { cache: 'no-store' });
    } catch (error) {
      showError('The preview data could not be loaded. Check your connection and try again.');
      return false;
    }
    var info = await response.json().catch(function () { return null; });
    if (!response.ok || !info) {
      showError((info && info.error) || 'This pack could not be read for preview.');
      return false;
    }
    state.info = info;
    if (standalone) updateFacts(info);
    if (!info.ok && !(info.textures || []).length) {
      // The models still draw with sample art, but the message tells the truth.
      setStatus(info.error || 'The pack file could not be read.');
    }
    await prepareTextures(info);
    state.ready = true;
    if (loading) loading.hidden = true;
    buildScene();
    return true;
  }

  // ---- Controls ----

  function selectScene(scene) {
    state.scene = scene;
    if (stage) stage.setAttribute('data-scene', scene);
    if (standalone) {
      document.querySelectorAll('[data-scene]').forEach(function (button) {
        if (button.hasAttribute('data-scene') && button.classList.contains('pv-pill')) {
          button.setAttribute('aria-selected', button.getAttribute('data-scene') === scene ? 'true' : 'false');
        }
      });
      syncPreviewUrl();
    }
    if (state.ready) buildScene();
  }

  document.querySelectorAll('.pv-scenes [data-scene]').forEach(function (button) {
    button.addEventListener('click', function () { selectScene(button.getAttribute('data-scene')); });
  });

  document.querySelectorAll('[data-armour]').forEach(function (button) {
    button.addEventListener('click', function () {
      applyMaterial(button.getAttribute('data-armour'));
      if (state.scene === 'items' || state.scene === 'blocks') selectScene('armour');
      else if (state.ready) buildScene();
    });
  });

  document.querySelectorAll('[data-held]').forEach(function (button) {
    button.addEventListener('click', function () {
      applyHeld(button.getAttribute('data-held'));
      if (state.scene !== 'squad') selectScene('squad');
      else if (state.ready) buildScene();
    });
  });

  document.querySelectorAll('[data-skin]').forEach(function (button) {
    button.addEventListener('click', function () {
      applySkin(button.getAttribute('data-skin'));
      if (state.scene === 'items' || state.scene === 'blocks') selectScene('armour');
      else if (state.ready) buildScene();
    });
  });

  if (rotateBtn) {
    rotateBtn.addEventListener('click', function () {
      state.autoRotate = !state.autoRotate;
      updateRotateButton();
      syncPreviewUrl();
    });
  }

  canvas.addEventListener('pointerdown', function (event) {
    if (!standalone) return;
    stopAutoRotate();
    state.dragging = true;
    state.lastX = event.clientX;
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
  });
  canvas.addEventListener('pointermove', function (event) {
    if (!state.dragging) return;
    state.angle += (event.clientX - state.lastX) * 0.008;
    state.lastX = event.clientX;
  });
  function endDrag() { if (!state.dragging) return; state.dragging = false; syncPreviewUrl(); }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', endDrag);

  canvas.addEventListener('keydown', function (event) {
    if (!standalone) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    stopAutoRotate();
    state.angle += (event.key === 'ArrowRight' ? 1 : -1) * 0.15;
    syncPreviewUrl();
  });

  // Arrow keys move between buttons in each switch group, then press the
  // button the user lands on.
  function bindGroupKeys(containerSelector, attribute) {
    document.querySelectorAll(containerSelector).forEach(function (group) {
      var items = Array.prototype.slice.call(group.querySelectorAll('[' + attribute + ']'));
      if (items.length < 2) return;
      group.addEventListener('keydown', function (event) {
        var index = items.indexOf(document.activeElement);
        if (index === -1) return;
        var next = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % items.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        if (next === -1) return;
        event.preventDefault();
        items[next].focus();
        items[next].click();
      });
    });
  }
  if (standalone) {
    bindGroupKeys('.pv-scenes', 'data-scene');
    bindGroupKeys('.pv-models[aria-label="Player skin"]', 'data-skin');
    bindGroupKeys('.pv-models[aria-label="Armour material"]', 'data-armour');
    bindGroupKeys('.pv-models[aria-label="Held items"]', 'data-held');
  }

  updateRotateButton();
  if (standalone) {
    // Reflect the URL state on the buttons and stage before the first build.
    selectScene(state.scene);
    updateButtons('data-armour', state.material);
    updateButtons('data-held', state.held);
    updateButtons('data-skin', resolvedSkin());
    syncPreviewUrl();
  }

  var saveBtn = document.getElementById('pvSavePicture');
  if (saveBtn) {
    saveBtn.addEventListener('click', function () {
      if (!state.ready) { setStatus('The preview is still loading.'); return; }
      try {
        var out = pixelCanvas(1280, 720);
        var g = out.getContext('2d');
        var bg = g.createLinearGradient(0, 0, 0, 720);
        bg.addColorStop(0, '#19161f'); bg.addColorStop(1, '#0b0a0f');
        g.fillStyle = bg; g.fillRect(0, 0, 1280, 720);
        var glow = g.createRadialGradient(640, 380, 30, 640, 380, 420);
        glow.addColorStop(0, 'rgba(255,255,255,0.10)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = glow; g.fillRect(0, 0, 1280, 720);
        g.drawImage(canvas, 0, 0, 1280, 720);
        var fade = g.createLinearGradient(0, 560, 0, 720);
        fade.addColorStop(0, 'rgba(8,7,12,0)'); fade.addColorStop(1, 'rgba(8,7,12,0.85)');
        g.fillStyle = fade; g.fillRect(0, 560, 1280, 160);
        g.fillStyle = '#ffffff';
        g.font = '700 34px "Space Grotesk", Arial, sans-serif';
        var name = (state.info && state.info.pack && state.info.pack.name) || 'Texture pack';
        g.fillText(name.length > 42 ? name.slice(0, 41) + '…' : name, 44, 650);
        g.fillStyle = '#f9a8d4';
        g.font = '600 16px Arial, sans-serif';
        g.fillText('Sakura.xyz · Pack Preview Studio · ' + sceneLabel(state.scene), 46, 682);
        var link = document.createElement('a');
        link.download = (name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'pack') + '-preview.png';
        link.href = out.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
        setStatus('Picture saved at 1280 × 720.');
      } catch (error) {
        // A browser without WebGL readback still gets a clear message.
        setStatus('The picture could not be saved in this browser.');
      }
    });
  }

  function sceneLabel(scene) {
    return { hotbar: 'Hotbar', armour: 'Armour', items: 'Items', blocks: 'Blocks', squad: 'Squad' }[scene] || scene;
  }

  var copyBtn = document.getElementById('pvCopy');
  if (copyBtn) {
    copyBtn.addEventListener('click', async function () {
      try {
        if (navigator.clipboard) await navigator.clipboard.writeText(window.location.href);
        else throw new Error('no clipboard');
        setStatus('Preview link copied.');
      } catch (error) { setStatus('Copy the link from the address bar.'); }
    });
  }

  return {
    canvas: canvas,
    load: start,
    setScene: selectScene,
    setSkin: function (skin) {
      applySkin(skin === 'steve' || skin === 'alex' ? skin : 'auto');
      if (state.ready) buildScene();
    },
    setMaterial: function (material) {
      if (!ARMOUR_LABELS[material]) return;
      applyMaterial(material);
      if (state.ready) buildScene();
    },
    setHeld: function (held) {
      if (!HELD_SETS[held]) return;
      applyHeld(held);
      if (state.ready) buildScene();
    },
    setAngle: function (angle) { state.angle = angle; },
    isReady: function () { return state.ready; }
  };
  }

  window.PackPreview = { create: createPackPreview };

  var mainPage = document.getElementById('previewPage');
  var mainCanvas = document.getElementById('previewCanvas');
  if (mainPage && mainCanvas) {
    var mainPreview = createPackPreview({ standalone: true, page: mainPage, canvas: mainCanvas });
    if (mainPreview) mainPreview.load();
  }
})();
