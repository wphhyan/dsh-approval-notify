import test from 'node:test'
import assert from 'node:assert/strict'
import { configInputSignature, hasPendingAction, shouldSkipSettingsRefresh } from '../lib/refresh-policy.js'

function makeReader(overrides = {}) {
  const base = {
    enabled: true,
    approvals: true,
    questions: true,
    finishes: true,
    errors: true,
    sound: true,
    skipWhenFocused: true,
    idleOnly: false,
    finishQuiet: 'focused',
    idleSeconds: 60,
    finishCoalesceMs: 4000,
    errorSessionQuietMinutes: 5,
    errorGlobalWindowMinutes: 10,
    errorGlobalMax: 3,
    redactDetails: false,
    clickable: true,
    scheduled: false,
    clientLocale: 'zh',
    authorizeNow: false,
    testNow: false,
    diagnoseNow: false,
    openSettingsNow: false,
    resetCountersNow: false,
    refreshNow: false,
    status: 'old status',
    details: 'old details',
    ...overrides,
  }
  return field => base[field]
}

test('shouldSkipSettingsRefresh skips self-echoed settings updates when user inputs did not change', () => {
  const previousSignature = configInputSignature(makeReader())
  const currentSignature = configInputSignature(makeReader({ status: 'new status', details: 'new details' }))

  assert.equal(shouldSkipSettingsRefresh({
    reason: 'settings',
    anyAction: hasPendingAction(makeReader()),
    previousSignature,
    currentSignature,
  }), true)
})

test('shouldSkipSettingsRefresh does not skip when an action is armed, an input changed, or non-settings reason fires', () => {
  const previousSignature = configInputSignature(makeReader())

  assert.equal(shouldSkipSettingsRefresh({
    reason: 'settings',
    anyAction: hasPendingAction(makeReader({ testNow: true })),
    previousSignature,
    currentSignature: previousSignature,
  }), false)

  assert.equal(hasPendingAction(makeReader({ refreshNow: true })), true)
  assert.equal(hasPendingAction(makeReader({ clearMutedSessionsNow: true })), true)
  assert.equal(hasPendingAction(makeReader({ previewToneRequest: 'Ping' })), true)
  assert.equal(hasPendingAction(makeReader({ previewToneRequest: '   ' })), false)

  assert.equal(shouldSkipSettingsRefresh({
    reason: 'settings',
    anyAction: false,
    previousSignature,
    currentSignature: configInputSignature(makeReader({ idleSeconds: 120 })),
  }), false)

  assert.equal(shouldSkipSettingsRefresh({
    reason: 'activate',
    anyAction: false,
    previousSignature,
    currentSignature: previousSignature,
  }), false)

  assert.equal(shouldSkipSettingsRefresh({
    reason: 'settings',
    anyAction: false,
    previousSignature: '',
    currentSignature: previousSignature,
  }), false)
})
