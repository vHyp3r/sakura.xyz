// Upload page behaviour: readable file choices, a picture preview, checks
// before the upload starts, and a live progress bar.
//
// The form still posts normally when JavaScript is off. With JavaScript on we
// send the same FormData with XMLHttpRequest, because only that reports upload
// progress on a phone connection.
(function () {
  const form = document.getElementById('uploadForm');
  if (!form) return;

  const planMaxMb = Number(form.dataset.maxFileMb);
  const MAX_PACK_MB = Number.isFinite(planMaxMb) && planMaxMb > 0 ? planMaxMb : 100;
  const MAX_PACK_BYTES = MAX_PACK_MB * 1024 * 1024;
  const MAX_THUMB_BYTES = 2 * 1024 * 1024;

  const packInput = document.getElementById('packFile');
  const packName = document.getElementById('packFileName');
  const packError = document.getElementById('packFileError');

  const thumbInput = document.getElementById('thumbnail');
  const thumbName = document.getElementById('thumbnailName');
  const thumbError = document.getElementById('thumbnailError');
  const thumbPreview = document.getElementById('thumbnailPreview');
  const thumbImage = document.getElementById('thumbnailImage');
  const thumbMeta = document.getElementById('thumbnailMeta');
  const thumbClear = document.getElementById('thumbnailClear');

  const progress = document.getElementById('uploadProgress');
  const progressFill = document.getElementById('uploadProgressFill');
  const progressLabel = document.getElementById('uploadProgressLabel');
  const formError = document.getElementById('formError');
  const submitButton = document.getElementById('uploadSubmit');

  let previewUrl = null;
  let uploadPercent = 0;
  let uploading = false;

  function formatSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function showError(element, message) {
    if (!element) return;
    element.textContent = message || '';
    element.hidden = !message;
  }

  function clearPreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    thumbImage.removeAttribute('src');
    thumbPreview.hidden = true;
  }

  packInput.addEventListener('change', () => {
    const file = packInput.files && packInput.files[0];
    showError(packError, '');

    if (!file) {
      packName.textContent = 'No file chosen';
      return;
    }

    packName.textContent = file.name + ' · ' + formatSize(file.size);

    if (!/\.mcpack$/i.test(file.name)) {
      showError(packError, 'That file is not a .mcpack pack. Choose a file whose name ends in .mcpack.');
    } else if (file.size > MAX_PACK_BYTES) {
      showError(
        packError,
        'That pack is ' + formatSize(file.size) + '. Your plan allows pack files up to ' + MAX_PACK_MB + ' MB.'
      );
    }
  });

  thumbInput.addEventListener('change', () => {
    const file = thumbInput.files && thumbInput.files[0];
    showError(thumbError, '');
    clearPreview();

    if (!file) {
      thumbName.textContent = 'No picture chosen';
      return;
    }

    thumbName.textContent = file.name + ' · ' + formatSize(file.size);

    if (file.size > MAX_THUMB_BYTES) {
      // Clear the choice so the form cannot send a picture the server will reject.
      thumbInput.value = '';
      thumbName.textContent = 'No picture chosen';
      showError(thumbError, 'That picture is ' + formatSize(file.size) + '. The maximum size is 2 MB.');
      return;
    }

    previewUrl = URL.createObjectURL(file);
    thumbImage.src = previewUrl;
    thumbMeta.textContent = formatSize(file.size);
    thumbPreview.hidden = false;

    thumbImage.onload = () => {
      if (thumbImage.naturalWidth) {
        thumbMeta.textContent =
          thumbImage.naturalWidth + ' x ' + thumbImage.naturalHeight + ' px · ' + formatSize(file.size);
      }
    };
  });

  thumbClear.addEventListener('click', () => {
    thumbInput.value = '';
    thumbName.textContent = 'No picture chosen';
    showError(thumbError, '');
    clearPreview();
  });

  function validate() {
    let ok = true;
    const pack = packInput.files && packInput.files[0];

    if (!pack) {
      showError(packError, 'Choose a .mcpack file to upload.');
      ok = false;
    } else if (!/\.mcpack$/i.test(pack.name)) {
      showError(packError, 'That file is not a .mcpack pack. Choose a file whose name ends in .mcpack.');
      ok = false;
    } else if (pack.size > MAX_PACK_BYTES) {
      showError(packError, 'That pack is ' + formatSize(pack.size) + '. Your plan allows pack files up to ' + MAX_PACK_MB + ' MB.');
      ok = false;
    }

    const thumb = thumbInput.files && thumbInput.files[0];
    if (thumb && thumb.size > MAX_THUMB_BYTES) {
      showError(thumbError, 'That picture is ' + formatSize(thumb.size) + '. The maximum size is 2 MB.');
      ok = false;
    }

    if (!ok) {
      const firstError = form.querySelector('.alert-error:not([hidden])');
      if (firstError) firstError.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    return ok;
  }

  function csrfToken() {
    const field = form.querySelector('input[name="_csrf"]');
    return field ? field.value : '';
  }

  // Ask the server if the token is still good before the file leaves the phone.
  // Returns 'ok', 'expired' (the expired page is already on screen) or
  // 'unknown' (no answer; let the upload report a real fault).
  function checkToken() {
    const token = csrfToken();
    if (!token || !window.fetch) return Promise.resolve('unknown');

    const action = form.getAttribute('action') || '/upload';
    const url = action.replace(/\/+$/, '') + '/token';

    return fetch(url, {
      method: 'POST',
      headers: { 'X-CSRF-Token': token },
      credentials: 'same-origin',
      body: '',
      cache: 'no-store',
    }).then((response) => {
      if (response.ok) return 'ok';
      return response.text().then((text) => {
        // The server sends the expired-form page, not a one-line message.
        if (text && /<html[\s>]/i.test(text)) {
          document.open();
          document.write(text);
          document.close();
          return 'expired';
        }
        return 'unknown';
      });
    }).catch(() => 'unknown');
  }

  function setProgress(percent, label) {
    uploadPercent = Math.max(0, Math.min(100, percent));
    progressFill.style.width = uploadPercent + '%';
    progressLabel.textContent = label;
    progress.hidden = false;
  }

  function setBusy(busy) {
    uploading = busy;
    submitButton.disabled = busy;
    submitButton.textContent = busy ? 'Uploading ' + uploadPercent + '%' : 'Upload pack';
    if (!busy) progress.hidden = true;
  }

  form.addEventListener('submit', async (event) => {
    if (uploading) {
      event.preventDefault();
      return;
    }
    if (!validate()) {
      event.preventDefault();
      return;
    }
    if (!window.XMLHttpRequest || !window.FormData) return; // Let the browser post.

    event.preventDefault();
    showError(formError, '');
    setBusy(true);
    submitButton.textContent = 'Checking the page…';

    const tokenState = await checkToken();
    if (tokenState === 'expired') return;

    setProgress(0, 'Starting the upload…');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.action, true);
    xhr.responseType = 'text';

    xhr.upload.addEventListener('progress', (progressEvent) => {
      if (!progressEvent.lengthComputable) {
        setProgress(0, 'Uploading…');
        return;
      }
      const percent = Math.round((progressEvent.loaded / progressEvent.total) * 100);
      setProgress(percent, 'Uploading ' + percent + '% · ' + formatSize(progressEvent.loaded) + ' of ' + formatSize(progressEvent.total));
      submitButton.textContent = 'Uploading ' + percent + '%';
    });

    xhr.upload.addEventListener('load', () => {
      // The server still unpacks and checks the zip after the data arrives.
      setProgress(100, 'Upload done. Checking the pack…');
      submitButton.textContent = 'Checking the pack…';
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 400 && xhr.responseText) {
        // Show the server page (success or a readable error) in place.
        document.open();
        document.write(xhr.responseText);
        document.close();
        return;
      }
      // A full page (the expired-form page, for example) explains itself better
      // than a one-line message under the button.
      if (xhr.responseText && /<html[\s>]/i.test(xhr.responseText)) {
        document.open();
        document.write(xhr.responseText);
        document.close();
        return;
      }
      setBusy(false);
      showError(formError, 'The upload failed. Please try again in a moment.');
      showError(packError, '');
    });

    xhr.addEventListener('error', () => {
      setBusy(false);
      showError(formError, 'The upload stopped before it finished. Check your connection and try again.');
    });

    xhr.addEventListener('abort', () => {
      setBusy(false);
      showError(formError, 'The upload was cancelled.');
    });

    xhr.send(new FormData(form));
  });
})();
