var parasol = (function () {
  'use strict';

  var navList = document.getElementById('nav-list');
  var configForm = document.getElementById('config-form');
  var statusRow = document.getElementById('status-row');
  var statusIcon = document.getElementById('status-icon');
  var statusText = document.getElementById('status-text');
  var statusLive = document.getElementById('status-live');
  var statusDismiss = document.getElementById('status-dismiss');
  var serverDialog = document.getElementById('server-dialog');
  var serverApply = document.getElementById('server-apply');
  var serverKeep = document.getElementById('server-keep');
  var btnSaveApply = document.getElementById('btn-save-apply');
  var btnReset = document.getElementById('btn-reset');

  var navActions = document.getElementById('nav-actions');
  var navActionsList = navActions ? navActions.querySelector('ul') : null;
  var navSep = navActions ? document.getElementById('nav-sep') : null;
  var navCollapsed = false;
  var navClickWired = false;

  var baseline = null;
  var groups = [];
  /** @type {Array} Read-only status group definitions, parallel to groups. */
  var statusGroups = [];
  var dirty = false;
  var ws = null;
  var lastSent = {};
  var inFlight = {};
  var nextId = 1;
  var pending = {};
  var clearPending = {};
  var saveWait = false;
  var buttonPending = {};
  var buttonQueue = [];
  var ackTimeout = 5000;
  var recovering = {};
  var syncId = 0;
  var syncTimer = null;
  var wsReconnectTimer = null;
  var wsRetries = 0;
  var formInteracted = false;
  var showReset = false;
  var showReboot = false;
  var pendingServer = [];
  var resetInProgress = false;
  var rebooting = false;
  var localUploading = false;
  var serverUploading = false;
  var activeUpload = null;
  var ownUpload = null;

  /** Write a status row and the plain-word live region. */
  function setStatus(level, msg) {
    if (level != 'warning' && level != 'error') level = 'info';
    msg = msg || '';
    statusRow.hidden = !msg;
    statusRow.setAttribute('data-level', msg ? level : '');
    var icons = { info: '\u2139\uFE0F', warning: '\u26a0\uFE0F', error: '\u274C\uFE0F' };
    var labels = { info: 'Info', warning: 'Warning', error: 'Error' };
    statusIcon.textContent = msg ? icons[level] : '';
    statusText.textContent = msg;
    statusLive.textContent = msg ? labels[level] + ': ' + msg : '';
    statusDismiss.hidden = !msg;
  }

  /** Show an error message in the status row. @param {string} msg */
  function showError(msg) {
    setStatus('error', msg);
  }

  /** Clear the status row and its live region. */
  function clearStatus() {
    setStatus('', '');
  }

  /** Show a transient INFO/WARNING/ERROR message in the status row. */
  function showMessage(level, msg) {
    setStatus(level, msg);
  }

  /**
   * Serialize all form field values into a flat key-value object.
   * Keys are "grpId.fieldKey", values are native types (string, boolean).
   * @returns {Object<string, (string|boolean)>}
   */
  function serialize() {
    var data = {};
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      if (!grp.fields) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        if (field.type === 'file' || field.type === 'password') continue;
        var val = readFormValue([grp.id, field.key]);
        data[grp.id + '.' + field.key] = val === undefined
          ? (field.type === 'radio' ? null : '')
          : val;
      }
    }
    return data;
  }

  /** Snapshot current form values as the baseline for diffing. */
  function setBaseline() {
    baseline = serialize();
  }

  /**
   * Return only the fields whose form value differs from the baseline.
   * @returns {Object<string, (string|boolean)>}
   */
  function getPending() {
    if (!baseline) return {};
    var current = serialize();
    var changes = {};
    for (var key in current) {
      if (current[key] !== baseline[key]) changes[key] = current[key];
    }
    return changes;
  }

  /**
   * Populate form elements from group field definitions' opts.value.
   * @param {Array} [grps] - optional group array, defaults to global `groups`
   */
  function populateFromGroups(grps, domPrefix) {
    if (!grps) grps = groups;
    var pfx = domPrefix || '';
    for (var ci = 0; ci < grps.length; ci++) {
      var grp = grps[ci];
      if (!grp.fields) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        var el = configForm.querySelector('[name="' + pfx + grp.id + '.' + field.key + '"]');
        if (!el) continue;
        var fopts = field.opts || {};
        if (field.type === 'password') {
          if (!field.opts) field.opts = fopts;
          field.opts.set = field.opts.set === true;
          field.opts.value = passwordWireValue(field, field.opts);
          el.value = field.opts.value;
          syncClearButton(field, el);
        } else if (field.type === 'checkbox') {
          if (fopts.value === null) {
            el.checked = false;
            el.indeterminate = true;
          } else {
            el.checked = !!fopts.value;
            el.indeterminate = false;
          }
        } else if (field.type === 'switch') {
          el.checked = !!fopts.value;
          el.indeterminate = false;
        } else if (field.type === 'radio') {
          var rname = pfx + grp.id + '.' + field.key;
          var fs = findFieldset(rname);
          if (fs) syncRadioRetained(fs, rname, fopts.value, pfx === 'st-');
          var radios = configForm.querySelectorAll('[name="' + rname + '"]');
          for (var ri = 0; ri < radios.length; ri++) {
            radios[ri].checked = fopts.value !== undefined && fopts.value !== null && String(radios[ri].value) === String(fopts.value);
          }
        } else if (field.type === 'select') {
          syncSelectRetained(el, fopts.value);
          el.value = fopts.value !== undefined && fopts.value !== null ? String(fopts.value) : '';
        } else if (field.type === 'file') {
          var cur = document.getElementById(pfx + grp.id + '.' + field.key + '-current');
          if (cur) setFileLabel(cur, fopts.value);
        } else {
          el.value = fopts.value !== undefined ? fopts.value : '';
          if (el.type === 'range') {
            var out = el.parentNode.querySelector('output');
            if (out) out.textContent = el.value;
          }
        }
      }
    }
  }

  /** True while a local or server-side upload is active. */
  function isLocked() { return localUploading || serverUploading; }

  /**
   * Determine whether the Save button should be visible.
   * Gated by formInteracted — validity only checked after first user interaction.
   */
  function updateUI() {
    var locked = isLocked();
    var formOk = formInteracted ? formValid() : true;
    var alwaysShow = document.querySelector('meta[name="parasol-always-show-save"]');
    alwaysShow = alwaysShow && alwaysShow.content === '1';
    var showBtn = !locked && (dirty || alwaysShow) && formOk;
    btnSaveApply.hidden = !showBtn;
    btnSaveApply.disabled = !showBtn || serverDialog.open;
    btnReset.hidden = !(!locked && showReset && (dirty || alwaysShow));
    btnReset.disabled = locked;
    var nr = document.getElementById('nav-reboot');
    if (nr) {
      if (locked) nr.setAttribute('aria-disabled', 'true');
      else nr.removeAttribute('aria-disabled');
      nr.style.pointerEvents = locked ? 'none' : '';
    }
    var rc = document.getElementById('reboot-confirm');
    if (rc) rc.disabled = locked;
    for (var k in fileFields) {
      var e = fileFields[k];
      e.input.disabled = locked || e.status;
      e.btn.disabled = locked || !e.valid;
      e.cancel.hidden = !(activeUpload && activeUpload.key === k);
      if (serverUploading && !localUploading && e.msg.textContent === '') e.msg.textContent = 'Another upload is in progress.';
      else if (!locked && e.msg.textContent === 'Another upload is in progress.') e.msg.textContent = '';
    }
  }

  /**
   * Find a field definition by group ID and field key.
   * @param {string} grpId - e.g. "wifi"
   * @param {string} fieldKey - e.g. "ssid"
   * @returns {Object|null} the field object {key, type, label, opts} or null if not found
   */
  function findField(grpId, fieldKey) {
    for (var ci = 0; ci < groups.length; ci++) {
      if (groups[ci].id !== grpId) continue;
      var fields = groups[ci].fields;
      if (!fields) return null;
      for (var fi = 0; fi < fields.length; fi++) {
        if (fields[fi].key === fieldKey) return fields[fi];
      }
      return null;
    }
    return null;
  }

  /** Compute the display bullet mask for a password field. */
  function passwordMask(field) {
    var a = field && field.opts && field.opts.attrs;
    var n = a ? parseInt(a.minlength, 10) : NaN;
    if (!isFinite(n) || n <= 0) n = 8;
    if (n > 256) n = 256;
    return '\u2022'.repeat(n);
  }

  /** Derive the display value for a password field from its set state. */
  function passwordWireValue(field, opts) {
    return opts && opts.set === true ? passwordMask(field) : '';
  }

  /** Map a boolean password ack state to its display value; pass others through. */
  function passwordDecidedValue(field, decided) {
    return typeof decided === 'boolean' ? passwordWireValue(field, { set: decided }) : decided;
  }

  /** Apply write-only password opts (drop any wire value) to a field. */
  function updatePasswordField(field, wireOpts) {
    var opts = field.opts || (field.opts = {});
    opts.set = !!(wireOpts && wireOpts.set === true);
    if (wireOpts && Object.prototype.hasOwnProperty.call(wireOpts, 'clearable'))
      opts.clearable = wireOpts.clearable;
    opts.value = passwordWireValue(field, opts);
  }

  /** True when value is the untouched stored-password sentinel. */
  function passwordUntouched(field, value) {
    return !!field && field.type === 'password' && field.opts &&
      field.opts.set === true && value === passwordMask(field);
  }

  /** True when key identifies a password field. */
  function isPasswordKey(key) {
    var p = key.split('.');
    var f = findField(p[0], p[1]);
    return !!(f && f.type === 'password');
  }

  /** True while any password apply is queued, in flight, or recovering. */
  function hasPendingPassword() {
    for (var k in clearPending) { if (clearPending[k] && isPasswordKey(k)) return true; }
    for (var k in inFlight) { if (inFlight[k] && isPasswordKey(k)) return true; }
    for (var k in recovering) { if (recovering[k] && isPasswordKey(k)) return true; }
    return false;
  }

  /** Toggle the Clear button inside a password input's role=group row. */
  function syncClearButton(field, el) {
    if (!field || field.type !== 'password' || !el) return;
    var row = el.parentNode;
    if (!row || row.getAttribute('role') !== 'group') return;
    var btn = row.querySelector('button');
    var show = !el.disabled && field.opts && field.opts.set === true &&
      field.opts.clearable !== false;
    if (show && !btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = el.name + '-clear';
      btn.className = 'secondary outline';
      btn.textContent = 'Clear';
      btn.addEventListener('pointerdown', preventDefault);
      btn.addEventListener('mousedown', preventDefault);
      btn.addEventListener('click', function () { clearPassword(el.name); });
      row.appendChild(btn);
    } else if (!show && btn) row.removeChild(btn);
  }
  function preventDefault(ev) { ev.preventDefault(); }

  /** Queue or send an explicit null clear for a password field. */
  function clearPassword(key) {
    var p = key.split('.');
    var field = findField(p[0], p[1]);
    if (!field || field.type !== 'password' || !field.opts ||
        field.opts.set !== true || field.opts.clearable === false) return;
    var el = configForm.querySelector('[name="' + key + '"]');
    if (el) el.value = field.opts.value;
    if (clearPending[key] || passwordClearing(key)) return;
    if (inFlight[key] || recovering[key]) { clearPending[key] = true; return; }
    sendToServer(key, null);
  }

  /** True when the unsettled password intent for key is already clear. */
  function passwordClearing(key) {
    if (recovering[key] && recovering[key].sent === null) return true;
    for (var id in pending) {
      var s = pending[id].sent;
      if (s && Object.prototype.hasOwnProperty.call(s, key) && s[key] === null) return true;
    }
    return false;
  }

  /** Send queued Clears whose earlier password work settled, then resume Save. */
  function advancePassword() {
    for (var key in clearPending) {
      if (!clearPending[key] || inFlight[key] || recovering[key]) continue;
      delete clearPending[key];
      sendToServer(key, null);
    }
    if (saveWait && !hasPendingPassword()) {
      saveWait = false;
      handleSaveApply(true);
    }
  }

  /** Find the field definition for a form element name. */
  function fieldForElement(el) {
    if (!el || !el.name) return null;
    var name = el.name;
    if (name.indexOf('st-') === 0) {
      var sp = name.slice(3).split('.');
      return findStatusField(sp[0], sp[1]);
    }
    var p = name.split('.');
    return findField(p[0], p[1]);
  }

  /** True when a control is valid, ignoring HTML constraints on an untouched password sentinel. */
  function fieldValid(el, field) {
    if (!field) field = fieldForElement(el);
    if (passwordUntouched(field, el.value)) return true;
    return el.checkValidity();
  }

  /** True when every named form control passes fieldValid. */
  function formValid() {
    var els = configForm.querySelectorAll('input, select, textarea');
    for (var i = 0; i < els.length; i++) {
      if (!els[i].name) continue;
      if (!fieldValid(els[i], fieldForElement(els[i]))) return false;
    }
    return true;
  }

  /**
   * Find a button definition by group ID and button key.
   * @param {string} grpId - e.g. "wifi"
   * @param {string} key - e.g. "scan"
   * @returns {Object|null} the button object {key, type, label, opts} or null
   */
  function findButton(grpId, key) {
    for (var ci = 0; ci < groups.length; ci++) {
      if (groups[ci].id !== grpId) continue;
      var buttons = groups[ci].buttons || [];
      for (var bi = 0; bi < buttons.length; bi++) {
        if (buttons[bi].key === key) return buttons[bi];
      }
      return null;
    }
    return null;
  }

  /** Update a button element in place: label, classes, disabled, and help text. */
  function syncButtonDom(groupId, button) {
    var btn = document.getElementById('action-' + groupId + '.' + button.key);
    if (!btn) return;
    var opts = button.opts || {};
    btn.textContent = button.label;
    btn.className = buttonClasses(opts);
    btn.disabled = opts.enabled === false;
    var helperId = btn.id + '-helper';
    var helper = document.getElementById(helperId);
    if (opts.help) {
      if (!helper) {
        helper = document.createElement('small');
        helper.id = helperId;
        if (btn.parentNode) btn.parentNode.appendChild(helper);
      }
      helper.textContent = opts.help;
      btn.setAttribute('aria-describedby', helperId);
    } else {
      if (helper && helper.parentNode) helper.parentNode.removeChild(helper);
      btn.removeAttribute('aria-describedby');
    }
  }

  /** Apply one `type: "button"` patch without touching field state. */
  function applyButtonPatch(msg) {
    var entry = msg.entry;
    if (!(entry instanceof Array) || entry.length !== 3 || entry[0] !== 'button') return;
    var button = findButton(msg.group, msg.key);
    if (!button) return;
    button.label = entry[1];
    button.opts = entry[2] || {};
    syncButtonDom(msg.group, button);
  }

  /** Refresh already-rendered buttons from a full settings payload. */
  function syncButtons(data) {
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      var sGroup = data[grp.id];
      if (!sGroup || !grp.buttons) continue;
      for (var bi = 0; bi < grp.buttons.length; bi++) {
        var button = grp.buttons[bi];
        var entry = sGroup[button.key];
        if (!(entry instanceof Array) || entry.length !== 3 || entry[0] !== 'button') continue;
        button.label = entry[1];
        button.opts = entry[2] || {};
        syncButtonDom(grp.id, button);
      }
    }
  }

  function validOptions(list) {
    if (!(list instanceof Array)) return false;
    for (var i = 0; i < list.length; i++) {
      if (!(list[i] instanceof Array) || list[i].length < 2) return false;
    }
    return true;
  }

  function findOption(list, value) {
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      if (String(o.tagName ? o.value : o[0]) === String(value)) return o;
    }
    return null;
  }

  function makeOption(value, label, retained) {
    var option = document.createElement('option');
    option.value = String(value);
    option.textContent = label === undefined || label === null ? String(value) : String(label);
    if (retained) option.setAttribute('data-retained', '1');
    return option;
  }

  function fillSelectOptions(sel, options, value, label) {
    sel.innerHTML = '';
    if (value !== undefined && value !== null && !findOption(options, value))
      sel.appendChild(makeOption(value, label, true));
    if (options) {
      for (var i = 0; i < options.length; i++)
        sel.appendChild(makeOption(options[i][0], options[i][1], false));
    }
    if (value !== undefined && value !== null) sel.value = String(value);
  }

  function syncSelectRetained(sel, value) {
    var opts = sel.querySelectorAll('option[data-retained]');
    for (var i = opts.length - 1; i >= 0; i--) {
      if (value !== undefined && value !== null && String(opts[i].value) === String(value)) continue;
      opts[i].parentNode.removeChild(opts[i]);
    }
    if (value !== undefined && value !== null && !findOption(sel.options, value))
      sel.insertBefore(makeOption(value, value, true), sel.firstChild);
  }

  function radioLabelText(input) {
    var label = input && input.nextElementSibling;
    if (label && label.tagName === 'LABEL') {
      var text = label.textContent;
      while (text.charAt(0) === ' ') text = text.slice(1);
      return text;
    }
    return input ? input.value : '';
  }

  function makeRadioPair(name, value, label, disabled, retained) {
    var input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.id = name + '.' + value;
    input.value = String(value);
    if (disabled) input.disabled = true;
    if (retained) input.setAttribute('data-retained', '1');
    var lbl = document.createElement('label');
    lbl.setAttribute('for', input.id);
    lbl.textContent = ' ' + (label === undefined || label === null ? String(value) : String(label));
    return { input: input, label: lbl };
  }

  function findFieldset(name) {
    return configForm.querySelector('fieldset[data-name="' + name + '"]');
  }

  function appendRadioChoice(fs, name, value, label, isStatus, retained, bind) {
    var pair = makeRadioPair(name, value, label, isStatus, retained);
    fs.appendChild(pair.input);
    fs.appendChild(pair.label);
    if (bind && !isStatus) bindFieldInput(pair.input, name, isStatus);
  }

  function fillRadioFieldset(fs, name, options, value, label, isStatus, bind) {
    var legend = fs.querySelector('legend');
    for (var c = fs.children.length - 1; c >= 0; c--) {
      if (fs.children[c] !== legend) fs.removeChild(fs.children[c]);
    }
    if (value !== undefined && value !== null && !findOption(options, value))
      appendRadioChoice(fs, name, value, label, isStatus, true, bind);
    if (options) {
      for (var i = 0; i < options.length; i++)
        appendRadioChoice(fs, name, options[i][0], options[i][1], isStatus, false, bind);
    }
    if (value !== undefined && value !== null) {
      var radios = fs.querySelectorAll('input[type="radio"]');
      for (var ri = 0; ri < radios.length; ri++)
        radios[ri].checked = String(radios[ri].value) === String(value);
    }
  }

  function syncRadioRetained(fs, name, value, isStatus) {
    var retain = value !== undefined && value !== null;
    var inputs = fs.querySelectorAll('input[name="' + name + '"][data-retained]');
    for (var i = inputs.length - 1; i >= 0; i--) {
      var input = inputs[i];
      if (retain && String(input.value) === String(value)) { retain = false; continue; }
      var label = input.nextElementSibling;
      if (label && label.tagName === 'LABEL') fs.removeChild(label);
      fs.removeChild(input);
    }
    if (!retain) return;
    var radios = fs.querySelectorAll('input[name="' + name + '"]');
    for (var j = 0; j < radios.length; j++) {
      if (String(radios[j].value) === String(value)) return;
    }
    var pair = makeRadioPair(name, value, value, isStatus, true);
    var legend = fs.querySelector('legend');
    var ref = legend ? legend.nextSibling : fs.firstChild;
    fs.insertBefore(pair.input, ref);
    fs.insertBefore(pair.label, pair.input.nextSibling);
    if (!isStatus) bindFieldInput(pair.input, name, isStatus);
  }

  /** Apply one `type: "options"` patch without touching field state. */
  function applyOptionsPatch(msg) {
    if (!validOptions(msg.options)) return;
    var found = findAnyField(msg.group, msg.key);
    if (!found) return;
    var field = found.field;
    if (!field.opts) field.opts = {};
    field.opts.options = msg.options;
    refreshFieldOptions(msg.group, field, found.isStatus);
  }

  function syncFieldOptionsIn(data, grps, isStatus) {
    for (var ci = 0; ci < grps.length; ci++) {
      var grp = grps[ci];
      if (!grp.fields) continue;
      var sGroup = data[grp.id];
      if (!sGroup) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        if (field.type !== 'select' && field.type !== 'radio' && !(field.type === 'text' && !isStatus)) continue;
        var sField = sGroup[field.key];
        if (!(sField instanceof Array) || sField.length < 3 || !sField[2]) continue;
        var sOpts = sField[2];
        var options = Object.prototype.hasOwnProperty.call(sOpts, 'options') ? sOpts.options : [];
        if (!validOptions(options)) continue;
        if (!field.opts) field.opts = {};
        if (JSON.stringify(field.opts.options || []) === JSON.stringify(options)) continue;
        field.opts.options = options;
        refreshFieldOptions(grp.id, field, isStatus);
      }
    }
  }

  /** Refresh already-rendered select/radio options from a full settings payload. */
  function syncFieldOptions(data) {
    syncFieldOptionsIn(data, groups, false);
  }

  /** Close the custom suggestion list without changing the input value. */
  function closeSug(input) {
    var s = input._;
    if (!s) return;
    s.p = 0;
    s.d = 0;
    s.l.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  /** Rebuild suggestion rows safely; never inject option text as HTML. */
  function renderSug(input, open) {
    var s = input._;
    if (!s) return;
    if (open) {
      s.p = true;
      s.l.style.top = input.offsetTop + input.offsetHeight + 'px';
    }
    var q = input.value.toLowerCase();
    s.l.textContent = '';
    s.r = [];
    s.a = -1;
    for (var i = 0; i < s.o.length; i++) {
      var opt = s.o[i];
      var v = opt[0] + '', l = opt[1] == null ? v : opt[1] + '';
      if (q && !(v + ' ' + l).toLowerCase().includes(q)) continue;
      var row = document.createElement('div');
      row.id = s.l.id + '-o' + s.r.length;
      row.setAttribute('role', 'option');
      row.textContent = l;
      row._ = v;
      s.l.appendChild(row);
      s.r.push(row);
    }
    input.removeAttribute('aria-activedescendant');
    s.l.hidden = !(s.p && s.r.length);
    input.setAttribute('aria-expanded', !s.l.hidden);
  }

  function moveSug(input, delta) {
    var s = input._;
    if (!s || !s.r.length) return;
    var n = s.r.length;
    var i = s.a < 0 ? (delta > 0 ? 0 : n - 1) : (s.a + delta + n) % n;
    s.a = i;
    for (var j = 0; j < n; j++)
      s.r[j].setAttribute('aria-selected', j === i ? 'true' : 'false');
    input.setAttribute('aria-activedescendant', s.r[i].id);
    if (s.r[i].scrollIntoView) s.r[i].scrollIntoView({ block: 'nearest' });
  }

  function pickSug(input, row) {
    input.value = row._;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    closeSug(input);
  }

  /** Sync editable text suggestions into a small accessible combobox. */
  function syncTextSuggestions(input, container, field, effectivePrefix, isStatus) {
    var id = effectivePrefix + '.' + field.key + '-suggestions';
    var list = container.querySelector('[id="' + id + '"]');
    var options = field.opts && field.opts.options ? field.opts.options : [];
    if (isStatus || !validOptions(options) || !options.length) {
      if (list && list.parentNode) list.parentNode.removeChild(list);
      input._ = null;
      input.removeAttribute('role');
      input.removeAttribute('aria-autocomplete');
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-expanded');
      input.removeAttribute('aria-activedescendant');
      return;
    }
    if (!list) {
      list = document.createElement('div');
      list.id = id;
      list.className = 's';
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', field.label);
      list.hidden = true;
      container.style.position = 'relative';
      container.appendChild(list);
      list.addEventListener('pointerdown', function (ev) {
        ev.pointerType != 'touch' && ev.preventDefault();
        input._.d = true;
      });
      list.onclick = function (ev) {
        var row = ev.target;
        if (row && row._ != null) pickSug(input, row);
      };
    }
    var s = input._;
    if (!s || s.l !== list) s = input._ = {
      l: list, r: [], o: [], a: -1, p: false, d: 0
    };
    s.o = options;
    s.a = -1;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', id);
    if (!input._b) {
      input._b = true;
      input.onfocus = input.oninput = function () { renderSug(input, 1); };
      input.onblur = function () { if (!input._ || !input._.d) closeSug(input); };
      input.onkeydown = function (ev) {
        var s = input._, k = ev.key;
        if (!s) return;
        if (k === 'ArrowDown' || k === 'ArrowUp') {
          ev.preventDefault();
          if (!s.p) renderSug(input, 1);
          moveSug(input, k === 'ArrowDown' ? 1 : -1);
        } else if (k === 'Enter') {
          if (s.p && s.a >= 0 && s.r[s.a]) {
            ev.preventDefault();
            pickSug(input, s.r[s.a]);
          }
        } else if (k === 'Escape') {
          if (s.p) {
            ev.preventDefault();
            closeSug(input);
          }
        } else if (k === 'Tab') {
          closeSug(input);
        }
      };
    }
    renderSug(input);
  }

  /** Rebuild a select or radio control's choices in place, retaining its value. */
  function refreshFieldOptions(groupId, field, isStatus) {
    var prefix = isStatus ? 'st-' + groupId : groupId;
    var name = prefix + '.' + field.key;
    var options = field.opts && field.opts.options ? field.opts.options : [];
    if (field.type === 'select') {
      var sel = configForm.querySelector('[name="' + name + '"]');
      if (!sel) return;
      var had = sel.selectedIndex >= 0;
      var value = had ? sel.value : undefined;
      var found = had ? findOption(sel.options, value) : null;
      var label = found ? found.textContent : value;
      fillSelectOptions(sel, options, value, label);
      if (!had) sel.selectedIndex = -1;
      if (isStatus) sel.disabled = true;
    } else if (field.type === 'radio') {
      var fs = findFieldset(name);
      if (!fs) return;
      var checked = configForm.querySelector('input[name="' + name + '"]:checked');
      var rvalue = checked ? checked.value : undefined;
      var rlabel = checked ? radioLabelText(checked) : undefined;
      fillRadioFieldset(fs, name, options, rvalue, rlabel, isStatus, true);
    } else if (field.type === 'text') {
      var ti = configForm.querySelector('[name="' + name + '"]');
      if (!ti) return;
      syncTextSuggestions(ti, ti.parentNode, field, prefix, isStatus);
    }
  }

  /** True while any field apply is in flight or awaiting recovery. */
  function hasUnsettledValues() {
    for (var k in inFlight) { if (inFlight[k]) return true; }
    for (var r in recovering) { if (recovering[r]) return true; }
    return false;
  }

  /** Invoke a button via HTTP, queueing until pending field values settle. */
  function invokeButton(groupId, key) {
    var button = findButton(groupId, key);
    if (!button) return;
    var opts = button.opts || {};
    if (opts.enabled === false) return;
    var id = groupId + '.' + key;
    if (buttonPending[id]) return;
    for (var qi = 0; qi < buttonQueue.length; qi++) {
      if (buttonQueue[qi].group === groupId && buttonQueue[qi].key === key) return;
    }
    if (hasUnsettledValues()) {
      buttonQueue.push({ group: groupId, key: key });
      return;
    }
    var pendingMap = buttonPending;
    pendingMap[id] = true;
    postJSON('/api/button', { group: groupId, key: key }).then(function () {
      delete pendingMap[id];
      flushButtonQueue();
    });
  }

  /** Drain queued buttons once field values have settled. */
  function flushButtonQueue() {
    while (buttonQueue.length > 0 && !hasUnsettledValues()) {
      var next = buttonQueue.shift();
      invokeButton(next.group, next.key);
    }
  }

  /**
   * Find a status field definition by group ID and field key.
   * @param {string} grpId - e.g. "device"
   * @param {string} fieldKey - e.g. "uptime"
   * @returns {Object|null}
   */
  function findStatusField(grpId, fieldKey) {
    for (var ci = 0; ci < statusGroups.length; ci++) {
      if (statusGroups[ci].id !== grpId) continue;
      var fields = statusGroups[ci].fields;
      if (!fields) return null;
      for (var fi = 0; fi < fields.length; fi++) {
        if (fields[fi].key === fieldKey) return fields[fi];
      }
      return null;
    }
    return null;
  }

  /**
   * Find any field definition, preferring settings over status.
   * @param {string} grpId
   * @param {string} fieldKey
   * @returns {{field: Object, isStatus: boolean}|null}
   */
  function findAnyField(grpId, fieldKey) {
    var field = findField(grpId, fieldKey);
    if (field) return { field: field, isStatus: false };
    field = findStatusField(grpId, fieldKey);
    if (field) return { field: field, isStatus: true };
    return null;
  }

  /**
   * Build a nested JSON patch body from a flat changes object.
   * Input:  {"wifi.ssid": "MyNet"}
   * Output: {"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}}
   * @param {Object<string, *>} changes - flat key→value map of changed fields
   * @returns {Object}
   */
  function buildPatch(changes) {
    var data = {};
    for (var name in changes) {
      var dot = name.indexOf('.');
      var grpId = name.slice(0, dot);
      var fieldKey = name.slice(dot + 1);
      if (!data[grpId]) data[grpId] = {};
      var field = findField(grpId, fieldKey);
      if (field && field.type !== 'file' && field.type !== 'password')
        data[grpId][fieldKey] = [field.type, field.label, { value: changes[name] }];
    }
    return data;
  }

  document.addEventListener('DOMContentLoaded', init);

  /**
   * POST JSON to a URL, display errors on failure.
   * @param {string} url
   * @param {*} data - JSON-serializable body
   * @returns {Promise<boolean>} true on success, false on error
   */
  async function postJSON(url, data) {
    clearStatus();
    try {
      var res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (!res.ok) {
        var text = await res.text();
        throw new Error(text || 'HTTP ' + res.status);
      }
      return true;
    } catch (err) {
      showError('Request failed: ' + err.message);
      return false;
    }
  }

  /** Open a WebSocket connection to /api/events. Sets aria-busy on the form. */
  function connectWS() {
    resetCorrelation();
    configForm.setAttribute('aria-busy', 'true');
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/api/events');
    ws.onopen = function () { wsRetries = 0; clearStatus(); };
    ws.onmessage = onWSMessage;
    ws.onclose = onWSClose;
    ws.onerror = function () { ws.close(); };
  }

  /** Reconnect once after a reboot delay. */
  function scheduleRebootReconnect() {
    setTimeout(function () {
      rebooting = false;
      wsRetries = 0;
      connectWS();
    }, 8000);
  }

  /** Close the WebSocket and cancel any reconnect timer. */
  function disconnectWS() {
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
  }

  /** Handle WS close: exponential backoff reconnect up to 5 retries, then show manual retry button. */
  function onWSClose() {
    resetCorrelation();
    ws = null;
    configForm.setAttribute('aria-busy', 'true');
    if (rebooting) return;
    wsRetries++;
    if (wsRetries >= 5) {
      showError('Cannot connect to device');
      var retryBtn = document.getElementById('btn-ws-retry') || createRetryButton();
      retryBtn.hidden = false;
      return;
    }
    var delay = Math.min(1000 * Math.pow(2, wsRetries), 15000);
    showError('Connection lost. Retrying in ' + (delay / 1000) + 's\u2026');
    wsReconnectTimer = setTimeout(connectWS, delay);
  }

  /** Create a "Retry" button for manual reconnection after WS retries exhausted. */
  function createRetryButton() {
    var btn = document.createElement('button');
    btn.id = 'btn-ws-retry';
    btn.className = 'secondary';
    btn.textContent = 'Retry';
    btn.addEventListener('click', function () {
      btn.hidden = true;
      wsRetries = 0;
      connectWS();
    });
    statusRow.after(btn);
    return btn;
  }

  /**
   * Parse one group payload into ordered controls plus value-only fields
   * and buttons. Button entries are ["button", label, opts]; everything else
   * is a field entry [type, label, opts].
   * @param {Object} group
   * @returns {{controls: Array, fields: Array, buttons: Array}}
   */
  function parseControls(group) {
    var controls = [];
    var fields = [];
    var buttons = [];
    for (var key in group) {
      if (key === 'label') continue;
      var arr = group[key];
      if (arr[0] === 'button') {
        var button = {key: key, type: 'button', label: arr[1], opts: arr[2] || {}};
        controls.push(button);
        buttons.push(button);
      } else {
        var field = {key: key, type: arr[0], label: arr[1], opts: arr[2]};
        if (field.type === 'password') {
          field.opts = field.opts || {};
          delete field.opts.value;
          field.opts.set = field.opts.set === true;
          field.opts.value = passwordWireValue(field, field.opts);
        }
        controls.push(field);
        fields.push(field);
      }
    }
    return {controls: controls, fields: fields, buttons: buttons};
  }

  /**
   * Parse the full settings JSON from the server into the `groups` array,
   * render nav + form, bind listeners, set baseline, handle hash navigation.
   * Called on initial WebSocket load (when groups is empty).
   * @param {Object} data - settings payload (without _dirty)
   * @param {boolean} dirtyFlag - server `_dirty` flag
   */
  function processSettings(data, dirtyFlag) {
    dirty = dirtyFlag === true;
    clearPending = {};
    saveWait = false;
    var grps = [];
    for (var key in data) {
      if (key[0] === '_') continue;
      var group = data[key];
      var parsed = parseControls(group);
      grps.push({
        id: key,
        label: group.label || labelFromKey(key),
        fields: parsed.fields,
        buttons: parsed.buttons,
        controls: parsed.controls
      });
    }
    groups = grps;
    renderNav();
    renderForm();
    bindChangeListeners();
    populateFromGroups();
    revalidateAll();
    setBaseline();
    configForm.removeAttribute('aria-busy');
    clearStatus();
    if (resetInProgress) resetInProgress = false;
    updateUI();
    handleHash();
  }

  /**
   * Parse a status data payload into statusGroups and render.
   * First call builds the full group tree. Subsequent calls (partial updates)
   * merge changed field values and update the DOM via populateFromGroups.
   * @param {Object} data - status payload keyed by group ID
   */
  function processStatus(data) {
    if (statusGroups.length === 0) {
      for (var key in data) {
        if (key[0] === '_') continue;
        var group = data[key];
        var parsed = parseControls(group);
        statusGroups.push({
          id: key,
          label: group.label || labelFromKey(key),
          fields: parsed.fields,
          buttons: [],
          controls: parsed.fields
        });
      }
      if (groups.length > 0) {
        renderForm();
        populateFromGroups(statusGroups, 'st-');
        populateFromGroups();
        revalidateAll();
        setBaseline();
        updateUI();
      }
    } else {
      syncFieldOptionsIn(data, statusGroups, true);
      for (var cid in data) {
        if (cid[0] === '_') continue;
        for (var sci = 0; sci < statusGroups.length; sci++) {
          if (statusGroups[sci].id !== cid) continue;
          var grp = statusGroups[sci];
          for (var fk in data[cid]) {
            for (var fi = 0; fi < grp.fields.length; fi++) {
              if (grp.fields[fi].key === fk) {
                var sfield = grp.fields[fi];
                if (sfield.type === 'password') updatePasswordField(sfield, data[cid][fk][2]);
                else sfield.opts.value = data[cid][fk][2].value;
              }
            }
          }
        }
      }
      populateFromGroups(statusGroups, 'st-');
    }
  }

  /**
   * WebSocket message handler.
   *
   * Acks (`type:"ack"`) settle pending batches. Settings pushes apply `_meta`
   * before the in-flight guard, then keep the drop-while-in-flight behavior
   * for external updates.
   *
   * @param {MessageEvent} event - WS message with JSON data
   */
  /** Read a metadata flag from `_meta` first, falling back to a legacy key in dev only. */
  function metaVal(msg, name, legacy) {
    var m = msg._meta;
    if (m && m[name] !== undefined) return m[name];
    if (typeof __DEV__ === 'undefined' || __DEV__) return msg[legacy];
  }
  function updateMetaFlags(msg) {
    var sr = metaVal(msg, 'show_reset', '_show_reset');
    var sb = metaVal(msg, 'show_reboot', '_show_reboot');
    var up = metaVal(msg, 'uploading', '_uploading');
    if (sr !== undefined) showReset = sr === true;
    if (sb !== undefined) showReboot = sb === true;
    if (up !== undefined) serverUploading = up === true;
  }
  function onWSMessage(event) {
    var msg = JSON.parse(event.data);
    wsRetries = 0;
    if (msg.type === 'status') { processStatus(msg.data); return; }
    if (msg.type === 'message') { showMessage(msg.level, msg.message); return; }
    if (msg.type === 'button') { applyButtonPatch(msg); return; }
    if (msg.type === 'options') { applyOptionsPatch(msg); return; }
    if (msg.type === 'ack') { onAck(msg); return; }
    if (msg.type !== 'settings' && !msg._meta && !(typeof __DEV__ === 'undefined' || __DEV__)) return;

    // `_meta` is applied before the in-flight guard so a pending batch can
    // never stall Save/Reset/Reboot. `data` must be hoisted with it: Task 4's
    // recovery loop reads it above the guard as well.
    var data = msg.data || msg;
    var dirtyFlag = metaVal(msg, 'dirty', '_dirty') === true;
    dirty = dirtyFlag;
    updateMetaFlags(msg);
    syncButtons(data);
    syncFieldOptions(data);

    // The sync reply is the only message exempt from the drop-while-in-flight
    // guard: it must reach recovery and change detection even when another
    // batch is pending.
    var isReply = msg.i !== undefined && syncId !== 0 && msg.i === syncId;
    if (isReply) { syncId = 0; if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; } }

    var hasInFlight = false;
    for (var k in inFlight) { if (inFlight[k]) { hasInFlight = true; break; } }
    if (!isReply && hasInFlight && configForm.getAttribute('aria-busy') !== 'true') return;
    if (hasInFlight && !isReply) {
      // Clear the stale correlation state first: updateAV() skips in-flight
      // keys, so a key that was pending at disconnect would otherwise keep
      // its pre-disconnect AV.
      clearPending = {};
      saveWait = false;
      for (var sk in inFlight) { inFlight[sk] = false; }
      for (var sk in lastSent) { lastSent[sk] = undefined; }
      updateAV(data);
      for (var ci = 0; ci < groups.length; ci++) {
        var grp = groups[ci];
        if (!grp.fields) continue;
        for (var fi = 0; fi < grp.fields.length; fi++) {
          var field = grp.fields[fi];
          var key = grp.id + '.' + field.key;
          if (field.type === 'password') {
            lastSent[key] = field.opts.value;
            populateFromGroups([{ id: grp.id, fields: [field] }]);
            continue;
          }
          var fv = readFormValue([grp.id, field.key]);
          if (fv !== undefined && String(fv) !== String(field.opts.value)) {
            sendToServer(key, fv);
          }
        }
      }
      setBaseline();
      updateUI();
      configForm.removeAttribute('aria-busy');
      flushButtonQueue();
      return;
    }

    updateUI();

    // Initial load — no groups yet, process settings directly
    if (groups.length === 0) {
      processSettings(data, dirtyFlag);
      return;
    }

    // Any authoritative value set feeds the recovery ladder. Keys with a
    // batch in flight are older than that batch: keep their AV.
    for (var rk in recovering) {
      if (inFlight[rk]) continue;
      var rp = rk.split('.');
      var rv = resolveNested(data, rp);
      if (rv !== undefined && rv instanceof Array && rv.length >= 3) {
        var rf = findField(rp[0], rp[1]);
        rv = rf && rf.type === 'password'
          ? passwordWireValue(rf, rv[2])
          : (rv[2] && rv[2].value);
      }
      /* Only a sync reply may drop an omitted key; ordinary pushes keep recovery armed. */
      if (rv === undefined) { if (isReply) delete recovering[rk]; continue; }
      resolveRecovering(rk, rv);
    }
    advancePassword();
    maybeSync();

    syncFileLabels(data);

    if (ownUpload) {
      var pushedField = resolveNested(data, ownUpload.key.split('.'));
      if (pushedField && String(pushedField[2] ? pushedField[2].value : '') !== String(ownUpload.label)) {
        var sameForm = JSON.stringify(serialize()) === JSON.stringify(ownUpload.snapshot);
        ownUpload = null;
        if (sameForm) {
          updateAV(data);
          applyAV();
          syncLS();
          dirty = metaVal(msg, 'dirty', '_dirty') === true;
          configForm.removeAttribute('aria-busy');
          updateUI();
          flushButtonQueue();
          return;
        }
      }
    }

    var changedFields = {};
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      var sGroup = data[grp.id];
      if (!sGroup) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        if (field.type === 'file') continue;
        var sField = sGroup[field.key];
        if (!sField) continue;
        var fkey = grp.id + '.' + field.key;
        if (inFlight[fkey]) continue;     // value predates the pending batch
        if (recovering[fkey]) continue;   // resolved by the loop above
        var newAV = field.type === 'password'
          ? passwordWireValue(field, sField[2])
          : sField[2].value;
        var oldAV = field.opts.value;
        if (String(newAV) === String(oldAV)) continue;
        var fv = readFormValue([grp.id, field.key]);
        if (fv === undefined) continue;
        changedFields[grp.id + '.' + field.key] = {newAV: newAV, oldAV: oldAV, fv: fv, label: field.label};
      }
    }

    if (Object.keys(changedFields).length === 0) {
      configForm.removeAttribute('aria-busy');
      flushButtonQueue();
      return;
    }

    updateAV(data);

    if (resetInProgress) {
      applyAV();
      syncLS();
      resetInProgress = false;
      if (serverDialog.open) finishServerDialog();
      configForm.removeAttribute('aria-busy');
      flushButtonQueue();
      return;
    }

    var prevRows = {};
    for (var pi = 0; pi < pendingServer.length; pi++) {
      prevRows[pendingServer[pi].key] = pendingServer[pi];
    }
    for (var ck in changedFields) {
      if (!(ck in prevRows)) prevRows[ck] = {};
    }
    var nextRows = [];
    for (var key in prevRows) {
      var parts = key.split('.');
      var field = findField(parts[0], parts[1]);
      if (!field) continue;
      var sGroup = data[parts[0]];
      var sField = sGroup && sGroup[parts[1]];
      var serverVal;
      if (sField instanceof Array && sField.length >= 3 && sField[2]) {
        serverVal = field.type === 'password'
          ? passwordWireValue(field, sField[2])
          : sField[2].value;
      } else {
        serverVal = prevRows[key].server;
      }
      if (serverVal === undefined) continue;
      var local = readFormValue(parts);
      if (local === undefined) continue;
      if (String(local) === String(serverVal)) {
        field.opts.value = serverVal;
        lastSent[key] = serverVal;
        if (baseline && field.type !== 'password') baseline[key] = serverVal;
      } else {
        nextRows.push({ key: key, label: field.label, local: local, server: serverVal });
      }
    }

    if (nextRows.length > 0) {
      showServerChanges(nextRows);
    } else if (serverDialog.open) {
      finishServerDialog();
    } else {
      applyAV();
      syncLS();
    }
    configForm.removeAttribute('aria-busy');
    flushButtonQueue();
  }

  /**
   * Copy Applied Values from a server settings payload into
   * the in-memory group field definitions (field.opts.value).
   * @param {Object} data - settings payload keyed by group ID
   */
  function updateAV(data) {
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      var sGroup = data[grp.id];
      if (!sGroup) continue;
      if (!grp.fields) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        var sField = sGroup[field.key];
        if (!sField) continue;
        if (inFlight[grp.id + '.' + field.key]) continue;
        if (field.type === 'password') updatePasswordField(field, sField[2]);
        else field.opts.value = sField[2].value;
      }
    }
  }

  /** Write AV from in-memory fields into the DOM form and update baseline. */
  function applyAV() {
    // Keys with a batch in flight have an AV older than the batch: leaving
    // their widget alone keeps the user's edit visible until the ack lands.
    var grps = [];
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      if (!grp.fields) continue;
      var fs = [];
      for (var fi = 0; fi < grp.fields.length; fi++) {
        if (!inFlight[grp.id + '.' + grp.fields[fi].key]) fs.push(grp.fields[fi]);
      }
      grps.push({ id: grp.id, fields: fs });
    }
    populateFromGroups(grps);
    setBaseline();
    updateUI();
  }

  /**
   * Update file field AVs and their "Current" labels from a server settings
   * payload, without treating them as editable form changes.
   * @param {Object} data - settings payload keyed by group ID
   */
  function syncFileLabels(data) {
    for (var ci = 0; ci < groups.length; ci++) {
      var grp = groups[ci];
      if (!grp.fields) continue;
      var sGroup = data[grp.id];
      if (!sGroup) continue;
      for (var fi = 0; fi < grp.fields.length; fi++) {
        var field = grp.fields[fi];
        if (field.type !== 'file') continue;
        var sField = sGroup[field.key];
        if (!sField) continue;
        field.opts.value = sField[2].value;
        var key = grp.id + '.' + field.key;
        var el = fileFields[key] && fileFields[key].current;
        if (!el) el = document.getElementById(key + '-current');
        if (el) setFileLabel(el, field.opts.value);
      }
    }
  }

  /**
   * Sync the lastSent tracking map with current AV values
   * (so subsequent user changes are detected as new).
   */
  function syncLS() {
    for (var ci = 0; ci < groups.length; ci++) {
      var fs = groups[ci].fields;
      if (!fs) continue;
      for (var fi = 0; fi < fs.length; fi++) {
        if (fs[fi].type === 'file') continue;
        var key = groups[ci].id + '.' + groups[ci].fields[fi].key;
        if (inFlight[key]) continue;
        lastSent[key] = groups[ci].fields[fi].opts.value;
      }
    }
  }

  /** Applied value for a flat key, from the in-memory field definitions. */
  function avOf(key) {
    var p = key.split('.');
    var f = findField(p[0], p[1]);
    return f ? f.opts.value : undefined;
  }
  function labelOf(key) {
    var p = key.split('.');
    var f = findField(p[0], p[1]);
    return f ? f.label : key;
  }

  /**
   * Write the store's decided value into one widget only if the user has not
   * typed since the send. Always updates AV.
   */
  function writeBack(key, sent, decided) {
    var p = key.split('.');
    var f = findField(p[0], p[1]);
    if (!f) return;
    if (!f.opts) f.opts = {};
    if (f.type === 'password') {
      if (typeof decided === 'boolean') f.opts.set = decided;
      f.opts.value = passwordDecidedValue(f, decided);
      populateFromGroups([{ id: p[0], fields: [f] }]);
      return;
    }
    f.opts.value = decided;
    var fv = readFormValue(p);
    if (String(fv) !== String(sent)) return;
    populateFromGroups([{ id: p[0], fields: [f] }]);
  }

  /** Re-send any field whose widget differs from what the server last decided. */
  function flushQueued() {
    for (var key in inFlight) {
      if (inFlight[key]) continue;
      var p = key.split('.');
      var field = findField(p[0], p[1]);
      if (field && field.type === 'password') continue;
      var fv = readFormValue(p);
      if (fv !== undefined && String(fv) !== String(lastSent[key])) {
        sendToServer(key, fv);
      }
    }
  }

  /** Clear every correlation artefact; ids are per connection. */
  function resetCorrelation() {
    for (var k in pending) clearTimeout(pending[k].timer);
    pending = {};
    clearPending = {};
    saveWait = false;
    buttonPending = {};
    buttonQueue = [];
    nextId = 1;
    recovering = {};
    syncId = 0;
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
  }

  /**
   * A batch timed out: drop it, mark each key unreconciled, and ask the
   * server for authoritative values once every batch has drained.
   */
  function onTimeout(id) {
    var batch = pending[id];
    if (!batch) return;
    if (batch.timer) clearTimeout(batch.timer);
    delete pending[id];
    for (var i = 0; i < batch.keys.length; i++) {
      var key = batch.keys[i];
      inFlight[key] = false;
      lastSent[key] = avOf(key);
      recovering[key] = { sent: batch.sent[key], retried: batch.retried };
    }
    advancePassword();
    maybeSync();
    flushButtonQueue();
  }

  /** Send one sync when nothing is pending and something is unreconciled. */
  function maybeSync() {
    if (syncId) return;                 // one sync at a time
    for (var p in pending) { return; }  // defer until every batch drains
    for (var r in recovering) {
      // A closed socket means a reconnect is about to reset everything; do
      // not arm a timer that would silently terminate an unrequested recovery.
      if (!ws || ws.readyState !== 1) return;
      syncId = nextId++;
      syncTimer = setTimeout(onSyncTimeout, ackTimeout);
      ws.send(JSON.stringify({ action: 'sync', i: syncId }));
      return;
    }
  }

  /** The sync reply never came: terminal, leave typed values unsent. */
  function onSyncTimeout() {
    syncId = 0;
    syncTimer = null;
    recovering = {};
    if (saveWait) saveWait = false;
    advancePassword();
    flushButtonQueue();
  }

  /**
   * Feed one authoritative value into a key's pending recovery, deciding
   * whether to resend once or adopt the store value.
   */
  function resolveRecovering(key, av) {
    var r = recovering[key];
    if (!r) return;
    var p = key.split('.');
    var f = findField(p[0], p[1]);
    if (f && f.type === 'password') {
      if (!f.opts) f.opts = {};
      f.opts.set = av === passwordMask(f);
      f.opts.value = passwordWireValue(f, f.opts);
      lastSent[key] = f.opts.value;
      var clearQueued = clearPending[key];
      var intent = r.sent === null ? false : (r.sent ? true : null);
      delete recovering[key];
      if (clearQueued || intent === null || intent === f.opts.set) {
        populateFromGroups([{ id: p[0], fields: [f] }]);
        return;
      }
      if (!r.retried) {
        sendToServer(key, r.sent, true);
        return;
      }
      populateFromGroups([{ id: p[0], fields: [f] }]);
      return;
    }
    if (f) f.opts.value = av;
    lastSent[key] = av;
    var cur = readFormValue(p);
    if (String(cur) !== String(r.sent)) {
      delete recovering[key];
      if (cur !== undefined && String(cur) !== String(av)) sendToServer(key, cur);
      return;
    }
    if (String(av) === String(r.sent)) { delete recovering[key]; return; }
    delete recovering[key];
    if (!r.retried) sendToServer(key, r.sent, true);
    else writeBack(key, r.sent, av);
  }

  /** Read the ack timeout from the meta tag, defaulting to 5000 ms. */
  function readAckTimeout() {
    var m = document.querySelector('meta[name="parasol-ack-timeout"]');
    var n = m ? parseInt(m.content, 10) : 0;
    ackTimeout = n > 0 ? n : 5000;
  }

  function settleLower(id) {
    var batch = pending[id];
    if (!batch) return;
    if (batch.timer) clearTimeout(batch.timer);
    delete pending[id];
    for (var i = 0; i < batch.keys.length; i++) {
      var key = batch.keys[i];
      inFlight[key] = false;
      delete recovering[key];
      var sf = findField.apply(null, key.split('.'));
      if (sf && sf.type === 'password') {
        var sent = batch.sent && batch.sent[key];
        writeBack(key, sent, sent === null ? false : sent ? true : avOf(key));
      }
      lastSent[key] = avOf(key);
    }
    flushQueued();
    advancePassword();
    maybeSync();
    flushButtonQueue();
  }

  function settle(id, msg) {
    var batch = pending[id];
    if (!batch) return;
    if (batch.timer) clearTimeout(batch.timer);
    delete pending[id];
    for (var i = 0; i < batch.keys.length; i++) {
      var key = batch.keys[i];
      inFlight[key] = false;
      delete recovering[key];
      var field = findField.apply(null, key.split('.'));
      var isPwd = field && field.type === 'password';
      if (msg.e && msg.e[key]) {
        lastSent[key] = avOf(key);
        writeBack(key, batch.sent[key], lastSent[key]);
        showError('Rejected: ' + labelOf(key));
        if (isPwd && saveWait) saveWait = false;
      } else if (msg.d && key in msg.d) {
        var decided = isPwd ? passwordDecidedValue(field, msg.d[key]) : msg.d[key];
        lastSent[key] = decided;
        writeBack(key, batch.sent[key], msg.d[key]);
      } else if (isPwd) {
        lastSent[key] = avOf(key);
        writeBack(key, batch.sent[key], lastSent[key]);
      } else {
        lastSent[key] = avOf(key);
      }
    }
    flushQueued();
    setBaseline();
    updateUI();
    advancePassword();
    maybeSync();
    flushButtonQueue();
  }

  function onAck(msg) {
    // Acks can only reference ids this connection actually sent: ids are
    // consumed only by a successful send, and the counter resets on connect.
    // Anything at or above nextId is a stale frame or a bogus id — settling
    // live batches from it would be worse than ignoring it.
    if (msg.i >= nextId) return;
    var older = [];
    for (var k in pending) { if (+k < msg.i) older.push(+k); }
    for (var j = 0; j < older.length; j++) settleLower(older[j]);
    settle(msg.i, msg);
  }

  /**
   * Send a single field value to the server over WebSocket as an `apply` action.
   * Sets lastSent and inFlight tracking.
   * @param {string} key - "grpId.fieldKey"
   * @param {*} value
   */
  function sendToServer(key, value, retried) {
    if (!ws || ws.readyState !== 1) return;
    var parts = key.split('.');
    var field = findField(parts[0], parts[1]);
    if (!field) return;                       // before any bookkeeping
    if (passwordUntouched(field, value)) return;
    if (field.type === 'password') {
      if (!field.opts) field.opts = {};
      lastSent[key] = passwordWireValue(field, field.opts);
    } else {
      lastSent[key] = value;
    }
    inFlight[key] = true;
    var i = nextId++;                         // Task 4 closes over this
    pending[i] = { keys: [key], sent: {}, retried: retried === true };
    pending[i].sent[key] = value;
    pending[i].timer = setTimeout(function () { onTimeout(i); }, ackTimeout);
    var patch = {};
    patch[parts[0]] = {};
    patch[parts[0]][parts[1]] = [field.type, field.label, { value: value }];
    ws.send(JSON.stringify({ action: 'apply', i: i, data: patch }));
  }

  /**
   * Fire-and-forget a user-initiated field change to the server.
   * No-ops if inFlight, or if the value matches lastSent.
   * @param {string} key - "grpId.fieldKey"
   * @param {*} newValue
   */
  function onUserInput(key, newValue) {
    if (inFlight[key]) return;
    var p = key.split('.');
    var field = findField(p[0], p[1]);
    if (field && field.type === 'password' && clearPending[key]) return;
    if (passwordUntouched(field, newValue)) return;
    var ls = lastSent[key];
    if (String(newValue) === String(ls)) return;
    sendToServer(key, newValue);
  }

  /**
   * Resolve a nested property path within an object.
   * @param {Object} obj
   * @param {string[]} parts - path segments, e.g. ["wifi", "ssid"]
   * @returns {*|undefined}
   */
  function resolveNested(obj, parts) {
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  /**
   * Read a form field's value by compound key path.
   * Handles type coercion: radio→checked value, checkbox→boolean, number/range→float.
   * @param {string[]} parts - path segments, e.g. ["wifi", "ssid"]
   * @returns {(string|number|boolean|undefined)}
   */
  function readFormValue(parts) {
    var nameSel = '[name="' + parts.join('.') + '"]';
    var el = document.querySelector(nameSel);
    if (!el || el.type === 'file') return undefined;
    if (el.type === 'radio') {
      var checked = document.querySelector(nameSel + ':checked');
      return checked ? checked.value : undefined;
    }
    if (el.type === 'checkbox') return el.indeterminate ? null : el.checked;
    if (el.type === 'number' || el.type === 'range') return parseFloat(el.value);
    return el.value;
  }

  function appendCell(tr, text) {
    var td = document.createElement('td');
    td.textContent = text;
    tr.appendChild(td);
  }

  /** Update the open server-change dialog with the current local/server rows. */
  function showServerChanges(rows) {
    pendingServer = rows;
    var tbody = document.getElementById('server-dialog-rows');
    tbody.innerHTML = '';
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var parts = row.key.split('.');
      var field = findField(parts[0], parts[1]);
      var mask = field && field.type === 'password';
      var tr = document.createElement('tr');
      appendCell(tr, row.label);
      appendCell(tr, mask ? passwordMask(field) : row.local == null ? '' : String(row.local));
      appendCell(tr, mask ? passwordMask(field) : row.server == null ? '' : String(row.server));
      tbody.appendChild(tr);
    }
    if (!serverDialog.open) serverDialog.showModal();
    updateUI();
  }

  /** Close the server-change dialog and clear its pending rows. */
  function finishServerDialog() {
    if (serverDialog.open) serverDialog.close();
    pendingServer = [];
    updateUI();
  }

  /** Apply only the server values shown in the dialog, preserving other edits. */
  function applyServerChanges() {
    for (var i = 0; i < pendingServer.length; i++) {
      var row = pendingServer[i];
      var parts = row.key.split('.');
      var field = findField(parts[0], parts[1]);
      if (!field) continue;
      if (field.type === 'password') {
        if (!field.opts) field.opts = {};
        field.opts.set = row.server === passwordMask(field);
        field.opts.value = passwordWireValue(field, field.opts);
        populateFromGroups([{ id: parts[0], fields: [field] }]);
        lastSent[row.key] = field.opts.value;
        continue;
      }
      field.opts.value = row.server;
      populateFromGroups([{ id: parts[0], fields: [field] }]);
      lastSent[row.key] = row.server;
      if (baseline) baseline[row.key] = row.server;
    }
    finishServerDialog();
  }

  /** Keep local values by sending only the dialog rows through WS apply. */
  function keepMine() {
    for (var i = 0; i < pendingServer.length; i++) {
      var row = pendingServer[i];
      var parts = row.key.split('.');
      var field = findField(parts[0], parts[1]);
      if (!field || field.type === 'file') continue;
      var kv = readFormValue(parts);
      if (field.type === 'password') {
        if (passwordUntouched(field, kv) || kv === passwordMask(field) || kv === '') {
          populateFromGroups([{ id: parts[0], fields: [field] }]);
          lastSent[row.key] = field.opts.value;
          continue;
        }
        sendToServer(row.key, kv);
        continue;
      }
      sendToServer(row.key, kv);
    }
    finishServerDialog();
  }

  /** Reset dirty flag, set baseline, update UI - called after successful save.
   *  Does not touch the status bar: postJSON cleared it when the request
   *  started, and a prsl_message frame may have arrived while it was pending. */
  function syncThen() {
    dirty = false;
    setBaseline();
    updateUI();
  }

  /** Handle the Save button click: POST pending changes to /api/settings/save. */
  function handleSaveApply(bypass) {
    if (serverDialog.open) return;
    if (hasPendingPassword()) { saveWait = true; return; }
    var changes = getPending();
    var count = 0;
    for (var k in changes) count++;
    if (count === 0 && !dirty && bypass !== true) return;
    var body = count > 0 ? buildPatch(changes) : buildPatch(serialize());
    btnSaveApply.setAttribute('aria-busy', 'true');
    postJSON('/api/settings/save', body).then(function (ok) {
      btnSaveApply.removeAttribute('aria-busy');
      if (ok) syncThen();
    });
  }

  /**
   * Derive a human-readable label from a camelCase/snake_case key.
   * "wifi_ssid" -> "Wifi Ssid", "AudioInterface" -> "Audio Interface"
   * @param {string} key
   * @returns {string}
   */
  function labelFromKey(key) {
    return key
      .replace(/[_-]/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }

  function renderNav() {
    if (navCollapsed) {
      moveSectionsToNavList();
      navList.hidden = false;
      navCollapsed = false;
    }
    navList.innerHTML = '';
    var seen = {};
    for (var si = 0; si < statusGroups.length; si++) {
      seen[statusGroups[si].id] = true;
      renderLink(statusGroups[si]);
    }
    for (var gi = 0; gi < groups.length; gi++) {
      if (seen[groups[gi].id]) continue;
      seen[groups[gi].id] = true;
      renderLink(groups[gi]);
    }
    sectionCount = navList.children.length;
    syncDeviceMenu();
    wireNavClick();
    wireNavResize();
    updateFit();
  }

  /** Append a single nav link for a group. */
  function renderLink(grp) {
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.href = '#' + grp.id;
    a.textContent = grp.label;
    li.appendChild(a);
    navList.appendChild(li);
  }

  function buildRebootItem() {
    var li = document.createElement('li');
    li.className = 'nav-action';
    var a = document.createElement('a');
    a.href = '#';
    a.id = 'nav-reboot';
    a.textContent = 'Reboot';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      if (isLocked()) return;
      if (navActions) navActions.open = false;
      var dd = document.getElementById('reboot-dialog');
      if (dd) dd.showModal();
    });
    li.appendChild(a);
    return li;
  }

  function syncDeviceMenu() {
    if (!navActions || !navActionsList) return;
    var existing = document.getElementById('nav-reboot');
    if (showReboot && !existing) {
      navActionsList.appendChild(buildRebootItem());
    } else if (!showReboot && existing) {
      existing.parentNode.parentNode.removeChild(existing.parentNode);
    }
    var hasReboot = !!document.getElementById('nav-reboot');
    navActions.hidden = !(navCollapsed || hasReboot);
    if (navSep) navSep.hidden = !(navCollapsed && hasReboot);
  }

  function wireNavClick() {
    if (navClickWired) return;
    navClickWired = true;
    document.addEventListener('click', function (e) {
      var link = e.target.closest('a');
      if (link && link.hash) {
        var el = document.getElementById(link.hash.slice(1));
        if (el && el.tagName === 'DETAILS') el.open = true;
        if (navActions) navActions.open = false;
      }
    });
  }

  var GAP = 10;
  var sectionCount = 0;

  function moveSectionsToNavList() {
    var node = navActionsList.firstChild;
    while (node && node !== navSep) {
      var nx = node.nextSibling;
      navList.appendChild(node);
      node = nx;
    }
  }

  function moveSectionsToMenu() {
    var node = navList.firstChild;
    while (node) {
      var nx = node.nextSibling;
      navActionsList.insertBefore(node, navSep);
      node = nx;
    }
  }

  function applyNavMode(collapsed) {
    navCollapsed = collapsed;
    if (collapsed) moveSectionsToMenu();
    else moveSectionsToNavList();
    var hasReboot = !!document.getElementById('nav-reboot');
    navList.hidden = collapsed;
    if (navActions) navActions.hidden = !(collapsed || hasReboot);
    if (navSep) navSep.hidden = !(collapsed && hasReboot && sectionCount > 0);
  }

  function updateFit() {
    if (!navActionsList || !navActions || !navSep) return;
    if (!document.documentElement.clientWidth) return; // no layout (jsdom)
    if (navCollapsed) {
      moveSectionsToNavList();
      navList.hidden = false;
    }
    var boundary;
    if (navActions.hidden) {
      var navEl = document.querySelector('header nav');
      if (!navEl) { navList.hidden = false; return; }
      boundary = navEl.getBoundingClientRect().right - GAP;
    } else {
      boundary = navActions.getBoundingClientRect().left - GAP;
    }
    var right = navList.getBoundingClientRect().right;
    var fits = sectionCount === 0 || right <= boundary + 0.5;
    applyNavMode(!fits);
  }

  function wireNavResize() {
    if (wireNavResize._done) return;
    wireNavResize._done = true;
    var timer = null;
    window.addEventListener('resize', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateFit, 150);
    });
    window.addEventListener('load', updateFit);
  }

  function revalidateAll() {
    var fields = configForm.querySelectorAll('input, select, textarea');
    for (var fi = 0; fi < fields.length; fi++) {
      if (fields[fi].name) fields[fi].setAttribute('aria-invalid', fieldValid(fields[fi], fieldForElement(fields[fi])) ? 'false' : 'true');
    }
    var details = configForm.querySelectorAll('details');
    for (var di = 0; di < details.length; di++) {
      if (details[di].querySelector('[aria-invalid="true"]')) details[di].open = true;
    }
  }

  function renderForm() {
    fileFields = {};
    configForm.innerHTML = '';
    var seen = {};
    for (var si = 0; si < statusGroups.length; si++) {
      var sgrp = statusGroups[si];
      seen[sgrp.id] = true;
      renderSection(sgrp.id, sgrp.label, sgrp.controls || sgrp.fields || [], true, null);
    }
    for (var gi = 0; gi < groups.length; gi++) {
      var grp = groups[gi];
      var controls = grp.controls || grp.fields || [];
      if (seen[grp.id]) {
        renderSection(grp.id, null, controls, false, grp.id);
      } else {
        seen[grp.id] = true;
        renderSection(grp.id, grp.label, controls, false, null);
      }
    }
  }

  /**
   * Render a details/section block for a group.
   * @param {string} id - group DOM id
   * @param {string|null} label - summary text (null = append to existing details)
   * @param {Array} controls - control definitions in JSON order
   * @param {boolean} disabled - whether fields are read-only
   * @param {string|null} appendToId - if set, append controls to existing details instead of creating new
   */
  function renderSection(id, label, controls, disabled, appendToId) {
    var details;
    if (appendToId) {
      details = document.getElementById(appendToId);
    } else {
      details = document.createElement('details');
      details.id = id;
      var summary = document.createElement('summary');
      summary.textContent = label;
      if (disabled) summary.className = 'secondary';
      details.appendChild(summary);
      configForm.appendChild(details);
    }
    if (!details || !controls) return;
    for (var ci = 0; ci < controls.length; ci++) {
      var control = controls[ci];
      var el = control.type === 'button'
        ? createButton(id, control)
        : createField(id, control, disabled ? 1 : 0);
      if (el) details.appendChild(el);
    }
  }

  /** Bind hashchange listener and open the details section matching the current URL hash. */
  function handleHash() {
    function openHash() {
      if (location.hash) {
        var el = document.getElementById(location.hash.slice(1));
        if (el && el.tagName === 'DETAILS') el.open = true;
      }
    }
    window.addEventListener('hashchange', openHash);
    openHash();
  }

  /**
   * Bind input/change/blur/click listeners on all form fields.
   * Sets formInteracted on first interaction to gate validity checks.
   * Opens ancestor details (accordion keep-open) on invalid input.
   * Text/password/email/tel/url use blur; radio uses click; everything else uses change.
   */
  function bindFieldInput(el, key, isStatus) {
    if (isStatus || el._parasolBound) return;
    el._parasolBound = true;
    var parts = key.split('.');
    var field = findField(parts[0], parts[1]);
    if (el.type === 'password' && !el._parasolFocus) {
      el._parasolFocus = true;
      el.addEventListener('focus', function () {
        if (passwordUntouched(field, el.value)) el.select();
      });
    }
    var handler = function () {
      formInteracted = true;
      var valid = fieldValid(el, field);
      if (valid && el.indeterminate && el.required) valid = false;
      el.setAttribute('aria-invalid', valid ? 'false' : 'true');
      if (!valid) { var d = el.closest('details'); if (d) d.open = true; updateUI(); return; }
      if (passwordUntouched(field, el.value)) { updateUI(); return; }
      var val = readFormValue(parts);
      onUserInput(key, val);
      updateUI();
    };
    if (el.type === 'text' || el.type === 'password' || el.type === 'email' ||
        el.type === 'tel' || el.type === 'url' || el.type === 'textarea') {
      el.addEventListener('blur', handler);
    } else if (el.type === 'radio') {
      el.addEventListener('click', handler);
    } else {
      el.addEventListener('change', handler);
    }
    el.addEventListener('input', function () { updateUI(); });
  }

  function bindChangeListeners() {
    var els = configForm.querySelectorAll('input, select, textarea');
    for (var ei = 0; ei < els.length; ei++) {
      var el = els[ei];
      if (el.type === 'file' || el.disabled) continue;
      var key = el.name;
      if (!key) continue;
      bindFieldInput(el, key, false);
    }
  }

  /** Wire up button click handlers (Save, Reset, notification bar actions). */
  function wireButtons() {
    btnSaveApply.addEventListener('click', handleSaveApply);
    statusDismiss.addEventListener('click', clearStatus);
    btnReset.addEventListener('click', function () {
      if (resetInProgress) return;
      resetInProgress = true;
      configForm.setAttribute('aria-busy', 'true');
      postJSON('/api/settings/reset', {}).then(function (ok) {
        if (!ok) {
          resetInProgress = false;
          configForm.removeAttribute('aria-busy');
        }
      });
    });
    var rebootConfirm = document.getElementById('reboot-confirm');
    if (rebootConfirm) {
      rebootConfirm.addEventListener('click', function () {
        if (isLocked()) return;
        document.getElementById('reboot-dialog').close();
        rebooting = true;
        postJSON('/api/system/reboot', {}).then(function (ok) {
          if (!ok) { rebooting = false; return; }
          setStatus('info', 'Rebooting...');
          scheduleRebootReconnect();
        });
      });
    }
    var rebootCancel = document.getElementById('reboot-cancel');
    if (rebootCancel) {
      rebootCancel.addEventListener('click', function () {
        document.getElementById('reboot-dialog').close();
      });
    }
    serverApply.addEventListener('click', applyServerChanges);
    serverKeep.addEventListener('click', keepMine);
    serverDialog.addEventListener('cancel', function (e) { e.preventDefault(); });
  }

  /**
   * Initialization: wire buttons, open WebSocket connection.
   * Bound to DOMContentLoaded.
   */
  async function init() {
    readAckTimeout();
    wireButtons();
    connectWS();
    window.addEventListener('beforeunload', onBeforeUnload);
  }

  /** Warn before unloading while an upload is active; otherwise close the socket. */
  function onBeforeUnload(e) {
    if (localUploading || serverUploading) {
      e.preventDefault();
      e.returnValue = '';
      return;
    }
    disconnectWS();
  }

  var fileFields = {};

  /** Set the read-only current-file line for a file field. */
  function setFileLabel(el, value) {
    el.textContent = value ? 'Current: ' + value : 'No file';
  }

  /** Return true when a file's name or MIME type matches an accept list. */
  function acceptsFile(file, accept) {
    if (!accept || accept === '*/*') return true;
    var name = file.name.toLowerCase();
    var mime = (file.type || '').toLowerCase();
    var parts = accept.split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim().toLowerCase();
      if (!p) continue;
      if (p.charAt(0) === '.') {
        if (name.length >= p.length && name.slice(name.length - p.length) === p) return true;
      } else if (p.indexOf('/') >= 0) {
        if (p === '*/*') return true;
        if (mime && (mime === p || (p.slice(-2) === '/*' && mime.indexOf(p.slice(0, -1)) === 0))) return true;
      }
    }
    return false;
  }

  /** Return an inline error for a selected file, or '' when it passes the local checks. */
  function checkFile(file, opts) {
    if (!file.size) return 'Empty file';
    if (opts.max_size && file.size > opts.max_size) return 'File too large';
    if (!acceptsFile(file, opts.accept)) return 'File type not allowed';
    return '';
  }

  /** Read input.files[0] and update a file field's validity, message, and Upload button. */
  function fileSelected(id) {
    var f = fileFields[id];
    if (!f) return;
    var file = f.input.files && f.input.files[0];
    if (!file) {
      f.file = null;
      f.valid = false;
      f.msg.textContent = '';
      f.btn.disabled = true;
      return;
    }
    var err = checkFile(file, f.field.opts || {});
    f.file = file;
    f.valid = err === '';
    f.msg.textContent = err;
    f.btn.disabled = !f.valid;
  }

  /** Build the file input, Upload button, current label, progress, Cancel, and status line. */
  function createFileField(namePrefix, field, isStatus) {
    var key = field.key;
    var opts = field.opts || {};
    var id = (isStatus ? 'st-' + namePrefix : namePrefix) + '.' + key;
    var required = opts.attrs && opts.attrs.required;
    var container = document.createElement('div');

    var label = document.createElement('label');
    label.setAttribute('for', id);
    label.textContent = field.label + (required ? '*' : '');
    container.appendChild(label);

    var row = document.createElement('div');
    row.setAttribute('role', 'group');
    var input = document.createElement('input');
    input.type = 'file';
    input.name = input.id = id;
    if (opts.accept) input.setAttribute('accept', opts.accept);
    applyAttrs(input, opts.attrs);
    if (isStatus) input.disabled = true;
    row.appendChild(input);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id + '-upload';
    btn.textContent = 'Upload';
    btn.disabled = true;
    row.appendChild(btn);
    container.appendChild(row);

    var current = document.createElement('small');
    current.id = id + '-current';
    current.className = 'file-status';
    setFileLabel(current, opts.value);
    container.appendChild(current);

    addHelperText(container, id, opts.help, input);

    var progress = document.createElement('progress');
    progress.id = id + '-progress';
    progress.max = 100;
    progress.value = 0;
    progress.hidden = true;
    container.appendChild(progress);

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.id = id + '-cancel';
    cancel.className = 'secondary';
    cancel.textContent = 'Cancel';
    cancel.hidden = true;
    container.appendChild(cancel);

    var msg = document.createElement('small');
    msg.id = id + '-msg';
    msg.className = 'file-msg';
    msg.setAttribute('role', 'status');
    container.appendChild(msg);

    fileFields[id] = {
      input: input, btn: btn, progress: progress, cancel: cancel,
      msg: msg, current: current, file: null, valid: false,
      field: field, group: namePrefix, key: key, status: isStatus,
    };
    input.addEventListener('change', function () { fileSelected(id); });
    btn.addEventListener('click', function () { startUpload(id); });
    cancel.addEventListener('click', function () { cancelUpload(); });
    return container;
  }

  /** Finish an upload: clear the lock, hide progress/Cancel, show a message. */
  function finishUpload(f, msg) {
    localUploading = false;
    if (msg !== 'Uploaded') ownUpload = null;
    if (f) {
      f.progress.hidden = true;
      f.cancel.hidden = true;
      f.msg.textContent = msg;
    }
    activeUpload = null;
    updateUI();
  }

  /** Stream the file with XHR so upload.onprogress is available. */
  function putFile(f, url, file, au) {
    if (au.cancelled) return;
    var xhr = au.xhr = new XMLHttpRequest();
    xhr.open('PUT', url + '?name=' + encodeURIComponent(file.name) + '&type=' + encodeURIComponent(file.type));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = function (e) {
      f.progress.value = e.total ? Math.round(e.loaded / e.total * 100) : 0;
    };
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        finishUpload(f, 'Uploaded');
      } else {
        finishUpload(f, xhr.responseText || 'HTTP ' + xhr.status);
      }
    };
    xhr.onerror = function () {
      finishUpload(f, f.progress.value >= 100 ? 'Device restarting...' : 'Upload failed');
    };
    xhr.onabort = function () { finishUpload(f, 'Upload cancelled'); };
    xhr.send(file);
  }

  /** POST the preflight metadata, then PUT the raw file on success. */
  function startUpload(key) {
    var f = fileFields[key];
    if (!f || !f.valid || localUploading || serverUploading) return;
    ownUpload = { key: key, snapshot: serialize(), label: avOf(key) };
    localUploading = true;
    updateUI();
    f.progress.hidden = false;
    f.progress.value = 0;
    f.cancel.hidden = false;
    f.msg.textContent = '';
    var file = f.file;
    var url = '/api/upload/' + encodeURIComponent(f.group) + '/' + encodeURIComponent(f.key);
    var au = activeUpload = { key: key, xhr: null, cancelled: false };
    au.ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, type: file.type }),
      signal: au.ac ? au.ac.signal : undefined
    }).then(function (res) {
      if (au.cancelled) return;
      if (res.ok) return putFile(f, url, file, au);
      return res.text().then(function (t) { finishUpload(f, t || 'HTTP ' + res.status); });
    }).catch(function () {
      if (!au.cancelled) finishUpload(f, 'Upload failed');
    });
  }

  /** Abort the active upload (preflight or PUT) and report it as cancelled. */
  function cancelUpload() {
    var au = activeUpload;
    if (!au) return;
    au.cancelled = true;
    if (au.ac) au.ac.abort();
    if (au.xhr) { au.xhr.abort(); return; }
    finishUpload(fileFields[au.key], 'Upload cancelled');
  }

  /** Map button options to CSS classes; primary has no variant class. */
  function buttonClasses(opts) {
    opts = opts || {};
    var variant = opts.variant || 'primary';
    var cls = variant === 'secondary' || variant === 'contrast' ? variant : '';
    if (opts.outline) cls = cls ? cls + ' outline' : 'outline';
    return cls;
  }

  /**
   * Create a button control for a group.
   * @param {string} groupId
   * @param {Object} button - { key, type: 'button', label, opts }
   * @returns {HTMLElement|null}
   */
  function createButton(groupId, button) {
    if (!button || typeof button !== 'object' || !button.key) return null;
    var opts = button.opts || {};
    var container = document.createElement('div');
    container.className = 'button-control';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'action-' + groupId + '.' + button.key;
    btn.className = buttonClasses(opts);
    btn.textContent = button.label;
    btn.disabled = opts.enabled === false;
    btn.addEventListener('click', function () {
      invokeButton(groupId, button.key);
    });
    container.appendChild(btn);
    addHelperText(container, btn.id, opts.help, btn);
    return container;
  }

  /**
   * Create a DOM element for a settings field.
   * @param {string} namePrefix - group ID (e.g. "wifi")
   * @param {Object} field - { key, type, label, opts }
   * @returns {HTMLElement|null}
   */
  function createField(namePrefix, field, isStatus) {
    if (!field || typeof field !== 'object' || !field.key) return null;
    var key = field.key;
    var type = field.type;
    var labelText = field.label;
    var opts = field.opts || {};
    var required = opts.attrs && opts.attrs.required;
    var inputTypes = ['text', 'email', 'number', 'password', 'tel', 'url', 'color'];
    var effectivePrefix = isStatus ? 'st-' + namePrefix : namePrefix;

    if (type === 'file') return createFileField(namePrefix, field, isStatus);

    if (type === 'checkbox' || type === 'switch') {
      var input = document.createElement('input');
      input.type = 'checkbox';
      if (type === 'switch') input.role = 'switch';
      input.name = input.id = effectivePrefix + '.' + key;
      applyAttrs(input, opts.attrs);
      if (isStatus) input.disabled = true;
      var label = document.createElement('label');
      label.setAttribute('for', input.id);
      label.textContent = ' ' + labelText + (required ? '*' : '');
      var container = document.createElement('div');
      container.appendChild(input);
      container.appendChild(label);
      addHelperText(container, input.id, opts.help, input);
      return container;
    }

    if (type === 'radio') {
      var rname = effectivePrefix + '.' + key;
      var fieldset = document.createElement('fieldset');
      fieldset.setAttribute('data-name', rname);
      var legend = document.createElement('legend');
      legend.textContent = labelText + (required ? '*' : '');
      fieldset.appendChild(legend);
      fillRadioFieldset(fieldset, rname, opts.options, opts.value, opts.value, isStatus, false);
      var container = document.createElement('div');
      container.appendChild(fieldset);
      addHelperText(container, namePrefix + '.' + key, opts.help, null);
      return container;
    }

    var labelEl = document.createElement('label');
    labelEl.textContent = labelText + (required ? '*' : '');
    var input;
    var rangeOutput;

    if (inputTypes.indexOf(type) !== -1) {
      input = document.createElement('input');
      input.type = type;
      input.name = input.id = effectivePrefix + '.' + key;
      applyAttrs(input, opts.attrs);
      if (isStatus) input.disabled = true;
    } else if (type === 'range') {
      input = document.createElement('input');
      input.type = 'range';
      input.name = input.id = effectivePrefix + '.' + key;
      applyAttrs(input, opts.attrs);
      if (isStatus) input.disabled = true;
      var valueDisplay = document.createElement('output');
      valueDisplay.textContent = input.value;
      valueDisplay.style.marginLeft = '0.5em';
      input.addEventListener('input', function () {
        valueDisplay.textContent = input.value;
      });
      rangeOutput = valueDisplay;
    } else if (type === 'select') {
      input = document.createElement('select');
      input.name = input.id = effectivePrefix + '.' + key;
      fillSelectOptions(input, opts.options, opts.value, opts.value);
      applyAttrs(input, opts.attrs);
      if (isStatus) input.disabled = true;
    } else if (type === 'textarea') {
      input = document.createElement('textarea');
      input.name = input.id = effectivePrefix + '.' + key;
      applyAttrs(input, opts.attrs);
      if (isStatus) input.disabled = true;
    } else {
      return null;
    }

    labelEl.setAttribute('for', input.id);
    var container = document.createElement('div');
    container.appendChild(labelEl);
    if (type === 'password' && !isStatus) {
      var row = document.createElement('div');
      row.setAttribute('role', 'group');
      row.appendChild(input);
      container.appendChild(row);
      syncClearButton(field, input);
    } else {
      container.appendChild(input);
    }
    addHelperText(container, input.id, opts.help, input);
    if (rangeOutput) {
      container.appendChild(rangeOutput);
    }
    if (type === 'text') syncTextSuggestions(input, container, field, effectivePrefix, isStatus);
    return container;
  }

  /** Apply HTML attributes from an object to a DOM element. @param {HTMLElement} el @param {Object} attrs */
  function applyAttrs(el, attrs) {
    if (!attrs) return;
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) {
        el.setAttribute(key, attrs[key]);
      }
    }
  }

  /**
   * Append helper text (small element) to a container, optionally with aria-describedby.
   * @param {HTMLElement} container
   * @param {string} baseId - used for the helper's id attribute
   * @param {string} text - helper text content (no-op if falsy)
   * @param {HTMLElement|null} describedEl - element to receive aria-describedby, or null
   */
  function addHelperText(container, baseId, text, describedEl) {
    if (!text) return;
    var helper = document.createElement('small');
    helper.id = baseId + '-helper';
    helper.textContent = text;
    if (describedEl) describedEl.setAttribute('aria-describedby', helper.id);
    container.appendChild(helper);
  }

  /* test hooks — set up window.__test for unit test access (stripped in production build) */
  if (typeof __DEV__ === 'undefined' || __DEV__) {
    window.__test = {};
    Object.defineProperty(window.__test, 'groups', { get: function () { return groups; }, set: function (v) { groups = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'dirty', { get: function () { return dirty; }, set: function (v) { dirty = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'inFlight', { get: function () { return inFlight; }, set: function (v) { inFlight = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'lastSent', { get: function () { return lastSent; }, set: function (v) { lastSent = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'pending', { get: function () { return pending; }, set: function (v) { pending = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'clearPending', { get: function () { return clearPending; }, set: function (v) { clearPending = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'saveWait', { get: function () { return saveWait; }, set: function (v) { saveWait = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'buttonPending', { get: function () { return buttonPending; }, set: function (v) { buttonPending = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'buttonQueue', { get: function () { return buttonQueue; }, set: function (v) { buttonQueue = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'flushButtonQueue', { value: flushButtonQueue, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'nextId', { get: function () { return nextId; }, set: function (v) { nextId = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'ackTimeout', { get: function () { return ackTimeout; }, set: function (v) { ackTimeout = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'recovering', { get: function () { return recovering; }, set: function (v) { recovering = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'syncId', { get: function () { return syncId; }, set: function (v) { syncId = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'readAckTimeout', { value: readAckTimeout, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'formInteracted', { get: function () { return formInteracted; }, set: function (v) { formInteracted = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'showReset', { get: function () { return showReset; }, set: function (v) { showReset = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'showReboot', { get: function () { return showReboot; }, set: function (v) { showReboot = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'resetInProgress', { get: function () { return resetInProgress; }, set: function (v) { resetInProgress = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'pendingServer', { get: function () { return pendingServer; }, set: function (v) { pendingServer = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'rebooting', { get: function () { return rebooting; }, set: function (v) { rebooting = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'statusGroups', { get: function () { return statusGroups; }, set: function (v) { statusGroups = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'receiveWSMessage', { get: function () { return onWSMessage; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'wsReady', { get: function () { return function () { if (ws) ws.readyState = 1; }; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'setNavMode', { value: function (v) { applyNavMode(!!v); }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'acceptsFile', { value: acceptsFile, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'checkFile', { value: checkFile, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'localUploading', { get: function () { return localUploading; }, set: function (v) { localUploading = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'serverUploading', { get: function () { return serverUploading; }, set: function (v) { serverUploading = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'fileFields', { get: function () { return fileFields; }, set: function (v) { fileFields = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'onBeforeUnload', { value: onBeforeUnload, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'wsRetries', { get: function () { return wsRetries; }, set: function (v) { wsRetries = v; }, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'scheduleRebootReconnect', { value: scheduleRebootReconnect, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'startUpload', { value: startUpload, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'finishUpload', { value: finishUpload, enumerable: true, configurable: true });
    Object.defineProperty(window.__test, 'ownUpload', { get: function () { return ownUpload; }, set: function (v) { ownUpload = v; }, enumerable: true, configurable: true });
  }

  var api = { init: init, connectWS: connectWS, disconnectWS: disconnectWS };
  if (typeof __DEV__ === 'undefined' || __DEV__) {
    api = {
      init: init,
      serialize: serialize,
      setBaseline: setBaseline,
      getPending: getPending,
      createField: createField,
      populateFromGroups: populateFromGroups,
      applyAttrs: applyAttrs,
      addHelperText: addHelperText,
      findField: findField,
      findStatusField: findStatusField,
      findAnyField: findAnyField,
      findButton: findButton,
      passwordMask: passwordMask,
      passwordWireValue: passwordWireValue,
      passwordDecidedValue: passwordDecidedValue,
      hasPendingPassword: hasPendingPassword,
      fieldValid: fieldValid,
      formValid: formValid,
      applyOptionsPatch: applyOptionsPatch,
      syncFieldOptions: syncFieldOptions,
      refreshFieldOptions: refreshFieldOptions,
      parseControls: parseControls,
      createButton: createButton,
      buttonClasses: buttonClasses,
      updateUI: updateUI,
      showError: showError,
      clearStatus: clearStatus,
      postJSON: postJSON,
      syncThen: syncThen,
      handleSaveApply: handleSaveApply,
      renderNav: renderNav,
      renderForm: renderForm,
      revalidateAll: revalidateAll,
      handleHash: handleHash,
      wireButtons: wireButtons,
      bindChangeListeners: bindChangeListeners,
      bindFieldInput: bindFieldInput,
      buildPatch: buildPatch,
      connectWS: connectWS,
      disconnectWS: disconnectWS,
      onWSClose: onWSClose,
      processSettings: processSettings,
      onWSMessage: onWSMessage,
      updateAV: updateAV,
      applyAV: applyAV,
      syncLS: syncLS,
      resolveNested: resolveNested,
      sendToServer: sendToServer,
      onUserInput: onUserInput,
      readFormValue: readFormValue,
      processStatus: processStatus,
    };
  }
  return api;
})();
