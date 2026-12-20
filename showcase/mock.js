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
  var savedPassword = password;
  var wifi = status["device.wifi"] || "Connected";
  var home_ip = status["device.home_ip"] || "192.168.1.42";
  var rssi = status["device.rssi"] !== undefined ? status["device.rssi"] : -55;

  function syncStatus() {
    status["device.wifi"] = wifi;
    status["device.home_ip"] = home_ip;
    status["device.rssi"] = rssi;
  }
  syncStatus();

  var savedWifi = [wifi, home_ip, rssi];
  var dirty = false;
  var changeCount = 0;
  var uploading = false;
  var demoTimer = null;
  var joinTimers = [];

  function clearDemoTimer() {
    if (demoTimer) { clearTimeout(demoTimer); demoTimer = null; }
  }

  function cancelJoins() {
    for (var i = 0; i < joinTimers.length; i++) clearTimeout(joinTimers[i]);
    joinTimers = [];
  }

  function scheduleJoin(ssid) {
    cancelJoins();
  }

  function restoreSaved() {
    applied = clone(saved);
    password = savedPassword;
    wifi = savedWifi[0];
    home_ip = savedWifi[1];
    rssi = savedWifi[2];
    syncStatus();
    dirty = false;
  }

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

  function settingsMessage() {
    return {
      type: "settings",
      _meta: {
        dirty: dirty === true,
        show_reset: true,
        show_reboot: true,
        uploading: uploading === true
      },
      data: buildSettings()
    };
  }

  function statusMessage() {
    return {type: "status", data: buildStatus()};
  }

  var sockets = [];

  function deliver(sock, msg) {
    if (sock && sock.readyState === 1 && sock.onmessage) {
      sock.onmessage({data: JSON.stringify(msg)});
    }
  }

  function broadcast(msg) {
    var raw = JSON.stringify(msg);
    for (var i = sockets.length - 1; i >= 0; i--) {
      var s = sockets[i];
      if (s.readyState === 1 && s.onmessage) s.onmessage({data: raw});
    }
  }

  function broadcastSettings() { broadcast(settingsMessage()); }
  function broadcastStatus() { broadcast(statusMessage()); }
  function broadcastMessage(level, text) {
    serial(level + ": " + text);
    broadcast({type: "message", level: level, message: text});
  }

  function nonFileCount() {
    var n = 0;
    var groups = SCHEMA.settings || {};
    for (var g in groups) {
      var grp = groups[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var def = grp[k];
        if (!Array.isArray(def) || !def[0] || def[0] === "file") continue;
        n++;
      }
    }
    return n;
  }

  function invalidPin(v) {
    if (typeof v !== "number" || !isFinite(v) || Math.floor(v) !== v) return true;
    if (v < 0 || v > 33) return true;
    return v === 0 || (v >= 6 && v <= 11) || v === 12 || v === 15;
  }

  function applyField(key, value) {
    var current = applied[key];
    if (key === "wifi.password") {
      if (typeof value !== "string") return {value: current, rejected: true};
      if (value === "" || /^\*+$/.test(value)) return {value: current};
      if (value.length < 8 || value.length > 63) {
        return {value: current, message: "Password must be 8–63 characters"};
      }
      password = value;
      return {value: MASK};
    }
    if (key === "led.mono_pin" || key === "led.rgb_pin") {
      if (invalidPin(value)) return {value: current, rejected: true};
      var out = applied["led.output"];
      var inactive = (key === "led.rgb_pin" && out === "mono") ||
                     (key === "led.mono_pin" && out === "rgb");
      if (inactive) {
        if (value !== current) {
          return {value: current, message: "Switch LED output to " +
            (key === "led.mono_pin" ? "Mono" : "RGB") + " to change this pin"};
        }
        return {value: current};
      }
      return {value: value};
    }
    if (key === "file.contents") {
      if (typeof value !== "string" || value.length > 2048) {
        return {value: current, rejected: true};
      }
      return {value: value};
    }
    return {value: value};
  }

  function handleApply(sock, msg) {
    var id = msg.i;
    if (typeof id !== "number" || !isFinite(id)) {
      deliver(sock, {type: "message", level: "error", message: "Missing apply id"});
      return;
    }
    var data = msg.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      deliver(sock, {type: "ack", i: id, d: {}, e: {}});
      deliver(sock, {type: "message", level: "error", message: "Invalid data"});
      return;
    }
    var entries = [];
    for (var g in data) {
      if (g.charAt(0) === "_") continue;
      var grp = data[g];
      if (!grp || typeof grp !== "object" || Array.isArray(grp)) continue;
      var sg = SCHEMA.settings && SCHEMA.settings[g];
      if (!sg || typeof sg !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var arr = grp[k];
        if (!Array.isArray(arr) || arr.length < 3) continue;
        var def = sg[k];
        if (!Array.isArray(def) || def.length < 3) continue;
        var opts = arr[2] && typeof arr[2] === "object" ? arr[2] : {};
        entries.push({key: g + "." + k, type: def[0], value: opts.value});
      }
    }
    var d = {};
    var e = {};
    var messages = [];
    var accepted = 0;
    var rejected = false;
    for (var i = 0; i < entries.length; i++) {
      var en = entries[i];
      if (!rejected && en.type !== "file") {
        var res = applyField(en.key, en.value);
        if (res.message) messages.push(res.message);
        if (res.rejected) {
          e[en.key] = "rejected";
          rejected = true;
        } else {
          applied[en.key] = res.value;
          accepted++;
        }
      }
    }
    for (var j = 0; j < entries.length; j++) {
      d[entries[j].key] = applied[entries[j].key];
    }
    deliver(sock, {type: "ack", i: id, d: d, e: e});
    for (var mi = 0; mi < messages.length; mi++) {
      broadcastMessage("info", messages[mi]);
    }
    dirty = false;
    for (var ak in applied) {
      if (applied[ak] !== saved[ak]) { dirty = true; break; }
    }
    if (accepted > 0) broadcastSettings();
  }

  function handleSync(sock, msg) {
    var id = msg.i;
    if (typeof id !== "number" || !isFinite(id)) {
      deliver(sock, {type: "message", level: "error", message: "Missing sync id"});
      return;
    }
    var m = settingsMessage();
    m.i = id;
    deliver(sock, m);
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
      deliver(self, statusMessage());
      deliver(self, settingsMessage());
    }, 0);
  }
  FakeWebSocket.prototype.send = function (raw) {
    if (this.readyState !== 1) return;
    var payload;
    try { payload = JSON.parse(raw); } catch (e) { return; }
    if (!payload || typeof payload !== "object") return;
    if (payload.action === "apply") handleApply(this, payload);
    else if (payload.action === "sync") handleSync(this, payload);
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

  function okResponse() {
    return {
      ok: true,
      status: 200,
      text: function () { return Promise.resolve(""); },
      json: function () { return Promise.resolve({}); }
    };
  }

  function handleSave(opts) {
    if (uploading) return response(409, "Upload in progress");
    clearDemoTimer();
    var body;
    try { body = JSON.parse(opts.body); } catch (e) {
      return response(400, "Invalid JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return response(400, "Body must be a JSON object");
    }
    var rejectedKey = null;
    var messages = [];
    for (var g in body) {
      if (g.charAt(0) === "_") continue;
      var grp = body[g];
      if (!grp || typeof grp !== "object" || Array.isArray(grp)) continue;
      var sg = SCHEMA.settings && SCHEMA.settings[g];
      if (!sg || typeof sg !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var arr = grp[k];
        if (!Array.isArray(arr) || arr.length < 3) continue;
        var def = sg[k];
        if (!Array.isArray(def) || def.length < 3) continue;
        if (def[0] === "file") continue;
        var key = g + "." + k;
        var opts2 = arr[2] && typeof arr[2] === "object" ? arr[2] : {};
        var res = applyField(key, opts2.value);
        if (res.message) messages.push(res.message);
        if (res.rejected) { rejectedKey = key; break; }
        applied[key] = res.value;
      }
      if (rejectedKey) break;
    }
    if (rejectedKey) return response(400, "on_set rejected " + rejectedKey);
    for (var mi = 0; mi < messages.length; mi++) {
      broadcastMessage("info", messages[mi]);
    }

    var ssid = applied["wifi.ssid"];
    var clearWifi = ssid === "";
    var ssidChanged = ssid !== saved["wifi.ssid"];
    var passwordChanged = password !== savedPassword;
    var wasChange = applied["demo.change"] === true;
    if (wasChange) applied["demo.change"] = false;
    if (clearWifi) {
      cancelJoins();
      password = "";
      applied["wifi.password"] = "";
      wifi = "Idle";
      home_ip = "—";
      rssi = 0;
      syncStatus();
    }

    var hasContents = applied["file.contents"] !== undefined &&
                      applied["file.contents"] !== null;
    var contentsChanged = hasContents &&
                          applied["file.contents"] !== saved["file.contents"];
    if (hasContents) applied["file.notes"] = "notes.txt";

    saved = clone(applied);
    savedPassword = password;
    savedWifi = [wifi, home_ip, rssi];
    dirty = false;

    var email = applied["owner.email"] || "";
    var phone = applied["owner.phone"] || "";
    var manifest = applied["advanced.manifest_url"] || "";

    var count = nonFileCount();
    broadcastMessage("info", "Saved " + count + " settings");
    if (clearWifi) broadcastMessage("info", "Wi-Fi cleared");
    var level = applied["demo.level"];
    var text = applied["demo.text"];
    if ((level === "info" || level === "warning" || level === "error") && text) {
      broadcastMessage(level, text);
    }
    if (wasChange) {
      changeCount++;
      applied["owner.email"] = "changed" + changeCount + "@example.com";
      broadcastMessage("info", "Simulated a server change to Owner email");
      clearDemoTimer();
      demoTimer = setTimeout(function () {
        demoTimer = null;
        dirty = true;
        broadcastSettings();
      }, 250);
    }
    if (!clearWifi && password === "") {
      broadcastMessage("warning", "Enter a Wi-Fi password");
    }
    if (!clearWifi && password !== "" && (ssidChanged || passwordChanged)) {
      scheduleJoin(ssid);
    }

    broadcastSettings();

    serial("Saved " + count + " settings | email=" + email +
      " phone=" + phone + " manifest=" + manifest);
    if (contentsChanged) {
      serial("Saved /notes.txt (" + String(applied["file.contents"]).length + " bytes)");
    }
    if (wasChange) serial("Simulated server change: owner.email=" + applied["owner.email"]);
    return okResponse();
  }

  function handleReset() {
    if (uploading) return response(409, "Upload in progress");
    clearDemoTimer();
    cancelJoins();
    restoreSaved();
    broadcastSettings();
    broadcastStatus();
    broadcastMessage("info", "Changes discarded — Reset is not a factory reset");
    serial("Reset: changes discarded (not a factory reset)");
    return okResponse();
  }

  function handleReboot() {
    if (uploading) return response(409, "Upload in progress");
    clearDemoTimer();
    cancelJoins();
    var list = sockets.slice();
    for (var i = 0; i < list.length; i++) list[i].close();
    serial("Rebooting…");
    setTimeout(function () { restoreSaved(); }, 500);
    return okResponse();
  }

  function routeFetch(method, url, opts) {
    if (method === "POST" && url === "/api/settings/save") return handleSave(opts);
    if (method === "POST" && url === "/api/settings/reset") return handleReset();
    if (method === "POST" && url === "/api/system/reboot") return handleReboot();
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
