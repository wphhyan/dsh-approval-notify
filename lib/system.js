/**
 * macOS system probes for this plugin.
 *
 * Two questions matter before a notification is worth sending: is the user
 * already looking at DSH, and can we open the notification settings pane when
 * the banner stays invisible. Both are answered with commands that ship with
 * macOS, so the plugin keeps its zero-dependency footprint.
 */

import { spawn } from 'node:child_process'
import { runCommand } from './exec.js'

/** Bundle id of the DSH desktop app; the window the user is looking at. */
export const DSH_BUNDLE_ID = 'com.deepseek.dsh'

/** LaunchServices inspection tool, present since macOS 10.9. */
const LSAPPINFO = '/usr/bin/lsappinfo'

/** Opens a `x-apple.systempreferences:` pane. */
const OPEN = '/usr/bin/open'

/** IOKit registry tool, used for the idle time. */
const IOREG = '/usr/sbin/ioreg'

/** Notification settings pane (macOS 13+ extension URL). */
const NOTIFICATION_SETTINGS_URL = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'

/** How long the frontmost answer stays fresh; detail lines repeat within seconds. */
const FRONTMOST_TTL_MS = 5000

/** How long the idle answer stays fresh. */
const IDLE_TTL_MS = 5000

/** @type {{ at: number, bundleId: string, name: string }} */
let frontmostCache = { at: 0, bundleId: '', name: '' }
/** @type {Promise<{ bundleId: string, name: string }> | undefined} */
let frontmostInflight

/** @type {{ at: number, seconds: number }} */
let idleCache = { at: 0, seconds: 0 }
/** @type {Promise<number> | undefined} */
let idleInflight

/**
 * Extract the front application's Apple event serial number from `lsappinfo front`.
 * @param {string} text - command stdout.
 * @returns {string} matched ASN token, or empty string.
 */
export function parseLsappinfoFront(text) {
  const match = String(text ?? '').match(/ASN:0x[0-9a-fx-]+/i)
  return match === null ? '' : match[0]
}

/**
 * Extract bundle id and display name from `lsappinfo info -only bundleid name <ASN>`.
 * @param {string} text - command stdout.
 * @returns {{ bundleId: string, name: string }} parsed identity.
 */
export function parseLsappinfoInfo(text) {
  const raw = String(text ?? '')
  const id = raw.match(/bundleID="([^"]*)"/)
  const label = raw.match(/^"([^"]*)"/m)
  return {
    bundleId: id === null ? '' : id[1],
    name: label === null ? '' : label[1],
  }
}

/**
 * Extract seconds since last HID input from `ioreg -c IOHIDSystem`.
 * @param {string} text - command stdout.
 * @returns {number} idle seconds, or 0 when unavailable.
 */
export function parseHidIdleTime(text) {
  const match = String(text ?? '').match(/"HIDIdleTime"\s*=\s*(\d+)/)
  if (match === null) return 0
  const seconds = Number(match[1]) / 1e9
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : 0
}

/**
 * Read stdout from one short-lived probe, or an empty string on failure.
 * @param {string} command - absolute executable path.
 * @param {string[]} args - arguments.
 * @param {number} [timeoutMs] - kill child after this long.
 * @returns {Promise<string>} stdout or empty string on failure.
 */
async function readTextAsync(command, args, timeoutMs = 1500) {
  const result = await runCommand(command, args, { timeoutMs, maxStdout: 64 * 1024 })
  return result.ok ? result.stdout : ''
}

/**
 * The app currently in front of the user (non-blocking, 5s cached).
 * @returns {Promise<{ bundleId: string, name: string }>} frontmost app identity.
 */
export async function getFrontmost(platform = process.platform) {
  if (platform !== 'darwin') return { bundleId: '', name: '' }
  const now = Date.now()
  if (now - frontmostCache.at < FRONTMOST_TTL_MS) {
    return { bundleId: frontmostCache.bundleId, name: frontmostCache.name }
  }
  if (frontmostInflight !== undefined) return frontmostInflight
  frontmostInflight = (async () => {
    try {
      const serial = await readTextAsync(LSAPPINFO, ['front'])
      const asn = parseLsappinfoFront(serial)
      let parsed = { bundleId: '', name: '' }
      if (asn !== '') {
        // With `name` among the requested keys, `lsappinfo info` prints the display
        // name on its first line; without it the first line is `[ NULL ]`.
        const info = await readTextAsync(LSAPPINFO, ['info', '-only', 'bundleid', 'name', asn])
        parsed = parseLsappinfoInfo(info)
      }
      frontmostCache = { at: Date.now(), bundleId: parsed.bundleId, name: parsed.name }
      return parsed
    } finally {
      frontmostInflight = undefined
    }
  })()
  return frontmostInflight
}

/**
 * Whether DSH itself is the frontmost app (non-blocking).
 * @returns {Promise<boolean>} true when the user is already looking at DSH.
 */
export async function getDshIsFrontmost() {
  return (await getFrontmost()).bundleId === DSH_BUNDLE_ID
}

/**
 * Seconds since the last keyboard or pointer input (non-blocking, 5s cached).
 * @returns {Promise<number>} idle seconds, or 0 when the value cannot be read.
 */
export async function getIdleSeconds(platform = process.platform) {
  if (platform !== 'darwin') return 0
  if (Date.now() - idleCache.at < IDLE_TTL_MS) return idleCache.seconds
  if (idleInflight !== undefined) return idleInflight
  idleInflight = (async () => {
    try {
      const text = await readTextAsync(IOREG, ['-c', 'IOHIDSystem'], 2000)
      const seconds = parseHidIdleTime(text)
      idleCache = { at: Date.now(), seconds }
      return seconds
    } finally {
      idleInflight = undefined
    }
  })()
  return idleInflight
}

/**
 * Open System Settings on the Notifications pane.
 *
 * A silent banner is almost always a permission or Focus question, and the only
 * place to answer it is this pane. Opening it is best-effort: a headless or
 * remote session simply reports `false`.
 * @returns {Promise<boolean>} whether `open` accepted the URL.
 */
export function openNotificationSettings(platform = process.platform) {
  if (platform !== 'darwin') return Promise.resolve(false)
  return new Promise(resolve => {
    let child
    try {
      child = spawn(OPEN, [NOTIFICATION_SETTINGS_URL], { stdio: 'ignore' })
    } catch {
      resolve(false)
      return
    }
    child.on('error', () => resolve(false))
    child.on('exit', code => resolve(code === 0))
  })
}