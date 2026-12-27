import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HELPER_REPORTS_DIR, TONES, escapeAppleScript, notificationScript, resolveFallbackSoundFile, truncate } from '../lib/notify.js'

const notifySource = fs.readFileSync(path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'lib', 'notify.js'), 'utf8')

test('truncate flattens whitespace and bounds the banner body', () => {
  assert.equal(truncate('  a\n\nb\tc  '), 'a b c')
  const long = 'x'.repeat(400)
  const clipped = truncate(long)
  assert.equal(clipped.length, 180)
  assert.ok(clipped.endsWith('…'))
  assert.equal(truncate(undefined), '')
})

test('escapeAppleScript keeps the AppleScript literal intact', () => {
  assert.equal(escapeAppleScript('a "b" \\ c'), 'a \\"b\\" \\\\ c')
  assert.equal(escapeAppleScript('line\u0007break'), 'line break')
  assert.equal(escapeAppleScript(undefined), '')
})

test('notificationScript carries subtitle and sound', () => {
  assert.equal(
    notificationScript({ title: 'T', subtitle: 'S', body: 'B', sound: 'Glass' }),
    'display notification "B" with title "T" subtitle "S" sound name "Glass"',
  )
})

test('notificationScript omits empty optional parts', () => {
  assert.equal(notificationScript({ title: 'T', body: 'B' }), 'display notification "B" with title "T"')
  assert.equal(
    notificationScript({ title: 'T', body: 'B', subtitle: '', sound: '' }),
    'display notification "B" with title "T"',
  )
})

test('every event kind has a stable system tone', () => {
  assert.deepEqual(Object.keys(TONES).sort(), ['approval', 'error', 'finish', 'question', 'test'])
  assert.equal(TONES.approval, 'Glass')
  assert.equal(TONES.question, 'Ping')
  assert.equal(TONES.finish, 'Tink')
  assert.equal(TONES.error, 'Basso')
})

test('resolveFallbackSoundFile matches configured system tone and falls back to Glass', () => {
  const existing = new Set([
    '/System/Library/Sounds/Glass.aiff',
    '/System/Library/Sounds/Basso.aiff',
  ])
  const exists = file => existing.has(file)
  assert.equal(resolveFallbackSoundFile('Basso', exists), '/System/Library/Sounds/Basso.aiff')
  assert.equal(resolveFallbackSoundFile('Ping', exists), '/System/Library/Sounds/Glass.aiff')
  assert.equal(resolveFallbackSoundFile('../etc/passwd', exists), '/System/Library/Sounds/Glass.aiff')
  assert.equal(resolveFallbackSoundFile('', exists), '/System/Library/Sounds/Glass.aiff')
  assert.equal(resolveFallbackSoundFile('Basso', () => false), '')
})

test('daemon uses private reports directory, open -n, createdAt, and shutdown on upgrade', () => {
  assert.ok(HELPER_REPORTS_DIR.endsWith(path.join('dsh-approval-notify', 'reports')))
  assert.equal(HELPER_REPORTS_DIR.startsWith(os.tmpdir()), false)
  assert.match(notifySource, /'-n',\s*'-g',\s*'-a',\s*helperApp\(\)/)
  assert.match(notifySource, /createdAt:\s*Date\.now\(\)/)
  assert.match(notifySource, /requestDaemonShutdown\(\)/)
})