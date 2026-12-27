import test from 'node:test'
import assert from 'node:assert/strict'
import { createController } from '../lib/controller.js'
import { createToolAlias, createToolDefinition } from '../lib/tool.js'

function createHarness(overrides = {}) {
  let currentNow = overrides.now ?? new Date(2026, 11, 14, 15, 0, 0).getTime()
  const config = {
    enabled: true,
    approvals: true,
    questions: true,
    finishes: true,
    errors: true,
    sound: true,
    finishQuiet: 'focused',
    idleSeconds: 60,
    finishCoalesceMs: 4000,
    errorSessionQuietMinutes: 5,
    errorGlobalWindowMinutes: 10,
    errorGlobalMax: 3,
    redactDetails: false,
    clickable: true,
    autoDismiss: true,
    scheduled: false,
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '08:00',
    toneApproval: 'Hero',
    toneQuestion: 'Ping',
    toneFinish: 'Tink',
    toneError: 'Basso',
    clientLocale: 'zh',
    status: '',
    details: '',
    historyJson: '[]',
    previewToneRequest: '',
    statusMetaJson: '{}',
    focusRequest: '',
    focusAck: '',
    ...overrides.config,
  }
  let storedState = {
    version: 3,
    approvals: 0,
    questions: 0,
    finishes: 0,
    errors: 0,
    lastKind: '',
    lastAt: '',
    lastLabel: '',
    lastBanner: '',
    history: [],
  }
  const deliveries = []
  const dismissed = []
  const previews = []
  const configWrites = []
  let authProbes = 0
  let frontmostApp = { bundleId: 'com.apple.Terminal', name: 'Terminal' }
  let idle = 120
  let authState = 'authorized'

  const controller = createController({
    read: key => config[key],
    writeConfig: async patch => {
      Object.assign(config, patch)
      configWrites.push(patch)
      return true
    },
    deliver: async (message, options) => {
      const id = `notif-${deliveries.length + 1}`
      deliveries.push({ message, options, id })
      return {
        ok: true,
        banner: 'submitted',
        sound: options.sound ? options.tone : 'off',
        soundMode: options.sound && options.tone !== '' ? 'system' : 'off',
        tone: options.tone,
        channel: 'helper',
        helper: 'ok',
        confirmed: true,
        identifier: id,
      }
    },
    dismiss: id => {
      dismissed.push(id)
      return true
    },
    previewTone: async tone => {
      previews.push(tone)
      return { ok: true, tone }
    },
    getFrontmost: async () => frontmostApp,
    getDshIsFrontmost: async () => frontmostApp.bundleId === 'com.deepseek.dsh',
    getIdleSeconds: async () => idle,
    readState: () => storedState,
    writeState: patch => {
      storedState = { ...storedState, ...patch }
      return storedState
    },
    resetState: () => {
      storedState = {
        version: 3,
        approvals: 0,
        questions: 0,
        finishes: 0,
        errors: 0,
        lastKind: '',
        lastAt: '',
        lastLabel: '',
        lastBanner: '',
        history: [],
      }
      return storedState
    },
    refreshHelperAuthorization: async () => {
      authProbes += 1
      return authState
    },
    requestAuthorization: async () => ({ started: true, outcome: 'granted' }),
    openNotificationSettings: async () => true,
    guiUrl: () => 'http://127.0.0.1:4123/?token=secret',
    isSupported: () => true,
    helperAvailable: () => true,
    helperAuthorization: () => authState,
    trace: () => {},
    bundleId: 'com.deepseek.dsh',
    now: () => currentNow,
  })

  return {
    controller,
    config,
    deliveries,
    dismissed,
    previews,
    configWrites,
    getAuthProbes: () => authProbes,
    getNow: () => currentNow,
    setAuthState: state => { authState = state },
    setNow: ms => { currentNow = ms },
    setFrontmost: app => { frontmostApp = app },
    setIdle: seconds => { idle = seconds },
    getState: () => storedState,
  }
}

test('approval announcement uses custom tone, records history, and supports auto-dismiss', async () => {
  const h = createHarness()
  const id = await h.controller.announceApproval({
    callId: 'call-1',
    toolName: 'run_command',
    displayReason: { zh: '需要执行命令', en: 'Run shell command' },
  })
  assert.equal(id, 'notif-1')
  assert.equal(h.deliveries.length, 1)
  assert.equal(h.deliveries[0].options.tone, 'Hero')
  assert.equal(h.getState().approvals, 1)
  assert.equal(h.getState().history.length, 1)
  assert.equal(h.getState().history[0].kind, '审批')

  // Duplicate callId within 3s is suppressed
  const dup = await h.controller.announceApproval({ callId: 'call-1', toolName: 'run_command' })
  assert.equal(dup, '')
  assert.equal(h.deliveries.length, 1)

  // Dismiss helper works when autoDismiss is enabled
  assert.equal(h.controller.dismissIfEnabled(id), true)
  assert.deepEqual(h.dismissed, ['notif-1'])
  h.controller.dispose()
})

test('question announcements dedupe by timed-question timeout id as well as wait callId', async () => {
  const h = createHarness()
  const question = { questions: [{ question: 'Continue?', header: 'Confirm' }] }
  const first = await h.controller.announceQuestion({ ...question, timeout: { id: 'timeout-1' } })
  assert.equal(first, 'notif-1')
  const dup = await h.controller.announceQuestion({ ...question, timeout: { id: 'timeout-1' } })
  assert.equal(dup, '')
  assert.equal(h.deliveries.length, 1)
  const second = await h.controller.announceQuestion({ ...question, timeout: { id: 'timeout-2' } })
  assert.equal(second, 'notif-2')
  h.controller.dispose()
})

test('quiet hours silence real notifications while allowing runTest()', async () => {
  const h = createHarness({
    now: new Date(2026, 11, 14, 23, 30, 0).getTime(),
    config: { quietHoursEnabled: true, quietHoursStart: '23:00', quietHoursEnd: '08:00' },
  })
  const id = await h.controller.announceApproval({ callId: 'c-quiet', toolName: 'bash' })
  assert.equal(id, '')
  assert.equal(h.deliveries.length, 0)
  assert.match(h.controller.getSnapshot().lastSkip, /23:00–08:00/)

  const tested = await h.controller.runTest()
  assert.equal(tested.ok, true)
  assert.equal(h.deliveries.length, 1)
  h.controller.dispose()
})

test('refresh skips self-echoed settings updates and executes resetCountersNow', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  const writesAfterActivate = h.configWrites.length
  assert.equal(writesAfterActivate, 1)

  // Self-echoed settings event with unchanged inputs is skipped
  await h.controller.refresh('settings')
  assert.equal(h.configWrites.length, 1)

  // Arming resetCountersNow runs and zeroes counters
  await h.controller.announceApproval({ callId: 'c-reset', toolName: 'bash' })
  assert.equal(h.getState().approvals, 1)
  h.config.resetCountersNow = true
  await h.controller.refresh('settings')
  assert.equal(h.getState().approvals, 0)
  assert.equal(h.getState().history.length, 0)
  assert.equal(h.config.resetCountersNow, false)
  h.controller.dispose()
})

test('refresh re-probes helper authorization and rewrites status and details', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  h.config.details = 'stale details'
  h.config.refreshNow = true
  await h.controller.refresh('settings')
  assert.equal(h.config.refreshNow, false)
  assert.notEqual(h.config.details, 'stale details')
  assert.match(h.config.details, /通知授权：已允许/u)
  h.controller.dispose()
})

test('dsh_approval_notify tool returns structured status and renders text', async () => {
  const h = createHarness({ config: { clientLocale: 'en' } })
  const tool = createToolDefinition({
    controller: h.controller,
    read: key => h.config[key],
    isSupported: () => true,
    getFrontmost: async () => ({ bundleId: 'com.apple.Terminal', name: 'Terminal' }),
    refreshHelperAuthorization: async () => 'authorized',
    helperAuthorization: () => 'authorized',
  })
  const alias = createToolAlias(tool)
  assert.equal(alias.name, 'approval_notify')

  const result = await tool.execute({ action: 'diagnose' }, {})
  assert.equal(result.action, 'diagnose')
  assert.equal(result.finishQuiet, 'focused')
  assert.equal(result.helperAuthorization, 'authorized')
  assert.equal(result.frontmost, 'Terminal')
  const rendered = tool.output.render({ action: 'diagnose' }, result)
  assert.match(rendered[0].text, /policy: finish quiet=focused/)
  assert.match(rendered[0].text, /system tone Glass/)
  h.controller.dispose()
})

test('switching clientLocale re-renders cached banner and skip notes in the active language', async () => {
  const h = createHarness({
    now: new Date(2026, 11, 14, 23, 30, 0).getTime(),
    config: { clientLocale: 'en', quietHoursEnabled: true, quietHoursStart: '23:00', quietHoursEnd: '08:00' },
  })
  await h.controller.runTest()
  await h.controller.announceApproval({ callId: 'c-lang', toolName: 'bash' })
  await h.controller.refresh('activate')
  assert.match(h.config.details, /submitted to Notification Center/)
  assert.match(h.config.details, /silenced during quiet hours/)
  assert.match(h.config.details, /does not fall back to Script Editor by default/)

  h.config.clientLocale = 'zh'
  await h.controller.refresh('settings')
  assert.match(h.config.details, /已提交给通知中心/u)
  assert.match(h.config.details, /免打扰时段（23:00–08:00）内已静音/u)
  assert.doesNotMatch(h.config.details, /submitted to Notification Center|silenced during quiet hours/)
  assert.match(h.config.details, /未授权时默认不退回脚本编辑器/u)

  h.config.osascriptFallback = true
  await h.controller.refresh('settings')
  assert.match(h.config.details, /未授权时退回 osascript 兼容通道/u)
  h.controller.dispose()
})


test('ordinary setting saves do not re-probe helper authorization, but refreshNow and activate do', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  assert.equal(h.getAuthProbes(), 1)

  // Changing a tone/switch triggers the refresh path but must not spawn the helper again.
  h.config.toneApproval = 'Pop'
  await h.controller.refresh('settings')
  assert.equal(h.getAuthProbes(), 1)

  // The refresh button explicitly re-probes.
  h.config.refreshNow = true
  await h.controller.refresh('settings')
  assert.equal(h.getAuthProbes(), 2)
  h.controller.dispose()
})

test('action result status is not overwritten by an immediately throttled publish', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  h.setNow(h.getNow() + 20000)
  h.config.testNow = true
  await h.controller.refresh('settings')
  assert.match(h.config.status, /已提交|submitted/u)
  assert.equal(h.config.testNow, false)

  // A normal publish right after the action must stay throttled instead of
  // wiping the action result line, and the action commit refreshed the window.
  await h.controller.publish()
  assert.match(h.config.status, /已提交|submitted/u)
  h.controller.dispose()
})

test('a notification publish inside the throttle window is deferred, not dropped', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  const before = h.configWrites.length
  h.setNow(h.getNow() + 1000)
  const id = await h.controller.announceApproval({ callId: 'c-throttle', toolName: 'bash' })
  assert.equal(id, 'notif-1')
  await new Promise(resolve => setTimeout(resolve, 20))
  // Still inside the 15s throttling window: the write is queued rather than lost.
  assert.equal(h.configWrites.length, before)
  h.controller.dispose()
})

test('banner clicks resolve to the originating session for approvals and questions', async () => {
  const h = createHarness()
  const approvalId = await h.controller.announceApproval({
    callId: 'click-approval',
    toolName: 'bash',
    agent: { id: 'session-approval' },
  })
  assert.equal(approvalId, 'notif-1')
  assert.equal(h.controller.handleClick(approvalId), true)
  let request = JSON.parse(h.config.focusRequest)
  assert.equal(request.sessionId, 'session-approval')
  assert.equal(request.kind, '审批')
  assert.ok(request.nonce.length > 2)
  const firstNonce = request.nonce

  // Clicking the same live banner again is a fresh navigation request.
  assert.equal(h.controller.handleClick(approvalId), true)
  request = JSON.parse(h.config.focusRequest)
  assert.equal(request.sessionId, 'session-approval')
  assert.notEqual(request.nonce, firstNonce)

  const questionId = await h.controller.announceQuestion({
    questions: [{ question: 'Continue?', header: 'Confirm' }],
    timeout: { id: 'click-question' },
    agent: { id: 'session-question' },
  })
  assert.equal(questionId, 'notif-2')
  assert.equal(h.controller.handleClick(questionId), true)
  request = JSON.parse(h.config.focusRequest)
  assert.equal(request.sessionId, 'session-question')
  assert.equal(request.kind, '提问')

  // Answered and auto-dismissed banners are forgotten; unknown IDs are ignored.
  assert.equal(h.controller.dismissIfEnabled(questionId), true)
  assert.equal(h.controller.handleClick(questionId), false)
  assert.equal(h.controller.handleClick('notif-does-not-exist'), false)
  h.controller.dispose()
})

test('banner clicks resolve to sessions for errors and coalesced finishes', async () => {
  const h = createHarness()
  h.controller.onSessionError('session-error', 'boom')
  await new Promise(resolve => setTimeout(resolve, 0))
  const errorId = h.deliveries.at(-1).id
  assert.equal(h.controller.handleClick(errorId), true)
  let request = JSON.parse(h.config.focusRequest)
  assert.equal(request.sessionId, 'session-error')
  assert.equal(request.kind, '出错')

  // Two sessions finish inside the merge window; the banner points at the latest one.
  h.controller.onSessionStatus('session-fin-1', true)
  h.controller.onSessionStatus('session-fin-2', true)
  h.controller.onSessionStatus('session-fin-1', false)
  h.controller.onSessionStatus('session-fin-2', false)
  await h.controller.flushFinishes()
  const finish = h.deliveries.at(-1)
  assert.notEqual(finish.id, errorId)
  assert.equal(h.controller.handleClick(finish.id), true)
  request = JSON.parse(h.config.focusRequest)
  assert.equal(request.sessionId, 'session-fin-2')
  assert.equal(request.kind, '完成')
  h.controller.dispose()
})

test('removing a session drops its click targets while other sessions remain clickable', async () => {
  const h = createHarness()
  const first = await h.controller.announceApproval({ callId: 'click-a', toolName: 'bash', agent: { id: 'session-a' } })
  const second = await h.controller.announceApproval({ callId: 'click-b', toolName: 'bash', agent: { id: 'session-b' } })
  h.controller.removeSession('session-a')
  assert.equal(h.controller.handleClick(first), false)
  assert.equal(h.controller.handleClick(second), true)
  assert.equal(JSON.parse(h.config.focusRequest).sessionId, 'session-b')
  h.controller.dispose()
})

test('statusMetaJson records structured clickReady state and action outcomes', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  let meta = JSON.parse(h.config.statusMetaJson)
  assert.equal(meta.v, 1)
  assert.equal(meta.enabled, true)
  assert.equal(meta.clickReady, true)
  assert.equal(meta.helperAuth, 'authorized')

  h.config.testNow = true
  await h.controller.refresh('settings')
  meta = JSON.parse(h.config.statusMetaJson)
  assert.deepEqual(meta.lastAction, { action: 'testNow', outcome: 'ok' })

  h.config.diagnoseNow = true
  await h.controller.refresh('settings')
  meta = JSON.parse(h.config.statusMetaJson)
  assert.deepEqual(meta.lastAction, { action: 'diagnoseNow', outcome: 'ok' })

  h.config.resetCountersNow = true
  await h.controller.refresh('settings')
  meta = JSON.parse(h.config.statusMetaJson)
  assert.deepEqual(meta.lastAction, { action: 'resetCountersNow', outcome: 'ok' })
  h.controller.dispose()
})

test('previewToneRequest plays the requested tone without re-probing helper auth and clears itself', async () => {
  const h = createHarness()
  await h.controller.refresh('activate')
  assert.equal(h.getAuthProbes(), 1)

  h.config.previewToneRequest = 'Submarine'
  await h.controller.refresh('settings')
  assert.deepEqual(h.previews, ['Submarine'])
  assert.equal(h.config.previewToneRequest, '')
  assert.equal(h.getAuthProbes(), 1)
  const meta = JSON.parse(h.config.statusMetaJson)
  assert.deepEqual(meta.lastAction, { action: 'previewTone', outcome: 'ok' })
  h.controller.dispose()
})

test('history records sessionId by default and omits it when redactDetails is enabled', async () => {
  const h = createHarness()
  await h.controller.announceApproval({
    callId: 'hist-1',
    toolName: 'bash',
    agent: { id: 'session-visible' },
  })
  assert.equal(h.getState().history[0].sessionId, 'session-visible')

  h.config.redactDetails = true
  await h.controller.announceApproval({
    callId: 'hist-2',
    toolName: 'bash',
    agent: { id: 'session-hidden' },
  })
  assert.equal('sessionId' in h.getState().history[0], false)
  h.controller.dispose()
})

test('banner MUTE_10M action mutes the originating session for 10 minutes without focusing DSH and can be cleared', async () => {
  const h = createHarness()
  const firstId = await h.controller.announceApproval({
    callId: 'mute-1',
    toolName: 'bash',
    agent: { id: 'session-noisy' },
  })
  assert.equal(firstId, 'notif-1')

  // Quick action mutes the session without publishing a focusRequest.
  assert.equal(h.controller.handleClick(firstId, 'MUTE_10M'), true)
  assert.equal(h.config.focusRequest, '')
  assert.equal(h.controller.getSnapshot().mutedSessionsCount, 1)

  // Subsequent notifications for the muted session are skipped; other sessions still deliver.
  const mutedAttempt = await h.controller.announceApproval({
    callId: 'mute-2',
    toolName: 'bash',
    agent: { id: 'session-noisy' },
  })
  assert.equal(mutedAttempt, '')
  assert.match(h.controller.getSnapshot().lastSkip, /临时静音|temporarily muted/u)

  const otherId = await h.controller.announceApproval({
    callId: 'mute-other',
    toolName: 'bash',
    agent: { id: 'session-quiet' },
  })
  assert.equal(otherId, 'notif-2')

  // Self-check bypasses session mutes.
  const tested = await h.controller.runTest()
  assert.equal(tested.ok, true)

  // Settings action clears all temporary mutes immediately.
  h.config.clearMutedSessionsNow = true
  await h.controller.refresh('settings')
  assert.equal(h.config.clearMutedSessionsNow, false)
  assert.equal(h.controller.getSnapshot().mutedSessionsCount, 0)
  const meta = JSON.parse(h.config.statusMetaJson)
  assert.equal(meta.mutedSessionsCount, 0)
  assert.deepEqual(meta.lastAction, { action: 'clearMutedSessionsNow', outcome: 'ok' })

  const unmutedId = await h.controller.announceApproval({
    callId: 'mute-3',
    toolName: 'bash',
    agent: { id: 'session-noisy' },
  })
  assert.equal(unmutedId, 'notif-4')
  h.controller.dispose()
})

test('temporary session mutes expire automatically after 10 minutes', async () => {
  const h = createHarness()
  const id = await h.controller.announceApproval({
    callId: 'expire-1',
    toolName: 'bash',
    agent: { id: 'session-expiring' },
  })
  assert.equal(h.controller.handleClick(id, 'MUTE_10M'), true)
  assert.equal(h.controller.getSnapshot().mutedSessionsCount, 1)

  // Advance clock past 10 minutes.
  h.setNow(h.getNow() + 10 * 60 * 1000 + 1)
  assert.equal(h.controller.getSnapshot().mutedSessionsCount, 0)
  const resumed = await h.controller.announceApproval({
    callId: 'expire-2',
    toolName: 'bash',
    agent: { id: 'session-expiring' },
  })
  assert.equal(resumed, 'notif-2')
  h.controller.dispose()
})

test('clickTargets expire after 24 hours TTL', async () => {
  const h = createHarness()
  const id = await h.controller.announceApproval({
    callId: 'ttl-1',
    toolName: 'bash',
    agent: { id: 'session-old' },
  })
  assert.equal(h.controller.handleClick(id), true)

  h.setNow(h.getNow() + 24 * 60 * 60 * 1000 + 1)
  assert.equal(h.controller.handleClick(id), false)
  h.controller.dispose()
})

test('coalesced finishes filter out muted sessions without swallowing unmuted ones', async () => {
  const h = createHarness()
  const mutedId = await h.controller.announceApproval({
    callId: 'cf-mute',
    toolName: 'bash',
    agent: { id: 'session-muted' },
  })
  assert.equal(h.controller.handleClick(mutedId, 'MUTE_10M'), true)

  // Case 1: muted finishes before unmuted -> only unmuted is delivered.
  h.controller.onSessionStatus('session-muted', true)
  h.controller.onSessionStatus('session-open-1', true)
  h.controller.onSessionStatus('session-muted', false)
  h.controller.onSessionStatus('session-open-1', false)
  await h.controller.flushFinishes()
  let last = h.deliveries.at(-1)
  assert.equal(h.controller.handleClick(last.id), true)
  assert.equal(JSON.parse(h.config.focusRequest).sessionId, 'session-open-1')
  assert.equal(h.getState().finishes, 1)

  // Case 2: unmuted finishes before muted -> muted must NOT swallow unmuted.
  h.setNow(h.getNow() + 10000)
  h.controller.onSessionStatus('session-open-2', true)
  h.controller.onSessionStatus('session-muted', true)
  h.controller.onSessionStatus('session-open-2', false)
  h.controller.onSessionStatus('session-muted', false)
  await h.controller.flushFinishes()
  last = h.deliveries.at(-1)
  assert.equal(h.controller.handleClick(last.id), true)
  assert.equal(JSON.parse(h.config.focusRequest).sessionId, 'session-open-2')
  assert.equal(h.getState().finishes, 2)

  // Case 3: session enters batch and gets muted before flush -> skipped cleanly.
  h.setNow(h.getNow() + 10000)
  const lateMuteId = await h.controller.announceApproval({
    callId: 'cf-late-mute',
    toolName: 'bash',
    agent: { id: 'session-late' },
  })
  const deliveriesBefore = h.deliveries.length
  h.controller.onSessionStatus('session-late', true)
  h.controller.onSessionStatus('session-late', false)
  assert.equal(h.controller.handleClick(lateMuteId, 'MUTE_10M'), true)
  await h.controller.flushFinishes()
  assert.equal(h.deliveries.length, deliveriesBefore)
  assert.match(h.controller.getSnapshot().lastSkip, /临时静音|temporarily muted/u)
  h.controller.dispose()
})

test('deliver receives active clientLocale for localized banner quick actions', async () => {
  const h = createHarness({ config: { clientLocale: 'zh' } })
  await h.controller.announceApproval({ callId: 'loc-zh', toolName: 'bash', agent: { id: 's-1' } })
  assert.equal(h.deliveries.at(-1).options.locale, 'zh')

  h.config.clientLocale = 'en'
  await h.controller.announceApproval({ callId: 'loc-en', toolName: 'bash', agent: { id: 's-2' } })
  assert.equal(h.deliveries.at(-1).options.locale, 'en')
  h.controller.dispose()
})

test('dsh_approval_notify tool reports mutedSessionsCount in schema output and rendered text', async () => {
  const h = createHarness()
  const tool = createToolDefinition({
    controller: h.controller,
    read: key => h.config[key],
    isSupported: () => true,
    getFrontmost: async () => ({ bundleId: 'com.apple.Terminal', name: 'Terminal' }),
    refreshHelperAuthorization: async () => 'authorized',
    helperAuthorization: () => 'authorized',
  })
  const id = await h.controller.announceApproval({
    callId: 'tool-mute-1',
    toolName: 'bash',
    agent: { id: 'session-tool-muted' },
  })
  assert.equal(h.controller.handleClick(id, 'MUTE_10M'), true)

  const result = await tool.execute({ action: 'status' })
  assert.equal(result.mutedSessionsCount, 1)
  const rendered = tool.output.render({ action: 'status' }, result)
  assert.match(rendered[0].text, /已临时静音 1 个会话|1 session\(s\) temporarily muted/u)
  h.controller.dispose()
})
