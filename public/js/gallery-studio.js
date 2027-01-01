// Pack Gallery Studio. The owner picks one or more pictures, the browser
// shrinks each one and sends it as a data URL to /studio/api/gallery, so the
// request stays under the server JSON limit. Remove deletes one picture.
(function () {
  var uploadButton = document.getElementById('galleryUpload');
  var fileInput = document.getElementById('galleryFiles');
  var statusEl = document.getElementById('galleryStatus');
  var packSelect = document.getElementById('galleryPack');

  function setStatus(message, tone) {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    if (tone) statusEl.setAttribute('data-tone', tone);
    else statusEl.removeAttribute('data-tone');
  }

  if (packSelect) {
    packSelect.addEventListener('change', function () {
      window.location.href = '/studio/gallery?pack=' + encodeURIComponent(packSelect.value);
    });
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('The browser could not read ' + file.name + '.')); };
      reader.readAsDataURL(file);
    });
  }

  function loadImage(dataUrl) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error('That file is not a picture the browser can open.')); };
      image.src = dataUrl;
    });
  }

  function checkImageFile(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      throw new Error(file.name + ' is not a PNG, JPEG or WebP picture.');
    }
    if (file.size > 25 * 1024 * 1024) {
      throw new Error(file.name + ' is larger than 25 MB.');
    }
  }

  // The request body is capped at 2 MB, so keep the base64 data URL near
  // 1.7 MB by trying lower JPEG qualities until it fits.
  function encodeCanvas(canvas, qualities) {
    var out = '';
    for (var q = 0; q < qualities.length; q += 1) {
      out = canvas.toDataURL('image/jpeg', qualities[q]);
      if (out.length <= 1700 * 1024) break;
    }
    return out;
  }

  // Shrink to fit 1600 x 1000 and encode as JPEG.
  async function prepareImage(file) {
    checkImageFile(file);
    var dataUrl = await readFile(file);
    var image = await loadImage(dataUrl);
    var scale = Math.min(1, 1600 / image.width, 1000 / image.height);
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b0a10';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return encodeCanvas(canvas, [0.85, 0.7, 0.55, 0.4]);
  }

  if (uploadButton) {
    uploadButton.addEventListener('click', async function () {
      var files = fileInput && fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
      if (!files.length) {
        setStatus('Choose at least one picture first.', 'error');
        return;
      }
      var packId = uploadButton.getAttribute('data-pack-id');
      var maxImages = Number(uploadButton.getAttribute('data-max')) || 8;
      var count = Number(uploadButton.getAttribute('data-count')) || 0;
      var room = Math.max(0, maxImages - count);
      if (!room) {
        setStatus('This pack already has ' + maxImages + ' gallery pictures. Remove one first.', 'error');
        return;
      }
      if (files.length > room) {
        files = files.slice(0, room);
        setStatus('Only ' + room + ' more picture' + (room === 1 ? '' : 's') + ' fit on this pack. The first ' + room + ' will upload.');
      }
      uploadButton.disabled = true;
      var uploaded = 0;
      try {
        for (var index = 0; index < files.length; index += 1) {
          setStatus('Uploading picture ' + (index + 1) + ' of ' + files.length + '…');
          var dataUrl = await prepareImage(files[index]);
          var response = await fetch('/studio/api/gallery', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ packId: packId, image: dataUrl })
          });
          var data = await response.json().catch(function () { return {}; });
          if (response.status === 401) {
            window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
            return;
          }
          if (!response.ok) throw new Error(data.error || ('Picture ' + files[index].name + ' could not be saved.'));
          uploaded += 1;
        }
        setStatus(uploaded + ' picture' + (uploaded === 1 ? '' : 's') + ' added. Reloading…', 'ok');
        window.location.reload();
      } catch (error) {
        setStatus(error.message, 'error');
        if (uploaded) {
          // Keep the page in sync with the pictures that did save.
          window.setTimeout(function () { window.location.reload(); }, 1400);
        }
      } finally {
        uploadButton.disabled = false;
      }
    });
  }

  document.querySelectorAll('[data-gallery-main]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var imageId = button.getAttribute('data-gallery-main') || '';
      var packId = button.getAttribute('data-pack-id');
      button.disabled = true;
      setStatus('Saving the main image…');
      try {
        var response = await fetch('/studio/api/gallery/main', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: packId, imageId: imageId })
        });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
          return;
        }
        if (!response.ok) throw new Error(data.error || 'The main image could not be saved.');
        setStatus('Main image saved. Reloading…', 'ok');
        window.location.reload();
      } catch (error) {
        setStatus(error.message, 'error');
        button.disabled = false;
      }
    });
  });

  // ---- Pack thumbnail upload ----

  var thumbButton = document.getElementById('galleryThumbUpload');
  var thumbFileInput = document.getElementById('galleryThumbFile');
  var thumbStatus = document.getElementById('galleryThumbStatus');

  function setThumbStatus(message, tone) {
    if (!thumbStatus) return;
    thumbStatus.textContent = message || '';
    if (tone) thumbStatus.setAttribute('data-tone', tone);
    else thumbStatus.removeAttribute('data-tone');
  }

  // Crop a picture into a 1280 x 720 cover, the same shape as the pack page
  // main image.
  async function prepareThumbnail(file) {
    checkImageFile(file);
    var dataUrl = await readFile(file);
    var image = await loadImage(dataUrl);
    var scale = Math.max(1280 / image.width, 720 / image.height);
    var sw = 1280 / scale;
    var sh = 720 / scale;
    var sx = (image.width - sw) / 2;
    var sy = (image.height - sh) / 2;
    var canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b0a10';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, 1280, 720);
    return encodeCanvas(canvas, [0.86, 0.72, 0.58, 0.42]);
  }

  if (thumbButton) {
    thumbButton.addEventListener('click', async function () {
      var file = thumbFileInput && thumbFileInput.files ? thumbFileInput.files[0] : null;
      if (!file) {
        setThumbStatus('Choose a thumbnail picture first.', 'error');
        return;
      }
      var packId = thumbButton.getAttribute('data-pack-id');
      thumbButton.disabled = true;
      setThumbStatus('Preparing the new thumbnail…');
      try {
        var dataUrl = await prepareThumbnail(file);
        setThumbStatus('Saving the new thumbnail…');
        var response = await fetch('/studio/api/thumbnail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: packId, image: dataUrl })
        });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
          return;
        }
        if (!response.ok) throw new Error(data.error || 'The thumbnail could not be saved.');
        setThumbStatus('Thumbnail updated. Reloading…', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 700);
      } catch (error) {
        setThumbStatus(error.message, 'error');
        thumbButton.disabled = false;
      }
    });
  }

  // ---- Pack videos ----

  var videoButton = document.getElementById('galleryVideoUpload');
  var videoInput = document.getElementById('galleryVideoFiles');
  var videoStatus = document.getElementById('galleryVideoStatus');
  var MAX_VIDEO_BYTES = 25 * 1024 * 1024;

  function setVideoStatus(message, tone) {
    if (!videoStatus) return;
    videoStatus.textContent = message || '';
    if (tone) videoStatus.setAttribute('data-tone', tone);
    else videoStatus.removeAttribute('data-tone');
  }

  if (videoButton) {
    videoButton.addEventListener('click', async function () {
      var file = videoInput && videoInput.files ? videoInput.files[0] : null;
      if (!file) {
        setVideoStatus('Choose a video first.', 'error');
        return;
      }
      if (!/\.(mp4|webm)$/i.test(file.name)) {
        setVideoStatus('Videos must be MP4 or WebM files.', 'error');
        return;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        setVideoStatus('That video is larger than 25 MB.', 'error');
        return;
      }
      var packId = videoButton.getAttribute('data-pack-id');
      var maxVideos = Number(videoButton.getAttribute('data-max')) || 4;
      var count = Number(videoButton.getAttribute('data-count')) || 0;
      if (count >= maxVideos) {
        setVideoStatus('This pack already has ' + maxVideos + ' videos. Remove one first.', 'error');
        return;
      }
      var form = new FormData();
      form.append('packId', packId);
      form.append('video', file);
      videoButton.disabled = true;
      setVideoStatus('Uploading the video…');
      try {
        var response = await fetch('/studio/api/gallery/video', { method: 'POST', body: form });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
          return;
        }
        if (!response.ok) throw new Error(data.error || 'The video could not be saved.');
        setVideoStatus('Video added. Reloading…', 'ok');
        window.setTimeout(function () { window.location.reload(); }, 700);
      } catch (error) {
        setVideoStatus(error.message, 'error');
        videoButton.disabled = false;
      }
    });
  }

  document.querySelectorAll('[data-gallery-video-remove]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var videoId = button.getAttribute('data-gallery-video-remove');
      var packId = button.getAttribute('data-pack-id');
      button.disabled = true;
      setVideoStatus('Removing the video…');
      try {
        var response = await fetch('/studio/api/gallery/video/' + encodeURIComponent(videoId) + '?packId=' + encodeURIComponent(packId), { method: 'DELETE' });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
          return;
        }
        if (!response.ok) throw new Error(data.error || 'The video could not be removed.');
        var item = document.querySelector('[data-gallery-video="' + videoId + '"]');
        if (item) item.remove();
        var countEl = document.getElementById('videoCount');
        if (countEl) countEl.textContent = String(data.count || 0);
        if (videoButton) videoButton.setAttribute('data-count', String(data.count || 0));
        setVideoStatus('Video removed.', 'ok');
      } catch (error) {
        setVideoStatus(error.message, 'error');
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-gallery-remove]').forEach(function (button) {
    button.addEventListener('click', async function () {
      var imageId = button.getAttribute('data-gallery-remove');
      var packId = button.getAttribute('data-pack-id');
      button.disabled = true;
      setStatus('Removing the picture…');
      try {
        var response = await fetch('/studio/api/gallery/' + encodeURIComponent(imageId) + '?packId=' + encodeURIComponent(packId), { method: 'DELETE' });
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          window.location.href = '/login?returnTo=' + encodeURIComponent('/studio/gallery?pack=' + packId);
          return;
        }
        if (!response.ok) throw new Error(data.error || 'The picture could not be removed.');
        var item = document.querySelector('[data-gallery-item="' + imageId + '"]');
        if (item) item.remove();
        var countEl = document.getElementById('galleryCount');
        if (countEl) countEl.textContent = String(data.count || 0);
        if (uploadButton) uploadButton.setAttribute('data-count', String(data.count || 0));
        setStatus('Picture removed.', 'ok');
      } catch (error) {
        setStatus(error.message, 'error');
        button.disabled = false;
      }
    });
  });
})();
