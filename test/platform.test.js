import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getPlatformAdapter,
  isPlatformSupported,
  registerPlatformAdapter,
  resetPlatformAdapters,
  resolvePlatform,
} from '../lib/platform.js'
import {
  deliver,
  dismissNotification,
  helperAuthorization,
  helperAvailable,
  previewTone,
  refreshHelperAuthorization,
  requestAuthorization,
} from '../lib/notify.js'

test('resolvePlatform maps Node platform identifiers cleanly', () => {
  assert.equal(resolvePlatform('darwin'), 'macos')
  assert.equal(resolvePlatform('linux'), 'linux')
  assert.equal(resolvePlatform('win32'), 'windows')
  assert.equal(resolvePlatform('freebsd'), 'unsupported')
})

test('built-in adapters expose macOS capabilities and mark other platforms unsupported', () => {
  const mac = getPlatformAdapter('darwin')
  assert.equal(mac.id, 'macos')
  assert.equal(mac.supported, true)
  assert.equal(mac.capabilities.clickable, true)
  assert.equal(mac.capabilities.quickActions, true)
  assert.equal(mac.capabilities.singleInstanceDaemon, true)

  assert.equal(isPlatformSupported('darwin'), true)
  assert.equal(isPlatformSupported('linux'), false)
  assert.equal(isPlatformSupported('win32'), false)
  assert.equal(getPlatformAdapter('freebsd').id, 'unsupported')
})

test('registerPlatformAdapter enables custom platform backends and resets cleanly', () => {
  try {
    registerPlatformAdapter('linux', {
      id: 'linux',
      supported: true,
      capabilities: {
        clickable: true,
        customTones: false,
        autoDismiss: true,
        quickActions: true,
        singleInstanceDaemon: false,
      },
    })
    assert.equal(isPlatformSupported('linux'), true)
    assert.equal(getPlatformAdapter('linux').capabilities.clickable, true)
  } finally {
    resetPlatformAdapters()
  }
  assert.equal(isPlatformSupported('linux'), false)
})

test('lib/notify.js delegates delivery, dismiss, preview, and auth probes to a registered custom adapter', async () => {
  const calls = []
  try {
    registerPlatformAdapter(process.platform, {
      id: 'mock-platform',
      supported: true,
      capabilities: {
        clickable: true,
        customTones: true,
        autoDismiss: true,
        quickActions: true,
        singleInstanceDaemon: false,
      },
      helperAvailable: () => {
        calls.push(['helperAvailable'])
        return true
      },
      helperAuthorization: () => {
        calls.push(['helperAuthorization'])
        return 'authorized'
      },
      refreshHelperAuthorization: async () => {
        calls.push(['refreshHelperAuthorization'])
        return 'authorized'
      },
      requestAuthorization: async timeoutMs => {
        calls.push(['requestAuthorization', timeoutMs])
        return { started: true, outcome: 'granted' }
      },
      dismiss: id => {
        calls.push(['dismiss', id])
        return true
      },
      previewTone: async tone => {
        calls.push(['previewTone', tone])
        return { ok: true, tone }
      },
      deliver: async (message, options) => {
        calls.push(['deliver', message.title, options.locale])
        return { ok: true, banner: 'submitted', sound: 'off', soundMode: 'off', tone: '', channel: 'helper', helper: 'ok', confirmed: true, identifier: 'mock-1' }
      },
    })

    assert.equal(helperAvailable(), true)
    assert.equal(helperAuthorization(), 'authorized')
    assert.equal(await refreshHelperAuthorization(), 'authorized')
    assert.deepEqual(await requestAuthorization(5000), { started: true, outcome: 'granted' })
    assert.equal(dismissNotification('mock-1'), true)
    assert.deepEqual(await previewTone('Ping'), { ok: true, tone: 'Ping' })
    const sent = await deliver({ title: 'Hello', body: 'World' }, { locale: 'zh' })
    assert.equal(sent.identifier, 'mock-1')
    assert.deepEqual(calls, [
      ['helperAvailable'],
      ['helperAuthorization'],
      ['refreshHelperAuthorization'],
      ['requestAuthorization', 5000],
      ['dismiss', 'mock-1'],
      ['previewTone', 'Ping'],
      ['deliver', 'Hello', 'zh'],
    ])
  } finally {
    resetPlatformAdapters()
  }
})
