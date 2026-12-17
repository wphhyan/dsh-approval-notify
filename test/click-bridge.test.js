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

    // Malformed lines are ignored; a record split across two appends is buffered.
    appendFileSync(file, 'not-json\n{"id":"partial')
    await delay(150)
    appendFileSync(file, '-tail","at":2}\n')
    await delay(180)
    assert.deepEqual(seen, [
      { identifier: 'click-A', at: 1 },
      { identifier: 'partial-tail', at: 2 },
    ])
    assert.deepEqual(traces, ['helper click received click-A', 'helper click received partial-tail'])

    // A throwing consumer must not break the watcher for the next record.
    const errors = []
    const file2 = path.join(dir, 'clicks2.jsonl')
    writeFileSync(file2, '')
    const stop2 = createClickWatcher({
      file: file2,
      interval: 40,
      onIdentifier: id => {
        errors.push(id)
        if (id === 'boom') throw new Error('consumer failure')
      },
      trace: line => traces.push(line),
    })
    appendFileSync(file2, `${JSON.stringify({ id: 'boom', at: 3 })}\n${JSON.stringify({ id: 'next', at: 4 })}\n`)
    await delay(220)
    assert.deepEqual(errors, ['boom', 'next'])
    stop2()

    stop()
    appendFileSync(file, `${JSON.stringify({ id: 'after-stop', at: 5 })}\n`)
    await delay(150)
    assert.ok(!seen.some(entry => entry.identifier === 'after-stop'))
  } finally {
    try { stop?.() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})
