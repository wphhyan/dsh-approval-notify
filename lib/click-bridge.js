/**
 * Local click bridge between the native DSH Notify helper and the Host plugin.
 *
 * The helper appends one JSON line per banner click to a user-private file.
 * This watcher tails only bytes appended after it started, so clicks from an
 * earlier DSH process are never replayed. Delivery/authorization stay on the
 * existing helper channel; a missing or malformed click file is simply ignored.
 */

import { existsSync, readFileSync, statSync, unwatchFile, watchFile } from 'node:fs'

/**
 * @param {{ file: string, onIdentifier: (identifier: string, record: object) => void, trace?: (line: string) => void, interval?: number }} options
 * @returns {() => void} idempotent disposer.
 */
export function createClickWatcher({ file, onIdentifier, trace = () => {}, interval = 200 }) {
  let offset = 0
  try { offset = existsSync(file) ? statSync(file).size : 0 } catch { offset = 0 }
  let pending = ''
  let stopped = false

  const drain = () => {
    if (stopped) return
    let size
    try { size = statSync(file).size } catch { return }
    if (size < offset) {
      offset = 0
      pending = ''
    }
    if (size === offset) return
    let chunk
    try {
      chunk = readFileSync(file).subarray(offset, size).toString('utf8')
    } catch {
      return
    }
    offset = size
    pending += chunk
    let newline
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline).trim()
      pending = pending.slice(newline + 1)
      if (line === '') continue
      try {
        const record = JSON.parse(line)
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string' || record.id === '') continue
        trace(`helper click received ${record.id}`)
        try {
          onIdentifier(record.id, record)
        } catch (error) {
          trace(`helper click handler failed: ${error?.stack ?? String(error)}`)
        }
      } catch {}
    }
    if (pending.length > 65536) pending = ''
  }

  const listener = (current, previous) => {
    if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) return
    drain()
  }

  try {
    watchFile(file, { interval, persistent: false }, listener)
  } catch (error) {
    trace(`helper click watch failed: ${error?.message ?? String(error)}`)
  }
  // Pick up a line appended between reading the baseline and registering the watcher.
  drain()

  return () => {
    stopped = true
    try { unwatchFile(file, listener) } catch {}
  }
}
