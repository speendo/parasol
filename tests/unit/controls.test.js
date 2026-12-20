import { describe, it, expect, beforeEach, afterEach } from 'vitest'

var baseFetch = window.fetch

function settings(data, dirty) {
  window.__test.receiveWSMessage({ data: JSON.stringify({
    type: 'settings', _meta: { dirty: dirty === true }, data: data
  })})
}

function buttonPatch(group, key, entry) {
  window.__test.receiveWSMessage({ data: JSON.stringify({
    type: 'button', group: group, key: key, entry: entry
  })})
}

describe('ordered controls and buttons', () => {
  beforeEach(() => {
    window.__test.groups = []
    window.__test.statusGroups = []
    window.__test.dirty = false
    window.__test.inFlight = {}
    window.__test.lastSent = {}
    window.__test.recovering = {}
    window.__test.pending = {}
    window.__test.nextId = 1
    window.__test.formInteracted = false
    window.__test.buttonPending = {}
    window.__test.buttonQueue = []
    window.__test.rebooting = false
    document.getElementById('config-form').innerHTML = ''
    document.getElementById('config-form').removeAttribute('aria-busy')
    document.getElementById('nav-list').innerHTML = ''
  })

  afterEach(() => {
    window.fetch = baseFetch
    window.disconnectWS()
    window.__test.onWSSend = null
  })

  it('renders interleaved fields and buttons in JSON order', () => {
    settings({
      device: {
        label: 'Device',
        first: ['text', 'First', { value: 'one' }],
        scan: ['button', 'Scan', { help: 'Find nearby devices' }],
        last: ['text', 'Last', { value: 'two' }]
      }
    })

    var section = document.getElementById('device')
    expect(section).toBeTruthy()
    expect(section.tagName).toBe('DETAILS')
    var children = Array.prototype.slice.call(section.children)
    expect(children.length).toBe(4)
    expect(children[0].tagName).toBe('SUMMARY')
    expect(children[1].querySelector('input').name).toBe('device.first')
    expect(children[2].classList.contains('button-control')).toBe(true)
    expect(children[3].querySelector('input').name).toBe('device.last')

    var btn = document.getElementById('action-device.scan')
    expect(btn).toBeTruthy()
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.type).toBe('button')
    expect(btn.textContent).toBe('Scan')
    expect(btn.disabled).toBe(false)
    expect(btn.classList.contains('secondary')).toBe(false)
    expect(btn.classList.contains('contrast')).toBe(false)
    expect(btn.classList.contains('outline')).toBe(false)

    var wrapper = children[2]
    var help = wrapper.querySelector('small')
    expect(help).toBeTruthy()
    expect(help.textContent).toBe('Find nearby devices')
    expect(btn.getAttribute('aria-describedby')).toBe(help.id)
  })

  it('serialize includes only fields', () => {
    settings({
      device: {
        label: 'Device',
        first: ['text', 'First', { value: 'one' }],
        scan: ['button', 'Scan', {}],
        last: ['text', 'Last', { value: 'two' }]
      }
    })

    var data = window.serialize()
    expect(data).toEqual({
      'device.first': 'one',
      'device.last': 'two'
    })
    expect('device.scan' in data).toBe(false)
    expect(Object.keys(data)).not.toContain('device.scan')
  })

  it('creates a details section and nav link for a button-only group', () => {
    settings({
      tools: {
        label: 'Tools',
        run: ['button', 'Run', {}]
      }
    })

    var section = document.getElementById('tools')
    expect(section).toBeTruthy()
    expect(section.tagName).toBe('DETAILS')
    expect(document.getElementById('action-tools.run')).toBeTruthy()

    var links = document.querySelectorAll('#nav-list a')
    expect(links.length).toBe(1)
    expect(links[0].getAttribute('href')).toBe('#tools')
    expect(links[0].textContent).toBe('Tools')
  })

  it('applies button variant and outline classes', () => {
    settings({
      actions: {
        label: 'Actions',
        prim: ['button', 'Primary', { variant: 'primary' }],
        def: ['button', 'Default', {}],
        sec: ['button', 'Secondary', { variant: 'secondary' }],
        con: ['button', 'Contrast', { variant: 'contrast' }],
        out: ['button', 'Outline', { variant: 'secondary', outline: true }],
        primOut: ['button', 'Primary Outline', { outline: true }]
      }
    })

    expect(document.getElementById('action-actions.prim').className).toBe('')
    expect(document.getElementById('action-actions.def').className).toBe('')

    var sec = document.getElementById('action-actions.sec')
    expect(sec.classList.contains('secondary')).toBe(true)
    expect(sec.classList.contains('contrast')).toBe(false)
    expect(sec.classList.contains('outline')).toBe(false)

    var con = document.getElementById('action-actions.con')
    expect(con.classList.contains('contrast')).toBe(true)
    expect(con.classList.contains('secondary')).toBe(false)
    expect(con.classList.contains('outline')).toBe(false)

    var out = document.getElementById('action-actions.out')
    expect(out.classList.contains('secondary')).toBe(true)
    expect(out.classList.contains('outline')).toBe(true)

    var primOut = document.getElementById('action-actions.primOut')
    expect(primOut.classList.contains('outline')).toBe(true)
    expect(primOut.classList.contains('secondary')).toBe(false)
    expect(primOut.classList.contains('contrast')).toBe(false)
  })

  it('disables a button when enabled is false', () => {
    settings({
      actions: {
        label: 'Actions',
        off: ['button', 'Off', { enabled: false }],
        on: ['button', 'On', { enabled: true }]
      }
    })

    expect(document.getElementById('action-actions.off').disabled).toBe(true)
    expect(document.getElementById('action-actions.on').disabled).toBe(false)
  })

  it('applies button patches in place without touching field drafts', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }],
        scan: ['button', 'Scan', { help: 'Old help' }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    input.value = 'draft'
    window.__test.dirty = true
    var btn = document.getElementById('action-wifi.scan')
    var help = document.getElementById('action-wifi.scan-helper')

    buttonPatch('wifi', 'scan', ['button', 'Scan now', {
      enabled: false, help: 'New help', variant: 'contrast', outline: true
    }])

    expect(document.getElementById('action-wifi.scan')).toBe(btn)
    expect(btn.textContent).toBe('Scan now')
    expect(btn.disabled).toBe(true)
    expect(btn.classList.contains('contrast')).toBe(true)
    expect(btn.classList.contains('outline')).toBe(true)
    expect(btn.classList.contains('secondary')).toBe(false)
    expect(help.textContent).toBe('New help')
    expect(btn.getAttribute('aria-describedby')).toBe(help.id)
    expect(input.value).toBe('draft')
    expect(window.__test.groups[0].fields[0].opts.value).toBe('home')
    expect(window.__test.dirty).toBe(true)
    expect(window.getPending()).toEqual({ 'wifi.ssid': 'draft' })
  })

  it('updates button state from a full settings push without touching field values', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }],
        scan: ['button', 'Scan', { help: 'Old help' }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    input.value = 'draft'
    window.__test.dirty = true
    var btn = document.getElementById('action-wifi.scan')

    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }],
        scan: ['button', 'Rescan', { enabled: false, help: 'Wait', variant: 'secondary' }]
      }
    }, true)

    expect(document.getElementById('action-wifi.scan')).toBe(btn)
    expect(btn.textContent).toBe('Rescan')
    expect(btn.disabled).toBe(true)
    expect(btn.classList.contains('secondary')).toBe(true)
    expect(document.getElementById('action-wifi.scan-helper').textContent).toBe('Wait')
    expect(input.value).toBe('draft')
    expect(window.__test.groups[0].fields[0].opts.value).toBe('home')
    expect(window.__test.dirty).toBe(true)
  })

  it('invokes an enabled button once and refuses disabled and pending repeats', async () => {
    settings({
      actions: {
        label: 'Actions',
        on: ['button', 'On', {}],
        off: ['button', 'Off', { enabled: false }]
      }
    })
    var calls = []
    var finish
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return new Promise(function (resolve) { finish = resolve })
    }
    var on = document.getElementById('action-actions.on')
    var off = document.getElementById('action-actions.off')

    on.click()
    expect(calls.length).toBe(1)
    expect(calls[0].url).toBe('/api/button')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(calls[0].init.body)).toEqual({ group: 'actions', key: 'on' })

    on.click()
    expect(calls.length).toBe(1)
    off.click()
    expect(calls.length).toBe(1)

    finish({ ok: true })
    await Promise.resolve()
    await Promise.resolve()
    expect(window.__test.buttonPending).toEqual({})
  })

  it('queues a button while values are unsettled and flushes when asked', async () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }],
        scan: ['button', 'Scan', {}]
      }
    })
    var calls = []
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return Promise.resolve({ ok: true })
    }
    window.__test.inFlight = { 'wifi.ssid': true }

    document.getElementById('action-wifi.scan').click()
    expect(calls.length).toBe(0)
    expect(window.__test.buttonQueue.length).toBe(1)

    window.__test.inFlight = {}
    window.__test.flushButtonQueue()
    expect(calls.length).toBe(1)
    expect(JSON.parse(calls[0].init.body)).toEqual({ group: 'wifi', key: 'scan' })
    await Promise.resolve()
    await Promise.resolve()
    expect(window.__test.buttonPending).toEqual({})
  })

  it('keeps a queued button waiting while flushQueued resends an edited field', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'old' }],
        scan: ['button', 'Scan', {}]
      }
    })
    window.connectWS()
    window.__test.wsReady()
    var sent = []
    window.__test.onWSSend = function (d) { sent.push(JSON.parse(d)) }
    var calls = []
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return Promise.resolve({ ok: true })
    }
    var input = document.querySelector('[name="wifi.ssid"]')

    input.value = 'new'
    window.onUserInput('wifi.ssid', 'new')
    expect(window.__test.inFlight['wifi.ssid']).toBe(true)

    document.getElementById('action-wifi.scan').click()
    expect(calls.length).toBe(0)
    expect(window.__test.buttonQueue.length).toBe(1)

    input.value = 'newer'
    window.__test.receiveWSMessage({ data: JSON.stringify({
      type: 'ack', i: 1, d: { 'wifi.ssid': 'new' }
    })})
    expect(calls.length).toBe(0)
    expect(window.__test.inFlight['wifi.ssid']).toBe(true)
    expect(window.__test.buttonQueue.length).toBe(1)
    var applies = sent.filter(function (m) { return m.action === 'apply' })
    expect(applies.length).toBe(2)
    expect(applies[1].data.wifi.ssid[2].value).toBe('newer')

    window.__test.receiveWSMessage({ data: JSON.stringify({
      type: 'ack', i: 2, d: { 'wifi.ssid': 'newer' }
    })})
    expect(calls.length).toBe(1)
    expect(JSON.parse(calls[0].init.body)).toEqual({ group: 'wifi', key: 'scan' })
  })

  it('clears queued and pending button state on disconnect', () => {
    settings({
      actions: {
        label: 'Actions',
        a: ['button', 'A', {}],
        b: ['button', 'B', {}]
      }
    })
    window.fetch = function () { return new Promise(function () {}) }
    window.__test.inFlight = { 'actions.a': true }
    document.getElementById('action-actions.b').click()
    expect(window.__test.buttonQueue.length).toBe(1)
    window.__test.inFlight = {}
    document.getElementById('action-actions.a').click()
    expect(Object.keys(window.__test.buttonPending).length).toBe(1)

    window.__test.rebooting = true
    window.onWSClose()
    expect(window.__test.buttonQueue).toEqual([])
    expect(window.__test.buttonPending).toEqual({})
  })

  it('processes button patches while the form is busy', () => {
    settings({
      actions: {
        label: 'Actions',
        run: ['button', 'Run', {}]
      }
    })
    document.getElementById('config-form').setAttribute('aria-busy', 'true')

    buttonPatch('actions', 'run', ['button', 'Running', { enabled: false }])

    var btn = document.getElementById('action-actions.run')
    expect(btn.textContent).toBe('Running')
    expect(btn.disabled).toBe(true)
  })
})
