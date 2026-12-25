import { describe, it, expect, beforeEach, afterEach } from 'vitest'

var baseFetch = window.fetch
var BULLET = '\u2022'

function resetServerDialog() {
  var dlg = document.getElementById('server-dialog')
  if (dlg && dlg.open) dlg.close()
  if (window.__test) window.__test.pendingServer = []
}

function reset() {
  resetServerDialog()
  window.__test.groups = []
  window.__test.statusGroups = []
  window.__test.dirty = false
  window.__test.inFlight = {}
  window.__test.lastSent = {}
  window.__test.recovering = {}
  window.__test.pending = {}
  window.__test.nextId = 1
  window.__test.formInteracted = false
  window.__test.resetInProgress = false
  window.__test.onWSSend = null
  document.getElementById('config-form').innerHTML = ''
  document.getElementById('config-form').removeAttribute('aria-busy')
  document.getElementById('nav-list').innerHTML = ''
  document.getElementById('server-dialog-rows').innerHTML = ''
}

function recv(msg) {
  window.__test.receiveWSMessage({ data: JSON.stringify(msg) })
}

function settings(data, dirty) {
  recv({ type: 'settings', _meta: { dirty: dirty === true }, data: data })
}

function pushSettings(data) {
  recv({ type: 'settings', _meta: { dirty: true }, data: data })
}

function connect() {
  window.__test.sent = []
  window.__test.onWSSend = function (data) {
    window.__test.sent.push(JSON.parse(data))
  }
  window.connectWS()
  window.__test.wsReady()
  document.getElementById('config-form').removeAttribute('aria-busy')
}

function passwordField(data) {
  return window.__test.groups[0].fields.filter(function (f) { return f.type === 'password' })[0]
}

function passwordInput(name) {
  return document.querySelector('[name="' + (name || 'wifi.password') + '"]')
}

function blur(el) {
  el.dispatchEvent(new Event('blur', { bubbles: true }))
}

beforeEach(reset)

afterEach(function () {
  window.fetch = baseFetch
  window.disconnectWS()
})

describe('password mask rendering', function () {
  it('renders bullets sized by minlength, keeps type=password, and omits serialize/getPending', function () {
    settings({
      wifi: {
        password: ['password', 'Password', { set: true, attrs: { minlength: '12' } }],
      },
    })
    var input = passwordInput()
    expect(input.type).toBe('password')
    expect(input.value).toBe(BULLET.repeat(12))
    expect(passwordField().opts.set).toBe(true)
    expect(passwordField().opts.value).toBe(BULLET.repeat(12))
    expect(window.serialize()).not.toHaveProperty('wifi.password')
    expect(window.getPending()).toEqual({})
  })

  it('falls back to 8 bullets for missing/invalid minlength and caps absurd values', function () {
    var cases = [
      {},
      { attrs: {} },
      { attrs: { minlength: 'bad' } },
      { attrs: { minlength: 0 } },
      { attrs: { minlength: -1 } },
    ]
    cases.forEach(function (extra) {
      reset()
      var opts = Object.assign({ set: true }, extra)
      settings({ wifi: { password: ['password', 'Password', opts] } })
      expect(passwordInput().value).toBe(BULLET.repeat(8))
    })
    reset()
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 10000 } }] } })
    expect(function () { passwordInput().value }).not.toThrow()
    expect(passwordInput().value.length).toBe(256)
  })

  it('renders empty when set is false and for a legacy value-only payload', function () {
    settings({ wifi: { password: ['password', 'Password', { set: false }] } })
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.set).toBe(false)

    reset()
    settings({ wifi: { password: ['password', 'Password', { value: 'legacysecret' }] } })
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(passwordField().opts.value).toBe('')
    expect(JSON.stringify(passwordField().opts)).not.toContain('legacysecret')
    expect(document.getElementById('config-form').innerHTML).not.toContain('legacysecret')
  })

  it('discards a leaked wire value when set is true', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, value: 'leak' }] } })
    expect(passwordInput().value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.value).toBe(BULLET.repeat(8))
    expect(JSON.stringify(passwordField().opts)).not.toContain('leak')
    expect(document.getElementById('config-form').innerHTML).not.toContain('leak')
  })

  it('renders status password fields disabled with bullets and no Clear button', function () {
    settings({ wifi: { ssid: ['text', 'SSID', { value: 'Net' }] } })
    recv({
      type: 'status',
      data: { wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 10 } }] } },
    })
    var input = passwordInput('st-wifi.password')
    expect(input.disabled).toBe(true)
    expect(input.value).toBe(BULLET.repeat(10))
    expect(input.parentNode.querySelector('button')).toBeNull()
  })
})

describe('password validation', function () {
  function renderConstrained(set) {
    settings({
      wifi: {
        password: ['password', 'Password', {
          set: set,
          attrs: { required: true, pattern: '^[0-9]+$', minlength: 12, maxlength: 4 },
        }],
      },
    })
  }

  it('keeps an untouched stored sentinel valid despite HTML constraints', function () {
    renderConstrained(true)
    var input = passwordInput()
    expect(input.value).toBe(BULLET.repeat(12))
    expect(input.getAttribute('aria-invalid')).toBe('false')
    window.__test.dirty = true
    window.__test.formInteracted = true
    window.updateUI()
    expect(document.getElementById('btn-save-apply').hidden).toBe(false)
  })

  it('validates typed replacements and empty required fields normally', function () {
    renderConstrained(true)
    var input = passwordInput()
    input.value = 'abc'
    blur(input)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    window.__test.dirty = true
    window.__test.formInteracted = true
    window.updateUI()
    expect(document.getElementById('btn-save-apply').hidden).toBe(true)

    reset()
    renderConstrained(false)
    expect(passwordInput().getAttribute('aria-invalid')).toBe('true')

    reset()
    renderConstrained(true)
    input = passwordInput()
    input.value = ''
    blur(input)
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('does not apply on blur of an untouched sentinel', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    blur(input)
    expect(window.__test.sent).toEqual([])
  })
})

describe('reserved mask and focus', function () {
  beforeEach(function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
  })

  it('treats typing the exact mask and blurring as untouched', function () {
    var input = passwordInput()
    input.value = BULLET.repeat(8)
    blur(input)
    expect(window.__test.sent).toEqual([])
  })

  it('selects the sentinel on focus and sends a typed replacement once', function () {
    var input = passwordInput()
    input.focus()
    input.dispatchEvent(new Event('focus', { bubbles: true }))
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(8)
    input.value = 'newpassword'
    blur(input)
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(1)
    expect(applies[0].data.wifi.password[2].value).toBe('newpassword')
  })
})

describe('password apply and ack handling', function () {
  beforeEach(function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
  })

  it('sends a typed secret once and adopts the boolean ack as the mask', function () {
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    expect(window.__test.sent.length).toBe(1)
    var sent = window.__test.sent[0]
    expect(sent.action).toBe('apply')
    expect(sent.data.wifi.password[2].value).toBe('newsecret')
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))

    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    expect(input.value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.set).toBe(true)
    expect(passwordField().opts.value).toBe(BULLET.repeat(8))
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
    expect(window.__test.pending).toEqual({})

    blur(input)
    window.onUserInput('wifi.password', input.value)
    expect(window.__test.sent.length).toBe(1)
  })

  it('maps a false ack to empty', function () {
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    recv({ type: 'ack', i: 1, d: { 'wifi.password': false } })
    expect(input.value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(passwordField().opts.value).toBe('')
    expect(window.__test.lastSent['wifi.password']).toBe('')
  })

  it('maps a true ack on an unset field to the mask', function () {
    reset()
    settings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    expect(input.value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.set).toBe(true)
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
  })

  it('restores the prior mask and reports a rejected apply', function () {
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    recv({
      type: 'ack', i: 1,
      e: { 'wifi.password': 'rejected' },
      d: { 'wifi.password': true },
    })
    expect(input.value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.set).toBe(true)
    expect(passwordField().opts.value).toBe(BULLET.repeat(8))
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
    expect(document.getElementById('status-text').textContent).toBe('Rejected: Password')
  })

  it('never stores the typed secret or a boolean in lastSent', function () {
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
  })
})

describe('password server updates', function () {
  it('masks dialog cells with the computed bullets and applies set state', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 10 } }] } })
    var input = passwordInput()
    input.value = 'typeddraft'
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, value: 'leak' }] } })
    var dlg = document.getElementById('server-dialog')
    expect(dlg.open).toBe(true)
    var cells = dlg.querySelectorAll('tbody tr td')
    expect(cells[1].textContent).toBe(BULLET.repeat(10))
    expect(cells[2].textContent).toBe(BULLET.repeat(10))
    expect(dlg.innerHTML).not.toContain('leak')
    expect(passwordField().opts.set).toBe(false)
    expect(passwordField().opts.value).toBe('')
    expect(JSON.stringify(passwordField().opts)).not.toContain('leak')

    window.wireButtons()
    document.getElementById('server-apply').click()
    expect(input.value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(passwordField().opts.value).toBe('')
    expect(window.__test.lastSent['wifi.password']).toBe('')
    expect(window.__test.pendingServer).toEqual([])
  })

  it('updates displayed state through updateAV without leaking a value', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    window.updateAV({ wifi: { password: ['password', 'Password', { set: false, value: 'leak' }] } })
    expect(passwordField().opts.set).toBe(false)
    expect(passwordField().opts.value).toBe('')
    expect(JSON.stringify(passwordField().opts)).not.toContain('leak')
    window.updateAV({ wifi: { password: ['password', 'Password', { set: true, value: 'leak' }] } })
    expect(passwordField().opts.set).toBe(true)
    expect(passwordField().opts.value).toBe(BULLET.repeat(8))
    expect(JSON.stringify(passwordField().opts)).not.toContain('leak')
  })

  it('reset payload re-renders set state and clears a typed draft', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    var input = passwordInput()
    input.value = 'typeddraft'
    window.__test.resetInProgress = true
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, value: 'leak' }] } })
    expect(document.getElementById('server-dialog').open).toBe(false)
    expect(input.value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(window.serialize()).not.toHaveProperty('wifi.password')
  })

  it('reconnect push re-renders set state, clears a draft, and sends no password apply', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    var input = passwordInput()
    input.value = 'typeddraft'
    window.__test.inFlight = { 'wifi.password': true }
    window.__test.lastSent = { 'wifi.password': BULLET.repeat(8) }
    document.getElementById('config-form').setAttribute('aria-busy', 'true')
    window.__test.sent = []
    window.__test.onWSSend = function (data) { window.__test.sent.push(JSON.parse(data)) }
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, value: 'leak' }] } })
    expect(input.value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(window.__test.sent).toEqual([])
  })
})
