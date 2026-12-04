import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const base = {
  version: 2, hidden: ['beta'], collapsed: ['group'],
  groups: [{ id: 'group', name: 'Group' }],
  sections: ['group', '__ungrouped__'], placement: { alpha: 'group' }, order: ['alpha', 'beta'],
}

class Element {
  constructor(tag, attrs = {}, children = []) {
    this.tagName = tag.toUpperCase()
    this.attrs = new Map(Object.entries(attrs))
    this.children = children
    for (const child of children) child.parent = this
    this.dataset = {}
    this.width = 240
    this.isConnected = true
  }
  querySelector(selector) {
    if (selector === ':scope > button[aria-label]') return this.children.find((child) => child.tagName === 'BUTTON' && child.hasAttribute('aria-label')) ?? null
    if (selector === '[data-sm-folder-id]') {
      return this.children.find((child) => child.hasAttribute('data-sm-folder-id'))
        ?? this.children.map((child) => child.querySelector(selector)).find(Boolean) ?? null
    }
    if (selector === 'nav') return this.children.find((child) => child.tagName === 'NAV') ?? null
    return null
  }
  getBoundingClientRect() { return { width: this.width } }
  getAttribute(name) { return this.attrs.get(name) ?? null }
  hasAttribute(name) { return this.attrs.has(name) }
  setAttribute(name, value) { this.attrs.set(name, value) }
  removeAttribute(name) { this.attrs.delete(name) }
  appendChild(child) { this.children.push(child); child.parent = this }
  remove() { this.parent.children = this.parent.children.filter((child) => child !== this) }
  contains(child) { return child === this || this.children.some((entry) => entry.contains(child)) }
  closest(selector) {
    const attr = selector.slice(1, -1)
    return this.hasAttribute(attr) ? this : this.parent?.closest(selector) ?? null
  }
}

const button = (label, attrs, children) => new Element('button', { 'aria-label': label, ...attrs }, children)
const more = () => button('More', { 'aria-haspopup': 'menu', 'aria-expanded': 'true' })
const folder = () => button('Group', {}, [new Element('span', { 'data-sm-folder-id': 'group' })])

function fixture({ config = structuredClone(base), fetch: fakeFetch } = {}) {
  const slots = new Map()
  const listeners = new Map()
  const disposers = []
  const keys = new Map()
  const frames = new Map()
  const timers = new Map()
  let handle = 0
  let nav = new Element('nav', {}, [button('Plugins'), folder(), more()])
  const resizeObservers = new Set()
  const mutationObservers = new Set()
  const pins = new Map()
  const writes = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useReducer: () => [0, () => {}],
    useEffect() {},
    Fragment: Symbol('Fragment'),
  }
  const ctx = {
    slots: {
      entriesOfSlot: (slot) => slots.get(slot) ?? [],
      register(options, component) {
        const entry = { options, component }
        const slot = options.name
        slots.set(slot, [...(slots.get(slot) ?? []), entry])
        emit(slot)
        entry.dispose = () => {
          slots.set(slot, slots.get(slot).filter((item) => item !== entry))
          emit(slot)
        }
        return entry.dispose
      },
      inject(_, register) { return register() },
      subscribe(slot, fn) {
        const set = listeners.get(slot) ?? new Set()
        set.add(fn)
        listeners.set(slot, set)
        return () => set.delete(fn)
      },
    },
    effect(setup) { disposers.push(setup()) },
  }
  function emit(slot) { for (const fn of listeners.get(slot) ?? []) fn() }
  function registerPanel(id, label, order) { return ctx.slots.register({ name: 'sidebar.panellist', id, label, order }) }
  let offSidebar
  let pinFromShell
  function mountSidebar(nextPins) {
    offSidebar?.()
    const listeners = new Set()
    const setPinned = (id, pinned) => {
      if ((nextPins.get(id) ?? true) === pinned && nextPins.has(id)) return
      nextPins.set(id, pinned)
      for (const fn of listeners) fn()
    }
    pinFromShell = setPinned
    offSidebar = ctx.slots.register({ name: 'sidebar', inject: () => ({ setPinned, hooks: {
      entryPins: {
        getSnapshot: () => [...nextPins].filter(([, visible]) => !visible).map(([id]) => id),
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      },
    } }) })
  }
  mountSidebar(pins)
  registerPanel('plugins', 'Plugins', 0)
  registerPanel('alpha', 'Alpha', 10)
  registerPanel('beta', 'Beta', 20)
  let plugin
  const doc = {
    head: new Element('head'), body: new Element('body'),
    baseURI: 'http://localhost/', documentElement: { lang: 'en' },
    querySelector: () => null, querySelectorAll: () => [nav], createElement: (tag) => new Element(tag),
    addEventListener: (key, fn) => keys.set(key, fn),
    removeEventListener: (key, fn) => { if (keys.get(key) === fn) keys.delete(key) },
  }
  const response = (json) => ({ ok: true, json: async () => json })
  const fetch = fakeFetch ?? (async (_, options) => {
    if (options?.method !== 'PUT') return response(config)
    const next = JSON.parse(options.body)
    writes.push(next)
    return response(next)
  })
  class Observer {
    constructor(callback, list) { this.callback = callback; this.list = list; list.add(this) }
    observe(target) { this.target = target }
    disconnect() { this.target = null; this.list.delete(this) }
  }
  vm.runInNewContext(source, {
    window: { confirm: () => true, __ModuleLoader__: { load(module) { plugin = module.factory((id) => id === 'react' ? react : id === 'react-dom' ? { createPortal: (node) => node } : {}) } } },
    Element, document: doc, URL, fetch, console,
    requestAnimationFrame(fn) { frames.set(++handle, fn); return handle },
    cancelAnimationFrame(id) { frames.delete(id) },
    setTimeout(fn) { timers.set(++handle, fn); return handle },
    clearTimeout(id) { timers.delete(id) },
    MutationObserver: class extends Observer { constructor(fn) { super(fn, mutationObservers) } },
    ResizeObserver: class extends Observer { constructor(fn) { super(fn, resizeObservers) } },
  })
  plugin.apply(ctx)
  function node(slot, id) { return ctx.slots.entriesOfSlot(slot).find((entry) => entry.options.id === id) }
  function menu() { node('sidebar.panellist.actions', 'sidebar-manager').component({}).props.onSelect() }
  function dialog() {
    const mount = node('sidebar.footer.action', 'sidebar-manager-mount').component()
    return mount.type(mount.props)
  }
  function controls(label) {
    function find(v) {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.map(find).find(Boolean)
      if (typeof v.type === 'function') return find(v.type(v.props))
      if (v.props?.children?.includes(label) || (v.props?.['aria-label'] === label && !v.props.disabled)) return v
      return find(v.props?.children)
    }
    return find(dialog())
  }
  const settle = async () => { for (let i = 0; i < 14; i++) await Promise.resolve() }
  async function frame() {
    await settle()
    for (const [id, fn] of [...frames]) { frames.delete(id); fn() }
    await settle()
  }
  async function flush() {
    for (const [id, fn] of [...timers]) { timers.delete(id); fn() }
    await settle()
  }
  function remount(children, width = 240) {
    const previous = nav
    previous.isConnected = false
    nav = new Element('nav', {}, children)
    nav.width = width
    for (const watch of [...mutationObservers]) {
      if (watch.target === doc.body) watch.callback([{ addedNodes: [nav], removedNodes: [previous] }])
    }
    return nav
  }
  return { pins, writes, ctx, node, registerPanel, mountSidebar, menu, controls, settle, frame, flush, remount,
    get nav() { return nav },
    pin(id, pinned) { pinFromShell(id, pinned) },
    resizeObservers, mutationObservers, keys,
    dispose() { for (const off of disposers.reverse()) off?.() },
  }
}

test('rebinds pin changes when the shell registration is replaced', async () => {
  const f = fixture()
  await f.frame()
  assert.equal(f.pins.get('beta'), false)
  const rebound = new Map()
  f.mountSidebar(rebound)
  await f.frame()
  assert.equal(rebound.get('beta'), false)
  assert.equal(rebound.get('alpha'), true)
  f.dispose()
})

test('does not fold unrelated rows when a member is temporarily absent and restores marks after nav remount', async () => {
  const f = fixture()
  f.registerPanel('gamma', 'Gamma', 30)
  const ungrouped = button('Gamma', { 'aria-expanded': 'true' })
  const group = folder()
  const newer = f.remount([button('Plugins'), group, ungrouped, more()], 56)
  await f.frame()
  assert.equal(ungrouped.hasAttribute('data-sm-folded'), false)
  assert.equal(ungrouped.getAttribute('aria-expanded'), 'true')
  assert.equal(group.getAttribute('aria-expanded'), 'false')
  const member = button('Alpha')
  const wrapper = new Element('div', {}, [member])
  const final = f.remount([button('Plugins'), folder(), wrapper, button('Gamma'), more()])
  await f.frame()
  assert.equal(wrapper.getAttribute('data-sm-folded'), '1')
  assert.deepEqual([...f.resizeObservers].map(({ target }) => target), [final])
  assert.notEqual(final, newer)
  f.dispose()
  assert.equal(wrapper.hasAttribute('data-sm-folded'), false)
  assert.equal(f.resizeObservers.size, 0)
  assert.equal(f.mutationObservers.size, 0)
})

test('show all expands groups and restores visibility without dropping the layout', async () => {
  const f = fixture()
  await f.frame()
  f.menu()
  f.controls('Show all').props.onClick()
  await f.flush()
  const saved = f.writes.at(-1)
  assert.deepEqual(saved.hidden, [])
  assert.deepEqual(saved.collapsed, [])
  assert.equal(saved.placement.alpha, 'group')
  f.dispose()
})

test('a stale save response cannot replace a newer edit', async () => {
  const writes = []
  const deferred = []
  const f = fixture({ fetch: async (_, opts) => {
    if (opts?.method !== 'PUT') return { ok: true, json: async () => base }
    const config = JSON.parse(opts.body)
    writes.push(config)
    return new Promise((resolve) => deferred.push(() => resolve({ ok: true, json: async () => config })))
  } })
  await f.frame()
  f.menu()
  f.controls('Show all').props.onClick()
  await f.flush()
  f.controls('＋ New group').props.onClick()
  await f.flush()
  assert.equal(writes.length, 1)
  deferred.shift()()
  await f.settle()
  assert.equal(writes.length, 2)
  assert.equal(writes[1].groups.length, 2)
  deferred.shift()()
  await f.settle()
  f.dispose()
})

test('keyboard collapse toggles once and resize applies indentation only in the wide rail', async () => {
  const f = fixture()
  const member = button('Alpha')
  const group = folder()
  const nav = f.remount([button('Plugins'), group, member, more()], 56)
  await f.frame()
  assert.equal(member.getAttribute('data-sm-folded'), '1')
  let prevented = 0
  const toggle = (repeat) => f.keys.get('keydown')({
    key: ' ', target: group, repeat, preventDefault: () => prevented++, stopPropagation() {},
  })
  toggle(false)
  toggle(true)
  await f.frame()
  assert.equal(prevented, 2)
  assert.equal(group.getAttribute('aria-expanded'), 'true')
  assert.equal(member.hasAttribute('data-sm-folded'), false)
  assert.equal(member.hasAttribute('data-sm-nested'), false)
  nav.width = 240
  for (const watcher of f.resizeObservers) watcher.callback()
  await f.frame()
  assert.equal(member.getAttribute('data-sm-nested'), '1')
  f.dispose()
})

test('keeps absent plugins in saved order and reset restores the declared order', async () => {
  const f = fixture({ config: { ...base, order: ['alpha', 'missing', 'beta'] } })
  await f.frame()
  const off = f.registerPanel('new', 'New', 5)
  await f.frame()
  f.menu()
  f.controls('Move up').props.onClick()
  await f.flush()
  assert.ok(f.writes.at(-1).order.includes('missing'))
  off()
  f.registerPanel('new', 'New', 48)
  await f.frame()
  f.controls('Reset layout').props.onClick()
  await f.flush()
  assert.equal(f.node('sidebar.panellist', 'new').options.order, 48)
  assert.equal(f.node('sidebar.panellist', 'beta').options.order, 20)
  assert.equal(f.node('sidebar.panellist', 'sm-group:group'), undefined)
  assert.deepEqual(f.writes.at(-1).groups, [])
  assert.equal(f.pins.get('beta'), true)
  f.dispose()
})

test('restores a folder row that disappears from the live registry', async () => {
  const f = fixture()
  await f.frame()
  const before = f.node('sidebar.panellist', 'sm-group:group')
  before.dispose()
  await f.frame()
  const after = f.node('sidebar.panellist', 'sm-group:group')
  assert.ok(after)
  assert.notEqual(after, before)
  assert.equal(f.ctx.slots.entriesOfSlot('sidebar.panellist').filter((row) => row.options.id === 'sm-group:group').length, 1)
  f.dispose()
})

test('locale changes re-resolve labels and a matching folder title remains unambiguous', async () => {
  const f = fixture()
  const member = button('Alpha')
  const group = folder()
  f.remount([button('Plugins'), group, member, more()])
  await f.frame()
  assert.equal(member.getAttribute('data-sm-folded'), '1')
  f.node('sidebar.panellist', 'alpha').options.label = () => '分组'
  member.setAttribute('aria-label', '分组')
  group.setAttribute('aria-label', '分组')
  for (const watch of f.mutationObservers) if (watch.target === f.nav) watch.callback([])
  await f.frame()
  assert.equal(member.getAttribute('data-sm-folded'), '1')
  assert.equal(group.getAttribute('aria-expanded'), 'false')
  f.dispose()
})

test('native More pin changes are saved and survive a replacement sidebar', async () => {
  const f = fixture()
  await f.frame()
  f.pin('beta', true)
  f.pin('alpha', false)
  await f.flush()
  assert.deepEqual(f.writes.at(-1).hidden, ['alpha'])
  const rebound = new Map()
  f.mountSidebar(rebound)
  await f.frame()
  assert.equal(rebound.get('alpha'), false)
  assert.equal(rebound.get('beta'), true)
  f.dispose()
})
