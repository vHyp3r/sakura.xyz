// Inside the Sakura app the page cannot save a file, and it cannot pass one to
// another app. So a pack download goes to the app: the app fetches the file and
// opens the iOS share sheet, where Minecraft takes the .mcpack and imports it.
//
// In a browser there is no SakuraImport plugin, so this file does nothing and
// the download link works as before.
(function () {
  var capacitor = window.Capacitor;
  var plugin = capacitor && capacitor.Plugins && capacitor.Plugins.SakuraImport;
  if (!plugin || typeof plugin.saveAndShare !== 'function') { return; }

  var status = document.querySelector('#packActionStatus');

  function say(text) {
    if (status) { status.textContent = text; }
  }

  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a.detail-download') : null;
    if (!link) { return; }

    event.preventDefault();

    var url = new URL(link.getAttribute('href'), window.location.href).href;
    var label = link.textContent;
    link.textContent = 'Opening the pack…';
    say('Downloading the pack. The share sheet opens when the file is ready.');

    plugin.saveAndShare({ url: url }).then(function (result) {
      link.textContent = label;
      if (result && result.completed) {
        say('Minecraft got the pack. Open Settings, then Resource Packs, to activate it.');
        return;
      }
      say('The share sheet closed before you picked Minecraft.');
    }).catch(function (error) {
      link.textContent = label;
      say('The pack did not open: ' + (error && error.message ? error.message : 'unknown reason'));
    });
  });
})();
