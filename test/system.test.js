import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getFrontmost,
  getIdleSeconds,
  openNotificationSettings,
  parseHidIdleTime,
  parseLsappinfoFront,
  parseLsappinfoInfo,
} from '../lib/system.js'

test('parseLsappinfoFront extracts the ASN token and tolerates empty output', () => {
  assert.equal(parseLsappinfoFront('ASN:0x0-0x4f64f6:\n'), 'ASN:0x0-0x4f64f6')
  assert.equal(parseLsappinfoFront('[ NULL ]'), '')
  assert.equal(parseLsappinfoFront(''), '')
})

test('parseLsappinfoInfo extracts bundleID and display name', () => {
  const sample = '"DeepSeek Harness" ASN:0x0-0x123:\n    bundleID="com.deepseek.dsh"\n'
  assert.deepEqual(parseLsappinfoInfo(sample), {
    bundleId: 'com.deepseek.dsh',
    name: 'DeepSeek Harness',
  })
  assert.deepEqual(parseLsappinfoInfo('[ NULL ]\n'), {
    bundleId: '',
    name: '',
  })
})

test('parseHidIdleTime converts nanoseconds to seconds and falls back to 0', () => {
  const sample = '    | | |   "HIDIdleTime" = 2500000000\n'
  assert.equal(parseHidIdleTime(sample), 2.5)
  assert.equal(parseHidIdleTime('no idle property here'), 0)
  assert.equal(parseHidIdleTime(undefined), 0)
})

test('system probes short-circuit on non-darwin platforms', async () => {
  assert.deepEqual(await getFrontmost('linux'), { bundleId: '', name: '' })
  assert.equal(await getIdleSeconds('win32'), 0)
  assert.equal(await openNotificationSettings('linux'), false)
})
