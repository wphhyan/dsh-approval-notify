/**
 * Notification controller — pure orchestration decoupled from Cordis so every
 * event path (approval, question, finish batching, error throttling, quiet
 * hours, self-check, reset) can be unit-tested end-to-end with injectable deps.
 */

import { TONES, resolveTone, truncate } from './notify.js'
import { appendHistory } from './state.js'
import { fmt, texts } from './messages.js'
import { finishContent, finishSkipReason } from './finish.js'
import { sessionLabel } from './session.js'
import { evaluateErrorThrottle, shouldSuppressFinishAfterError } from './error-policy.js'
import { configInputSignature, hasPendingAction, shouldSkipSettingsRefresh } from './refresh-policy.js'
import { isInQuietHours } from './quiet-hours.js'
import { clampNumber, clock, duration, formatLastEvent, formatSoundLabel, resolveQuietMode } from './format.js'

const DEDUPE_MS = 3000
const FINISH_QUIET_MS = 5000
const FINISH_COALESCE_MS = 4000
const IDLE_SECONDS = 60
const ERROR_SESSION_QUIET_MS = 5 * 60 * 1000
const ERROR_GLOBAL_WINDOW_MS = 10 * 60 * 1000
const ERROR_GLOBAL_MAX = 3
const SCHEDULED_PREFIX = 'dsh-automation-session-'

const COUNTERS = {
  审批: 'approvals',
  提问: 'questions',
  完成: 'finishes',
  出错: 'errors',
}

/**
 * Whether a Session was started by a scheduled task rather than by the user.
 * @param {string} sessionId
 * @returns {boolean}
 */
export function isScheduledRun(sessionId) {
  return sessionId.startsWith(SCHEDULED_PREFIX)
}

/**
 * Create the Host notification controller.
 * @param {object} deps - injectable runtime dependencies.
 */
export function createController(deps) {
  const {
    read,
    writeConfig,
    deliver,
    dismiss,
    getFrontmost,
    getDshIsFrontmost,
    getIdleSeconds,
    readState,
    writeState,
    resetState,
    refreshHelperAuthorization,
    requestAuthorization,
    openNotificationSettings,
    guiUrl,
    isSupported,
    helperAvailable,
    helperAuthorization,
    trace,
    bundleId,
    now = () => Date.now(),
  } = deps

  /** @type {Map<string, number>} */
  const recent = new Map()
  /** @type {Map<string, string>} */
  const labels = new Map()
  /** @type {Map<string, number>} */
  const runningSince = new Map()
  /** @type {Map<string, number>} */
  const lastErrorSeenAt = new Map()
  /** @type {Map<string, number>} */
  const lastErrorNotifiedAt = new Map()
  /** @type {number[]} */
  const errorNoticeTimes = []
  /** Notification identifier → the session that produced it, for click-through navigation. */
  const clickTargets = new Map()

  const rememberClickTarget = (identifier, sessionId, kind) => {
    if (typeof identifier !== 'string' || identifier === '' || typeof sessionId !== 'string' || sessionId === '') return
    clickTargets.delete(identifier)
    clickTargets.set(identifier, { sessionId, kind, at: now() })
    while (clickTargets.size > 400) {
      const oldest = clickTargets.keys().next().value
      if (oldest === undefined) break
      clickTargets.delete(oldest)
    }
    trace(`click target ${identifier} -> ${sessionId} (${kind})`)
  }

  let state = readState()
  let lastBanner = ''
  let lastError = ''
  let lastSkip = ''
  let lastChannel = ''
  let lastHelper = ''
  let busy = false
  let pendingRefresh = ''
  let lastPublishAt = 0
  let lastInputSignature = ''
  /** @type {{ id: string, label: string, startedAt: number, endedAt: number }[]} */
  let finishBatch = []
  let finishTimer
  let publishQueue = Promise.resolve()
  let timer

  const cap = map => {
    while (map.size > 400) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  const language = () => (read('clientLocale') === 'zh' ? 'zh' : 'en')
  const text = () => texts(language())
  const lastEvent = () => formatLastEvent(state, text())
  const clickReady = () => read('clickable') === true && helperAvailable() && helperAuthorization() === 'authorized'
  const quietMode = () => resolveQuietMode(read)
  const idleThreshold = () => clampNumber(read('idleSeconds'), 15, 3600, IDLE_SECONDS)
  const finishWindow = () => clampNumber(read('finishCoalesceMs'), 500, 30000, FINISH_COALESCE_MS)
  const errorQuietMs = () => clampNumber(read('errorSessionQuietMinutes'), 1, 60, ERROR_SESSION_QUIET_MS / 60000) * 60000
  const errorWindowMs = () => clampNumber(read('errorGlobalWindowMinutes'), 1, 120, ERROR_GLOBAL_WINDOW_MS / 60000) * 60000
  const errorLimit = () => Math.round(clampNumber(read('errorGlobalMax'), 1, 20, ERROR_GLOBAL_MAX))

  const channels = () => {
    const t = text()
    const list = []
    if (read('approvals') === true) list.push(t.kindApproval)
    if (read('questions') === true) list.push(t.kindQuestion)
    if (read('finishes') === true) list.push(t.kindFinish)
    if (read('errors') === true) list.push(t.kindError)
    return list
  }

  const statusLine = () => {
    const t = text()
    const total = Number(state.approvals ?? 0) + Number(state.questions ?? 0)
      + Number(state.finishes ?? 0) + Number(state.errors ?? 0)
    if (!isSupported()) return t.statusUnsupported
    if (read('enabled') !== true) return fmt(t.statusDisabled, { total })
    const active = channels()
    if (active.length === 0) return t.statusNoChannels
    const last = lastEvent() === '' ? t.statusNever : lastEvent()
    return fmt(t.statusActive, {
      channels: active.join(' + '),
      approvals: Number(state.approvals ?? 0),
      questions: Number(state.questions ?? 0),
      finishes: Number(state.finishes ?? 0),
      errors: Number(state.errors ?? 0),
      last,
      click: clickReady() ? t.clickOn : t.clickOff,
    })
  }

  const detailLine = async () => {
    const t = text()
    const parts = []
    const clickable = read('clickable') === true
    if (clickable && helperAvailable()) {
      const auth = helperAuthorization()
      const authorization = auth === 'authorized' ? t.authAllowed
        : auth === 'denied' ? t.authDenied
          : auth === 'notDetermined' ? t.authNotDetermined
            : t.authUnknown
      parts.push(fmt(t.detailHelper, { auth: authorization }))
    } else if (clickable) {
      parts.push(t.detailHelperMissing)
    } else {
      parts.push(t.detailOsascript)
    }
    if (lastHelper === 'unauthorized') parts.push(t.detailLastUnauthorized)
    else if (lastHelper === 'denied') parts.push(t.detailLastDenied)
    if (read('autoDismiss') !== false) parts.push(t.detailAutoDismissOn)
    if (read('quietHoursEnabled') === true) {
      parts.push(fmt(t.detailQuietHoursOn, {
        start: String(read('quietHoursStart') ?? '23:00'),
        end: String(read('quietHoursEnd') ?? '08:00'),
      }))
    }
    if (read('scheduled') !== true) parts.push(t.detailScheduledOff)
    if (read('redactDetails') === true) parts.push(t.detailRedacted)
    parts.push(read('sound') === true ? t.detailSoundOn : t.detailSoundOff)
    if (lastChannel !== '') {
      parts.push(fmt(t.detailChannelUsed, { channel: lastChannel === 'helper' ? 'DSH Notify' : 'osascript' }))
    }
    const app = await getFrontmost()
    const appName = app.name === '' ? (app.bundleId === '' ? t.authUnknown : app.bundleId) : app.name
    const mode = quietMode()
    if (mode === 'idle') {
      parts.push(fmt(t.detailFrontmostIdle, { app: appName, idle: Math.round(await getIdleSeconds()), threshold: idleThreshold() }))
    } else if (mode === 'focused') {
      parts.push(fmt(t.detailFrontmostFocus, { app: appName }))
    } else {
      parts.push(fmt(t.detailFrontmostPlain, { app: appName }))
    }
    if (lastBanner !== '') parts.push(fmt(t.detailBanner, { banner: lastBanner }))
    if (lastSkip !== '') parts.push(fmt(t.detailSkip, { skip: lastSkip }))
    if (lastError !== '') parts.push(fmt(t.detailError, { error: lastError }))
    parts.push(t.detailApprovalHint)
    return parts.join(' · ').slice(0, 1000)
  }

  const historyJson = () => JSON.stringify(state.history ?? [])

  const publishNow = async (message, options = {}) => {
    const status = `${statusLine()}${message === undefined || message === '' ? '' : ` ${message}`}`
    const details = await detailLine()
    const history = historyJson()
    if (read('status') === status && read('details') === details && read('historyJson') === history) return
    if (options.force !== true && now() - lastPublishAt < 15000) return
    const written = await writeConfig({ status, details, historyJson: history })
    if (written) lastPublishAt = now()
  }

  const publish = (message, options = {}) => {
    const task = publishQueue.then(() => publishNow(message, options))
    publishQueue = task.catch(() => {})
    return task
  }

  const send = async (kind, message, tone, count = 1, sessionId = '') => {
    const t = text()
    if (!isSupported()) {
      const unsupported = t.statusUnsupported
      return { ok: false, banner: unsupported, sound: t.soundOff, error: unsupported }
    }
    if (kind !== '自检') {
      const start = String(read('quietHoursStart') ?? '23:00')
      const end = String(read('quietHoursEnd') ?? '08:00')
      if (isInQuietHours({ enabled: read('quietHoursEnabled') === true, start, end, now: new Date(now()) })) {
        lastSkip = fmt(t.skipQuietHours, { start, end })
        return { ok: false, skipped: 'quietHours', banner: lastSkip, sound: t.soundOff, channel: 'none', helper: '', confirmed: false }
      }
    }
    const outcome = await deliver(message, {
      sound: read('sound') === true,
      tone,
      click: read('clickable') === true,
      fallbackOsascript: read('osascriptFallback') === true,
      bundleId,
      focusUrl: 'dsh://open',
      url: guiUrl(),
    })
    if (outcome.ok && outcome.channel === 'helper' && typeof outcome.identifier === 'string' && outcome.identifier !== '' && typeof sessionId === 'string' && sessionId !== '') {
      rememberClickTarget(outcome.identifier, sessionId, kind)
    }
    const soundLabel = formatSoundLabel(outcome, t, fmt)
    lastChannel = outcome.channel
    lastHelper = outcome.helper ?? ''
    const timestamp = new Date(now()).toISOString()
    lastBanner = outcome.banner === 'submitted'
      ? fmt(t.submittedAt, { time: clock(timestamp) })
      : outcome.banner
    lastError = outcome.ok ? '' : String(outcome.banner)
    trace(`notify(${kind}) banner=${outcome.banner} sound=${soundLabel} title=${message.title}`)
    const counter = COUNTERS[kind]
    if (outcome.ok && outcome.confirmed !== false && counter !== undefined) {
      const label = message.subtitle ?? truncate(message.body, 24)
      state = writeState({
        lastKind: kind,
        lastAt: timestamp,
        lastLabel: label,
        lastBanner,
        [counter]: Number(state[counter] ?? 0) + count,
        history: appendHistory(state.history, {
          kind,
          at: timestamp,
          label,
          channel: outcome.channel,
        }),
      })
      void publish().catch(error => trace(`publish after notify failed: ${error?.stack ?? String(error)}`))
    }
    return outcome.ok
      ? { ok: true, banner: outcome.banner, sound: soundLabel, channel: outcome.channel, helper: outcome.helper, confirmed: outcome.confirmed, identifier: outcome.identifier }
      : { ok: false, banner: outcome.banner, sound: soundLabel, channel: outcome.channel, helper: outcome.helper, confirmed: outcome.confirmed, error: lastError }
  }

  const suppressed = (key, window = DEDUPE_MS) => {
    const seen = recent.get(key)
    const current = now()
    if (seen !== undefined && current - seen < window) return true
    recent.set(key, current)
    if (recent.size > 96) {
      const oldest = [...recent.entries()].sort((left, right) => left[1] - right[1])[0]
      if (oldest !== undefined) recent.delete(oldest[0])
    }
    return false
  }

  const announceApproval = async request => {
    if (read('enabled') !== true || read('approvals') !== true) return ''
    if (suppressed(`approval:${String(request?.callId ?? request?.toolName ?? 'unknown')}`)) return ''
    const t = text()
    const tool = typeof request?.toolName === 'string' && request.toolName !== '' ? request.toolName : t.genericTool
    const display = request?.displayReason
    const preferred = language() === 'zh' ? display?.zh : display?.en
    const fallback = language() === 'zh' ? display?.en : display?.zh
    const reason = typeof preferred === 'string' && preferred !== ''
      ? preferred
      : typeof fallback === 'string' && fallback !== ''
        ? fallback
        : typeof request?.reason === 'string' ? request.reason : ''
    const redact = read('redactDetails') === true
    const body = redact ? t.notifyApprovalPrivateBody : (reason === '' ? fmt(t.notifyApprovalBody, { tool }) : truncate(reason))
    const tone = resolveTone(read('toneApproval'), TONES.approval)
    const result = await send('审批', {
      title: t.notifyApprovalTitle,
      subtitle: redact ? undefined : truncate(tool, 60),
      body,
    }, tone, 1, String(request?.agent?.id ?? ''))
    return result.ok && typeof result.identifier === 'string' ? result.identifier : ''
  }

  const announceQuestion = async request => {
    if (read('enabled') !== true || read('questions') !== true) return ''
    const items = Array.isArray(request?.questions) ? request.questions : []
    if (items.length === 0) return ''
    if (suppressed(`question:${String(request?.wait?.callId ?? request?.timeout?.id ?? items[0]?.id ?? 'unknown')}`)) return ''
    const header = typeof items[0]?.header === 'string' && items[0].header !== '' ? items[0].header : undefined
    const body = truncate(items.map(item => (typeof item?.question === 'string' ? item.question : '')).filter(Boolean).join(' / '))
    if (body === '') return ''
    const t = text()
    const redact = read('redactDetails') === true
    const tone = resolveTone(read('toneQuestion'), TONES.question)
    const result = await send('提问', {
      title: t.notifyQuestionTitle,
      subtitle: redact || header === undefined ? undefined : truncate(header, 60),
      body: redact ? t.notifyQuestionPrivateBody : body,
    }, tone, 1, String(request?.agent?.id ?? ''))
    return result.ok && typeof result.identifier === 'string' ? result.identifier : ''
  }

  const dismissIfEnabled = identifier => {
    if (typeof identifier !== 'string' || identifier === '') return false
    if (read('autoDismiss') === false) return false
    const result = dismiss(identifier)
    clickTargets.delete(identifier)
    return result
  }

  /**
   * Resolve a native banner click into a renderer navigation request.
   * The helper only knows the notification identifier; the Host owns the
   * identifier → session mapping and publishes it through the volatile
   * `focusRequest` config field consumed by client.js.
   * @param {string} identifier - notification request identifier written by the helper.
   * @returns {boolean} whether a live target was found and a request queued.
   */
  const handleClick = identifier => {
    const id = typeof identifier === 'string' ? identifier.trim() : ''
    const target = clickTargets.get(id)
    if (target === undefined) {
      trace(`helper click ignored: no live session target for ${id || '(empty)'}`)
      return false
    }
    const nonce = `f-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const payload = JSON.stringify({ v: 1, nonce, sessionId: target.sessionId, kind: target.kind, at: new Date(now()).toISOString() })
    trace(`helper click ${id} -> focusRequest ${nonce} session ${target.sessionId} (${target.kind})`)
    void Promise.resolve(writeConfig({ focusRequest: payload }))
      .then(written => { if (written === false) trace('focusRequest write returned false') })
      .catch(error => trace(`focusRequest write failed: ${error?.stack ?? String(error)}`))
    return true
  }

  const rememberSession = summary => {
    const id = String(summary?.sessionId ?? '')
    if (id === '') return
    if (summary?.origin === 'subagent' || summary?.parentSessionId !== undefined) {
      labels.delete(id)
      return
    }
    labels.set(id, sessionLabel(id, summary?.cwd))
    cap(labels)
  }

  const seedAgents = agents => {
    for (const agent of agents ?? []) {
      const id = String(agent?.id ?? '')
      if (id === '') continue
      if (agent?.origin === 'subagent' || agent?.parentSessionId !== undefined) continue
      labels.set(id, sessionLabel(id, agent?.cwd))
    }
  }

  const removeSession = sessionId => {
    const id = String(sessionId ?? '')
    if (id === '') return
    labels.delete(id)
    runningSince.delete(id)
    lastErrorSeenAt.delete(id)
    lastErrorNotifiedAt.delete(id)
  }

  const flushFinishes = async () => {
    if (finishBatch.length === 0) return
    const items = finishBatch
    finishBatch = []
    if (read('enabled') !== true || read('finishes') !== true) return
    const t = text()
    const mode = quietMode()
    const idle = mode === 'idle' ? await getIdleSeconds() : 0
    const focused = mode === 'focused' ? await getDshIsFrontmost() : false
    const skip = finishSkipReason({
      mode,
      idleSeconds: idle,
      idleThreshold: idleThreshold(),
      focused,
    })
    if (skip === 'idle') {
      lastSkip = fmt(t.skipIdle, { idle: Math.round(idle) })
      return
    }
    if (skip === 'focused') {
      lastSkip = fmt(t.skipFocused, { time: clock(new Date(now()).toISOString()) })
      return
    }
    lastSkip = ''
    const content = finishContent(items, {
      t,
      fmt,
      language: language(),
      formatDuration: milliseconds => duration(milliseconds, t, fmt),
      redact: read('redactDetails') === true,
    })
    const tone = resolveTone(read('toneFinish'), TONES.finish)
    // A coalesced banner can cover several sessions; clicking it reveals the most recently finished one.
    const targetSessionId = items.length > 0 ? String(items[items.length - 1].id) : ''
    await send('完成', content, tone, content.count, targetSessionId)
  }

  const onSessionStatus = (sessionId, running) => {
    const id = String(sessionId ?? '')
    if (id === '') return
    if (isScheduledRun(id) && read('scheduled') !== true) return
    if (running === true) {
      runningSince.set(id, now())
      cap(runningSince)
      return
    }
    const started = runningSince.get(id)
    runningSince.delete(id)
    if (started === undefined) return
    if (read('enabled') !== true || read('finishes') !== true) return
    if (suppressed(`finish:${id}`, FINISH_QUIET_MS)) return
    if (shouldSuppressFinishAfterError({ now: now(), lastErrorSeenAt: lastErrorSeenAt.get(id) ?? 0 })) {
      lastSkip = text().skipAfterError
      return
    }
    const label = labels.get(id) ?? id.slice(0, 12)
    finishBatch.push({ id, label, startedAt: started, endedAt: now() })
    if (finishBatch.length > 20) {
      if (finishTimer !== undefined) {
        clearTimeout(finishTimer)
        finishTimer = undefined
      }
      void flushFinishes().catch(error => trace(`finish notify failed: ${error?.stack ?? String(error)}`))
      return
    }
    if (finishTimer === undefined) {
      finishTimer = setTimeout(() => {
        finishTimer = undefined
        void flushFinishes().catch(error => trace(`finish notify failed: ${error?.stack ?? String(error)}`))
      }, finishWindow())
    }
  }

  const onSessionError = (sessionId, message) => {
    const id = String(sessionId ?? '')
    if (id === '') return
    if (isScheduledRun(id) && read('scheduled') !== true) return
    const current = now()
    lastErrorSeenAt.set(id, current)
    cap(lastErrorSeenAt)
    if (read('enabled') !== true || read('errors') !== true) return
    if (suppressed(`error:${id}`)) return
    const throttled = evaluateErrorThrottle({
      now: current,
      lastNotifiedAt: lastErrorNotifiedAt.get(id) ?? 0,
      recentNoticeTimes: errorNoticeTimes,
      sessionQuietMs: errorQuietMs(),
      globalWindowMs: errorWindowMs(),
      globalMax: errorLimit(),
    })
    errorNoticeTimes.length = 0
    errorNoticeTimes.push(...throttled.nextNoticeTimes)
    if (!throttled.allowed) {
      lastSkip = throttled.reason === 'session'
        ? fmt(text().skipSessionError, { minutes: Math.round(errorQuietMs() / 60000) })
        : fmt(text().skipErrorCap, { max: errorLimit(), minutes: Math.round(errorWindowMs() / 60000) })
      return
    }
    lastErrorNotifiedAt.set(id, current)
    cap(lastErrorNotifiedAt)
    const label = labels.get(id) ?? id.slice(0, 12)
    const t = text()
    const redact = read('redactDetails') === true
    const body = redact ? t.errorPrivateBody
      : truncate(typeof message === 'string' && message !== '' ? message : t.errorFallbackBody)
    const tone = resolveTone(read('toneError'), TONES.error)
    void send('出错', {
      title: t.notifyErrorTitle,
      subtitle: redact ? undefined : truncate(label, 60),
      body,
    }, tone, 1, id)
      .catch(error => trace(`error notify failed: ${error?.stack ?? String(error)}`))
  }

  const runTest = async () => {
    const t = text()
    const outcome = await send('自检', {
      title: t.testTitle,
      subtitle: t.testSubtitle,
      body: t.testBody,
    }, TONES.test)
    const message = !outcome.ok
      ? fmt(t.testFailed, { reason: String(outcome.banner) })
      : outcome.channel === 'helper'
        ? (outcome.confirmed === false ? t.testHelperPending : t.testHelperConfirmed)
        : outcome.helper === 'unauthorized' ? t.testUnauthorized
          : outcome.helper === 'denied' ? t.testDenied
            : t.testFallback
    return { ...outcome, message }
  }

  const runDiagnose = async () => {
    const t = text()
    const outcome = await runTest()
    const app = await getFrontmost()
    const front = app.name === '' ? (app.bundleId === '' ? t.authUnknown : app.bundleId) : app.name
    return fmt(t.diagnoseLine, { message: outcome.message, front, sound: outcome.sound })
  }

  const refresh = async reason => {
    if (busy) {
      pendingRefresh = reason
      return
    }
    busy = true
    try {
      const anyAction = hasPendingAction(read)
      const currentSignature = configInputSignature(read)
      if (shouldSkipSettingsRefresh({
        reason,
        anyAction,
        previousSignature: lastInputSignature,
        currentSignature,
      })) {
        return
      }
      lastInputSignature = currentSignature
      await refreshHelperAuthorization()
      if (read('refreshNow') === true) {
        await writeConfig({
          refreshNow: false,
          status: statusLine(),
          details: await detailLine(),
          historyJson: historyJson(),
        })
        return
      }
      if (read('testNow') === true) {
        const outcome = await runTest()
        await writeConfig({
          testNow: false,
          status: `${statusLine()} ${outcome.message}`,
          details: await detailLine(),
          historyJson: historyJson(),
        })
        return
      }
      if (read('diagnoseNow') === true) {
        const message = await runDiagnose()
        const t = text()
        const ok = lastError === ''
        await writeConfig({
          diagnoseNow: false,
          status: `${statusLine()} ${ok ? t.selfCheckPass : t.selfCheckFail}`,
          details: `${message} · ${await detailLine()}`.slice(0, 1000),
          historyJson: historyJson(),
        })
        return
      }
      if (read('authorizeNow') === true) {
        const result = await requestAuthorization(10000)
        const authorization = result.outcome === 'granted'
          ? 'authorized'
          : result.outcome === 'denied'
            ? 'denied'
            : await refreshHelperAuthorization()
        const t = text()
        const outcome = result.outcome === 'missing'
          ? t.authMissingHelper
          : authorization === 'authorized'
            ? t.authRequestAllowed
            : authorization === 'denied'
              ? t.authRequestDenied
              : t.authRequestPending
        await writeConfig({
          authorizeNow: false,
          status: `${statusLine()} ${outcome}`,
          details: await detailLine(),
          historyJson: historyJson(),
        })
        return
      }
      if (read('openSettingsNow') === true) {
        const opened = await openNotificationSettings()
        await writeConfig({
          openSettingsNow: false,
          status: `${statusLine()} ${opened ? text().openSettingsOk : text().openSettingsFail}`,
          details: await detailLine(),
          historyJson: historyJson(),
        })
        return
      }
      if (read('resetCountersNow') === true) {
        state = resetState()
        lastBanner = ''
        lastSkip = ''
        lastError = ''
        await writeConfig({
          resetCountersNow: false,
          status: `${statusLine()} ${text().resetCountersDone}`,
          details: await detailLine(),
          historyJson: historyJson(),
        })
        return
      }
      await publish(undefined, { force: true })
    } catch (error) {
      trace(`refresh(${reason}) failed: ${error?.stack ?? String(error)}`)
    } finally {
      busy = false
      if (pendingRefresh !== '') {
        const queued = pendingRefresh
        pendingRefresh = ''
        schedule(queued)
      }
    }
  }

  const schedule = reason => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      void refresh(reason)
    }, 150)
  }

  const dispose = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (finishTimer !== undefined) clearTimeout(finishTimer)
    finishTimer = undefined
    clickTargets.clear()
  }

  const getSnapshot = () => ({
    state,
    quietMode: quietMode(),
    idleSeconds: Math.round(idleThreshold()),
    clickReady: clickReady(),
    lastEvent: lastEvent(),
    lastSkip,
    lastError,
  })

  return {
    announceApproval,
    announceQuestion,
    handleClick,
    dismissIfEnabled,
    rememberSession,
    seedAgents,
    removeSession,
    onSessionStatus,
    onSessionError,
    flushFinishes,
    runTest,
    runDiagnose,
    refresh,
    schedule,
    publish,
    statusLine,
    detailLine,
    text,
    getSnapshot,
    dispose,
  }
}
