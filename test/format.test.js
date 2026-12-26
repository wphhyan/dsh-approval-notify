import test from 'node:test'
import assert from 'node:assert/strict'
import { clampNumber, clock, duration, formatSoundLabel, resolveQuietMode } from '../lib/format.js'
import { fmt, texts } from '../lib/messages.js'

test('duration formats seconds, minutes, and hours in both languages', () => {
  const zh = texts('zh')
  const en = texts('en')
  assert.equal(duration(45_000, zh, fmt), '45 秒')
  assert.equal(duration(125_000, zh, fmt), '2 分 5 秒')
  assert.equal(duration(3_600_000, zh, fmt), '1 小时')
  assert.equal(duration(90_000, en, fmt), '1m 30s')
  assert.equal(duration(5_400_000, en, fmt), '1h 30m')
})

test('clock handles empty and invalid timestamps safely', () => {
  assert.equal(clock(''), '')
  assert.equal(clock('not-a-date'), '')
  assert.match(clock('2026-12-14T08:05:09.000Z'), /^\d{2}:\d{2}:\d{2}$/)
})

test('clampNumber bounds values and falls back on NaN', () => {
  assert.equal(clampNumber(5, 15, 3600, 60), 15)
  assert.equal(clampNumber(5000, 15, 3600, 60), 3600)
  assert.equal(clampNumber('bad', 15, 3600, 60), 60)
})

test('resolveQuietMode honors finishQuiet and defaults to focused', () => {
  const reader = map => key => map[key]
  assert.equal(resolveQuietMode(reader({ finishQuiet: 'idle' })), 'idle')
  assert.equal(resolveQuietMode(reader({ finishQuiet: 'off' })), 'off')
  assert.equal(resolveQuietMode(reader({ finishQuiet: 'focused' })), 'focused')
  assert.equal(resolveQuietMode(reader({ finishQuiet: '' })), 'focused')
  assert.equal(resolveQuietMode(reader({})), 'focused')
})

test('formatSoundLabel localizes system, afplay, error, and off states', () => {
  const zh = texts('zh')
  const en = texts('en')
  assert.equal(formatSoundLabel({ soundMode: 'system', tone: 'Hero' }, zh, fmt), '系统提示音 Hero')
  assert.equal(formatSoundLabel({ soundMode: 'system', tone: 'Hero' }, en, fmt), 'system tone Hero')
  assert.equal(formatSoundLabel({ soundMode: 'afplay', tone: 'Glass' }, en, fmt), 'fallback afplay tone Glass')
  assert.equal(formatSoundLabel({ soundMode: 'off' }, en, fmt), 'off')
})
