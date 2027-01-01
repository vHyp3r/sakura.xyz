// Inside the Sakura app the page cannot save a file, and it cannot pass one to
// another app. So a pack download goes to the app: the app fetches the file and
// writes it into Minecraft's folder. When the app cannot reach that folder, it
// opens the iOS share sheet instead, where Minecraft takes the .mcpack.
//
// The app adds the message handler window.webkit.messageHandlers.sakuraImport to
// every page it loads, and marks the page with window.sakuraApp.
// A browser has no mark and no handler, so this file does nothing there and the
// download link works as before.
(function () {
  function handler() {
    var webkit = window.webkit;
    return webkit && webkit.messageHandlers ? webkit.messageHandlers.sakuraImport : null;
  }

  // The app marks every page it loads. A browser page has no mark.
  function inApp() {
    if (window.sakuraApp === true) { return true; }
    var root = document.documentElement;
    return !!(root && root.getAttribute('data-sakura-app') === '1');
  }

  var status = document.querySelector('#packActionStatus');
  var waiting = null;

  function say(text) {
    if (status) { status.textContent = text; }
  }

  function sizeText(bytes) {
    if (bytes >= 1024 * 1024) { return (bytes / (1024 * 1024)).toFixed(1) + ' MB'; }
    if (bytes >= 1024) { return Math.round(bytes / 1024) + ' KB'; }
    return Math.round(bytes) + ' bytes';
  }

  function noHandler() {
    say('This version of the app cannot open the share sheet. Install the newest version of the app, then try again.');
  }

  // When the app has no handler, the download button can do nothing. Say so at
  // once, so a broken app build shows the reason.
  if (inApp() && !handler()) { noHandler(); }

  // The app calls this to show a step before the final result.
  window.sakuraImportNote = function (message) {
    if (message) { say(message); }
  };

  // The app calls this while the file downloads. expected is 0 when the server
  // does not give the full size.
  window.sakuraImportProgress = function (requestId, received, expected) {
    if (!waiting || waiting.requestId !== requestId) { return; }

    var got = Math.max(0, Number(received) || 0);
    var total = Math.max(0, Number(expected) || 0);
    if (total > 0) {
      var percent = Math.min(100, Math.floor((got / total) * 100));
      say('Downloading the pack… ' + percent + '% (' + sizeText(got) + ' of ' + sizeText(total) + ')');
    } else {
      say('Downloading the pack… ' + sizeText(got));
    }
  };

  // The app calls this when the download ends or the share sheet closes.
  window.sakuraImportResult = function (requestId, ok, message) {
    if (!waiting || waiting.requestId !== requestId) { return; }

    var current = waiting;
    waiting = null;
    current.link.textContent = current.label;

    if (message) {
      say(message);
      return;
    }
    say(ok ? 'The pack is in Minecraft. Open Minecraft, then Settings, then Global Resources, to turn it on.' : 'The pack did not reach Minecraft.');
  };

  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a.detail-download') : null;
    if (!link) { return; }

    // No handler in a browser means the browser downloads the file on its own.
    // No handler in the app is an error, so show it.
    var send = handler();
    if (!send) {
      if (!inApp()) { return; }
      event.preventDefault();
      noHandler();
      return;
    }

    event.preventDefault();

    if (waiting) {
      say('Wait for the last download to finish.');
      return;
    }

    var requestId = 'pack-' + Date.now();
    var label = link.textContent;
    link.textContent = 'Opening the pack…';
    waiting = { requestId: requestId, link: link, label: label };
    say('Downloading the pack. The app adds it to Minecraft when the file is ready.');

    try {
      send.postMessage({
        url: new URL(link.getAttribute('href'), window.location.href).href,
        requestId: requestId
      });
    } catch (error) {
      waiting = null;
      link.textContent = label;
      say('The pack did not open. Try again.');
    }
  });
})();
