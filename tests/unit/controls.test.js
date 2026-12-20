import { describe, it, expect, beforeEach } from 'vitest'

function settings(data) {
  window.__test.receiveWSMessage({ data: JSON.stringify({
    type: 'settings', _meta: { dirty: false }, data: data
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
    document.getElementById('config-form').innerHTML = ''
    document.getElementById('nav-list').innerHTML = ''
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
})
