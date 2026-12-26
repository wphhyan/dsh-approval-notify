import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createClickWatcher } from '../lib/click-bridge.js'
import { CLICK_EVENTS_FILE } from '../lib/notify.js'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('click bridge is user-private and lives beside the stable helper', () => {
  assert.equal(path.basename(CLICK_EVENTS_FILE), 'clicks.jsonl')
  assert.equal(path.basename(path.dirname(CLICK_EVENTS_FILE)), 'dsh-approval-notify')
  assert.match(path.dirname(path.dirname(CLICK_EVENTS_FILE)), /Application Support$/)
})

test('click bridge tails only new well-formed records, including partial appends, and stops on dispose', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-click-bridge-'))
  const file = path.join(dir, 'clicks.jsonl')
  const seen = []
  const traces = []
  let stop
  try {
    // A click from an earlier Host run must never be replayed on startup.
    writeFileSync(file, `${JSON.stringify({ id: 'stale-before-start', at: 0 })}\n`, { mode: 0o600 })
    stop = createClickWatcher({
      file,
      interval: 40,
      onIdentifier: (identifier, record) => seen.push({ identifier, at: record.at }),
      trace: line => traces.push(line),
    })
    await delay(100)
    assert.deepEqual(seen, [])

    appendFileSync(file, `${JSON.stringify({ id: 'click-A', at: 1 })}\n`)
    await delay(180)
    assert.deepEqual(seen, [{ identifier: 'click-A', at: 1 }])

    // Malformed lines are ignored, and a line split across appends waits for its newline.
    appendFileSync(file, 'not json\n')
    const line = JSON.stringify({ id: 'click-B', at: 2 })
    appendFileSync(file, line.slice(0, 7))
    await delay(120)
    assert.deepEqual(seen, [{ identifier: 'click-A', at: 1 }])
    appendFileSync(file, `${line.slice(7)}\n`)
    await delay(180)
    assert.deepEqual(seen, [
      { identifier: 'click-A', at: 1 },
      { identifier: 'click-B', at: 2 },
    ])
    assert.ok(traces.some(line => line.includes('click-B')))

    stop()
    appendFileSync(file, `${JSON.stringify({ id: 'click-after-stop', at: 3 })}\n`)
    await delay(180)
    assert.deepEqual(seen, [
      { identifier: 'click-A', at: 1 },
      { identifier: 'click-B', at: 2 },
    ])
  } finally {
    stop?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('click bridge picks up the first click when the click file does not exist yet', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-click-bridge-'))
  const file = path.join(dir, 'nested', 'clicks.jsonl')
  const seen = []
  let stop
  try {
    stop = createClickWatcher({
      file,
      interval: 40,
      onIdentifier: identifier => seen.push(identifier),
    })
    await delay(100)
    const { mkdirSync } = await import('node:fs')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify({ id: 'first-ever-click', at: 1 })}\n`, { mode: 0o600 })
    await delay(220)
    assert.deepEqual(seen, ['first-ever-click'])
  } finally {
    stop?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('click bridge truncates oversized click logs on startup and after drain without losing new clicks', async () => {
  const { statSync } = await import('node:fs')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-click-bridge-'))
  const file = path.join(dir, 'clicks.jsonl')
  const seen = []
  let stop
  try {
    const stale = `${JSON.stringify({ id: 'stale-big', pad: 'x'.repeat(256), at: 0 })}\n`
    writeFileSync(file, stale, { mode: 0o600 })
    stop = createClickWatcher({
      file,
      interval: 40,
      maxBytes: 128,
      onIdentifier: identifier => seen.push(identifier),
    })
    assert.equal(statSync(file).size, 0)
    assert.deepEqual(seen, [])

    const burst = `${JSON.stringify({ id: 'burst-1', pad: 'y'.repeat(160), at: 1 })}\n`
    appendFileSync(file, burst)
    await delay(180)
    assert.deepEqual(seen, ['burst-1'])
    assert.equal(statSync(file).size, 0)

    appendFileSync(file, `${JSON.stringify({ id: 'after-truncate', at: 2 })}\n`)
    await delay(180)
    assert.deepEqual(seen, ['burst-1', 'after-truncate'])
  } finally {
    stop?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
