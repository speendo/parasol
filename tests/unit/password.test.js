import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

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

describe('password Clear control', function () {
  it('renders Clear in a role=group input group only when set and clearable', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    var input = passwordInput()
    var row = input.parentNode
    expect(row.getAttribute('role')).toBe('group')
    var btn = row.querySelector('button')
    expect(btn).not.toBeNull()
    expect(btn.id).toBe('wifi.password-clear')
    expect(btn.type).toBe('button')
    expect(btn.textContent).toBe('Clear')
    expect(btn.getAttribute('aria-label')).toBe('Clear Password')
    expect(btn.classList.contains('secondary')).toBe(true)
    expect(btn.classList.contains('outline')).toBe(true)
    expect(document.querySelector('label[for="wifi.password"]').textContent).toContain('Password')

    reset()
    settings({ wifi: { password: ['password', 'Password', { set: false }] } })
    expect(passwordInput().parentNode.querySelector('button')).toBeNull()

    reset()
    settings({ wifi: { password: ['password', 'Password', { set: true, clearable: false }] } })
    expect(passwordInput().parentNode.querySelector('button')).toBeNull()
    expect(passwordField().opts.clearable).toBe(false)
  })

  it('tolerates malformed password opts without throwing', function () {
    expect(function () {
      settings({ wifi: { password: ['password', 'Password', 'malformed'] } })
    }).not.toThrow()
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.set).toBe(false)

    reset()
    expect(function () {
      settings({ wifi: { password: ['password', 'Password', null] } })
    }).not.toThrow()
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.value).toBe('')
  })

  it('preserves clearable from wire and drops leaked wire values', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, clearable: false, value: 'leak' }] } })
    var f = passwordField()
    expect(f.opts.clearable).toBe(false)
    expect(f.opts.value).toBe(BULLET.repeat(8))
    expect(JSON.stringify(f.opts)).not.toContain('leak')
    expect(passwordInput().parentNode.querySelector('button')).toBeNull()

    window.updateAV({ wifi: { password: ['password', 'Password', { set: true }] } })
    expect(f.opts.clearable).toBe(false)
    expect(JSON.stringify(f.opts)).not.toContain('leak')

    reset()
    settings({ wifi: { password: ['password', 'Password', { set: true }] } })
    expect(passwordField().opts.clearable).toBeUndefined()
    expect(passwordInput().parentNode.querySelector('button')).not.toBeNull()
  })

  it('adds Clear on ack true and removes it on ack false without rebuilding the form', function () {
    reset()
    settings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    expect(input.parentNode.querySelector('button')).toBeNull()
    input.value = 'newsecret'
    blur(input)
    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    var btn = document.getElementById('wifi.password-clear')
    expect(btn).not.toBeNull()
    expect(passwordInput()).toBe(input)
    expect(input.value).toBe(BULLET.repeat(8))

    btn.click()
    expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(2)
    recv({ type: 'ack', i: 2, d: { 'wifi.password': false } })
    expect(document.getElementById('wifi.password-clear')).toBeNull()
    expect(passwordInput()).toBe(input)
    expect(input.value).toBe('')
  })

  it('clicking Clear sends null and maps ack false to empty', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var btn = document.getElementById('wifi.password-clear')
    var down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    btn.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    btn.click()
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(1)
    expect(applies[0]).toEqual({
      action: 'apply', i: 1,
      data: { wifi: { password: ['password', 'Password', { value: null }] } },
    })
    recv({ type: 'ack', i: 1, d: { 'wifi.password': false } })
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(document.getElementById('wifi.password-clear')).toBeNull()
  })

  it('rejected clear keeps the mask and reports the rejection', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    document.getElementById('wifi.password-clear').click()
    recv({ type: 'ack', i: 1, e: { 'wifi.password': 'rejected' }, d: { 'wifi.password': true } })
    expect(passwordInput().value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.set).toBe(true)
    expect(document.getElementById('wifi.password-clear')).not.toBeNull()
    expect(document.getElementById('status-text').textContent).toBe('Rejected: Password')
  })

  it('Clear discards a typed draft without applying it', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'typedsecret'
    document.getElementById('wifi.password-clear').click()
    blur(input)
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(1)
    expect(applies[0].data.wifi.password[2].value).toBeNull()
    expect(JSON.stringify(applies)).not.toContain('typedsecret')
  })
})

describe('password Clear sequencing', function () {
  it('queues a Clear behind an in-flight apply and sends it after ack', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    document.getElementById('wifi.password-clear').click()
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(1)
    expect(applies[0].data.wifi.password[2].value).toBe('newsecret')

    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(2)
    expect(applies[1].data.wifi.password[2].value).toBeNull()
    expect(passwordInput().value).toBe(BULLET.repeat(8))
  })

  it('queued Clear still runs after a rejected in-flight apply', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    document.getElementById('wifi.password-clear').click()
    recv({ type: 'ack', i: 1, e: { 'wifi.password': 'rejected' }, d: { 'wifi.password': true } })
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(2)
    expect(applies[1].data.wifi.password[2].value).toBeNull()
    recv({ type: 'ack', i: 2, d: { 'wifi.password': false } })
    expect(passwordInput().value).toBe('')
  })

  it('queued Clear waits through timeout recovery and never resends the old secret', function () {
    vi.useFakeTimers()
    try {
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      var input = passwordInput()
      input.value = 'newsecret'
      blur(input)
      vi.advanceTimersByTime(5000)
      expect(window.__test.recovering['wifi.password'].sent).toBe('newsecret')
      window.__test.sent = []
      document.getElementById('wifi.password-clear').click()
      expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(0)

      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }],
      } } })
      var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      expect(applies.length).toBe(1)
      expect(applies[0].data.wifi.password[2].value).toBeNull()
      expect(JSON.stringify(window.__test.sent)).not.toContain('newsecret')
    } finally {
      vi.useRealTimers()
    }
  })

  it('queued Clear is sent after terminal sync timeout', function () {
    vi.useFakeTimers()
    try {
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      var input = passwordInput()
      input.value = 'newsecret'
      blur(input)
      vi.advanceTimersByTime(5000)
      window.__test.sent = []
      document.getElementById('wifi.password-clear').click()
      vi.advanceTimersByTime(5000)
      var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      expect(applies.length).toBe(1)
      expect(applies[0].data.wifi.password[2].value).toBeNull()
      expect(window.__test.recovering).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })
})

function setupSavePosts() {
  var posts = []
  window.fetch = function (url, opts) {
    if (url === '/api/settings/save') {
      posts.push(JSON.parse(opts.body))
      return Promise.resolve({ ok: true })
    }
    return Promise.resolve({ ok: true, text: function () { return Promise.resolve('') } })
  }
  return posts
}

describe('password Save sequencing', function () {
  it('defers Save until a pending password apply settles and omits password fields', function () {
    settings({
      wifi: {
        ssid: ['text', 'SSID', { value: 'old' }],
        password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }],
      },
    })
    connect()
    var posts = setupSavePosts()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    document.querySelector('[name="wifi.ssid"]').value = 'newssid'
    window.handleSaveApply()
    expect(posts.length).toBe(0)

    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    expect(posts.length).toBe(1)
    expect(posts[0].wifi.password).toBeUndefined()
    expect(posts[0].wifi.ssid[2].value).toBe('newssid')
  })

  it('aborts a queued Save when the password apply is rejected', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var posts = setupSavePosts()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    window.handleSaveApply()
    expect(posts.length).toBe(0)
    recv({ type: 'ack', i: 1, e: { 'wifi.password': 'rejected' }, d: { 'wifi.password': true } })
    expect(posts.length).toBe(0)
  })

  it('resumes a deferred Save after ack even when dirty has not arrived', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var posts = setupSavePosts()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    window.__test.dirty = false
    window.handleSaveApply()
    expect(posts.length).toBe(0)
    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    expect(posts.length).toBe(1)
    expect(posts[0].wifi).toBeUndefined()
  })

  it('defers Save behind a pending Clear and aborts if the Clear is rejected', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var posts = setupSavePosts()
    document.getElementById('wifi.password-clear').click()
    window.handleSaveApply()
    expect(posts.length).toBe(0)
    recv({ type: 'ack', i: 1, e: { 'wifi.password': 'denied' }, d: { 'wifi.password': true } })
    expect(posts.length).toBe(0)
  })

  it('defers Save through timeout and recovery, then resumes on a matching reply', function () {
    vi.useFakeTimers()
    try {
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      var posts = setupSavePosts()
      var input = passwordInput()
      input.value = 'newsecret'
      blur(input)
      window.handleSaveApply()
      vi.advanceTimersByTime(5000)
      expect(posts.length).toBe(0)
      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }],
      } } })
      expect(posts.length).toBe(1)
      expect(posts[0].wifi).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps Save deferred through a recovery resend and resumes after its ack', function () {
    vi.useFakeTimers()
    try {
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      var posts = setupSavePosts()
      var input = passwordInput()
      input.value = 'newsecret'
      blur(input)
      window.handleSaveApply()
      vi.advanceTimersByTime(5000)
      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }],
      } } })
      expect(posts.length).toBe(0)
      var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      expect(applies[1].i).toBe(3)
      expect(applies[1].data.wifi.password[2].value).toBe('newsecret')
      recv({ type: 'ack', i: 3, d: { 'wifi.password': true } })
      expect(posts.length).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Save button click with no pending changes and dirty false does not POST', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    window.wireButtons()
    var posts = setupSavePosts()
    window.__test.dirty = false
    document.getElementById('btn-save-apply').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    )
    expect(posts.length).toBe(0)
  })

  it('aborts a deferred Save on terminal sync timeout', function () {
    vi.useFakeTimers()
    try {
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      var posts = setupSavePosts()
      var input = passwordInput()
      input.value = 'newsecret'
      blur(input)
      vi.advanceTimersByTime(5000)
      window.handleSaveApply()
      expect(posts.length).toBe(0)
      vi.advanceTimersByTime(5000)
      expect(posts.length).toBe(0)
      expect(window.__test.recovering).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('password server-change dialog handling', function () {
  it('adopts the set state on Keep mine with no typed draft instead of sending the mask', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    window.__test.sent = []
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    expect(document.getElementById('server-dialog').open).toBe(true)
    document.getElementById('server-keep').click()
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies).toEqual([])
    expect(passwordInput().value).toBe('')
    expect(passwordField().opts.set).toBe(false)
    expect(window.__test.lastSent['wifi.password']).toBe('')

    reset()
    settings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    connect()
    window.__test.sent = []
    pushSettings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    document.getElementById('server-keep').click()
    expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(0)
    expect(passwordInput().value).toBe(BULLET.repeat(8))
    expect(passwordField().opts.set).toBe(true)
    expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
  })

  it('Keep mine resends a typed draft and Apply server discards it', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'typeddraft'
    window.__test.sent = []
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    var cells = document.getElementById('server-dialog').querySelectorAll('tbody tr td')
    expect(cells[0].textContent).toBe('Password')
    expect(cells[1].textContent).toBe(BULLET.repeat(8))
    expect(cells[2].textContent).toBe(BULLET.repeat(8))
    document.getElementById('server-keep').click()
    var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(1)
    expect(applies[0].data.wifi.password[2].value).toBe('typeddraft')

    reset()
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    input = passwordInput()
    input.value = 'typeddraft'
    window.__test.sent = []
    pushSettings({ wifi: { password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }] } })
    document.getElementById('server-apply').click()
    expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(0)
    expect(input.value).toBe('')
    expect(passwordField().opts.set).toBe(false)
  })
})

describe('password timeout recovery', function () {
  function startTimeout() {
    vi.useFakeTimers()
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'newsecret'
    blur(input)
    vi.advanceTimersByTime(5000)
    window.__test.sent = []
    return input
  }

  it('matching set intent adopts and clears the typed input without resending', function () {
    try {
      var input = startTimeout()
      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }],
      } } })
      expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(0)
      expect(input.value).toBe(BULLET.repeat(8))
      expect(passwordField().opts.set).toBe(true)
      expect(window.__test.lastSent['wifi.password']).toBe(BULLET.repeat(8))
      expect(window.__test.recovering).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })

  it('mismatched intent resends once and a second mismatch adopts the server state', function () {
    try {
      var input = startTimeout()
      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }],
      } } })
      var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      expect(applies.length).toBe(1)
      expect(applies[0].data.wifi.password[2].value).toBe('newsecret')
      expect(window.__test.pending[applies[0].i].retried).toBe(true)
      vi.advanceTimersByTime(5000)
      window.__test.sent = []
      recv({ type: 'settings', i: 4, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: false, attrs: { minlength: 8 } }],
      } } })
      expect(window.__test.sent.filter(function (m) { return m.action === 'apply' }).length).toBe(0)
      expect(input.value).toBe('')
      expect(passwordField().opts.set).toBe(false)
      expect(window.__test.recovering).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })

  it('matching and mismatched clear intent recovery works with null intent', function () {
    try {
      vi.useFakeTimers()
      settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
      connect()
      document.getElementById('wifi.password-clear').click()
      vi.advanceTimersByTime(5000)
      expect(window.__test.recovering['wifi.password'].sent).toBeNull()
      window.__test.sent = []
      recv({ type: 'settings', i: 2, _meta: {}, data: { wifi: {
        password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }],
      } } })
      var applies = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      expect(applies.length).toBe(1)
      expect(applies[0].data.wifi.password[2].value).toBeNull()
      recv({ type: 'ack', i: 3, d: { 'wifi.password': false } })
      expect(passwordInput().value).toBe('')
      expect(passwordField().opts.set).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushQueued never emits the mask sentinel or the old secret after Clear', function () {
    settings({ wifi: { password: ['password', 'Password', { set: true, attrs: { minlength: 8 } }] } })
    connect()
    var input = passwordInput()
    input.value = 'oldsecret'
    blur(input)
    document.getElementById('wifi.password-clear').click()
    recv({ type: 'ack', i: 1, d: { 'wifi.password': true } })
    recv({ type: 'ack', i: 2, d: { 'wifi.password': false } })
    var values = window.__test.sent.filter(function (m) { return m.action === 'apply' })
      .map(function (m) { return m.data.wifi.password[2].value })
    expect(values).toEqual(['oldsecret', null])
    expect(values).not.toContain(BULLET.repeat(8))
  })
})
