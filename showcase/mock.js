/* In-browser mock device for the static showcase. No network I/O. */
(function () {
  var SCHEMA = window.PARASOL_DEMO_SCHEMA;
  if (!SCHEMA || typeof SCHEMA !== "object" ||
      !SCHEMA.settings || typeof SCHEMA.settings !== "object" ||
      !SCHEMA.status || typeof SCHEMA.status !== "object") {
    throw new Error("PARASOL_DEMO_SCHEMA missing or malformed");
  }
  var MISSING = {};
  var AP_PASS = "A1B2-C3D4-E5F6-7A8B";
  var HOME_IP = "192.168.1.42";
  var FAILED_AUTH = "Failed: authentication";
  var UPLOAD_DELAY = 200;
  var SCAN_DELAY = 500;
  var SCAN_COOLDOWN = 3000;
  var JOIN_RESULT_DELAY = 6500;
  var SCAN_NAMES = [
    ["HomeNet", "HomeNet (-48 dBm)"],
    ["CafeGuest", "CafeGuest (-67 dBm)"],
    ["Neighbours Wi-Fi", "Neighbours Wi-Fi (-80 dBm)"],
  ];
  var FAIL_NAMES = {"neighbours wi-fi": true};

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function serial(text) { console.log("[parasol-demo] " + text); }

  function seed(store, groups) {
    for (var g in groups) {
      var grp = groups[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var def = grp[k];
        if (!def || def[0] === "button" || !def[2] ||
            def[2].value === undefined) continue;
        store[g + "." + k] = def[2].value;
      }
    }
  }

  var applied = {};
  var status = {};
  seed(applied, SCHEMA.settings || {});
  seed(status, SCHEMA.status || {});

  var saved = clone(applied);
  var password = typeof applied["wifi.password"] === "string" ? applied["wifi.password"] : "";
  var savedPassword = password;
  var wifi = status["device.wifi"];
  var home_ip = status["device.home_ip"];
  var rssi = status["device.rssi"];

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
  var joinToken = 0;
  var joinActive = false;
  var scanTimers = [];
  var scanToken = 0;
  var scanActive = false;
  var scanMode = "idle";
  var scanCooldownSecs = 0;
  var buttonDefaults = {};
  var buttonState = {};
  var initialOptions = [];
  var ssidOptions = [];

  (function initRuntimeControls() {
    var settings = SCHEMA.settings || {};
    for (var g in settings) {
      var grp = settings[g];
      if (!grp || typeof grp !== "object") continue;
      for (var k in grp) {
        if (k === "label") continue;
        var def = grp[k];
        if (Array.isArray(def) && def[0] === "button") {
          var id = g + "." + k;
          buttonDefaults[id] = clone(def);
          buttonState[id] = clone(def);
        }
      }
    }
    var wifiGrp = settings.wifi;
    if (wifiGrp && wifiGrp.ssid && wifiGrp.ssid[2] &&
        Array.isArray(wifiGrp.ssid[2].options)) {
      initialOptions = clone(wifiGrp.ssid[2].options);
    }
    ssidOptions = clone(initialOptions);
  })();

  function clearDemoTimer() {
    if (demoTimer) { clearTimeout(demoTimer); demoTimer = null; }
  }

  function clearTimers(list) {
    for (var i = 0; i < list.length; i++) clearTimeout(list[i]);
    list.length = 0;
  }

  function resetButtons() {
    for (var id in buttonDefaults) buttonState[id] = clone(buttonDefaults[id]);
  }

  function setButton(id, enabled, help) {
    var def = buttonState[id];
    if (!def) return;
    if (!def[2]) def[2] = {};
    def[2].enabled = enabled;
    if (help !== undefined) def[2].help = help;
  }

  function refreshButtons() {
    var scanning = scanActive;
    var joining = joinActive;
    var scanKey = "wifi.scan";
    var joinKey = "wifi.join";
    var scanHelp = buttonDefaults[scanKey] && buttonDefaults[scanKey][2]
      ? buttonDefaults[scanKey][2].help : "";
    var joinHelp = buttonDefaults[joinKey] && buttonDefaults[joinKey][2]
      ? buttonDefaults[joinKey][2].help : "";
    if (scanning) {
      scanHelp = scanMode === "cooldown"
        ? "Try again in " + scanCooldownSecs + " s" : "Scanning…";
    }
    if (joining) joinHelp = "Joining…";
    setButton(scanKey, !joining && !scanning, scanHelp);
    setButton(joinKey, !joining && !scanning, joinHelp);
  }

  function cancelTasks() {
    joinToken++;
    scanToken++;
    clearTimers(joinTimers);
    clearTimers(scanTimers);
    joinActive = false;
    scanActive = false;
    scanMode = "idle";
    scanCooldownSecs = 0;
    resetButtons();
    ssidOptions = clone(initialOptions);
  }

  function recomputeDirty() {
    if (password !== savedPassword) return true;
    for (var k in applied) {
      if (applied[k] !== saved[k]) return true;
    }
    return false;
  }

  function startScan() {
    if (scanActive || joinActive) return false;
    scanActive = true;
    scanMode = "scanning";
    scanCooldownSecs = 0;
    refreshButtons();
    broadcastSettings();
    var token = ++scanToken;
    scanTimers.push(setTimeout(function () {
      if (token !== scanToken) return;
      ssidOptions = clone(SCAN_NAMES);
      broadcast({
        type: "options", group: "wifi", key: "ssid",
        options: clone(ssidOptions),
      });
      broadcastMessage("info", "Found " + ssidOptions.length + " networks");
      scanMode = "cooldown";
      scanCooldownSecs = 3;
      refreshButtons();
      broadcastSettings();
      [2, 1].forEach(function (sec) {
        scanTimers.push(setTimeout(function () {
          if (token !== scanToken) return;
          scanCooldownSecs = sec;
          refreshButtons();
          broadcastSettings();
        }, (3 - sec) * 1000));
      });
      scanTimers.push(setTimeout(function () {
        if (token !== scanToken) return;
        scanTimers.length = 0;
        scanActive = false;
        scanMode = "idle";
        scanCooldownSecs = 0;
        refreshButtons();
        broadcastSettings();
      }, SCAN_COOLDOWN));
    }, SCAN_DELAY));
    return true;
  }

  function startJoin() {
    if (scanActive || joinActive) return false;
    var ssid = applied["wifi.ssid"];
    if (!ssid) {
      broadcastMessage("warning", "Enter a Wi-Fi network");
      return false;
    }
    if (!password) {
      broadcastMessage("warning", "Enter a Wi-Fi password");
      return false;
    }
    joinActive = true;
    refreshButtons();
    broadcastSettings();
    var token = ++joinToken;
    var capturedPass = password;
    wifi = "Joining";
    home_ip = "—";
    rssi = 0;
    syncStatus();
    broadcastStatus();
    serial("Wi-Fi: Joining " + ssid);
    broadcastMessage("info", "Joining " + ssid + " in 5 s…");
    for (var n = 4; n >= 1; n--) {
      (function (num, delay) {
        joinTimers.push(setTimeout(function () {
          if (token !== joinToken) return;
          broadcastMessage("info", "Joining " + ssid + " in " + num + " s…");
        }, delay * 1000));
      })(n, 5 - n);
    }
    joinTimers.push(setTimeout(function () {
      if (token !== joinToken) return;
      joinTimers.length = 0;
      var fail = capturedPass === "fail" || FAIL_NAMES[ssid.toLowerCase()] === true;
      if (fail) {
        wifi = FAILED_AUTH;
        home_ip = "—";
        rssi = 0;
      } else {
        wifi = "Connected";
        home_ip = HOME_IP;
        rssi = -55;
      }
      syncStatus();
      broadcastStatus();
      broadcastMessage(fail ? "warning" : "info",
        fail ? "Wi-Fi failed: authentication — check the password"
             : "Connected to " + ssid);
      joinActive = false;
      refreshButtons();
      dirty = recomputeDirty();
      broadcastSettings();
    }, JOIN_RESULT_DELAY));
    return true;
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
        if (grp[k] && grp[k][0] === "button") {
          if (buttonState[key]) grp[k] = clone(buttonState[key]);
          continue;
        }
        if (grp[k] && grp[k][0] === "password") {
          var popts = grp[k][2] && typeof grp[k][2] === "object" ? grp[k][2] : {};
          var pval = Object.prototype.hasOwnProperty.call(applied, key)
            ? applied[key] : popts.value;
          delete popts.value;
          popts.set = typeof pval === "string" && pval !== "";
          grp[k][2] = popts;
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(applied, key) && grp[k] && grp[k][2]) {
          grp[k][2].value = applied[key];
        }
        if (g === "wifi" && k === "ssid" && grp[k] && grp[k][2]) {
          grp[k][2].options = clone(ssidOptions);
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
        if (grp[k] && grp[k][0] === "password") {
          var sopts = grp[k][2] && typeof grp[k][2] === "object" ? grp[k][2] : {};
          var sval = Object.prototype.hasOwnProperty.call(status, key)
            ? status[key] : sopts.value;
          delete sopts.value;
          sopts.set = typeof sval === "string" && sval !== "";
          grp[k][2] = sopts;
          continue;
        }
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
        if (!Array.isArray(def) || !def[0] ||
            def[0] === "file" || def[0] === "button") continue;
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

  function passwordIntent(opts) {
    if (!opts || typeof opts !== "object" ||
        !Object.prototype.hasOwnProperty.call(opts, "value")) {
      return {intent: "keep", value: MISSING};
    }
    var v = opts.value;
    if (v === null) return {intent: "clear", value: null};
    if (typeof v === "string") {
      if (v === "") return {intent: "keep", value: MISSING};
      return {intent: "set", value: v};
    }
    return {intent: "reject", value: null};
  }

  function applyField(key, value) {
    var current = applied[key];
    if (key === "wifi.password") {
      var pw = typeof current === "string" ? current : password;
      if (value === MISSING || value === "") return {value: pw, keep: true};
      if (value === null) {
        password = "";
        return {value: ""};
      }
      if (typeof value !== "string") return {value: pw, rejected: true};
      if (value.length < 8 || value.length > 63) return {value: pw, keep: true};
      password = value;
      return {value: value};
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
        if (def[0] === "button") continue;
        var opts = arr[2] && typeof arr[2] === "object" ? arr[2] : {};
        var entry = {key: g + "." + k, type: def[0], value: opts.value};
        if (def[0] === "password") {
          var pi = passwordIntent(opts);
          entry.value = pi.value;
          entry.passwordIntent = pi.intent;
        }
        entries.push(entry);
      }
    }
    var d = {};
    var e = {};
    var messages = [];
    var accepted = 0;
    var rejected = false;
    for (var i = 0; i < entries.length; i++) {
      var en = entries[i];
      if (!rejected && en.type !== "file" && en.type !== "button") {
        if (en.passwordIntent === "reject") {
          e[en.key] = "rejected";
          rejected = true;
          continue;
        }
        if (en.passwordIntent === "keep") continue;
        var res = applyField(en.key, en.value);
        if (res.message) messages.push(res.message);
        if (res.rejected) {
          e[en.key] = "rejected";
          rejected = true;
        } else if (!res.keep) {
          applied[en.key] = res.value;
          accepted++;
        }
      }
    }
    for (var j = 0; j < entries.length; j++) {
      var ek = entries[j].key;
      if (entries[j].type === "password") {
        var pv = applied[ek];
        d[ek] = typeof pv === "string" && pv !== "";
      } else {
        d[ek] = applied[ek];
      }
    }
    deliver(sock, {type: "ack", i: id, d: d, e: e});
    for (var mi = 0; mi < messages.length; mi++) {
      broadcastMessage("info", messages[mi]);
    }
    dirty = recomputeDirty();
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
      json: function () {
        return Promise.resolve().then(function () { return JSON.parse(text); });
      }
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

  function uploadField(group, key) {
    var sg = SCHEMA.settings && SCHEMA.settings[group];
    if (!sg || typeof sg !== "object") return null;
    var def = sg[key];
    if (!Array.isArray(def) || def.length < 3 || def[0] !== "file") return null;
    return def;
  }

  function parseUploadUrl(url) {
    var m = /^\/api\/upload\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(String(url));
    if (!m) return null;
    var group, key;
    try {
      group = decodeURIComponent(m[1]);
      key = decodeURIComponent(m[2]);
    } catch (e) { return null; }
    var query = {};
    if (m[3]) {
      var parts = m[3].split("&");
      for (var i = 0; i < parts.length; i++) {
        if (!parts[i]) continue;
        var eq = parts[i].indexOf("=");
        var rk = eq < 0 ? parts[i] : parts[i].slice(0, eq);
        var rv = eq < 0 ? "" : parts[i].slice(eq + 1);
        var k = decodeURIComponent(rk.replace(/\+/g, " "));
        try {
          query[k] = decodeURIComponent(rv.replace(/\+/g, " "));
        } catch (e) {
          query[k] = rv;
        }
      }
    }
    return {group: group, key: key, query: query};
  }

  function validUploadName(name) {
    if (!name || name.length >= 128 || name === "." || name === "..") return false;
    for (var i = 0; i < name.length; i++) {
      var ch = name.charAt(i);
      var code = name.charCodeAt(i);
      if (ch === "/" || ch === "\\" || code < 0x20 || code === 0x7f) return false;
    }
    return true;
  }

  function acceptEntryMatch(entry, name, mime) {
    if (!entry) return false;
    if (entry.charAt(0) === ".") {
      return name.toLowerCase().slice(-entry.length) === entry.toLowerCase();
    }
    if (entry === "*/*") return true;
    if (!mime) return false;
    if (entry.indexOf("/") < 0) return false;
    if (entry.charAt(entry.length - 1) === "*") {
      var prefix = entry.slice(0, -2);
      if (!prefix) return false;
      return mime.toLowerCase().indexOf(prefix.toLowerCase()) === 0 &&
        mime.length > prefix.length && mime.charAt(prefix.length) === "/";
    }
    return mime.toLowerCase() === entry.toLowerCase();
  }

  function acceptMatch(accept, name, mime) {
    if (!accept) return true;
    if (!name) return false;
    var entries = String(accept).split(",");
    for (var i = 0; i < entries.length; i++) {
      if (acceptEntryMatch(entries[i].trim(), name, mime)) return true;
    }
    return false;
  }

  function validateUpload(group, key, name, mime, size) {
    var def = uploadField(group, key);
    if (!def) return {status: 404, text: "Unknown field"};
    var opts = def[2] && typeof def[2] === "object" ? def[2] : {};
    if (!validUploadName(name)) return {status: 400, text: "Invalid name"};
    if (size === 0) return {status: 400, text: "Empty file"};
    var maxSize = opts.max_size || 0;
    if (maxSize && size > maxSize) return {status: 413, text: "File too large"};
    if (!acceptMatch(opts.accept, name, mime)) {
      return {status: 415, text: "File type not allowed"};
    }
    return {status: 200, text: "OK"};
  }

  function handlePreflight(u, opts) {
    if (!uploadField(u.group, u.key)) return response(404, "Unknown field");
    if (uploading) return response(409, "Upload in progress");
    var meta;
    try {
      meta = JSON.parse(opts && opts.body);
    } catch (e) {
      return response(400, "Invalid metadata");
    }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
      return response(400, "Invalid metadata");
    }
    var name = meta.name;
    var size = meta.size;
    var mime = meta.type;
    if (typeof name !== "string") return response(400, "Invalid metadata");
    if (typeof size !== "number" || !isFinite(size) || Math.floor(size) !== size ||
        size <= 0 || size >= 4294967296) {
      return response(400, "Invalid metadata");
    }
    if (mime !== undefined && mime !== null) {
      if (typeof mime !== "string") return response(400, "Invalid metadata");
      if (mime === "") mime = null;
    } else {
      mime = null;
    }
    var res = validateUpload(u.group, u.key, name, mime, size);
    return response(res.status, res.text);
  }

  function FakeXMLHttpRequest() {
    this.upload = {};
    this.status = 0;
    this.responseText = "";
    this.onload = null;
    this.onerror = null;
    this.onabort = null;
    this._headers = {};
    this._method = "";
    this._url = "";
    this._started = false;
    this._completed = false;
    this._aborted = false;
    this._uploadingOwned = false;
    this._timers = [];
    this._reader = null;
  }
  FakeXMLHttpRequest.prototype.open = function (method, url) {
    this._method = String(method).toUpperCase();
    this._url = String(url);
    this._headers = {};
    this.status = 0;
    this.responseText = "";
    this.upload = this.upload || {};
    this._started = false;
    this._completed = false;
    this._aborted = false;
    this._uploadingOwned = false;
    this._timers = [];
    this._reader = null;
  };
  FakeXMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    this._headers[String(name).toLowerCase()] = String(value);
  };
  FakeXMLHttpRequest.prototype._clearTimers = function () {
    for (var i = 0; i < this._timers.length; i++) {
      clearTimeout(this._timers[i]);
      clearInterval(this._timers[i]);
    }
    this._timers = [];
  };
  FakeXMLHttpRequest.prototype._fail = function (code, text) {
    this.status = code;
    this.responseText = text;
    this._completed = true;
    if (this.onload) this.onload({});
  };
  FakeXMLHttpRequest.prototype.send = function (file) {
    var self = this;
    this._started = true;
    var u = parseUploadUrl(this._url);
    if (!u) { this._fail(404, "Not Found"); return; }
    if ((this._headers["content-type"] || "") !== "application/octet-stream") {
      this._fail(415, "Expected application/octet-stream");
      return;
    }
    if (!uploadField(u.group, u.key)) { this._fail(404, "Unknown field"); return; }
    if (uploading) { this._fail(409, "Upload in progress"); return; }
    var name = u.query.name !== undefined ? u.query.name : "upload";
    var type = u.query.type !== undefined ? u.query.type : "";
    var size = file && typeof file.size === "number" ? file.size : 0;
    var res = validateUpload(u.group, u.key, name, type || null, size);
    if (res.status !== 200) { this._fail(res.status, res.text); return; }

    uploading = true;
    this._uploadingOwned = true;
    broadcastSettings();

    var steps = 10;
    var step = 0;
    var progressTimer = setInterval(function () {
      if (self._aborted || self._completed) return;
      if (step < steps) step++;
      var loaded = Math.round(size * step / steps);
      if (self.upload && self.upload.onprogress) {
        self.upload.onprogress({loaded: loaded, total: size, lengthComputable: true});
      }
    }, UPLOAD_DELAY / steps);
    this._timers.push(progressTimer);

    var delayDone = false;
    var readerDone = false;
    var text = "";
    function maybeComplete() {
      if (self._aborted || self._completed) return;
      if (!delayDone || !readerDone) return;
      self._complete(text, name, size);
    }
    var reader = new FileReader();
    this._reader = reader;
    reader.onload = function () {
      if (self._aborted || self._completed) return;
      text = String(reader.result == null ? "" : reader.result);
      readerDone = true;
      maybeComplete();
    };
    reader.onerror = function () {
      if (self._aborted || self._completed) return;
      text = "";
      readerDone = true;
      maybeComplete();
    };
    try {
      reader.readAsText(file);
    } catch (e) {
      if (!self._aborted && !self._completed) {
        text = "";
        readerDone = true;
        maybeComplete();
      }
    }
    this._timers.push(setTimeout(function () {
      if (self._aborted || self._completed) return;
      delayDone = true;
      maybeComplete();
    }, UPLOAD_DELAY));
  };
  FakeXMLHttpRequest.prototype._complete = function (text, name, size) {
    if (this._aborted || this._completed) return;
    this._completed = true;
    this._clearTimers();
    if (this._reader) {
      this._reader.onload = null;
      this._reader.onerror = null;
      this._reader = null;
    }
    if (this.upload && this.upload.onprogress) {
      this.upload.onprogress({loaded: size, total: size, lengthComputable: true});
    }
    uploading = false;
    this._uploadingOwned = false;
    applied["file.contents"] = String(text).slice(0, 2048);
    applied["file.notes"] = "notes.txt (pending)";
    dirty = true;
    broadcastSettings();
    broadcastMessage("info", "notes.txt uploaded — Save to keep");
    serial("Uploaded " + name + " (" + size + " bytes) — Save to keep");
    this.status = 200;
    this.responseText = "OK";
    if (this.onload) this.onload({});
  };
  FakeXMLHttpRequest.prototype.abort = function () {
    if (!this._started || this._completed || this._aborted) return;
    this._aborted = true;
    this._clearTimers();
    if (this._reader) {
      this._reader.onload = null;
      this._reader.onerror = null;
      try {
        if (this._reader.readyState === 1) this._reader.abort();
      } catch (e) {}
      this._reader = null;
    }
    if (this._uploadingOwned) {
      this._uploadingOwned = false;
      uploading = false;
      broadcastSettings();
    }
    serial("Upload ABORT");
    if (this.onabort) this.onabort({});
  };
  window.XMLHttpRequest = FakeXMLHttpRequest;

  function handleSave(opts) {
    if (uploading) return response(409, "Upload in progress");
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
        if (def[0] === "file" || def[0] === "button") continue;
        var key = g + "." + k;
        var opts2 = arr[2] && typeof arr[2] === "object" ? arr[2] : {};
        var res;
        if (def[0] === "password") {
          var pi2 = passwordIntent(opts2);
          if (pi2.intent === "reject") { rejectedKey = key; break; }
          if (pi2.intent === "keep") continue;
          res = applyField(key, pi2.value);
        } else {
          res = applyField(key, opts2.value);
        }
        if (res.message) messages.push(res.message);
        if (res.rejected) { rejectedKey = key; break; }
        if (!res.keep) applied[key] = res.value;
      }
      if (rejectedKey) break;
    }
    for (var mi = 0; mi < messages.length; mi++) {
      broadcastMessage("info", messages[mi]);
    }
    if (rejectedKey) return response(400, "on_set rejected " + rejectedKey);
    clearDemoTimer();

    var wifiBody = body.wifi;
    var hasSsid = wifiBody && typeof wifiBody === "object" &&
      !Array.isArray(wifiBody) &&
      Object.prototype.hasOwnProperty.call(wifiBody, "ssid");
    var clearWifi = hasSsid && applied["wifi.ssid"] === "";
    var wasChange = applied["demo.change"] === true;
    if (wasChange) applied["demo.change"] = false;
    if (clearWifi) {
      cancelTasks();
      password = "";
      applied["wifi.password"] = "";
      wifi = "Idle";
      home_ip = "—";
      rssi = 0;
      syncStatus();
      broadcastStatus();
    }

    var hasContents = applied["file.contents"] !== undefined &&
                      applied["file.contents"] !== null;
    var contentsChanged = hasContents &&
                          applied["file.contents"] !== saved["file.contents"];
    if (hasContents) applied["file.notes"] = "notes.txt";

    saved = clone(applied);
    savedPassword = password;
    if (wifi !== "Joining") savedWifi = [wifi, home_ip, rssi];
    dirty = false;

    var email = applied["owner.email"] || "";
    var phone = applied["owner.phone"] || "";
    var manifest = applied["advanced.manifest_url"] || "";

    var count = nonFileCount();
    if (clearWifi) broadcastMessage("info", "Wi-Fi cleared");
    broadcastMessage("info", "Saved " + count + " settings");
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
    cancelTasks();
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
    cancelTasks();
    var list = sockets.slice();
    for (var i = 0; i < list.length; i++) list[i].close();
    serial("Rebooting…");
    setTimeout(function () { restoreSaved(); }, 500);
    return okResponse();
  }

  function handleButton(opts) {
    var body;
    try { body = JSON.parse(opts && opts.body); } catch (e) {
      return response(400, "Invalid request");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return response(400, "Invalid request");
    }
    var group = body.group;
    var key = body.key;
    if (typeof group !== "string" || typeof key !== "string") {
      return response(400, "Invalid request");
    }
    var id = group + "." + key;
    var def = buttonState[id];
    if (!def || def[0] !== "button") return response(404, "Unknown button");
    if (def[2] && def[2].enabled === false) {
      return response(409, "Button unavailable");
    }
    if (scanActive || joinActive) return response(409, "Button busy");
    if (group === "wifi" && key === "scan") startScan();
    else if (group === "wifi" && key === "join") startJoin();
    else return response(404, "Unknown button");
    return okResponse();
  }

  function routeFetch(method, url, opts) {
    if (method === "POST" && url === "/api/button") return handleButton(opts);
    if (method === "POST" && url === "/api/settings/save") return handleSave(opts);
    if (method === "POST" && url === "/api/settings/reset") return handleReset();
    if (method === "POST" && url === "/api/system/reboot") return handleReboot();
    if (method === "POST") {
      var u = parseUploadUrl(url);
      if (u) return handlePreflight(u, opts);
    }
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

  serial("Parasol demo — " + status["device.chip"]);
  serial("MAC " + status["device.mac"]);
  serial("AP " + apSsid(status["device.mac"]) + "  pass " + AP_PASS);
  serial("AP IP " + status["device.ap_ip"] +
    "  STA IP: " + (wifi === "Connected" ? home_ip : "not connected"));
  serial("Open http://192.168.4.1/ after joining; type help for serial commands.");
})();
