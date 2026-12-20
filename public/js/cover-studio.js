// Thumbnail & Cover Studio. Draws a 1280 x 720 cover on a canvas from the
// pack's own thumbnail and text, exports a PNG, and can save the cover as the
// pack thumbnail for the signed-in owner.
(function () {
  var canvas = document.getElementById('coverCanvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var titleInput = document.getElementById('coverTitle');
  var subtitleInput = document.getElementById('coverSubtitle');
  var packSelect = document.getElementById('coverPack');
  var statusEl = document.getElementById('coverStatus');
  var saveButton = document.getElementById('coverSave');
  var exportButton = document.getElementById('coverExport');
  var state = {
    template: 'split',
    accent: '#ec4899',
    image: null,
    packId: saveButton ? saveButton.getAttribute('data-pack-id') : '',
    token: 0
  };

  function setStatus(message, tone) {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    if (tone) statusEl.setAttribute('data-tone', tone);
    else statusEl.removeAttribute('data-tone');
  }

  function hexToRgb(hex) {
    var m = /^#([a-f0-9]{2})([a-f0-9]{2})([a-f0-9]{2})$/i.exec(hex);
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [236, 72, 153];
  }

  function rgba(hex, alpha) {
    var rgb = hexToRgb(hex);
    return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha + ')';
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // Draw the image with CSS-like "cover" cropping inside a rectangle.
  function drawCover(image, x, y, w, h) {
    if (!image) return;
    var scale = Math.max(w / image.width, h / image.height);
    var sw = w / scale, sh = h / scale;
    var sx = (image.width - sw) / 2, sy = (image.height - sh) / 2;
    ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
  }

  function fitTitle(text, maxWidth, startSize, weight, maxLines) {
    var size = startSize;
    while (size > 34) {
      ctx.font = weight + ' ' + size + 'px "Space Grotesk", "DM Sans", Arial, sans-serif';
      var lines = wrap(text, maxWidth);
      if (lines.length <= maxLines) return { lines: lines, size: size };
      size -= 4;
    }
    ctx.font = weight + ' ' + size + 'px "Space Grotesk", "DM Sans", Arial, sans-serif';
    return { lines: wrap(text, maxWidth), size: size };
  }

  function wrap(text, maxWidth) {
    var words = String(text || '').trim().split(/\s+/).filter(Boolean);
    var lines = [], line = '';
    words.forEach(function (word) {
      var test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; }
      else line = test;
    });
    if (line) lines.push(line);
    return lines.length ? lines : ['Texture pack'];
  }

  function paintBackground() {
    ctx.clearRect(0, 0, 1280, 720);
    ctx.fillStyle = '#0b0a10';
    ctx.fillRect(0, 0, 1280, 720);
    var glow = ctx.createRadialGradient(180, 60, 10, 180, 60, 760);
    glow.addColorStop(0, rgba(state.accent, 0.5));
    glow.addColorStop(0.55, rgba(state.accent, 0.12));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1280, 720);
    var glow2 = ctx.createRadialGradient(1130, 700, 10, 1130, 700, 560);
    glow2.addColorStop(0, 'rgba(124, 58, 237, 0.28)');
    glow2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, 1280, 720);
    // Faint grid, like the prototype cover.
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    for (var x = 0; x <= 1280; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 720); ctx.stroke(); }
    for (var y = 0; y <= 720; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1280, y); ctx.stroke(); }
  }

  function drawBrand(x, y) {
    ctx.save();
    ctx.font = '700 22px "Space Grotesk", "DM Sans", Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText('sakura.xyz', x, y);
    ctx.fillStyle = state.accent;
    ctx.beginPath(); ctx.arc(x - 16, y - 7, 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawSubtitle(text, x, y, maxWidth) {
    ctx.save();
    ctx.font = '700 19px "DM Sans", Arial, sans-serif';
    ctx.fillStyle = state.accent;
    var value = String(text || '').toUpperCase();
    ctx.fillText(value.length > 48 ? value.slice(0, 47) + '…' : value, x, y, maxWidth);
    ctx.restore();
  }

  function drawTitleBlock(title, x, y, maxWidth, maxLines, baseSize) {
    var fit = fitTitle(title, maxWidth, baseSize, 700, maxLines);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 ' + fit.size + 'px "Space Grotesk", "DM Sans", Arial, sans-serif';
    fit.lines.forEach(function (line, index) { ctx.fillText(line, x, y + index * (fit.size * 1.06)); });
    ctx.restore();
    return y + fit.lines.length * (fit.size * 1.06);
  }

  function draw() {
    var title = titleInput ? titleInput.value : 'Texture pack';
    var subtitle = subtitleInput ? subtitleInput.value : '';
    paintBackground();

    if (state.template === 'split') {
      // Left text block, right framed screenshot.
      drawSubtitle(subtitle, 68, 128, 440);
      var end = drawTitleBlock(title, 68, 214, 450, 3, 74);
      var tag = 'MINECRAFT · TEXTURE PACK';
      ctx.save();
      ctx.strokeStyle = rgba(state.accent, 0.6); ctx.lineWidth = 2;
      roundRect(68, end + 34, 250, 44, 22); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.font = '600 15px "DM Sans", Arial, sans-serif';
      ctx.fillText(tag, 90, end + 62);
      ctx.restore();

      ctx.save();
      roundRect(566, 96, 650, 528, 34); ctx.clip();
      ctx.fillStyle = '#17151e'; ctx.fillRect(566, 96, 650, 528);
      drawCover(state.image, 566, 96, 650, 528);
      var shade = ctx.createLinearGradient(566, 400, 566, 624);
      shade.addColorStop(0, 'rgba(8,7,12,0)'); shade.addColorStop(1, 'rgba(8,7,12,0.62)');
      ctx.fillStyle = shade; ctx.fillRect(566, 400, 650, 224);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = rgba(state.accent, 0.65); ctx.lineWidth = 3;
      roundRect(566, 96, 650, 528, 34); ctx.stroke();
      ctx.restore();
      drawBrand(68, 660);
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = '500 16px "DM Sans", Arial, sans-serif';
      ctx.fillText('Thumbnail made with Sakura Cover Studio', 68, 688);
      ctx.restore();
    } else if (state.template === 'banner') {
      // Full-bleed image with text over a dark lower band.
      ctx.save();
      roundRect(30, 30, 1220, 660, 36); ctx.clip();
      ctx.fillStyle = '#17151e'; ctx.fillRect(30, 30, 1220, 660);
      drawCover(state.image, 30, 30, 1220, 660);
      var topShade = ctx.createLinearGradient(0, 30, 0, 250);
      topShade.addColorStop(0, 'rgba(8,7,12,0.6)'); topShade.addColorStop(1, 'rgba(8,7,12,0)');
      ctx.fillStyle = topShade; ctx.fillRect(30, 30, 1220, 220);
      var bottomShade = ctx.createLinearGradient(0, 370, 0, 690);
      bottomShade.addColorStop(0, 'rgba(8,7,12,0)'); bottomShade.addColorStop(0.55, 'rgba(8,7,12,0.84)'); bottomShade.addColorStop(1, 'rgba(8,7,12,0.97)');
      ctx.fillStyle = bottomShade; ctx.fillRect(30, 370, 1220, 320);
      ctx.restore();
      ctx.save();
      roundRect(30, 30, 1220, 660, 36);
      ctx.strokeStyle = rgba(state.accent, 0.75); ctx.lineWidth = 4; ctx.stroke();
      ctx.restore();
      drawBrand(76, 94);
      drawSubtitle(subtitle, 76, 508, 1080);
      drawTitleBlock(title, 76, 590, 1080, 2, 76);
    } else {
      // Frame: poster-style border around the image with the title on top.
      ctx.save();
      roundRect(52, 52, 1176, 616, 32); ctx.clip();
      ctx.fillStyle = '#17151e'; ctx.fillRect(52, 52, 1176, 616);
      drawCover(state.image, 52, 52, 1176, 616);
      ctx.fillStyle = 'rgba(8,7,12,0.62)'; ctx.fillRect(52, 52, 1176, 616);
      ctx.restore();
      ctx.save();
      roundRect(52, 52, 1176, 616, 32);
      ctx.strokeStyle = state.accent; ctx.lineWidth = 8; ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.fillStyle = rgba(state.accent, 0.95);
      roundRect(594, 96, 92, 8, 4); ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '700 18px "DM Sans", Arial, sans-serif';
      ctx.fillStyle = rgba('#ffffff', 0.82);
      var sub = String(subtitle || '').toUpperCase();
      ctx.fillText(sub, 640, 356, 1000);
      var fit = fitTitle(title, 1000, 88, 700, 2);
      ctx.font = '700 ' + fit.size + 'px "Space Grotesk", "DM Sans", Arial, sans-serif';
      ctx.fillStyle = '#ffffff';
      fit.lines.forEach(function (line, index) { ctx.fillText(line, 640, 452 + index * (fit.size * 1.04)); });
      ctx.fillStyle = rgba('#ffffff', 0.7); ctx.font = '600 18px "DM Sans", Arial, sans-serif';
      ctx.fillText('SAKURA.XYZ · TEXTURE PACK', 640, 606);
      ctx.restore();
    }
  }

  function loadPackImage(url) {
    var token = ++state.token;
    var image = new Image();
    image.onload = function () {
      if (token !== state.token) return;
      state.image = image;
      draw();
    };
    image.onerror = function () {
      if (token !== state.token) return;
      state.image = null;
      draw();
      setStatus('The pack thumbnail could not load, so the cover shows the background only.', 'error');
    };
    image.src = url;
  }

  document.querySelectorAll('[data-cover-template]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.template = button.getAttribute('data-cover-template');
      document.querySelectorAll('[data-cover-template]').forEach(function (other) { other.classList.toggle('on', other === button); });
      draw();
    });
  });

  document.querySelectorAll('[data-cover-accent]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.accent = button.getAttribute('data-cover-accent');
      document.querySelectorAll('[data-cover-accent]').forEach(function (other) { other.classList.toggle('active', other === button); });
      draw();
    });
  });

  if (titleInput) titleInput.addEventListener('input', draw);
  if (subtitleInput) subtitleInput.addEventListener('input', draw);

  if (packSelect) {
    packSelect.addEventListener('change', function () {
      var option = packSelect.selectedOptions[0];
      if (!option) return;
      state.packId = option.value;
      if (saveButton) saveButton.setAttribute('data-pack-id', state.packId);
      loadPackImage('/packs/' + state.packId + '/thumbnail?v=' + Date.now());
      setStatus('Designing a cover for ' + option.textContent.trim() + '.');
    });
  }

  if (exportButton) {
    exportButton.addEventListener('click', function () {
      try {
        var link = document.createElement('a');
        link.download = (String(titleInput ? titleInput.value : 'sakura-cover').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sakura-cover') + '-cover.png';
        link.href = canvas.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
        setStatus('Cover exported as a 1280 × 720 PNG.', 'ok');
      } catch (error) {
        setStatus('This thumbnail comes from another site, so the browser blocks export. Upload a thumbnail on Sakura or use a local image.', 'error');
      }
    });
  }

  if (saveButton) {
    saveButton.addEventListener('click', async function () {
      saveButton.disabled = true;
      setStatus('Saving the cover as the pack thumbnail…');
      try {
        var image;
        try { image = canvas.toDataURL('image/jpeg', 0.9); }
        catch (error) { throw new Error('This thumbnail comes from another site, so the browser blocks saving. Upload a thumbnail on Sakura first.'); }
        var response = await fetch('/studio/api/cover', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: state.packId || saveButton.getAttribute('data-pack-id'), image: image })
        });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) { window.location.href = '/login?returnTo=/studio/cover'; return; }
        if (!response.ok) throw new Error(data.error || 'The cover could not be saved.');
        // Next cover in this session should use the new thumbnail.
        if (packSelect) {
          var option = packSelect.querySelector('option[value="' + state.packId + '"]');
          if (option) option.setAttribute('data-image', data.url);
        }
        if (window.coverInitialImage) window.coverInitialImage = data.url;
        setStatus('Saved. The pack thumbnail is now this cover.', 'ok');
      } catch (error) {
        setStatus(error.message, 'error');
      } finally { saveButton.disabled = false; }
    });
  }

  if (window.coverInitialImage) loadPackImage(window.coverInitialImage);
  else draw();
})();
