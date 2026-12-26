/**
 * Local click bridge between the native DSH Notify helper and the Host plugin.
 *
 * The helper appends one JSON line per banner click to a user-private file.
 * This watcher tails only bytes appended after it started, so clicks from an
 * earlier DSH process are never replayed. Delivery/authorization stay on the
 * existing helper channel; a missing or malformed click file is simply ignored.
 */

import { closeSync, existsSync, openSync, readSync, statSync, truncateSync, unwatchFile, watchFile } from 'node:fs'

/** Truncate the append-only click log once it exceeds this size (bytes). */
export const MAX_CLICK_FILE_BYTES = 64 * 1024

/**
 * Read only the byte range `[start, end)` from `file` without loading earlier bytes.
 * @param {string} file - absolute file path.
 * @param {number} start - byte offset to begin reading.
 * @param {number} end - exclusive end byte offset.
 * @returns {string} UTF-8 text read from the slice.
 */
function readSlice(file, start, end) {
  const length = end - start
  if (length <= 0) return ''
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.allocUnsafe(length)
    let total = 0
    while (total < length) {
      const read = readSync(fd, buffer, total, length - total, start + total)
      if (read <= 0) break
      total += read
    }
    return buffer.subarray(0, total).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

/**
 * @param {{ file: string, onIdentifier: (identifier: string, record: object) => void, trace?: (line: string) => void, interval?: number, maxBytes?: number }} options
 * @returns {() => void} idempotent disposer.
 */
export function createClickWatcher({
  file,
  onIdentifier,
  trace = () => {},
  interval = 200,
  maxBytes = MAX_CLICK_FILE_BYTES,
}) {
  let offset = 0
  try {
    if (existsSync(file)) {
      const initialSize = statSync(file).size
      if (maxBytes > 0 && initialSize > maxBytes) {
        try {
          truncateSync(file, 0)
          offset = 0
          trace(`helper click log truncated on startup (${String(initialSize)} bytes)`)
        } catch {
          offset = initialSize
        }
      } else {
        offset = initialSize
      }
    }
  } catch {
    offset = 0
  }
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
      chunk = readSlice(file, offset, size)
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
    if (maxBytes > 0 && pending === '' && offset > maxBytes) {
      try {
        if (statSync(file).size === offset) {
          truncateSync(file, 0)
          offset = 0
          trace(`helper click log truncated after drain (>${String(maxBytes)} bytes)`)
        }
      } catch {}
    }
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
