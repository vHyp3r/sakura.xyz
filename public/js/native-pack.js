// Inside the Sakura app the page cannot save a file, and it cannot pass one to
// another app. So a pack download goes to the app: the app fetches the file and
// opens the iOS share sheet, where Minecraft takes the .mcpack and imports it.
//
// The app adds the message handler window.webkit.messageHandlers.sakuraImport to
// every page it loads. A browser has no such handler, so this file does nothing
// there and the download link works as before.
(function () {
  function app() {
    var webkit = window.webkit;
    return webkit && webkit.messageHandlers ? webkit.messageHandlers.sakuraImport : null;
  }

  var status = document.querySelector('#packActionStatus');
  var waiting = null;

  function say(text) {
    if (status) { status.textContent = text; }
  }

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
    say(ok ? 'Minecraft has the pack. Open Settings, then Resource Packs, to turn it on.' : 'The pack did not reach Minecraft.');
  };

  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a.detail-download') : null;
    if (!link) { return; }

    // No handler means a browser, which downloads the file on its own.
    var handler = app();
    if (!handler) { return; }

    event.preventDefault();

    if (waiting) {
      say('Wait for the last download to finish.');
      return;
    }

    var requestId = 'pack-' + Date.now();
    var label = link.textContent;
    link.textContent = 'Opening the pack…';
    waiting = { requestId: requestId, link: link, label: label };
    say('Downloading the pack. The share sheet opens when the file is ready.');

    try {
      handler.postMessage({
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
