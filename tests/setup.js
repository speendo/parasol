import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

document.head.innerHTML = `
  <meta name="parasol-always-show-save" content="0">
  <meta name="parasol-ack-timeout" content="5000">
`
document.body.innerHTML = `
  <header>
    <nav>
      <ul id="nav-list"></ul>
      <details class="dropdown" id="nav-actions" hidden>
        <summary>☰</summary>
        <ul>
          <li id="nav-sep" hidden></li>
        </ul>
      </details>
    </nav>
  </header>
  <form id="config-form"></form>
  <span id="status-live" role="status"></span>
  <footer>
    <div id="status-row" hidden>
      <span id="status-icon" aria-hidden="true"></span>
      <span id="status-text"></span>
      <button id="status-dismiss" type="button" aria-label="Dismiss message">×</button>
    </div>
    <div class="footer-actions" role="group">
      <button id="btn-reset" class="secondary" hidden></button>
      <button id="btn-save-apply" disabled hidden></button>
    </div>
  </footer>
  <dialog id="reboot-dialog">
    <article>
      <header>
        <button aria-label="Close" rel="prev"></button>
        <p><strong>Reboot device?</strong></p>
      </header>
      <p>The device will restart. You will lose connection briefly.</p>
      <footer>
        <button id="reboot-cancel" class="secondary">Cancel</button>
        <button id="reboot-confirm">Reboot</button>
      </footer>
    </article>
  </dialog>
  <dialog id="server-dialog" aria-labelledby="server-dialog-title">
    <article>
      <header><h2 id="server-dialog-title">Server settings changed</h2></header>
      <p>These fields changed on the server while you were here.</p>
      <table id="server-dialog-table">
        <thead><tr><th>Field</th><th>Yours</th><th>Server</th></tr></thead>
        <tbody id="server-dialog-rows"></tbody>
      </table>
      <footer>
        <div role="group">
          <button id="server-keep" class="secondary">Keep mine</button>
          <button id="server-apply">Apply server</button>
        </div>
      </footer>
    </article>
  </dialog>
`

window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })

window.WebSocket = function (url) {
  this.url = url;
  this.readyState = 0;
  var self = this;
  setTimeout(function () {
    self.readyState = 1;
    if (self.onopen) self.onopen();
  }, 0);
};
window.WebSocket.prototype.send = function (data) {
  if (window.__test && window.__test.onWSSend) window.__test.onWSSend(data);
};
window.WebSocket.prototype.close = function () {
  this.readyState = 3;
  if (this.onclose) this.onclose();
};

if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
}

const code = readFileSync(resolve(__dirname, '../app.js'), 'utf-8')
;(0, eval)(code)

// Expose module exports on window for test access
if (typeof parasol !== 'undefined') {
  Object.keys(parasol).forEach(function (k) {
    window[k] = parasol[k];
  });
}
// __test is set up by app.js's dev guard — no additional injection needed
