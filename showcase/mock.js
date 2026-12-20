/* In-browser mock device for the static showcase. No network I/O. */
(function () {
  var SCHEMA = window.PARASOL_DEMO_SCHEMA || {settings: {}, status: {}};
  var MASK = "********";
  var AP_PASS = "A1B2-C3D4-E5F6-7A8B";

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function serial(text) { console.log("[parasol-demo] " + text); }

  function seed(store, groups) {
    for (var g in groups) {
      var grp = groups[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var def = grp[k];
        if (!def || !def[2] || def[2].value === undefined) continue;
        store[g + "." + k] = def[2].value;
      }
    }
  }

  var applied = {};
  var status = {};
  seed(applied, SCHEMA.settings || {});
  seed(status, SCHEMA.status || {});

  var saved = clone(applied);
  var password = applied["wifi.password"] === MASK ? "homenet-pass" : "";
  var wifi = status["device.wifi"] || "Connected";
  var home_ip = status["device.home_ip"] || "192.168.1.42";
  var rssi = status["device.rssi"] !== undefined ? status["device.rssi"] : -55;
  status["device.wifi"] = wifi;
  status["device.home_ip"] = home_ip;
  status["device.rssi"] = rssi;

  function buildSettings() {
    var out = clone(SCHEMA.settings || {});
    for (var g in out) {
      var grp = out[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var key = g + "." + k;
        if (Object.prototype.hasOwnProperty.call(applied, key) && grp[k] && grp[k][2]) {
          grp[k][2].value = applied[key];
        }
      }
    }
    return out;
  }

  function buildStatus() {
    var out = clone(SCHEMA.status || {});
    for (var g in out) {
      var grp = out[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var key = g + "." + k;
        if (Object.prototype.hasOwnProperty.call(status, key) && grp[k] && grp[k][2]) {
          grp[k][2].value = status[key];
        }
      }
    }
    return out;
  }

  function settingsMessage(meta) {
    meta = meta || {};
    return {
      type: "settings",
      _meta: {
        dirty: meta.dirty === true,
        show_reset: meta.show_reset !== false,
        show_reboot: meta.show_reboot !== false,
        uploading: meta.uploading === true
      },
      data: buildSettings()
    };
  }

  function statusMessage() {
    return {type: "status", data: buildStatus()};
  }

  var sockets = [];

  function broadcast(msg) {
    var raw = JSON.stringify(msg);
    for (var i = sockets.length - 1; i >= 0; i--) {
      var s = sockets[i];
      if (s.readyState === 1 && s.onmessage) s.onmessage({data: raw});
    }
  }

  function FakeWebSocket(url) {
    this.url = url;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    sockets.push(this);
    var self = this;
    setTimeout(function () {
      if (self.readyState !== 0) return;
      self.readyState = 1;
      if (self.onopen) self.onopen({type: "open"});
      if (self.onmessage) self.onmessage({data: JSON.stringify(statusMessage())});
      if (self.onmessage) self.onmessage({data: JSON.stringify(settingsMessage())});
    }, 0);
  }
  FakeWebSocket.prototype.send = function (raw) {
    if (this.readyState !== 1) return;
    var payload;
    try { payload = JSON.parse(raw); } catch (e) { return; }
    if (this.onmessage) this.onmessage({data: JSON.stringify(payload)});
  };
  FakeWebSocket.prototype.close = function () {
    if (this.readyState === 3) return;
    this.readyState = 3;
    var i = sockets.indexOf(this);
    if (i >= 0) sockets.splice(i, 1);
    if (this.onclose) this.onclose({type: "close"});
  };
  FakeWebSocket.CONNECTING = 0;
  FakeWebSocket.OPEN = 1;
  FakeWebSocket.CLOSING = 2;
  FakeWebSocket.CLOSED = 3;
  window.WebSocket = FakeWebSocket;

  function response(statusCode, text) {
    return {
      ok: statusCode >= 200 && statusCode < 300,
      status: statusCode,
      text: function () { return Promise.resolve(text); },
      json: function () { return Promise.resolve(JSON.parse(text)); }
    };
  }

  function routeFetch(method, url, opts) {
    return response(404, "Not Found");
  }

  window.fetch = function (url, opts) {
    opts = opts || {};
    var method = String(opts.method || "GET").toUpperCase();
    return Promise.resolve(routeFetch(method, String(url), opts));
  };

  function formatUptime(total) {
    var d = Math.floor(total / 86400);
    var h = Math.floor(total % 86400 / 3600);
    var m = Math.floor(total % 3600 / 60);
    var s = total % 60;
    if (d > 0) return d + "d " + h + "h " + m + "m " + s + "s";
    if (h > 0) return h + "h " + m + "m " + s + "s";
    if (m > 0) return m + "m " + s + "s";
    return s + "s";
  }

  var tick = 0;
  function tickStatus() {
    tick++;
    status["device.uptime"] = formatUptime(tick * 3);
    status["device.heap"] = "180 KB";
    rssi = wifi === "Connected" ? -55 + ((tick * 5) % 7) - 3 : 0;
    status["device.rssi"] = rssi;
    broadcast(statusMessage());
  }
  setInterval(tickStatus, 3000);

  function apSsid(mac) {
    var hex = String(mac || "").replace(/[^0-9a-fA-F]/g, "");
    return "parasol-demo-" + (hex.length >= 4 ? hex.slice(-4).toUpperCase() : "0000");
  }

  serial("Parasol demo — " + (status["device.chip"] || "ESP32"));
  serial("MAC " + (status["device.mac"] || ""));
  serial("AP " + apSsid(status["device.mac"]) + "  pass " + AP_PASS);
  serial("AP IP " + (status["device.ap_ip"] || "192.168.4.1") +
    "  STA IP: " + (wifi === "Connected" ? home_ip : "not connected"));
  serial("Open http://192.168.4.1/ after joining; type help for serial commands.");
})();
