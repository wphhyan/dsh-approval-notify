import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The state module resolves the profile directory on every call, so a throwaway
// profile keeps the tests off the real plugin data.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-approval-notify-test-'))
process.env.DSH_PROFILE_DIR = directory

const { pluginDataDirectory, readState, resetState, statePath, trace, writeState } = await import('../lib/state.js')

test('reads an empty document when nothing is stored', () => {
  const state = readState()
  assert.equal(state.version, 3)
  assert.equal(state.approvals, 0)
  assert.equal(state.questions, 0)
  assert.equal(state.finishes, 0)
  assert.equal(state.errors, 0)
  assert.equal(state.lastKind, '')
  assert.deepEqual(state.history, [])
})

test('merges and normalizes counters and the last event', () => {
  writeState({ approvals: 2, finishes: -5, errors: '3', lastKind: '完成', lastLabel: 'demo' })
  const state = readState()
  assert.equal(state.approvals, 2)
  assert.equal(state.finishes, 0)
  assert.equal(state.errors, 3)
  assert.equal(state.lastKind, '完成')
  assert.equal(state.lastLabel, 'demo')
  assert.equal(state.version, 3)
})

test('survives a corrupt document', () => {
  fs.writeFileSync(statePath(), '{not json')
  const state = readState()
  assert.equal(state.approvals, 0)
})

test('resetState zeroes counters and clears last-event metadata on disk', () => {
  writeState({
    approvals: 4,
    questions: 2,
    finishes: 9,
    errors: 1,
    lastKind: '完成',
    lastAt: '2026-12-13T00:00:00.000Z',
    lastLabel: 'demo',
    lastBanner: 'submitted',
  })
  const reset = resetState()
  assert.equal(reset.approvals, 0)
  assert.equal(reset.questions, 0)
  assert.equal(reset.finishes, 0)
  assert.equal(reset.errors, 0)
  assert.equal(reset.lastKind, '')
  assert.equal(reset.lastAt, '')
  assert.equal(reset.lastLabel, '')
  assert.equal(reset.lastBanner, '')
  assert.deepEqual(readState(), reset)
})

test('trace rotates debug.log to debug.log.1 once above 64 KB', () => {
  const logFile = path.join(pluginDataDirectory(), 'debug.log')
  const backupFile = `${logFile}.1`
  fs.mkdirSync(pluginDataDirectory(), { recursive: true })
  fs.writeFileSync(logFile, 'x'.repeat(65 * 1024))
  trace('after-rotation')
  assert.ok(fs.existsSync(backupFile), 'debug.log.1 backup should exist')
  assert.ok(fs.statSync(backupFile).size >= 65 * 1024)
  assert.match(fs.readFileSync(logFile, 'utf8'), /after-rotation/)
})

test('lives under the profile plugin-data directory', () => {
  assert.ok(pluginDataDirectory().startsWith(directory))
  assert.ok(statePath().endsWith(path.join('plugin-data', 'dsh-approval-notify', 'state.json')))
})

test('preserves optional sessionId on history entries and omits empty values', () => {
  writeState({
    history: [
      { kind: '审批', at: '2026-12-26T00:00:00.000Z', label: 'bash', channel: 'helper', sessionId: 'sess-1' },
      { kind: '完成', at: '2026-12-26T00:01:00.000Z', label: 'proj', channel: 'helper', sessionId: '' },
    ],
  })
  const state = readState()
  assert.equal(state.history.length, 2)
  assert.equal(state.history[0].sessionId, 'sess-1')
  assert.equal('sessionId' in state.history[1], false)
})

test.after(() => fs.rmSync(directory, { recursive: true, force: true }))