(() => {
  const packId = window.packId;
  if (!packId) return;

  const saveButton = document.querySelector('#savePackButton');
  const likeButton = document.querySelector('#likePackButton');
  const authorButton = document.querySelector('#authorPackButton');
  const commentButton = document.querySelector('#commentPackButton');
  const superReactButton = document.querySelector('#superReactButton');
  const status = document.querySelector('#packActionStatus');
  const comments = document.querySelector('#commentList');
  const commentCount = document.querySelector('#commentCount');
  const commentForm = document.querySelector('#commentForm');
  const commentBody = document.querySelector('#commentBody');
  const starButtons = document.querySelectorAll('[data-rating-value]');
  const ratingAverage = document.querySelector('#ratingAverage');
  const ratingCount = document.querySelector('#ratingCount');
  const favoriteCountText = document.querySelector('#favoriteCountText');
  const editionButtons = document.querySelectorAll('[data-edition]');
  const versionSelect = document.querySelector('#versionSelect');
  const packEditForm = document.querySelector('#packEditForm');
  const packEditStatus = document.querySelector('#packEditStatus');
  const deletePackButton = document.querySelector('#deletePackButton');
  const deletePackStatus = document.querySelector('#deletePackStatus');
  let selectedEdition = 'bedrock';

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[character]));

  const setStatus = (message) => {
    status.textContent = message;
    window.clearTimeout(setStatus.timer);
    setStatus.timer = window.setTimeout(() => { status.textContent = ''; }, 3500);
  };

  const request = async (url, options = {}) => {
    const isFormData = options.body instanceof FormData;
    const response = await fetch(url, {
      ...options,
      headers: isFormData ? (options.headers || {}) : { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to complete that action.');
    return result;
  };

  const paintStars = (value) => {
    starButtons.forEach((button) => {
      const on = Number(button.dataset.ratingValue) <= Number(value || 0);
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
  };

  const paintRating = (rating) => {
    if (!rating) return;
    const count = Number(rating.count) || 0;
    paintStars(Number(rating.value) || Math.round(Number(rating.average) || 0));
    if (ratingAverage) ratingAverage.textContent = count ? Number(rating.average).toFixed(1) : 'No ratings yet';
    if (ratingCount) ratingCount.textContent = count === 1 ? '1 rating' : count ? `${count} ratings` : '';
  };

  const paintFavorite = (saved, count) => {
    saveButton.textContent = saved ? '♥ Favorited' : '♡ Favorite';
    saveButton.setAttribute('aria-pressed', String(Boolean(saved)));
    if (favoriteCountText && count !== undefined && count !== null) {
      const total = Number(count) || 0;
      favoriteCountText.textContent = `${total} favorite${total === 1 ? '' : 's'}`;
    }
  };

  const loadAccount = async () => {
    const response = await fetch('/api/account/me', { cache: 'no-store' });
    const result = await response.json();
    return result.authenticated ? result.account : null;
  };

  const renderComments = (items) => {
    comments.replaceChildren();
    commentCount.textContent = String(items.length);
    if (!items.length) {
      comments.textContent = 'No comments yet. Start the conversation.';
      comments.className = 'pack-comments-empty';
      return;
    }
    comments.className = '';
    items.forEach((comment) => {
      const element = document.createElement('article');
      element.className = 'pack-comment';
      element.innerHTML = `<strong>${escapeHtml(comment.username)}</strong><time>${new Date(comment.createdAt).toLocaleDateString()}</time><p>${escapeHtml(comment.body)}</p>`;
      comments.appendChild(element);
    });
  };

  const loadComments = async () => {
    const result = await request(`/api/packs/${packId}/comments`);
    renderComments(result.comments || []);
  };

  const requireAction = async (action) => {
    try {
      const result = await action();
      if (result.saved !== undefined) paintFavorite(result.saved, result.favorites);
      if (result.liked !== undefined) {
        likeButton.textContent = result.liked ? '♥' : '♡';
        document.querySelector('#packLikes').textContent = result.likes;
      }
      if (result.reacted !== undefined) superReactButton.textContent = result.reacted ? '⚡' : '⌯';
      return result;
    } catch (error) {
      setStatus(error.message);
      return null;
    }
  };

  saveButton.onclick = () => requireAction(() => request(`/api/packs/${packId}/library`, { method: 'POST' }));

  // The server render puts this viewer's vote on the page, so a second tap on
  // the same star can send 0 and take the vote back.
  let myRatingValue = Number(window.packRatingValue) || 0;

  const sendRating = async (value) => {
    try {
      const result = await request(`/api/packs/${packId}/rating`, {
        method: 'POST',
        body: JSON.stringify({ value }),
      });
      myRatingValue = Number(result.value) || 0;
      paintRating(result);
      setStatus(myRatingValue
        ? `You rated this pack ${myRatingValue} star${myRatingValue === 1 ? '' : 's'}.`
        : 'Your vote was taken back.');
    } catch (error) {
      setStatus(error.message);
    }
  };

  starButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const value = Number(button.dataset.ratingValue);
      if (!value) return;
      sendRating(value === myRatingValue ? 0 : value);
    });
  });

  // The stars are buttons, so Enter and Space already work. The arrow keys move
  // between them, as a group of buttons should.
  const starGroup = document.querySelector('[aria-label="Rate this pack"]');
  if (starGroup) {
    starGroup.addEventListener('keydown', (event) => {
      const buttons = [...starButtons];
      const index = buttons.indexOf(document.activeElement);
      if (index === -1) return;

      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = Math.min(buttons.length - 1, index + 1);
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = Math.max(0, index - 1);
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = buttons.length - 1;
      if (next === null) return;

      event.preventDefault();
      buttons[next].focus();
    });
  }
  likeButton.onclick = () => requireAction(() => request(`/api/packs/${packId}/like`, { method: 'POST' }));
  superReactButton.onclick = () => requireAction(() => request(`/api/packs/${packId}/super-react`, { method: 'POST' }));
  authorButton.onclick = () => {
    const author = document.querySelector('.detail-creator strong')?.textContent.trim();
    if (author) window.location.href = `/search?q=${encodeURIComponent(author)}`;
  };
  commentButton.onclick = () => {
    document.querySelector('#packComments').scrollIntoView({ behavior: 'smooth' });
    commentBody.focus();
  };
  commentForm.onsubmit = async (event) => {
    event.preventDefault();
    const body = commentBody.value.trim();
    if (!body) return;
    const result = await requireAction(() => request(`/api/packs/${packId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }));
    if (result?.comment) {
      commentBody.value = '';
      loadComments().catch((error) => setStatus(error.message));
    }
  };

  editionButtons.forEach((button) => button.addEventListener('click', () => {
    if (button.disabled) return;
    selectedEdition = button.dataset.edition;
    editionButtons.forEach((item) => item.classList.toggle('active', item === button));
    const version = selectedEdition === 'java'
      ? (window.packJavaVersion || 'Version not specified')
      : (window.packBedrockVersion || 'Version not specified');
    versionSelect.innerHTML = `✓ Minecraft ${selectedEdition === 'java' ? 'Java' : 'Bedrock'} <span>${escapeHtml(version)}</span>`;
    const download = document.querySelector('.detail-download');
    if (download) download.href = `/packs/${packId}/download${selectedEdition === 'java' ? '?edition=java' : ''}`;
  }));

  packEditForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    packEditStatus.textContent = 'Saving…';
    try {
      const result = await request(`/api/packs/${packId}`, { method: 'PATCH', body: new FormData(packEditForm) });
      if (!result.pack) throw new Error('The pack was not updated. Reload the page and try again.');
      window.packBedrockVersion = result.pack.bedrockVersion || '';
      window.packJavaVersion = result.pack.javaVersion || '';
      window.packJavaAvailable = Boolean(result.pack.javaFileStorageId);
      const javaButton = document.querySelector('[data-edition="java"]');
      if (javaButton) javaButton.disabled = !window.packJavaAvailable;
      const currentVersion = selectedEdition === 'java' ? window.packJavaVersion : window.packBedrockVersion;
      const currentEdition = selectedEdition === 'java' ? 'Java' : 'Bedrock';
      versionSelect.innerHTML = `✓ Minecraft ${currentEdition} <span>${escapeHtml(currentVersion || 'Version not specified')}</span>`;
      const download = document.querySelector('.detail-download');
      if (download) download.href = `/packs/${packId}/download${selectedEdition === 'java' ? '?edition=java' : ''}`;
      const javaInput = packEditForm.elements.namedItem('javaFile');
      if (javaInput) javaInput.value = '';
      packEditStatus.textContent = result.cleanupWarning || 'Pack details saved.';
      if (result.cleanupWarning) packEditStatus.setAttribute('role', 'alert');
      else packEditStatus.removeAttribute('role');
    } catch (error) {
      packEditStatus.textContent = error.message;
    }
  });

  deletePackButton?.addEventListener('click', async () => {
    if (!window.confirm('Delete this pack permanently? Its files and pack-page data will also be removed. This cannot be undone.')) return;
    deletePackButton.disabled = true;
    deletePackStatus.textContent = 'Deleting…';
    try {
      const result = await request(`/api/packs/${packId}`, { method: 'DELETE' });
      if (result.cleanupWarnings?.length) {
        deletePackStatus.textContent = `Pack deleted. Cleanup needs attention: ${result.cleanupWarnings.join(', ')}. Redirecting…`;
        window.setTimeout(() => window.location.assign('/packs'), 1800);
      } else {
        window.location.assign('/packs');
      }
    } catch (error) {
      deletePackStatus.textContent = error.message;
      deletePackButton.disabled = false;
    }
  });

  request(`/api/packs/${packId}/view`, { method: 'POST' })
    .then((result) => {
      document.querySelector('#packViews').textContent = Number(result.views).toLocaleString();
      if (!result.counted) setStatus('View already counted for this visitor today.');
    })
    .catch(() => {});
  loadComments().catch((error) => setStatus(error.message));

  loadAccount().then((account) => {
    if (!account) return;
    // The stars already show this account's rating from the server render; only
    // the favorite state needs a refresh here, for a page served from cache.
    paintFavorite(account.savedPacks?.includes(packId));
    likeButton.textContent = account.likedPacks?.includes(packId) ? '♥' : '♡';
  }).catch(() => {});
})();
