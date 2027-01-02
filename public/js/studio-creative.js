// Browser-only Studio creative tools: pack designer, skin tools and Minecraft
// text tools. Nothing here calls the server; files are built on the device.
(function () {
  function downloadBytes(bytes, filename, type) {
    var blob = new Blob([bytes], { type: type || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function dataUrlToBytes(url) {
    var binary = atob(String(url).split(',')[1] || '');
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function setStatus(id, message, tone) {
    var node = document.getElementById(id);
    if (!node) return;
    node.textContent = message || '';
    if (tone) node.setAttribute('data-tone', tone);
    else node.removeAttribute('data-tone');
  }

  async function copyText(text, statusId, label) {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else throw new Error('no clipboard');
      setStatus(statusId, (label || 'Copied') + '.', 'ok');
    } catch (error) {
      setStatus(statusId, text || 'Copy failed.', 'ok');
    }
  }

  // ---- Small ZIP writer (stored entries, no compression) ----

  var CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    CRC_TABLE = new Uint32Array(256);
    for (var n = 0; n < 256; n += 1) {
      var c = n;
      for (var k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
    return CRC_TABLE;
  }

  function crc32(bytes) {
    var table = crcTable();
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i += 1) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZip(files) {
    var encoder = new TextEncoder();
    var chunks = [];
    var central = [];
    var offset = 0;
    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var data = file.data;
      var crc = crc32(data);
      var local = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      chunks.push(local, data);

      var entry = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(entry.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      entry.set(nameBytes, 46);
      central.push(entry);
      offset += local.length + data.length;
    });
    var centralSize = central.reduce(function (sum, item) { return sum + item.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    var out = new Uint8Array(offset + centralSize + 22);
    var pos = 0;
    chunks.forEach(function (chunk) { out.set(chunk, pos); pos += chunk.length; });
    central.forEach(function (chunk) { out.set(chunk, pos); pos += chunk.length; });
    out.set(end, pos);
    return out;
  }

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  // ---- Pack designer ----

  var designCanvas = document.getElementById('designCanvas');
  if (designCanvas) {
    var ctx = designCanvas.getContext('2d');
    var sizeSelect = document.getElementById('designSize');
    var sizeLabel = document.getElementById('designSizeLabel');
    var colourInput = document.getElementById('designColor');
    var hexField = document.getElementById('designHex');
    var paletteBox = document.getElementById('designPalette');
    var textureSelect = document.getElementById('designTexture');
    var fileList = document.getElementById('designFileList');
    var fileEmpty = document.getElementById('designFileEmpty');
    var packFiles = {};
    var undoStack = [];
    var tool = 'pencil';
    var drawing = false;
    var lastPixel = null;

    var DYE_COLOURS = [
      '#f9fffe', '#9d9d97', '#474f52', '#1d1d21', '#835432', '#b02e26', '#f9801d', '#fed83d',
      '#80c71f', '#5e7c16', '#169c9c', '#3ab3da', '#3c44aa', '#8932b8', '#c74ebd', '#f38baa'
    ];

    function size() { return designCanvas.width; }

    function clearCanvas() {
      ctx.clearRect(0, 0, designCanvas.width, designCanvas.height);
    }

    function pushUndo() {
      if (designCanvas.width !== designCanvas.height) return;
      undoStack.push(ctx.getImageData(0, 0, designCanvas.width, designCanvas.height));
      if (undoStack.length > 25) undoStack.shift();
    }

    function currentColour() {
      var value = (hexField.value || '').trim();
      if (value && value.charAt(0) !== '#') value = '#' + value;
      return /^#[0-9a-f]{6}$/i.test(value) ? value : '#7c3aed';
    }

    function paintPixel(px, py, erase) {
      if (px < 0 || py < 0 || px >= designCanvas.width || py >= designCanvas.height) return;
      if (erase) ctx.clearRect(px, py, 1, 1);
      else {
        ctx.fillStyle = currentColour();
        ctx.fillRect(px, py, 1, 1);
      }
    }

    function pixelAt(clientX, clientY) {
      var rect = designCanvas.getBoundingClientRect();
      return {
        x: Math.floor(((clientX - rect.left) / rect.width) * designCanvas.width),
        y: Math.floor(((clientY - rect.top) / rect.height) * designCanvas.height)
      };
    }

    function lineTo(from, to, erase) {
      var x0 = from.x, y0 = from.y, x1 = to.x, y1 = to.y;
      var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
      var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      var err = dx - dy;
      for (var guard = 0; guard < 4096; guard += 1) {
        paintPixel(x0, y0, erase);
        if (x0 === x1 && y0 === y1) break;
        var e2 = 2 * err;
        if (e2 > -dy) { err -= dy; x0 += sx; }
        if (e2 < dx) { err += dx; y0 += sy; }
      }
    }

    function floodFill(px, py) {
      if (px < 0 || py < 0 || px >= designCanvas.width || py >= designCanvas.height) return;
      pushUndo();
      var w = designCanvas.width, h = designCanvas.height;
      var image = ctx.getImageData(0, 0, w, h);
      var data = image.data;
      var start = (py * w + px) * 4;
      var target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
      var hex = currentColour();
      var fill = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255];
      if (target[0] === fill[0] && target[1] === fill[1] && target[2] === fill[2] && target[3] === fill[3]) return;
      function same(index) {
        return data[index] === target[0] && data[index + 1] === target[1] && data[index + 2] === target[2] && data[index + 3] === target[3];
      }
      var stack = [[px, py]];
      var seen = new Uint8Array(w * h);
      while (stack.length) {
        var point = stack.pop();
        var x = point[0], y = point[1];
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        var cell = y * w + x;
        if (seen[cell]) continue;
        var index = cell * 4;
        if (!same(index)) continue;
        seen[cell] = 1;
        data[index] = fill[0]; data[index + 1] = fill[1]; data[index + 2] = fill[2]; data[index + 3] = fill[3];
        stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      ctx.putImageData(image, 0, 0);
    }

    function renderPackFiles() {
      if (!fileList) return;
      fileList.replaceChildren();
      var names = Object.keys(packFiles);
      if (fileEmpty) fileEmpty.hidden = names.length > 0;
      names.forEach(function (name) {
        var row = document.createElement('div');
        row.className = 'pack-file-row';
        var img = document.createElement('img');
        img.src = packFiles[name];
        img.alt = '';
        img.style.width = '1.7rem';
        img.style.height = '1.7rem';
        img.style.imageRendering = 'pixelated';
        var label = document.createElement('span');
        label.textContent = name;
        var load = document.createElement('button');
        load.type = 'button';
        load.className = 'st-btn small';
        load.textContent = 'Edit';
        load.addEventListener('click', function () {
          var image = new Image();
          image.onload = function () {
            pushUndo();
            clearCanvas();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(image, 0, 0, designCanvas.width, designCanvas.height);
            if (textureSelect) textureSelect.value = name;
          };
          image.src = packFiles[name];
        });
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'st-btn small danger';
        remove.textContent = 'Remove';
        remove.addEventListener('click', function () {
          delete packFiles[name];
          renderPackFiles();
        });
        row.appendChild(img);
        row.appendChild(label);
        row.appendChild(load);
        row.appendChild(remove);
        fileList.appendChild(row);
      });
    }

    // Palette buttons.
    if (paletteBox) {
      DYE_COLOURS.forEach(function (colour) {
        var button = document.createElement('button');
        button.type = 'button';
        button.style.background = colour;
        button.setAttribute('aria-label', 'Colour ' + colour);
        button.addEventListener('click', function () {
          colourInput.value = colour;
          hexField.value = colour;
        });
        paletteBox.appendChild(button);
      });
    }
    if (colourInput && hexField) {
      colourInput.addEventListener('input', function () { hexField.value = colourInput.value; });
      hexField.addEventListener('input', function () {
        if (/^#[0-9a-f]{6}$/i.test(hexField.value)) colourInput.value = hexField.value;
      });
    }

    document.querySelectorAll('[data-design-tool]').forEach(function (button) {
      button.addEventListener('click', function () {
        tool = button.getAttribute('data-design-tool');
        document.querySelectorAll('[data-design-tool]').forEach(function (other) {
          var on = other === button;
          other.classList.toggle('on', on);
          other.setAttribute('aria-pressed', String(on));
        });
      });
    });

    function resizeCanvas(newSize) {
      designCanvas.width = newSize;
      designCanvas.height = newSize;
      undoStack = [];
      clearCanvas();
      if (sizeLabel) sizeLabel.textContent = newSize + ' × ' + newSize + ' pixels';
    }
    if (sizeSelect) {
      sizeSelect.addEventListener('change', function () {
        resizeCanvas(Number(sizeSelect.value) || 16);
        setStatus('designStatus', 'Canvas changed to ' + designCanvas.width + ' × ' + designCanvas.height + '. The pack list still holds your added textures.', 'ok');
      });
    }

    designCanvas.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      var point = pixelAt(event.clientX, event.clientY);
      if (tool === 'fill') { floodFill(point.x, point.y); return; }
      pushUndo();
      drawing = true;
      lastPixel = point;
      paintPixel(point.x, point.y, tool === 'eraser');
      if (designCanvas.setPointerCapture) {
        try { designCanvas.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
      }
    });
    designCanvas.addEventListener('pointermove', function (event) {
      if (!drawing) return;
      var point = pixelAt(event.clientX, event.clientY);
      if (lastPixel) lineTo(lastPixel, point, tool === 'eraser');
      else paintPixel(point.x, point.y, tool === 'eraser');
      lastPixel = point;
    });
    function stopDrawing() { drawing = false; lastPixel = null; }
    designCanvas.addEventListener('pointerup', stopDrawing);
    designCanvas.addEventListener('pointercancel', stopDrawing);
    designCanvas.addEventListener('pointerleave', stopDrawing);

    var undoButton = document.getElementById('designUndo');
    if (undoButton) {
      undoButton.addEventListener('click', function () {
        var previous = undoStack.pop();
        if (!previous) { setStatus('designStatus', 'Nothing to undo.', ''); return; }
        ctx.putImageData(previous, 0, 0);
      });
    }
    var clearButton = document.getElementById('designClear');
    if (clearButton) {
      clearButton.addEventListener('click', function () { pushUndo(); clearCanvas(); });
    }

    var addTexture = document.getElementById('designAddTexture');
    if (addTexture) {
      addTexture.addEventListener('click', function () {
        var name = textureSelect ? textureSelect.value : '';
        if (!name) return;
        var image = ctx.getImageData(0, 0, designCanvas.width, designCanvas.height);
        var hasPixel = false;
        for (var i = 3; i < image.data.length; i += 4) { if (image.data[i] > 0) { hasPixel = true; break; } }
        if (!hasPixel) { setStatus('designStatus', 'The canvas is empty. Draw something first.', 'error'); return; }
        packFiles[name] = designCanvas.toDataURL('image/png');
        renderPackFiles();
        setStatus('designStatus', 'Added ' + name + ' to the pack. You can keep drawing another texture.', 'ok');
      });
    }

    function exportPack(format) {
      var names = Object.keys(packFiles);
      if (!names.length) { setStatus('designStatus', 'Add at least one texture to the pack first.', 'error'); return; }
      var packName = (document.getElementById('designPackName') || {}).value || 'My Texture Pack';
      var description = (document.getElementById('designPackDesc') || {}).value || 'Made with Sakura Studio';
      var encoder = new TextEncoder();
      var files = [];
      if (format === 'bedrock') {
        var manifest = {
          format_version: 2,
          header: { name: packName, description: description, uuid: makeUuid(), version: [1, 0, 0] },
          modules: [{ type: 'resources', uuid: makeUuid(), version: [1, 0, 0] }]
        };
        files.push({ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) });
        names.forEach(function (name) { files.push({ name: name, data: dataUrlToBytes(packFiles[name]) }); });
      } else {
        var meta = { pack: { pack_format: 15, description: packName + '\n' + description } };
        files.push({ name: 'pack.mcmeta', data: encoder.encode(JSON.stringify(meta, null, 2)) });
        names.forEach(function (name) {
          var javaName = name
            .replace(/^textures\/blocks\//, 'assets/minecraft/textures/block/')
            .replace(/^textures\/items\//, 'assets/minecraft/textures/item/')
            .replace(/^textures\/ui\//, 'assets/minecraft/textures/gui/')
            .replace(/^textures\//, 'assets/minecraft/textures/');
          files.push({ name: javaName, data: dataUrlToBytes(packFiles[name]) });
        });
      }
      var zip = makeZip(files);
      var safe = String(packName).replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'texture-pack';
      var filename = safe + (format === 'bedrock' ? '.mcpack' : '.zip');
      downloadBytes(zip, filename, 'application/zip');
      setStatus('designStatus', 'Exported ' + filename + ' with ' + names.length + ' texture' + (names.length === 1 ? '' : 's') + ' (' + Math.max(1, Math.round(zip.length / 1024)) + ' KB).', 'ok');
    }
    var exportBedrock = document.getElementById('designExportBedrock');
    if (exportBedrock) exportBedrock.addEventListener('click', function () { exportPack('bedrock'); });
    var exportJava = document.getElementById('designExportJava');
    if (exportJava) exportJava.addEventListener('click', function () { exportPack('java'); });

    // Start with a small filled base so the canvas is easy to see.
    ctx.fillStyle = '#7c3aed';
    ctx.fillRect(0, 0, designCanvas.width, designCanvas.height);
    renderPackFiles();
  }

  // ---- Skin tools ----

  var skinFile = document.getElementById('skinFile');
  if (skinFile) {
    var sourceCanvas = document.createElement('canvas');
    var totemCanvas = document.createElement('canvas');
    totemCanvas.width = 16;
    totemCanvas.height = 16;
    var avatarCanvas = document.createElement('canvas');
    avatarCanvas.width = 256;
    avatarCanvas.height = 256;
    var originalPreview = document.getElementById('skinOriginal');
    var totemPreview = document.getElementById('skinTotemPreview');
    var avatarPreview = document.getElementById('skinAvatarPreview');
    var totemButton = document.getElementById('skinDownloadTotem');
    var avatarButton = document.getElementById('skinDownloadAvatar');
    var skinReady = false;

    function drawSkinPreviews() {
      if (totemPreview) {
        var tg = totemPreview.getContext('2d');
        tg.clearRect(0, 0, 128, 128);
        tg.imageSmoothingEnabled = false;
        tg.drawImage(totemCanvas, 0, 0, 128, 128);
      }
      if (avatarPreview) {
        var ag = avatarPreview.getContext('2d');
        ag.clearRect(0, 0, 128, 128);
        ag.imageSmoothingEnabled = false;
        ag.drawImage(avatarCanvas, 0, 0, 128, 128);
      }
    }

    skinFile.addEventListener('change', function () {
      var file = skinFile.files && skinFile.files[0];
      if (!file) return;
      var image = new Image();
      var url = URL.createObjectURL(file);
      image.onload = function () {
        URL.revokeObjectURL(url);
        if (image.naturalWidth < 64 || image.naturalHeight < 32) {
          setStatus('skinStatus', 'That image is too small. A skin is 64 × 64 or 64 × 32 pixels.', 'error');
          return;
        }
        sourceCanvas.width = image.naturalWidth;
        sourceCanvas.height = image.naturalHeight;
        var sg = sourceCanvas.getContext('2d');
        sg.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
        sg.imageSmoothingEnabled = false;
        sg.drawImage(image, 0, 0);
        if (originalPreview) {
          originalPreview.src = url = sourceCanvas.toDataURL('image/png');
          originalPreview.hidden = false;
        }
        var scale = image.naturalWidth / 64;

        // Totem: the front of the head on a 16 × 16 texture.
        var tg = totemCanvas.getContext('2d');
        tg.clearRect(0, 0, 16, 16);
        tg.imageSmoothingEnabled = false;
        tg.drawImage(sourceCanvas, 8 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, 16, 16);

        // Avatar: head plus hat layer on a 256 × 256 picture, clear background.
        var ag = avatarCanvas.getContext('2d');
        ag.clearRect(0, 0, 256, 256);
        ag.imageSmoothingEnabled = false;
        ag.drawImage(sourceCanvas, 8 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, 256, 256);
        if (image.naturalHeight >= 64) {
          ag.drawImage(sourceCanvas, 40 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, 256, 256);
        }
        skinReady = true;
        if (totemButton) totemButton.disabled = false;
        if (avatarButton) avatarButton.disabled = false;
        drawSkinPreviews();
        setStatus('skinStatus', 'Skin loaded: ' + image.naturalWidth + ' × ' + image.naturalHeight + '. Totem and avatar are ready.', 'ok');
      };
      image.onerror = function () {
        URL.revokeObjectURL(url);
        setStatus('skinStatus', 'That file could not be read as a PNG image.', 'error');
      };
      image.src = url;
    });

    if (totemButton) {
      totemButton.addEventListener('click', function () {
        if (!skinReady) return;
        downloadBytes(dataUrlToBytes(totemCanvas.toDataURL('image/png')), 'totem.png', 'image/png');
        setStatus('skinStatus', 'totem.png downloaded (16 × 16).', 'ok');
      });
    }
    if (avatarButton) {
      avatarButton.addEventListener('click', function () {
        if (!skinReady) return;
        downloadBytes(dataUrlToBytes(avatarCanvas.toDataURL('image/png')), 'avatar.png', 'image/png');
        setStatus('skinStatus', 'avatar.png downloaded (256 × 256).', 'ok');
      });
    }

    function downloadTemplate(width, height) {
      var canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      downloadBytes(dataUrlToBytes(canvas.toDataURL('image/png')), 'skin-template-' + width + 'x' + height + '.png', 'image/png');
      setStatus('skinStatus', 'Blank ' + width + ' × ' + height + ' skin template downloaded.', 'ok');
    }
    var template64 = document.getElementById('skinTemplate64');
    if (template64) template64.addEventListener('click', function () { downloadTemplate(64, 64); });
    var template32 = document.getElementById('skinTemplate32');
    if (template32) template32.addEventListener('click', function () { downloadTemplate(64, 32); });
  }

  // ---- Text tools ----

  var mcText = document.getElementById('mcText');
  if (mcText) {
    var MC_COLOURS = {
      '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
      '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
      '8': '#555555', '9': '#5555FF', 'a': '#55FF55', 'b': '#55FFFF',
      'c': '#FF5555', 'd': '#FF55FF', 'e': '#FFFF55', 'f': '#FFFFFF'
    };
    var mcPreview = document.getElementById('mcPreview');
    var mcCode = document.getElementById('mcCode');
    var codeChar = function () {
      var checked = document.querySelector('input[name="mcCodeChar"]:checked');
      return checked ? checked.value : '&';
    };

    function renderCodePreview() {
      if (!mcPreview) return;
      var raw = String(mcText.value || '').replace(/§/g, '&');
      var charUsed = codeChar();
      var normalised = raw.replace(/&([0-9a-fk-or])/gi, function (match, code) {
        return charUsed + code.toLowerCase();
      });
      if (mcCode) mcCode.textContent = normalised;
      mcPreview.replaceChildren();
      var span = document.createElement('span');
      span.style.color = '#FFFFFF';
      mcPreview.appendChild(span);
      var bold = false, italic = false, underline = false, strike = false;
      for (var i = 0; i < raw.length; i += 1) {
        if (raw.charAt(i) === '&' && i + 1 < raw.length) {
          var code = raw.charAt(i + 1).toLowerCase();
          i += 1;
          if (MC_COLOURS[code]) {
            span.style.color = MC_COLOURS[code];
            span.style.fontWeight = bold ? '700' : '400';
            span.style.fontStyle = italic ? 'italic' : 'normal';
            span.style.textDecoration = (underline ? 'underline' : '') + ' ' + (strike ? 'line-through' : '');
          } else if (code === 'l') { bold = true; span.style.fontWeight = '700'; }
          else if (code === 'o') { italic = true; span.style.fontStyle = 'italic'; }
          else if (code === 'n') { underline = true; span.style.textDecoration = 'underline'; }
          else if (code === 'm') { strike = true; span.style.textDecoration = 'line-through'; }
          else if (code === 'r') {
            bold = false; italic = false; underline = false; strike = false;
            span.style.color = '#FFFFFF'; span.style.fontWeight = '400'; span.style.fontStyle = 'normal'; span.style.textDecoration = 'none';
          }
          continue;
        }
        span.textContent += raw.charAt(i);
      }
    }
    mcText.addEventListener('input', renderCodePreview);
    document.querySelectorAll('input[name="mcCodeChar"]').forEach(function (radio) {
      radio.addEventListener('change', renderCodePreview);
    });
    renderCodePreview();

    var mcCopy = document.getElementById('mcCopy');
    if (mcCopy) mcCopy.addEventListener('click', function () { copyText(mcCode ? mcCode.textContent : '', 'mcStatus', 'Colour codes copied'); });
    var mcCopyPreview = document.getElementById('mcCopyPreview');
    if (mcCopyPreview) {
      mcCopyPreview.addEventListener('click', function () {
        var plain = mcPreview ? mcPreview.textContent : '';
        copyText(plain, 'mcStatus', 'Plain text copied');
      });
    }
  }

  var sgaInput = document.getElementById('sgaInput');
  if (sgaInput) {
    var SGA = {
      a: 'ᔑ', b: 'ʖ', c: 'ᓵ', d: '↸', e: 'ᒷ', f: '⎓', g: '⊣',
      h: '⍑', i: '╎', j: '⋮', k: 'ꖌ', l: 'ꖎ', m: 'ᒲ', n: 'リ',
      o: '𝙹', p: '!¡', q: 'ᑑ', r: '∷', s: 'ᓭ', t: 'ℸ', u: '⚍',
      v: '⍊', w: '∴', x: '̇/', y: 'ᓝ', z: '⨅'
    };
    var SGA_REVERSE = {};
    Object.keys(SGA).forEach(function (letter) { SGA_REVERSE[SGA[letter]] = letter; });
    var sgaRunes = Object.keys(SGA_REVERSE).sort(function (a, b) { return b.length - a.length; });
    var sgaOutput = document.getElementById('sgaOutput');

    function toRunes() {
      var text = String(sgaInput.value || '').toLowerCase();
      var out = '';
      for (var i = 0; i < text.length; i += 1) {
        var ch = text.charAt(i);
        out += SGA[ch] || ch;
      }
      if (sgaOutput) sgaOutput.textContent = out;
      setStatus('sgaStatus', '');
    }
    function toLetters() {
      var text = String(sgaInput.value || '');
      var out = '';
      var i = 0;
      while (i < text.length) {
        var matched = false;
        for (var r = 0; r < sgaRunes.length; r += 1) {
          var rune = sgaRunes[r];
          if (text.substr(i, rune.length) === rune) {
            out += SGA_REVERSE[rune];
            i += rune.length;
            matched = true;
            break;
          }
        }
        if (!matched) { out += text.charAt(i); i += 1; }
      }
      if (sgaOutput) sgaOutput.textContent = out;
      setStatus('sgaStatus', '');
    }
    var sgaToRunes = document.getElementById('sgaToRunes');
    if (sgaToRunes) sgaToRunes.addEventListener('click', toRunes);
    var sgaToLetters = document.getElementById('sgaToLetters');
    if (sgaToLetters) sgaToLetters.addEventListener('click', toLetters);
    var sgaCopy = document.getElementById('sgaCopy');
    if (sgaCopy) sgaCopy.addEventListener('click', function () { copyText(sgaOutput ? sgaOutput.textContent : '', 'sgaStatus', 'Copied'); });
    toRunes();
  }

  var fontInput = document.getElementById('fontInput');
  if (fontInput) {
    var fontRows = document.getElementById('fontRows');
    var SMALL_CAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';
    var FONT_MAPS = [
      { label: 'Bold', upper: 0x1D5D4, lower: 0x1D5EE, digit: 0x1D7EC, small: false },
      { label: 'Italic', upper: 0x1D608, lower: 0x1D622, digit: 0, small: false },
      { label: 'Bold italic', upper: 0x1D63C, lower: 0x1D656, digit: 0, small: false },
      { label: 'Monospace', upper: 0x1D670, lower: 0x1D68A, digit: 0x1D7F6, small: false },
      { label: 'Sans', upper: 0x1D5A0, lower: 0x1D5BA, digit: 0x1D7E2, small: false },
      { label: 'Small caps', upper: 0, lower: 0, digit: 0, small: true }
    ];

    function mapFont(text, map) {
      var out = '';
      for (var i = 0; i < text.length; i += 1) {
        var ch = text.charAt(i);
        var code = ch.charCodeAt(0);
        if (map.small) {
          if (code >= 65 && code <= 90) out += SMALL_CAPS[code - 65];
          else if (code >= 97 && code <= 122) out += SMALL_CAPS[code - 97];
          else out += ch;
        } else if (code >= 65 && code <= 90 && map.upper) out += String.fromCodePoint(map.upper + (code - 65));
        else if (code >= 97 && code <= 122 && map.lower) out += String.fromCodePoint(map.lower + (code - 97));
        else if (code >= 48 && code <= 57 && map.digit) out += String.fromCodePoint(map.digit + (code - 48));
        else out += ch;
      }
      return out;
    }

    function renderFonts() {
      if (!fontRows) return;
      fontRows.replaceChildren();
      var text = String(fontInput.value || '');
      FONT_MAPS.forEach(function (map) {
        var row = document.createElement('div');
        row.className = 'font-row';
        var label = document.createElement('span');
        label.className = 'label';
        label.textContent = map.label;
        var sample = document.createElement('span');
        sample.className = 'sample';
        sample.textContent = mapFont(text, map) || '—';
        var copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'st-btn small';
        copy.textContent = 'Copy';
        copy.addEventListener('click', function () {
          copyText(sample.textContent, 'fontStatus', map.label + ' text copied');
        });
        row.appendChild(label);
        row.appendChild(sample);
        row.appendChild(copy);
        fontRows.appendChild(row);
      });
    }
    fontInput.addEventListener('input', renderFonts);
    renderFonts();
  }
})();
