// The API is protected by csurf, so every same-origin POST/PATCH/DELETE needs
// the token from /api/csrf-token. This wrapper adds it once for the whole page
// so individual scripts do not each have to remember.
(function () {
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!nativeFetch) return;

  var tokenPromise = null;
  var SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

  function getToken() {
    if (!tokenPromise) {
      tokenPromise = nativeFetch('/api/csrf-token', { credentials: 'same-origin' })
        .then(function (response) {
          return response.ok ? response.json() : null;
        })
        .then(function (body) {
          return (body && body.csrfToken) || null;
        })
        .catch(function () {
          return null;
        });
    }
    return tokenPromise;
  }

  window.fetch = function (input, init) {
    var options = init ? Object.assign({}, init) : {};
    var request = typeof input === 'string' ? { url: input, method: null, headers: null } : input || {};
    var url = String(request.url || '');
    var method = String(options.method || request.method || 'GET').toUpperCase();
    var sameOrigin = url.indexOf('/') === 0 || url.indexOf(window.location.origin) === 0;

    if (!sameOrigin || SAFE_METHODS.indexOf(method) !== -1) {
      return nativeFetch(input, init);
    }

    return getToken().then(function (token) {
      if (token) {
        var headers = new Headers(options.headers || request.headers || {});
        headers.set('X-CSRF-Token', token);
        options.headers = headers;
      }
      return nativeFetch(input, options);
    });
  };
})();
