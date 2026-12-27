/**
 * macOS notification delivery for this plugin.
 *
 * Two channels, one of them able to handle a click:
 *
 * - **DSH Notify helper** (`helper/DSHNotify.app`): a tiny app bundle built from
 *   `helper/dsh-notify.m` that posts the banner from its own identity, keeps a
 *   run loop alive, and on click activates the DSH desktop app (or opens the
 *   advertised web GUI URL when only `dsh web` runs). Notification permission is
 *   requested only explicitly via `--request` from the settings page.
 * - **`osascript` fallback**: always available, but macOS attributes the banner
 *   to Script Editor and a scripted banner has no click handler.
 *
 * `sound name` is part of the request on both channels, so the system owns the
 * audio and a plugin-side timeout can never truncate it. macOS does not report
 * whether a banner was presented, only that the request was accepted; the
 * settings page says "submitted" instead of pretending the banner appeared.
 */

import { spawn, spawnSync } from 'node:child_process'
import { runCommand } from './exec.js'
import { getCustomPlatformAdapter, isPlatformSupported } from './platform.js'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Scripted notification entry point. */
const OSASCRIPT = '/usr/bin/osascript'

/** Alert-tone player, used only when the scripted banner itself fails. */
const AFPLAY = '/usr/bin/afplay'

/** Default alert tone when the requested tone file is unavailable. */
const SOUND_FILE = '/System/Library/Sounds/Glass.aiff'
const SYSTEM_SOUNDS_DIR = '/System/Library/Sounds'

/** Recent helper refusal, so a denied channel is not re-probed on every event. */
let helperRefusal = { at: 0, value: '' }

/** Cached `--status` answer; authorization only changes by user action or System Settings. */
let authorizationCache = { at: 0, value: 'unknown' }

/** The helper app bundle and the executable shipped inside this package. */
const HELPER_APP = fileURLToPath(new URL('../helper/DSHNotify.app', import.meta.url))
const HELPER_BINARY = path.join(HELPER_APP, 'Contents', 'MacOS', 'dsh-notify')

/**
 * A stable copy of the helper under Application Support.
 *
 * `node_modules` is replaced on every plugin upgrade and removed on uninstall;
 * notifications from the previous version then point at a bundle that no longer
 * exists. A copy with the same bundle id in Application Support survives
 * upgrades, so LaunchServices always has a launchable app for the click.
 */
const APP_SUPPORT = path.join(os.homedir(), 'Library', 'Application Support', 'dsh-approval-notify')
const STABLE_APP = path.join(APP_SUPPORT, 'DSHNotify.app')
const STABLE_BINARY = path.join(STABLE_APP, 'Contents', 'MacOS', 'dsh-notify')
/** Append-only click records written by the helper; tailed by lib/click-bridge.js. */
export const CLICK_EVENTS_FILE = path.join(APP_SUPPORT, 'clicks.jsonl')
/** Private command spool directory drained by the single-instance helper daemon. */
export const HELPER_INBOX_DIR = path.join(APP_SUPPORT, 'inbox')
/** Private report directory watched by `launchApp` / `sendToDaemon` (0700). */
export const HELPER_REPORTS_DIR = path.join(APP_SUPPORT, 'reports')
/** Persisted web GUI URL (0600) for cold-click recovery. */
export const LAST_URL_FILE = path.join(APP_SUPPORT, 'last-url.txt')
const DAEMON_IDLE_SECONDS = 120
const DAEMON_WARM_WINDOW_MS = 90_000
let lastDaemonAckAt = 0
let daemonCommandSeq = 0
const VERSION_FILE = path.join(STABLE_APP, 'dsh-version.txt')
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister'
const PACKAGE_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version ?? '0'
  } catch {
    return '0'
  }
})()

/** Whether the stable copy has already been prepared in this process. */
let helperChecked = false
let helperReady = false

/**
 * Prepare (copy + register) the stable helper copy once per process.
 * @returns {boolean} true when the stable binary exists.
 */
function ensureHelper() {
  if (!isSupported()) return false
  if (helperChecked) return helperReady
  if (!existsSync(HELPER_BINARY)) return false
  try {
    const binaryStat = statSync(HELPER_BINARY)
    const fingerprint = `${PACKAGE_VERSION}:${String(binaryStat.size)}:${String(Math.round(binaryStat.mtimeMs))}`
    let installed = '0'
    try { installed = readFileSync(VERSION_FILE, 'utf8').trim() } catch {}
    if (installed !== fingerprint) {
      mkdirSync(APP_SUPPORT, { recursive: true })
      const suffix = `${String(process.pid)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const tempApp = path.join(APP_SUPPORT, `DSHNotify.app.tmp-${suffix}`)
      const backupApp = path.join(APP_SUPPORT, `DSHNotify.app.bak-${suffix}`)
      try {
        cpSync(HELPER_APP, tempApp, { recursive: true })
        try { spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', tempApp], { timeout: 2000 }) } catch {}
        writeFileSync(path.join(tempApp, 'dsh-version.txt'), `${fingerprint}\n`)
        if (existsSync(STABLE_APP)) renameSync(STABLE_APP, backupApp)
        renameSync(tempApp, STABLE_APP)
        if (existsSync(backupApp)) rmSync(backupApp, { recursive: true, force: true })
      } catch (error) {
        if (!existsSync(STABLE_APP) && existsSync(backupApp)) {
          try { renameSync(backupApp, STABLE_APP) } catch {}
        }
        rmSync(tempApp, { recursive: true, force: true })
        throw error
      }
      // Register the bundle only when the copy changed so subsequent startups
      // do not block the event loop with a synchronous lsregister call.
      spawnSync(LSREGISTER, ['-f', STABLE_APP], { timeout: 3000 })
      requestDaemonShutdown()
    }
    if (existsSync(STABLE_BINARY)) {
      helperChecked = true
      helperReady = true
    }
  } catch {}
  return helperReady
}

/** Path of the helper executable to run (stable copy when available). */
function helperBinary() {
  return ensureHelper() ? STABLE_BINARY : HELPER_BINARY
}

/** Path of the helper app bundle to launch (stable copy when available). */
function helperApp() {
  return ensureHelper() ? STABLE_APP : HELPER_APP
}

/** Longest body the notification banner keeps readable. */
const MAX_BODY = 180

/** Built-in macOS system alert tones selectable per event kind. */
const AVAILABLE_TONES = [
  'Glass',
  'Ping',
  'Tink',
  'Basso',
  'Hero',
  'Pop',
  'Purr',
  'Submarine',
  'Funk',
  'Frog',
  'Bottle',
  'Morse',
  'Sosumi',
  'Blow',
]

/** Tone used per event kind; every name ships with macOS. */
export const TONES = {
  approval: 'Glass',
  question: 'Ping',
  finish: 'Tink',
  error: 'Basso',
  test: 'Glass',
}

/**
 * Resolve one configured alert tone name (`'none'` mutes this event kind).
 * @param {unknown} configured - user-configured tone name.
 * @param {string} fallback - default tone when unset/invalid.
 * @returns {string} validated macOS tone name, or `''` for silent.
 */
export function resolveTone(configured, fallback) {
  if (configured === 'none') return ''
  if (typeof configured === 'string' && AVAILABLE_TONES.includes(configured)) return configured
  return fallback
}

/**
 * Flatten one line of arbitrary text for a notification banner.
 * @param {unknown} text - source text, possibly multi-line or empty.
 * @param {number} max - maximum characters kept.
 * @returns {string} single-line, trimmed, length-bounded text.
 */
export function truncate(text, max = MAX_BODY) {
  const flat = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, Math.max(0, max - 1))}…`
}

/**
 * Quote text for an AppleScript string literal.
 * @param {unknown} text - text to quote.
 * @returns {string} escaped text without the surrounding quotes.
 */
export function escapeAppleScript(text) {
  return String(text ?? '')
    .replace(/\\/gu, '\\\\')
    .replace(/"/gu, '\\"')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
}

/**
 * Build the AppleScript source for one notification.
 * @param {{ title: string, subtitle?: string, body: string, sound?: string }} message - content.
 * @returns {string} script source for `osascript -e`.
 */
export function notificationScript({ title, subtitle, body, sound }) {
  const parts = [
    `display notification "${escapeAppleScript(body)}"`,
    `with title "${escapeAppleScript(title)}"`,
  ]
  if (typeof subtitle === 'string' && subtitle !== '') parts.push(`subtitle "${escapeAppleScript(subtitle)}"`)
  if (typeof sound === 'string' && sound !== '') parts.push(`sound name "${escapeAppleScript(sound)}"`)
  return parts.join(' ')
}

/**
 * Run one short-lived command and report a readable error on failure.
 * @param {string} command - absolute executable path.
 * @param {string[]} args - arguments.
 * @param {number} timeoutMs - kill the child after this long.
 * @returns {Promise<{ ok: boolean, error?: string }>} outcome.
 */
async function run(command, args, timeoutMs = 6000) {
  const result = await runCommand(command, args, { timeoutMs, maxStderr: 4000 })
  if (result.ok) return { ok: true }
  const tail = result.stderr.trim().slice(0, 300)
  if (tail !== '' && result.error?.startsWith('exit ')) {
    return { ok: false, error: `${result.error}: ${tail}` }
  }
  return { ok: false, error: result.error ?? 'failed' }
}

/**
 * Run one short-lived command and capture stdout/stderr.
 * @param {string} command - absolute executable path.
 * @param {string[]} args - arguments.
 * @param {number} timeoutMs - kill the child after this long.
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, error?: string }>} outcome.
 */
function runCapture(command, args, timeoutMs = 1500) {
  return runCommand(command, args, { timeoutMs, maxStdout: 4000, maxStderr: 4000 })
}

/**
 * Launch the helper app through LaunchServices and wait for its report file.
 *
 * Spawning the helper executable directly leaves it as an anonymous process
 * (`anon<dsh-notify>` in RunningBoard). When the user clicks such a banner the
 * system cannot bring the anonymous process forward and CoreServicesUIAgent
 * reports `procNotFound` (-600), which surfaces as "DSHNotify.app can no longer
 * be opened". Going through `open -n -g -a` makes the helper a real background
 * app instance, so the notification response has a process to land on; the
 * helper writes its delivery result into `--report` because stdout is not
 * attached, and reads any credential-bearing web URL from a `0600` temp file.
 *
 * @param {string} appPath - helper .app bundle path.
 * @param {string[]} args - helper arguments (report and url-file paths are appended).
 * @param {number} timeoutMs - how long to wait for the report file.
 * @param {string} [url] - optional web GUI URL passed via a private temp file.
 * @returns {Promise<{ outcome: 'ok' | 'granted' | 'pending' | 'denied' | 'unauthorized' | 'error', error?: string }>} delivery report.
 */
/** Ensure the private report directory exists; fall back to `os.tmpdir()` on failure. */
function ensureReportsDir() {
  try {
    mkdirSync(HELPER_REPORTS_DIR, { recursive: true, mode: 0o700 })
    return HELPER_REPORTS_DIR
  } catch {
    return os.tmpdir()
  }
}

/**
 * Signal an already-running daemon to exit gracefully after upgrading `STABLE_APP`.
 * Never creates the inbox directory or spawns a new daemon.
 */
function requestDaemonShutdown() {
  lastDaemonAckAt = 0
  if (!existsSync(HELPER_INBOX_DIR)) return
  const suffix = `shutdown-${String(process.pid)}-${Date.now().toString(36)}`
  const tmpCmd = path.join(HELPER_INBOX_DIR, `.${suffix}.tmp`)
  const cmdFile = path.join(HELPER_INBOX_DIR, `${suffix}.json`)
  try {
    writeFileSync(tmpCmd, JSON.stringify({ type: 'shutdown' }), { mode: 0o600 })
    renameSync(tmpCmd, cmdFile)
  } catch {
    try { unlinkSync(tmpCmd) } catch {}
  }
}

function launchApp(appPath, args, timeoutMs, url) {
  return new Promise(resolve => {
    const suffix = `${String(process.pid)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const reportDir = ensureReportsDir()
    const report = path.join(reportDir, `dsh-notify-${suffix}.report`)
    let urlFile
    if (typeof url === 'string' && url !== '') {
      urlFile = path.join(reportDir, `dsh-notify-${suffix}.url`)
      try {
        writeFileSync(urlFile, url, { mode: 0o600 })
      } catch {
        urlFile = undefined
      }
    }
    let settled = false
    let watcher
    let fallbackTimer
    let timeoutTimer
    const cleanupFiles = () => {
      try { unlinkSync(report) } catch {}
      if (urlFile !== undefined) {
        try { unlinkSync(urlFile) } catch {}
      }
    }
    const finish = (outcome, error) => {
      if (settled) return
      settled = true
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer)
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
      try { watcher?.close() } catch {}
      cleanupFiles()
      if (outcome === 'pending') {
        const delayed = setTimeout(cleanupFiles, 5000)
        delayed.unref?.()
      }
      resolve(error === undefined ? { outcome } : { outcome, error })
    }
    const checkReport = () => {
      if (settled) return
      try {
        if (!existsSync(report)) return
        const text = readFileSync(report, 'utf8').trim()
        if (text.startsWith('ok')) finish('ok')
        else if (text.startsWith('granted')) finish('granted')
        else if (text.startsWith('unauthorized')) finish('unauthorized')
        else if (text.startsWith('denied')) finish('denied')
        else if (text.startsWith('error')) finish('error', text)
      } catch {}
    }
    const reportBase = path.basename(report)
    try {
      watcher = watch(reportDir, (_event, filename) => {
        if (filename === null || filename === undefined || filename === '' || filename === reportBase) {
          checkReport()
        }
      })
      watcher.on('error', () => {})
    } catch {}
    const helperArgs = [...args, '--report', report]
    if (urlFile !== undefined) helperArgs.push('--url-file', urlFile)
    let opener
    try {
      opener = spawn('/usr/bin/open', ['-n', '-g', '-a', appPath, '--args', ...helperArgs], {
        stdio: 'ignore',
      })
    } catch (error) {
      finish('error', String(error?.message ?? error))
      return
    }
    opener.on('error', error => finish('error', String(error?.message ?? error)))
    opener.on('exit', code => {
      if (code !== 0) finish('error', `open exit ${String(code)}`)
    })
    // Safety net in case fs.watch coalesced an event on a busy tmpdir.
    fallbackTimer = setTimeout(() => {
      checkReport()
      if (!settled) {
        fallbackTimer = setTimeout(checkReport, 600)
      }
    }, 250)
    timeoutTimer = setTimeout(() => {
      checkReport()
      finish('pending')
    }, timeoutMs)
  })
}

/**
 * Start the single-instance helper daemon via LaunchServices (`open -n -g -a`).
 * The helper itself enforces single-instance via `flock(daemon.lock)`; passing
 * `-n` prevents LaunchServices from reusing a dying daemon or `--request`/
 * cold-click instance and dropping the `--daemon` arguments.
 */
function ensureDaemonLaunched() {
  try {
    const child = spawn('/usr/bin/open', [
      '-n', '-g', '-a', helperApp(), '--args',
      '--daemon',
      '--inbox', HELPER_INBOX_DIR,
      '--click-file', CLICK_EVENTS_FILE,
      '--last-url-file', LAST_URL_FILE,
      '--timeout', String(DAEMON_IDLE_SECONDS),
    ], { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {}
}

/**
 * Send one command (`post` or `dismiss`) to the single-instance on-demand helper daemon.
 * Writes a `0600` JSON file atomically into `HELPER_INBOX_DIR` and waits for its report.
 * @param {Record<string, unknown>} payload - command body (`type`, etc.).
 * @param {number} timeoutMs - maximum wait for the daemon report file.
 * @returns {Promise<{ outcome: 'ok' | 'pending' | 'denied' | 'unauthorized' | 'error', error?: string }>}
 */
function sendToDaemon(payload, timeoutMs) {
  return new Promise(resolve => {
    const suffix = `${String(process.pid)}-${Date.now().toString(36)}-${String(++daemonCommandSeq)}`
    const reportDir = ensureReportsDir()
    const report = path.join(reportDir, `dsh-notify-${suffix}.report`)
    const tmpCmd = path.join(HELPER_INBOX_DIR, `.${suffix}.tmp`)
    const cmdFile = path.join(HELPER_INBOX_DIR, `${suffix}.json`)
    try {
      mkdirSync(HELPER_INBOX_DIR, { recursive: true, mode: 0o700 })
      writeFileSync(tmpCmd, JSON.stringify({ ...payload, report }), { mode: 0o600 })
      renameSync(tmpCmd, cmdFile)
    } catch (error) {
      try { unlinkSync(tmpCmd) } catch {}
      resolve({ outcome: 'error', error: String(error?.message ?? error) })
      return
    }
    let settled = false
    let watcher
    let ensureTimer
    let fallbackTimer
    let timeoutTimer
    const cleanupFiles = () => {
      try { unlinkSync(report) } catch {}
    }
    const finish = (outcome, error) => {
      if (settled) return
      settled = true
      if (ensureTimer !== undefined) clearTimeout(ensureTimer)
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer)
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
      try { watcher?.close() } catch {}
      cleanupFiles()
      if (outcome === 'ok' || outcome === 'denied' || outcome === 'unauthorized') {
        lastDaemonAckAt = Date.now()
      }
      if (outcome === 'pending') {
        lastDaemonAckAt = 0
        const delayed = setTimeout(() => {
          cleanupFiles()
          try { unlinkSync(cmdFile) } catch {}
        }, 5000)
        delayed.unref?.()
      }
      resolve(error === undefined ? { outcome } : { outcome, error })
    }
    const checkReport = () => {
      if (settled) return
      try {
        if (!existsSync(report)) return
        const text = readFileSync(report, 'utf8').trim()
        if (text.startsWith('ok')) finish('ok')
        else if (text.startsWith('unauthorized')) finish('unauthorized')
        else if (text.startsWith('denied')) finish('denied')
        else if (text.startsWith('error')) finish('error', text)
      } catch {}
    }
    const reportBase = path.basename(report)
    try {
      watcher = watch(reportDir, (_event, filename) => {
        if (filename === null || filename === undefined || filename === '' || filename === reportBase) {
          checkReport()
        }
      })
      watcher.on('error', () => {})
    } catch {}
    const warm = lastDaemonAckAt > 0 && Date.now() - lastDaemonAckAt < DAEMON_WARM_WINDOW_MS
    if (!warm) {
      ensureDaemonLaunched()
    } else {
      ensureTimer = setTimeout(() => {
        checkReport()
        if (!settled) ensureDaemonLaunched()
      }, 250)
    }
    fallbackTimer = setTimeout(() => {
      checkReport()
      if (!settled) {
        fallbackTimer = setTimeout(checkReport, 600)
      }
    }, 250)
    timeoutTimer = setTimeout(() => {
      checkReport()
      finish('pending')
    }, timeoutMs)
  })
}

/**
 * Whether this platform can show these notifications at all.
 * @returns {boolean} true on supported platforms (currently macOS).
 */
export function isSupported() {
  return isPlatformSupported()
}

/**
 * Whether the bundled clickable helper is present in this installation.
 * @returns {boolean} true when the helper binary exists.
 */
export function helperAvailable() {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.helperAvailable === 'function') return Boolean(custom.helperAvailable())
  return isSupported() && (ensureHelper() || existsSync(HELPER_BINARY))
}

/**
 * The helper's notification authorization, as macOS records it.
 *
 * `--status` prints 0 not determined, 1 denied, 2 authorized (3 provisional and
 * 4 ephemeral count as authorized). The cached value is refreshed on activation,
 * the Refresh action, tool calls, and actual helper delivery outcomes.
 * @returns {'authorized' | 'denied' | 'notDetermined' | 'unknown' | 'missing'} state.
 */
export function helperAuthorization() {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.helperAuthorization === 'function') return custom.helperAuthorization()
  if (!isSupported() || !helperAvailable()) return 'missing'
  return authorizationCache.value
}

/**
 * Refresh the cached authorization by asking the helper, off the event loop.
 * @returns {Promise<'authorized' | 'denied' | 'notDetermined' | 'unknown' | 'missing'>} fresh state.
 */
export async function refreshHelperAuthorization() {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.refreshHelperAuthorization === 'function') return custom.refreshHelperAuthorization()
  if (!isSupported() || !helperAvailable()) {
    authorizationCache = { at: Date.now(), value: 'missing' }
    return 'missing'
  }
  const result = await runCapture(helperBinary(), ['--status'], 1500)
  let value = 'unknown'
  if (result.ok) {
    const code = Number(String(result.stdout ?? '').trim())
    value = code === 2 || code === 3 || code === 4 ? 'authorized'
      : code === 1 ? 'denied'
        : code === 0 ? 'notDetermined'
          : 'unknown'
  }
  authorizationCache = { at: Date.now(), value }
  if (value === 'authorized') helperRefusal = { at: 0, value: '' }
  return value
}

/**
 * Resolve the macOS system sound file for a configured alert tone.
 * Falls back to Glass.aiff when the requested tone is unset, invalid, or missing.
 * @param {unknown} tone - configured tone name.
 * @param {(file: string) => boolean} [exists] - existence probe (injectable for tests).
 * @returns {string} absolute `.aiff` path, or `''` if no system sound file exists.
 */
export function resolveFallbackSoundFile(tone, exists = existsSync) {
  if (typeof tone === 'string' && AVAILABLE_TONES.includes(tone)) {
    const candidate = path.join(SYSTEM_SOUNDS_DIR, `${tone}.aiff`)
    if (exists(candidate)) return candidate
  }
  return exists(SOUND_FILE) ? SOUND_FILE : ''
}

/**
 * Whether a fallback tone file is available on this machine.
 * @param {unknown} [tone] - configured tone name.
 * @returns {boolean} true when a playable system sound file exists.
 */
function fallbackToneAvailable(tone) {
  return resolveFallbackSoundFile(tone) !== ''
}

/**
 * Ask macOS for the helper's notification permission, once, on the user's request.
 *
 * Nothing in the delivery path calls this: a banner attempt must never pop a
 * system dialog. The settings page's "请求通知授权" action is the only caller.
 * @param {number} [timeoutMs] - how long to wait for the user's answer.
 * @returns {Promise<{ started: boolean, outcome: 'granted' | 'denied' | 'pending' | 'error' | 'missing', error?: string }>} request outcome.
 */
export async function requestAuthorization(timeoutMs = 10000) {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.requestAuthorization === 'function') return custom.requestAuthorization(timeoutMs)
  if (!helperAvailable()) return { started: false, outcome: 'missing' }
  helperRefusal = { at: 0, value: '' }
  authorizationCache = { at: 0, value: 'unknown' }
  const reported = await launchApp(helperApp(), ['--request'], timeoutMs)
  if (reported.outcome === 'granted') {
    authorizationCache = { at: Date.now(), value: 'authorized' }
    return { started: true, outcome: 'granted' }
  }
  if (reported.outcome === 'denied') {
    authorizationCache = { at: Date.now(), value: 'denied' }
    return { started: true, outcome: 'denied' }
  }
  if (reported.outcome === 'pending') {
    return { started: true, outcome: 'pending' }
  }
  return {
    started: false,
    outcome: 'error',
    ...(reported.error === undefined ? {} : { error: reported.error }),
  }
}

/**
 * Dismiss a previously delivered notification banner by identifier (best effort).
 * @param {string} identifier - notification identifier returned by `deliver()`.
 * @returns {boolean} whether the dismiss request was launched.
 */
export function dismissNotification(identifier) {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.dismiss === 'function') return Boolean(custom.dismiss(identifier))
  if (!isSupported() || typeof identifier !== 'string' || identifier === '' || !helperAvailable()) {
    return false
  }
  void sendToDaemon({ type: 'dismiss', identifier }, 2000).catch(() => {})
  return true
}

/**
 * Play the configured (or default Glass) tone through afplay as a last-resort fallback.
 * @param {string} tone - configured tone name reported back to the UI.
 * @returns {Promise<{ sound: string, soundMode: string, soundError?: string }>} sound outcome fields.
 */
async function playFallbackTone(tone) {
  const soundFile = resolveFallbackSoundFile(tone)
  if (soundFile === '') {
    return { sound: 'missing', soundMode: 'error', soundError: 'sound file missing' }
  }
  const fallback = await run(AFPLAY, ['-v', '0.6', '-t', '1.8', soundFile], 6000)
  return {
    sound: fallback.ok ? tone : (fallback.error ?? 'failed'),
    soundMode: fallback.ok ? 'afplay' : 'error',
    ...(fallback.ok ? {} : { soundError: fallback.error ?? 'failed' }),
  }
}

/**
 * Preview one macOS system alert tone via `afplay` without posting a banner.
 * @param {unknown} tone - requested tone name (e.g. `'Ping'`).
 * @returns {Promise<{ ok: boolean, tone: string, error?: string }>} playback outcome.
 */
export async function previewTone(tone) {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.previewTone === 'function') return custom.previewTone(tone)
  const resolved = resolveTone(tone, '')
  if (!isSupported()) return { ok: false, tone: resolved, error: 'macOS only' }
  if (resolved === '') return { ok: false, tone: '', error: 'muted or invalid tone' }
  const soundFile = resolveFallbackSoundFile(resolved)
  if (soundFile === '') return { ok: false, tone: resolved, error: 'sound file missing' }
  const outcome = await run(AFPLAY, ['-v', '0.6', '-t', '1.8', soundFile], 6000)
  return outcome.ok
    ? { ok: true, tone: resolved }
    : { ok: false, tone: resolved, error: outcome.error ?? 'failed' }
}

/**
 * Show one notification, preferring the clickable helper.
 *
 * @param {{ title: string, subtitle?: string, body: string }} message - content.
 * @param {{ sound?: boolean, tone?: string, click?: boolean, bundleId?: string, focusUrl?: string, url?: string }} options - switches.
 * @returns {Promise<{ ok: boolean, banner: string, sound: string, soundMode: string, tone: string, channel: 'helper' | 'osascript' | 'none', helper: string, confirmed: boolean, identifier?: string, soundError?: string }>} per-channel results.
 */
export async function deliver(message, options = {}) {
  const custom = getCustomPlatformAdapter()
  if (typeof custom?.deliver === 'function') return custom.deliver(message, options)
  if (!isSupported()) {
    return {
      ok: false,
      banner: 'macOS only',
      sound: 'off',
      soundMode: 'off',
      tone: '',
      channel: 'none',
      helper: 'missing',
      confirmed: false,
    }
  }
  const tone = options.tone === '' || options.tone === 'none'
    ? ''
    : (typeof options.tone === 'string' ? options.tone : TONES.test)
  const withSound = options.sound === true && tone !== ''

  const refusedRecently = helperRefusal.value !== '' && Date.now() - helperRefusal.at < 30000
  let helper = options.click === false
    ? 'off'
    : refusedRecently ? helperRefusal.value : 'missing'
  if (options.click !== false && helperAvailable() && !refusedRecently) {
    const identifier = `dsh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const reported = await sendToDaemon({
      type: 'post',
      title: message.title,
      ...(typeof message.subtitle === 'string' && message.subtitle !== '' ? { subtitle: message.subtitle } : {}),
      body: message.body,
      ...(withSound ? { sound: tone } : {}),
      ...(typeof options.bundleId === 'string' && options.bundleId !== '' ? { bundleId: options.bundleId } : {}),
      ...(typeof options.focusUrl === 'string' && options.focusUrl !== '' ? { focusUrl: options.focusUrl } : {}),
      ...(typeof options.url === 'string' && options.url !== '' ? { url: options.url } : {}),
      ...(typeof options.locale === 'string' && options.locale !== '' ? { locale: options.locale } : {}),
      identifier,
      clickFile: CLICK_EVENTS_FILE,
      createdAt: Date.now(),
    }, 3500)
    helper = reported.outcome
    if (reported.outcome === 'ok') {
      authorizationCache = { at: Date.now(), value: 'authorized' }
    } else if (reported.outcome === 'denied') {
      authorizationCache = { at: Date.now(), value: 'denied' }
    } else if (reported.outcome === 'unauthorized') {
      authorizationCache = { at: Date.now(), value: 'notDetermined' }
    }
    helperRefusal = reported.outcome === 'ok' || reported.outcome === 'pending'
      ? { at: 0, value: '' }
      : { at: Date.now(), value: reported.outcome }
    // `pending` means LaunchServices or the helper took longer than 3.5 s to
    // cold-start and write the report; posting the fallback too could show the
    // banner twice, so let the helper own this one.
    if (reported.outcome === 'ok' || reported.outcome === 'pending') {
      return {
        ok: true,
        banner: 'submitted',
        sound: withSound ? tone : 'off',
        soundMode: withSound ? 'system' : 'off',
        tone,
        channel: 'helper',
        helper,
        confirmed: reported.outcome === 'ok',
        identifier,
      }
    }
  }

  const allowOsascript = options.fallbackOsascript === true || options.click === false
  if (!allowOsascript) {
    if (!withSound || !fallbackToneAvailable(tone)) {
      return {
        ok: false,
        banner: helper,
        sound: 'off',
        soundMode: 'off',
        tone,
        channel: 'none',
        helper,
        confirmed: false,
      }
    }
    const fallback = await playFallbackTone(tone)
    return {
      ok: false,
      banner: helper,
      ...fallback,
      tone,
      channel: 'none',
      helper,
      confirmed: false,
    }
  }

  const banner = await run(OSASCRIPT, ['-e', notificationScript({
    ...message,
    sound: withSound ? tone : undefined,
  })])
  if (banner.ok) {
    return {
      ok: true,
      banner: 'submitted',
      sound: withSound ? tone : 'off',
      soundMode: withSound ? 'system' : 'off',
      tone,
      channel: 'osascript',
      helper,
      confirmed: true,
    }
  }
  if (!withSound || !fallbackToneAvailable(tone)) {
    return {
      ok: false,
      banner: banner.error ?? 'failed',
      sound: 'off',
      soundMode: 'off',
      tone,
      channel: 'osascript',
      helper,
      confirmed: false,
    }
  }
  const fallback = await playFallbackTone(tone)
  return {
    ok: false,
    banner: banner.error ?? 'failed',
    ...fallback,
    tone,
    channel: 'osascript',
    helper,
    confirmed: false,
  }
}