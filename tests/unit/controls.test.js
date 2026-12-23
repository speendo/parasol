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

function optionsPatch(group, key, options) {
  window.__test.receiveWSMessage({ data: JSON.stringify({
    type: 'options', group: group, key: key, options: options
  })})
}

function status(data) {
  window.__test.receiveWSMessage({ data: JSON.stringify({
    type: 'status', data: data
  })})
}

function optionValues(select) {
  return Array.prototype.map.call(select.options, function (o) { return o.value })
}

function radioValues(name) {
  var inputs = document.querySelectorAll('input[type="radio"][name="' + name + '"]')
  return Array.prototype.map.call(inputs, function (r) { return r.value })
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

  it('drains all queued buttons once values settle', async () => {
    settings({
      actions: {
        label: 'Actions',
        a: ['button', 'A', {}],
        b: ['button', 'B', {}]
      }
    })
    var calls = []
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return Promise.resolve({ ok: true })
    }
    window.__test.inFlight = { 'actions.a': true }

    document.getElementById('action-actions.a').click()
    document.getElementById('action-actions.b').click()
    expect(calls.length).toBe(0)
    expect(window.__test.buttonQueue.length).toBe(2)

    window.__test.inFlight = {}
    window.__test.flushButtonQueue()

    expect(calls.length).toBe(2)
    expect(JSON.parse(calls[0].init.body)).toEqual({ group: 'actions', key: 'a' })
    expect(JSON.parse(calls[1].init.body)).toEqual({ group: 'actions', key: 'b' })
    expect(window.__test.buttonQueue).toEqual([])
    await Promise.resolve()
    await Promise.resolve()
    expect(window.__test.buttonPending).toEqual({})
  })

  it('skips a queued button disabled before settle and drains later buttons', async () => {
    settings({
      actions: {
        label: 'Actions',
        run: ['button', 'Run', {}],
        next: ['button', 'Next', {}]
      }
    })
    var calls = []
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return Promise.resolve({ ok: true })
    }
    window.__test.inFlight = { 'actions.a': true }

    document.getElementById('action-actions.run').click()
    document.getElementById('action-actions.next').click()
    buttonPatch('actions', 'run', ['button', 'Run', { enabled: false }])

    window.__test.inFlight = {}
    window.__test.flushButtonQueue()

    expect(calls.length).toBe(1)
    expect(JSON.parse(calls[0].init.body)).toEqual({ group: 'actions', key: 'next' })
    expect(window.__test.buttonQueue).toEqual([])
    await Promise.resolve()
    await Promise.resolve()
    expect(window.__test.buttonPending).toEqual({})
  })

  it('does not invoke a queued button again when clicked after values settle', async () => {
    settings({
      actions: {
        label: 'Actions',
        run: ['button', 'Run', {}]
      }
    })
    var calls = []
    window.fetch = function (url, init) {
      calls.push({ url: url, init: init })
      return Promise.resolve({ ok: true })
    }
    window.__test.inFlight = { 'actions.a': true }
    var run = document.getElementById('action-actions.run')

    run.click()
    expect(window.__test.buttonQueue.length).toBe(1)

    window.__test.inFlight = {}
    run.click()
    expect(calls.length).toBe(0)
    expect(window.__test.buttonQueue.length).toBe(1)

    window.__test.flushButtonQueue()
    expect(calls.length).toBe(1)
    expect(window.__test.buttonQueue).toEqual([])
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

  it('keeps the selected value when select options are reordered', async () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'ap'
        }]
      }
    })
    window.connectWS()
    window.__test.wsReady()
    var sent = []
    window.__test.onWSSend = function (d) { sent.push(JSON.parse(d)) }
    var fetchCount = 0
    window.fetch = function () { fetchCount++; return Promise.resolve({ ok: true }) }
    var sel = document.querySelector('[name="wifi.mode"]')
    expect(sel.value).toBe('ap')

    optionsPatch('wifi', 'mode', [['ap', 'Access Point'], ['station', 'Station']])
    await Promise.resolve()

    expect(sel.value).toBe('ap')
    expect(optionValues(sel)).toEqual(['ap', 'station'])
    expect(sel.options[0].textContent).toBe('Access Point')
    expect(sel.options[1].textContent).toBe('Station')
    expect(window.__test.groups[0].fields[0].opts.value).toBe('ap')
    expect(window.__test.dirty).toBe(false)
    expect(window.getPending()).toEqual({})
    expect(sent.length).toBe(0)
    expect(fetchCount).toBe(0)
  })

  it('preserves an empty select selection when options arrive later', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', { options: [] }]
      }
    })
    var sel = document.querySelector('[name="wifi.mode"]')
    expect(sel.selectedIndex).toBe(-1)
    var before = window.serialize()

    optionsPatch('wifi', 'mode', [['station', 'Station'], ['ap', 'AP']])

    expect(optionValues(sel)).toEqual(['station', 'ap'])
    expect(sel.selectedIndex).toBe(-1)
    expect(window.serialize()).toEqual(before)
    expect(window.getPending()).toEqual({})
  })

  it('retains a removed selected option as the current select value', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'ap'
        }]
      }
    })
    var sel = document.querySelector('[name="wifi.mode"]')

    optionsPatch('wifi', 'mode', [['station', 'Station']])

    expect(optionValues(sel)).toEqual(['ap', 'station'])
    expect(sel.value).toBe('ap')
    expect(sel.options[0].textContent).toBe('AP')
    expect(sel.options[0].selected).toBe(true)
    expect(sel.options[1].selected).toBe(false)
    expect(window.serialize()['wifi.mode']).toBe('ap')
    expect(window.__test.groups[0].fields[0].opts.value).toBe('ap')
    expect(window.getPending()).toEqual({})
    expect(window.__test.dirty).toBe(false)
  })

  it('preserves a radio value and unsaved draft values across option patches', () => {
    settings({
      gpio: {
        label: 'GPIO',
        pull: ['radio', 'Pull', {
          options: [['none', 'None'], ['up', 'Up'], ['down', 'Down']],
          value: 'up'
        }]
      },
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'station'
        }]
      }
    })
    var sel = document.querySelector('[name="wifi.mode"]')
    sel.value = 'ap'
    window.__test.dirty = true

    optionsPatch('wifi', 'mode', [['station', 'Station']])
    optionsPatch('gpio', 'pull', [['down', 'Down'], ['none', 'None']])

    expect(sel.value).toBe('ap')
    expect(optionValues(sel)).toEqual(['ap', 'station'])
    expect(window.serialize()['wifi.mode']).toBe('ap')
    expect(window.getPending()).toEqual({ 'wifi.mode': 'ap' })
    expect(window.__test.dirty).toBe(true)
    expect(window.__test.groups[1].fields[0].opts.value).toBe('station')

    var checked = document.querySelector('[name="gpio.pull"]:checked')
    expect(checked).toBeTruthy()
    expect(checked.value).toBe('up')
    expect(radioValues('gpio.pull')).toEqual(['up', 'down', 'none'])
    expect(window.serialize()['gpio.pull']).toBe('up')
    expect(window.getPending()).toEqual({ 'wifi.mode': 'ap' })
    expect(window.__test.dirty).toBe(true)
    expect(window.__test.groups[0].fields[0].opts.value).toBe('up')
  })

  it('binds click listeners on rebuilt radio inputs', () => {
    settings({
      gpio: {
        label: 'GPIO',
        pull: ['radio', 'Pull', {
          options: [['none', 'None'], ['up', 'Up']],
          value: 'none',
          help: 'Choose one'
        }]
      }
    })
    window.connectWS()
    window.__test.wsReady()
    var sent = []
    window.__test.onWSSend = function (d) { sent.push(JSON.parse(d)) }

    optionsPatch('gpio', 'pull', [['down', 'Down'], ['up', 'Up'], ['none', 'None']])
    var down = document.querySelector('[name="gpio.pull"][value="down"]')
    down.checked = true
    down.dispatchEvent(new Event('click', { bubbles: true }))

    expect(sent.length).toBe(1)
    expect(sent[0].action).toBe('apply')
    expect(sent[0].data.gpio.pull[2].value).toBe('down')
    expect(document.querySelector('[name="gpio.pull"]').closest('fieldset').querySelector('legend').textContent).toBe('Pull')
    expect(document.querySelector('[name="gpio.pull"]').closest('div').querySelector('small').textContent).toBe('Choose one')
  })

  it('updates status select and radio choices independently from settings sharing an id', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'station'
        }]
      }
    })
    status({
      wifi: {
        label: 'WiFi Status',
        statusMode: ['select', 'Status Mode', {
          options: [['idle', 'Idle'], ['busy', 'Busy']],
          value: 'busy'
        }],
        statusBand: ['radio', 'Status Band', {
          options: [['a', 'A'], ['b', 'B']],
          value: 'b'
        }]
      }
    })
    var settingsSel = document.querySelector('[name="wifi.mode"]')
    var statusSel = document.querySelector('[name="st-wifi.statusMode"]')
    expect(statusSel.disabled).toBe(true)

    optionsPatch('wifi', 'statusMode', [['idle', 'Idle'], ['busy', 'Busy Now']])
    optionsPatch('wifi', 'statusBand', [['b', 'B'], ['a', 'A']])
    optionsPatch('wifi', 'mode', [['ap', 'AP'], ['station', 'Station']])

    expect(statusSel.value).toBe('busy')
    expect(statusSel.disabled).toBe(true)
    expect(Array.prototype.map.call(statusSel.options, function (o) { return o.textContent }))
      .toEqual(['Idle', 'Busy Now'])
    expect(window.__test.statusGroups[0].fields[0].opts.value).toBe('busy')
    expect(window.__test.statusGroups[0].fields[0].opts.options[1][1]).toBe('Busy Now')

    var statusRadios = document.querySelectorAll('input[name="st-wifi.statusBand"]')
    expect(statusRadios.length).toBe(2)
    expect(radioValues('st-wifi.statusBand')).toEqual(['b', 'a'])
    expect(document.querySelector('[name="st-wifi.statusBand"]:checked').value).toBe('b')
    for (var i = 0; i < statusRadios.length; i++) {
      expect(statusRadios[i].disabled).toBe(true)
    }
    expect(window.__test.statusGroups[0].fields[1].opts.value).toBe('b')

    expect(settingsSel.value).toBe('station')
    expect(optionValues(settingsSel)).toEqual(['ap', 'station'])
    expect(window.__test.groups[0].fields[0].opts.value).toBe('station')
    expect(window.serialize()['st-wifi.statusMode']).toBeUndefined()
  })

  it('retains out-of-list values on initial settings and status payloads', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'legacy'
        }],
        pull: ['radio', 'Pull', {
          options: [['up', 'Up'], ['down', 'Down']],
          value: 'legacy'
        }]
      }
    })
    status({
      network: {
        label: 'Network',
        state: ['select', 'State', {
          options: [['ok', 'OK']],
          value: 'unknown'
        }],
        link: ['radio', 'Link', {
          options: [['up', 'Up']],
          value: 'down'
        }]
      }
    })

    var sel = document.querySelector('[name="wifi.mode"]')
    var pull = document.querySelector('[name="wifi.pull"]:checked')
    expect(sel.value).toBe('legacy')
    expect(optionValues(sel)).toEqual(['legacy', 'station', 'ap'])
    expect(pull.value).toBe('legacy')
    expect(radioValues('wifi.pull')).toEqual(['legacy', 'up', 'down'])
    expect(window.serialize()['wifi.mode']).toBe('legacy')
    expect(window.serialize()['wifi.pull']).toBe('legacy')

    var statusSel = document.querySelector('[name="st-network.state"]')
    var statusLink = document.querySelector('[name="st-network.link"]:checked')
    expect(statusSel.value).toBe('unknown')
    expect(statusSel.disabled).toBe(true)
    expect(optionValues(statusSel)).toEqual(['unknown', 'ok'])
    expect(statusLink.value).toBe('down')
    expect(statusLink.disabled).toBe(true)
    expect(radioValues('st-network.link')).toEqual(['down', 'up'])
  })

  it('syncs snapshot options while retaining out-of-list values and dropping stale options', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['a', 'A'], ['b', 'B']],
          value: 'legacy'
        }],
        pull: ['radio', 'Pull', {
          options: [['x', 'X'], ['y', 'Y']],
          value: 'legacy'
        }]
      }
    })
    status({
      network: {
        label: 'Network',
        state: ['select', 'State', {
          options: [['a', 'A'], ['b', 'B']],
          value: 'legacy'
        }],
        link: ['radio', 'Link', {
          options: [['x', 'X'], ['y', 'Y']],
          value: 'legacy'
        }]
      }
    })

    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['b', 'B'], ['c', 'C']],
          value: 'legacy'
        }],
        pull: ['radio', 'Pull', {
          options: [['y', 'Y'], ['z', 'Z']],
          value: 'legacy'
        }]
      }
    })
    status({
      network: {
        label: 'Network',
        state: ['select', 'State', {
          options: [['b', 'B'], ['c', 'C']],
          value: 'legacy'
        }],
        link: ['radio', 'Link', {
          options: [['y', 'Y'], ['z', 'Z']],
          value: 'legacy'
        }]
      }
    })

    var sel = document.querySelector('[name="wifi.mode"]')
    expect(sel.value).toBe('legacy')
    expect(optionValues(sel)).toEqual(['legacy', 'b', 'c'])
    expect(radioValues('wifi.pull')).toEqual(['legacy', 'y', 'z'])
    expect(document.querySelector('[name="wifi.pull"]:checked').value).toBe('legacy')
    expect(window.__test.groups[0].fields[0].opts.value).toBe('legacy')
    expect(window.__test.groups[0].fields[1].opts.value).toBe('legacy')

    var statusSel = document.querySelector('[name="st-network.state"]')
    expect(statusSel.value).toBe('legacy')
    expect(optionValues(statusSel)).toEqual(['legacy', 'b', 'c'])
    expect(radioValues('st-network.link')).toEqual(['legacy', 'y', 'z'])
    expect(document.querySelector('[name="st-network.link"]:checked').value).toBe('legacy')
  })

  it('clears choices when a full snapshot omits options after reconnect', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'ap'
        }],
        pull: ['radio', 'Pull', {
          options: [['up', 'Up'], ['down', 'Down']],
          value: 'down'
        }]
      }
    })
    status({
      network: {
        label: 'Network',
        state: ['select', 'State', {
          options: [['ok', 'OK'], ['bad', 'Bad']],
          value: 'legacy'
        }],
        link: ['radio', 'Link', {
          options: [['up', 'Up'], ['down', 'Down']],
          value: 'down'
        }]
      }
    })
    window.onWSClose()

    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', { value: 'ap' }],
        pull: ['radio', 'Pull', { value: 'down' }]
      }
    })
    status({
      network: {
        label: 'Network',
        state: ['select', 'State', { value: 'legacy' }],
        link: ['radio', 'Link', { value: 'down' }]
      }
    })

    var sel = document.querySelector('[name="wifi.mode"]')
    expect(optionValues(sel)).toEqual(['ap'])
    expect(sel.value).toBe('ap')
    expect(window.__test.groups[0].fields[0].opts.options).toEqual([])
    expect(radioValues('wifi.pull')).toEqual(['down'])
    expect(document.querySelector('[name="wifi.pull"]:checked').value).toBe('down')
    expect(window.__test.groups[0].fields[1].opts.options).toEqual([])

    var statusSel = document.querySelector('[name="st-network.state"]')
    expect(optionValues(statusSel)).toEqual(['legacy'])
    expect(statusSel.value).toBe('legacy')
    expect(statusSel.disabled).toBe(true)
    expect(window.__test.statusGroups[0].fields[0].opts.options).toEqual([])
    expect(radioValues('st-network.link')).toEqual(['down'])
    expect(document.querySelector('[name="st-network.link"]:checked').value).toBe('down')
    expect(document.querySelector('[name="st-network.link"]:checked').disabled).toBe(true)
    expect(window.__test.statusGroups[0].fields[1].opts.options).toEqual([])
  })

  it('handles options patches while an apply is in flight or the form is busy', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'ap'
        }]
      }
    })
    var sel = document.querySelector('[name="wifi.mode"]')
    window.__test.inFlight = { 'wifi.mode': true }
    var opts = window.__test.groups[0].fields[0].opts

    optionsPatch('wifi', 'mode', [['ap', 'AP'], ['station', 'Station'], ['mesh', 'Mesh']])
    expect(optionValues(sel)).toEqual(['ap', 'station', 'mesh'])
    expect(sel.value).toBe('ap')
    expect(window.__test.inFlight['wifi.mode']).toBe(true)
    expect(opts.value).toBe('ap')

    window.__test.inFlight = {}
    document.getElementById('config-form').setAttribute('aria-busy', 'true')
    optionsPatch('wifi', 'mode', [['station', 'Station'], ['ap', 'AP']])
    expect(optionValues(sel)).toEqual(['station', 'ap'])
    expect(sel.value).toBe('ap')
    expect(opts.value).toBe('ap')
  })

  it('ignores invalid options patches and unknown fields', () => {
    settings({
      wifi: {
        label: 'WiFi',
        mode: ['select', 'Mode', {
          options: [['station', 'Station'], ['ap', 'AP']],
          value: 'ap'
        }]
      }
    })
    var opts = window.__test.groups[0].fields[0].opts

    optionsPatch('wifi', 'mode', 'not-an-array')
    optionsPatch('wifi', 'mode', [['station']])
    optionsPatch('wifi', 'missing', [['x', 'X']])

    expect(opts.options).toEqual([['station', 'Station'], ['ap', 'AP']])
    expect(optionValues(document.querySelector('[name="wifi.mode"]'))).toEqual(['station', 'ap'])
    expect(document.querySelector('[name="wifi.mode"]').value).toBe('ap')
  })

  it('renders text options as an accessible listbox without changing the value', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network'], ['cafe', 'Cafe Guest']]
        }]
      }
    })

    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')
    expect(list).toBeTruthy()
    expect(list.tagName).toBe('DIV')
    expect(list.getAttribute('role')).toBe('listbox')
    expect(list.hidden).toBe(true)
    expect(input.getAttribute('role')).toBe('combobox')
    expect(input.getAttribute('aria-autocomplete')).toBe('list')
    expect(input.getAttribute('aria-controls')).toBe('wifi.ssid-suggestions')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.hasAttribute('list')).toBe(false)
    expect(input.value).toBe('home')
    var rows = list.querySelectorAll('[role="option"]')
    expect(rows.length).toBe(2)
    expect(rows[0].textContent).toBe('Home Network')
    expect(rows[1].textContent).toBe('Cafe Guest')
  })

  it('filters suggestions on focus and input and restores all on empty input', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: '',
          options: [
            ['home', 'Home Network'],
            ['cafe', 'Cafe Guest'],
            ['bakery', 'Bakery'],
          ]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')

    input.focus()
    expect(list.hidden).toBe(false)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(list.querySelectorAll('[role="option"]').length).toBe(3)

    input.value = 'cafe'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    var rows = list.querySelectorAll('[role="option"]')
    expect(rows.length).toBe(1)
    expect(rows[0].textContent).toBe('Cafe Guest')
    expect(list.hidden).toBe(false)

    input.value = 'network'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    rows = list.querySelectorAll('[role="option"]')
    expect(rows.length).toBe(1)
    expect(rows[0].textContent).toBe('Home Network')

    input.value = 'does-not-exist'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(list.hidden).toBe(true)
    expect(input.getAttribute('aria-expanded')).toBe('false')

    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(list.querySelectorAll('[role="option"]').length).toBe(3)
    expect(list.hidden).toBe(false)

    input.blur()
    expect(list.hidden).toBe(true)
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })

  it('renders untrusted option values and labels as text without HTML injection', () => {
    var evil = '<img src=x onerror=window.__xss=1>'
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: '',
          options: [
            ['<b>bad</b>', evil],
            ['plain', 'Plain'],
          ]
        }]
      }
    })
    var list = document.getElementById('wifi.ssid-suggestions')
    var rows = list.querySelectorAll('[role="option"]')
    expect(rows[0].textContent).toBe(evil)
    expect(rows[0].querySelector('*')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    expect(rows[1].textContent).toBe('Plain')
    expect(window.__xss).toBeUndefined()
  })

  it('selects a suggestion by pointer/click without applying or marking dirty', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: '',
          options: [['home', 'Home Network'], ['cafe', 'Cafe Guest']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')
    input.focus()
    var row = list.querySelector('[role="option"]')
    var inputs = 0
    var changes = 0
    input.addEventListener('input', function () { inputs++ })
    input.addEventListener('change', function () { changes++ })
    var down = new Event('pointerdown', { bubbles: true, cancelable: true })
    down.pointerType = 'mouse'
    row.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(input.value).toBe('')
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(input.value).toBe('home')
    expect(inputs).toBe(1)
    expect(changes).toBe(0)
    expect(list.hidden).toBe(true)
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(input)
    expect(window.__test.dirty).toBe(false)
    expect(window.getPending()).toEqual({ 'wifi.ssid': 'home' })
  })

  it('does not block touch scrolling on suggestion rows', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: '',
          options: [['a', 'Alpha'], ['b', 'Beta']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')
    input.focus()
    var row = list.querySelector('[role="option"]')
    var down = new Event('pointerdown', { bubbles: true, cancelable: true })
    down.pointerType = 'touch'
    row.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    expect(input.value).toBe('')
    expect(list.hidden).toBe(false)
  })

  it('supports keyboard navigation, selection, escape, and tab close', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: '',
          options: [['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gamma']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')
    function key(name) {
      var ev = new KeyboardEvent('keydown', {
        key: name, bubbles: true, cancelable: true
      })
      input.dispatchEvent(ev)
      return ev
    }
    input.focus()
    key('ArrowUp')
    expect(list.hidden).toBe(false)
    var rows = list.querySelectorAll('[role="option"]')
    expect(rows[2].getAttribute('aria-selected')).toBe('true')
    expect(input.getAttribute('aria-activedescendant')).toBe(rows[2].id)
    key('ArrowDown')
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
    key('ArrowDown')
    expect(rows[1].getAttribute('aria-selected')).toBe('true')
    key('ArrowUp')
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
    key('Enter')
    expect(input.value).toBe('a')
    expect(list.hidden).toBe(true)

    input.dispatchEvent(new Event('input', { bubbles: true }))
    key('ArrowDown')
    key('Escape')
    expect(list.hidden).toBe(true)

    input.dispatchEvent(new Event('input', { bubbles: true }))
    key('ArrowDown')
    key('Tab')
    expect(list.hidden).toBe(true)
  })

  it('replaces listbox options in place and preserves typed text and draft state', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network'], ['cafe', 'Cafe Guest']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    var list = document.getElementById('wifi.ssid-suggestions')
    var firstRow = list.querySelector('[role="option"]')
    input.value = 'e'
    window.__test.dirty = true
    var events = 0
    input.addEventListener('input', function () { events++ })
    input.addEventListener('change', function () { events++ })

    optionsPatch('wifi', 'ssid', [['new', 'New Network'], ['cafe', 'Cafe']])
    expect(document.getElementById('wifi.ssid-suggestions')).toBe(list)
    var rows = list.querySelectorAll('[role="option"]')
    expect(rows.length).toBe(2)
    expect(rows[0].textContent).toBe('New Network')
    expect(rows[1].textContent).toBe('Cafe')
    expect(rows[0]).not.toBe(firstRow)

    var secondRow = rows[0]
    optionsPatch('wifi', 'ssid', [['new', 'New Network'], ['cafe', 'Cafe']])
    expect(document.getElementById('wifi.ssid-suggestions')).toBe(list)
    expect(list.querySelector('[role="option"]')).not.toBe(secondRow)
    expect(input.value).toBe('e')
    expect(window.__test.dirty).toBe(true)
    expect(window.getPending()).toEqual({ 'wifi.ssid': 'e' })
    expect(window.__test.groups[0].fields[0].opts.value).toBe('home')
    expect(events).toBe(0)
  })

  it('removes listbox when options are cleared and recreates it later', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    input.value = 'a'
    window.__test.dirty = true

    optionsPatch('wifi', 'ssid', [])
    expect(input.hasAttribute('role')).toBe(false)
    expect(input.hasAttribute('aria-controls')).toBe(false)
    expect(input.hasAttribute('aria-expanded')).toBe(false)
    expect(document.getElementById('wifi.ssid-suggestions')).toBeNull()
    expect(input.value).toBe('a')
    expect(window.__test.dirty).toBe(true)

    optionsPatch('wifi', 'ssid', [['again', 'Again']])
    var list = document.getElementById('wifi.ssid-suggestions')
    expect(list).toBeTruthy()
    expect(list.getAttribute('role')).toBe('listbox')
    expect(input.getAttribute('role')).toBe('combobox')
    expect(list.querySelectorAll('[role="option"]').length).toBe(1)
    expect(list.querySelector('[role="option"]').textContent).toBe('Again')
    expect(input.value).toBe('a')
    expect(window.__test.dirty).toBe(true)
    expect(window.getPending()).toEqual({ 'wifi.ssid': 'a' })
  })

  it('does not set dirty when updating text suggestions from false', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network']]
        }]
      }
    })
    window.__test.dirty = false
    optionsPatch('wifi', 'ssid', [['other', 'Other']])
    expect(window.__test.dirty).toBe(false)
    expect(window.getPending()).toEqual({})
  })

  it('keeps a developer-supplied list attribute when suggestions are absent', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home', attrs: { list: 'custom-list' } }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    expect(input.getAttribute('list')).toBe('custom-list')
    expect(document.getElementById('wifi.ssid-suggestions')).toBeNull()
  })

  it('resets wsRetries when control patches arrive', () => {
    window.__test.wsRetries = 3
    optionsPatch('wifi', 'ssid', [])
    expect(window.__test.wsRetries).toBe(0)
  })

  it('updates and clears text suggestions from full snapshots', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network']]
        }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    input.value = 'o'
    window.__test.dirty = true

    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['other', 'Other']]
        }]
      }
    }, true)
    var list = document.getElementById('wifi.ssid-suggestions')
    expect(list.querySelectorAll('[role="option"]').length).toBe(1)
    expect(list.querySelector('[role="option"]').textContent).toBe('Other')
    expect(input.value).toBe('o')
    expect(window.__test.dirty).toBe(true)

    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }]
      }
    }, true)
    expect(input.hasAttribute('role')).toBe(false)
    expect(document.getElementById('wifi.ssid-suggestions')).toBeNull()
    expect(input.value).toBe('o')
  })

  it('ignores malformed initial text options', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home', options: [null] }]
      }
    })
    var input = document.querySelector('[name="wifi.ssid"]')
    expect(input.hasAttribute('role')).toBe(false)
    expect(document.getElementById('wifi.ssid-suggestions')).toBeNull()
  })

  it('does not add suggestion lists to plain text fields', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', { value: 'home' }],
        note: ['text', 'Note', { value: 'hello', options: [] }]
      }
    })

    expect(document.querySelector('[name="wifi.ssid"]').hasAttribute('role')).toBe(false)
    expect(document.querySelector('[name="wifi.note"]').hasAttribute('role')).toBe(false)
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('binds settings groups whose id starts with st-', () => {
    settings({
      'st-device': {
        label: 'Station',
        name: ['text', 'Name', { value: 'old' }]
      }
    })
    window.connectWS()
    window.__test.wsReady()
    var sent = []
    window.__test.onWSSend = function (d) { sent.push(JSON.parse(d)) }
    var input = document.querySelector('[name="st-device.name"]')

    input.value = 'new'
    input.dispatchEvent(new Event('blur', { bubbles: true }))

    expect(sent.length).toBe(1)
    expect(sent[0].action).toBe('apply')
    expect(sent[0].data['st-device'].name[2].value).toBe('new')
  })

  it('does not create editable suggestions for status text fields', () => {
    settings({
      wifi: {
        label: 'WiFi',
        ssid: ['text', 'SSID', {
          value: 'home',
          options: [['home', 'Home Network']]
        }]
      }
    })
    status({
      wifi: {
        label: 'WiFi Status',
        current: ['text', 'Current SSID', {
          value: 'home',
          options: [['home', 'Home Network'], ['cafe', 'Cafe']]
        }]
      }
    })
    var statusInput = document.querySelector('[name="st-wifi.current"]')
    expect(statusInput).toBeTruthy()
    expect(statusInput.hasAttribute('role')).toBe(false)
    expect(document.getElementById('st-wifi.current-suggestions')).toBeNull()
    expect(document.getElementById('wifi.ssid-suggestions')).toBeTruthy()

    optionsPatch('wifi', 'current', [['other', 'Other']])
    expect(statusInput.hasAttribute('role')).toBe(false)
    expect(document.getElementById('st-wifi.current-suggestions')).toBeNull()
  })
})
