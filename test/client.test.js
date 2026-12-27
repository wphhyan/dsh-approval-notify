import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const indexSource = fs.readFileSync(path.join(root, 'index.js'), 'utf8')

function loadClientPlugin({
  documentLang = '',
  navigatorLanguage = 'zh-CN',
  initialClientLocale = 'en',
  remoteEnvelope = true,
  localeSnapshot,
  clickThrough = false,
  initialFocusRequest = '',
  withWorkspace = true,
} = {}) {
  let registeredModule = null
  const registeredDictionaries = {}
  const registeredSlots = []
  const remoteUpdates = []
  const openedSessions = []
  const disposers = []
  const windowListeners = {}
  const documentListeners = {}
  const remoteListeners = {}
  let currentFocusRequest = initialFocusRequest

  const h = (type, props, ...children) => ({ type, props: props ?? {}, children })
  const reactStub = {
    createElement: h,
    useCallback: fn => fn,
    useEffect: () => undefined,
    useRef: initial => ({ current: initial }),
    useState: initial => [initial, () => {}],
  }

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          registeredModule = definition
        },
      },
      addEventListener(type, listener) { (windowListeners[type] ??= []).push(listener) },
      removeEventListener(type, listener) {
        windowListeners[type] = (windowListeners[type] ?? []).filter(entry => entry !== listener)
      },
    },
    document: {
      documentElement: { lang: documentLang },
      addEventListener(type, listener) { (documentListeners[type] ??= []).push(listener) },
      removeEventListener(type, listener) {
        documentListeners[type] = (documentListeners[type] ?? []).filter(entry => entry !== listener)
      },
    },
    navigator: {
      language: navigatorLanguage,
    },
    console,
  }
  vm.runInNewContext(clientSource, sandbox, { filename: 'client.js' })
  assert.ok(registeredModule, 'client.js must call window.__ModuleLoader__.load')

  const plugin = registeredModule.factory(id => {
    if (id === 'react') return reactStub
    throw new Error(`Unexpected require: ${id}`)
  })

  const remoteService = {
    $on(event, listener) {
      (remoteListeners[event] ??= []).push(listener)
      return () => {
        remoteListeners[event] = (remoteListeners[event] ?? []).filter(entry => entry !== listener)
      }
    },
    settings: {
      async describe() {
        const value = {
          namespaces: [{
            ns: 'approval-notify',
            value: { clientLocale: initialClientLocale, focusRequest: currentFocusRequest },
          }],
        }
        return remoteEnvelope ? { ok: true, value } : value
      },
      async update(...args) {
        remoteUpdates.push({ ns: args[0], patch: args[1], argCount: args.length, expectedRevision: args[2] })
        return remoteEnvelope ? { ok: true, value: {} } : undefined
      },
    },
  }

  const localeService = {
    register(ns, lang, dict) {
      registeredDictionaries[lang] = dict
      return () => {}
    },
    bind(ns) {
      return key => registeredDictionaries.zh?.[key] ?? key
    },
    subscribe() {
      return () => {}
    },
    ...(localeSnapshot === undefined ? {} : { getLocale: () => localeSnapshot }),
  }

  const ctx = {
    get(name) {
      if (name === 'remote') return remoteService
      if (name === 'locale') return localeService
      if (name === 'uiWorkspace' && clickThrough && withWorkspace) {
        return { openSession(sessionId) { openedSessions.push(sessionId) } }
      }
      return undefined
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    slots: {
      inject(_name, factory) {
        factory()
      },
      register(meta, component) {
        registeredSlots.push({ meta, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)
  return {
    plugin,
    registeredDictionaries,
    registeredSlots,
    remoteUpdates,
    openedSessions,
    setFocusRequest(value) { currentFocusRequest = value },
    emitSettingsUpdate(ns) {
      for (const listener of remoteListeners['settings/document-updated'] ?? []) listener(ns)
    },
    emitWindowFocus() {
      for (const listener of windowListeners.focus ?? []) listener()
    },
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
}

function collectElements(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out)
    return out
  }
  out.push(node)
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectElements(child, out)
  }
  return out
}

test('client.js registers aligned zh/en dictionaries with non-empty strings', () => {
  const { registeredDictionaries } = loadClientPlugin()
  const zhKeys = Object.keys(registeredDictionaries.zh ?? {}).sort()
  const enKeys = Object.keys(registeredDictionaries.en ?? {}).sort()
  assert.ok(zhKeys.length > 0)
  assert.deepEqual(enKeys, zhKeys)
  for (const lang of ['zh', 'en']) {
    for (const [key, value] of Object.entries(registeredDictionaries[lang])) {
      assert.equal(typeof value, 'string', `${lang}.${key} must be a string`)
      assert.ok(value.length > 0, `${lang}.${key} must not be empty`)
    }
  }
})

test('client.js switch defaults match index.js Config defaults', () => {
  const configDefaults = {}
  for (const match of indexSource.matchAll(/(\w+):\s*z\.boolean\(\)\.default\((true|false)\)/g)) {
    configDefaults[match[1]] = match[2] === 'true'
  }

  const { registeredSlots } = loadClientPlugin()
  const settingsSlot = registeredSlots.find(entry => entry.meta.name === 'settings.section')
  assert.ok(settingsSlot, 'settings.section slot must be registered')

  const tree = settingsSlot.component({ view: 'full' })
  // Expand Page element into PageView element
  const pageViewTree = tree.type(tree.props)
  const elements = collectElements(pageViewTree)
  const switchElements = elements.filter(el => typeof el.type === 'function' && el.type.name === 'Switch')

  assert.ok(switchElements.length >= 9, 'expected all configured switches to render')
  for (const sw of switchElements) {
    const key = sw.props.key
    assert.ok(key in configDefaults, `Config missing boolean default for switch ${key}`)
    assert.equal(sw.props.value, configDefaults[key], `Switch ${key} default must match Config`)
  }
})

test('client.js falls back to navigator.language when document.documentElement.lang is empty', async () => {
  const { remoteUpdates } = loadClientPlugin({
    documentLang: '',
    navigatorLanguage: 'zh-CN',
    initialClientLocale: 'en',
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(JSON.parse(JSON.stringify(remoteUpdates)), [
    { ns: 'approval-notify', patch: { clientLocale: 'zh' }, argCount: 3 },
  ])
  assert.equal(remoteUpdates[0].expectedRevision, undefined)
})

test('client.js injects remote and remote.settings for DSH 0.3.0-rc.2+', () => {
  const { plugin } = loadClientPlugin()
  assert.deepEqual([...plugin.inject].sort(), ['remote', 'remote.settings', 'slots'])
  assert.match(clientSource, /settings\.update\(NS, patch, undefined\)/)
  assert.match(clientSource, /settings\.update\(NS, \{ clientLocale: next \}, undefined\)/)
})

test('client.js unwraps the DSH 0.3 gateway RemoteResult for settings.describe', async () => {
  const wrapped = loadClientPlugin({ documentLang: 'zh-CN', initialClientLocale: 'zh' })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(wrapped.remoteUpdates, [])

  const raw = loadClientPlugin({ documentLang: 'zh-CN', initialClientLocale: 'zh', remoteEnvelope: false })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(raw.remoteUpdates, [])
})

test('client.js accesses remote via ctx.get before falling back to ctx.remote', () => {
  assert.match(clientSource, /ctx\.get\('remote'\)/)
})

test('client.js shows working state and result feedback for action buttons', () => {
  const { registeredDictionaries } = loadClientPlugin()
  for (const lang of ['zh', 'en']) {
    assert.ok(registeredDictionaries[lang].buttonWorking, `${lang}.buttonWorking must exist`)
    assert.ok(registeredDictionaries[lang].feedbackTestFailed, `${lang}.feedbackTestFailed must exist`)
    assert.ok(registeredDictionaries[lang].feedbackAuthorizeDenied, `${lang}.feedbackAuthorizeDenied must exist`)
  }
  assert.match(clientSource, /pendingAction === action\.key \? t\('buttonWorking'\)/)
  assert.match(clientSource, /feedbackForAction\(activeAction, latestStatus, latestMeta\)/)
  assert.match(clientSource, /parseStatusMeta\(values\.statusMetaJson\)/)
})

test('client.js reads active locale from DSH 0.3 LocaleSnapshot objects', async () => {
  const { remoteUpdates } = loadClientPlugin({
    documentLang: '',
    navigatorLanguage: 'en-US',
    initialClientLocale: 'en',
    localeSnapshot: { active: 'zh', locales: [], revision: 1 },
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(JSON.parse(JSON.stringify(remoteUpdates)), [
    { ns: 'approval-notify', patch: { clientLocale: 'zh' }, argCount: 3 },
  ])
})

test('client.js unwraps every settings.describe() call through one shared helper', () => {
  const calls = [...clientSource.matchAll(/settings\.describe\(\)/g)]
  assert.equal(calls.length, 1)
  const helperStart = clientSource.indexOf('function describeNamespace')
  const helperEnd = clientSource.indexOf('const styles =', helperStart)
  assert.ok(helperStart >= 0 && helperEnd > helperStart)
  assert.ok(calls[0].index > helperStart && calls[0].index < helperEnd)
  const helper = clientSource.slice(helperStart, helperEnd)
  assert.match(helper, /unwrapRemote\(described\)/)
  assert.match(helper, /describeInFlight/)
})

test('index.js prepends approval and question waterfall observers', () => {
  assert.match(indexSource, /ctx\.on\('approval\/request',\s*waterfall\(controller\.announceApproval\),\s*\{\s*prepend:\s*true\s*\}\)/)
  assert.match(indexSource, /ctx\.on\('user-questions\/request',\s*waterfall\(controller\.announceQuestion\),\s*\{\s*prepend:\s*true\s*\}\)/)
})

test('client.js retries locale sync when settings describe is temporarily empty and syncs on page mount', () => {
  assert.match(clientSource, /scheduleLocaleRetry\(attempt\)/)
  assert.match(clientSource, /ctx\.inject\(\['locale'\],/)
  assert.match(clientSource, /onSyncLocale:\s*reportLocale/)
})

test('client.js opens the clicked Session via settings invalidation, ignores a stale baseline, and acknowledges the Host', async () => {
  const plugin = loadClientPlugin({
    clickThrough: true,
    documentLang: 'zh-CN',
    navigatorLanguage: 'zh-CN',
    initialClientLocale: 'zh',
    initialFocusRequest: 'stale-from-an-older-run',
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(plugin.openedSessions, [], 'initial focusRequest must only seed the baseline')

    plugin.setFocusRequest(JSON.stringify({ v: 1, nonce: 'f-nonce-1', sessionId: 'session-target-1', kind: '审批' }))
    plugin.emitSettingsUpdate('approval-notify')
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(plugin.openedSessions, ['session-target-1'])
    const acks = plugin.remoteUpdates.map(entry => entry.patch.focusAck).filter(Boolean).map(value => JSON.parse(value))
    assert.equal(acks.length, 1)
    assert.equal(acks[0].nonce, 'f-nonce-1')
    assert.equal(acks[0].sessionId, 'session-target-1')
    assert.equal(acks[0].ok, true)

    // The same volatile value is one request, not one navigation per focus gain.
    plugin.emitWindowFocus()
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(plugin.openedSessions, ['session-target-1'])

    // A later click is a different nonce/value and navigates again.
    plugin.setFocusRequest(JSON.stringify({ v: 1, nonce: 'f-nonce-2', sessionId: 'session-target-2', kind: '提问' }))
    plugin.emitSettingsUpdate('approval-notify')
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(plugin.openedSessions, ['session-target-1', 'session-target-2'])
  } finally {
    plugin.dispose()
  }
})

test('client.js acknowledges a failed navigation when uiWorkspace is unavailable', async () => {
  const plugin = loadClientPlugin({
    clickThrough: true,
    withWorkspace: false,
    documentLang: 'zh-CN',
    navigatorLanguage: 'zh-CN',
    initialClientLocale: 'zh',
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 30))
    plugin.setFocusRequest(JSON.stringify({ v: 1, nonce: 'f-nonce-3', sessionId: 'session-target-3', kind: '审批' }))
    plugin.emitSettingsUpdate('approval-notify')
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(plugin.openedSessions, [])
    const ack = JSON.parse(plugin.remoteUpdates.find(entry => entry.patch.focusAck).patch.focusAck)
    assert.equal(ack.nonce, 'f-nonce-3')
    assert.equal(ack.ok, false)
  } finally {
    plugin.dispose()
  }
})

test('client.js watches focus requests through settings events instead of a polling interval', () => {
  assert.doesNotMatch(clientSource, /setInterval/)
  assert.match(clientSource, /\$on\('settings\/document-updated'/)
  assert.match(clientSource, /uiWorkspace/)
  assert.match(clientSource, /describeNamespace\(settings, fresh\)/)
})

test('client.js registers a settings.section.icon matching the settings.section id', () => {
  const { registeredSlots } = loadClientPlugin()
  const iconSlot = registeredSlots.find(entry => entry.meta.name === 'settings.section.icon')
  assert.ok(iconSlot, 'settings.section.icon slot must be registered')
  assert.equal(iconSlot.meta.id, 'approval-notify')

  const normal = iconSlot.component({ size: 16, active: false })
  assert.equal(normal.type, 'svg')
  assert.equal(normal.props.width, 16)
  assert.equal(normal.props.height, 16)
  assert.equal(normal.props.stroke, 'currentColor')
  assert.equal(normal.children.length, 2)

  const active = iconSlot.component({ size: 20, active: true })
  assert.equal(active.props.width, 20)
  assert.ok(active.props.strokeWidth > 1.6)
})

test('client.js renders plugins.row.config summary view as an inline span', () => {
  const { registeredSlots } = loadClientPlugin()
  const rowSlot = registeredSlots.find(entry => entry.meta.name === 'plugins.row.config')
  assert.ok(rowSlot, 'plugins.row.config slot must be registered')

  const tree = rowSlot.component({ view: 'summary' })
  const summaryTree = tree.type(tree.props)
  assert.equal(summaryTree.type, 'span')
})

test('client.js renders grouped switches, tone preview buttons, and clickable history session links', () => {
  const { registeredSlots, registeredDictionaries } = loadClientPlugin()
  const settingsSlot = registeredSlots.find(entry => entry.meta.name === 'settings.section')
  const tree = settingsSlot.component({ view: 'full' })
  const pageViewTree = tree.type(tree.props)
  const elements = collectElements(pageViewTree)

  const previewButtons = elements.filter(el => el.type === 'button' && el.children.includes(registeredDictionaries.zh.buttonPreview))
  assert.equal(previewButtons.length, 4, 'each of the 4 tone selectors must have a preview button')
  assert.match(clientSource, /const SWITCH_GROUPS = \[/)
  assert.match(clientSource, /onOpenSession\(item\.sessionId\)/)
  assert.match(clientSource, /clearMutedSessionsNow/)
  assert.match(clientSource, /mutedSessionsCount > 0/)
})

test('client.js PageView subscribes to settings/document-updated for live passive refresh', () => {
  assert.match(clientSource, /return async \(fresh = false\) => \{/)
  assert.match(clientSource, /describeNamespace\(settings, fresh\)/)
  assert.match(clientSource, /if \(busyRef\.current \|\| !mountedRef\.current\) return/)
  assert.match(clientSource, /if \(mountedRef\.current && !busyRef\.current\) void load\(true\)/)
})
