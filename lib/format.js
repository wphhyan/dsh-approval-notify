/**
 * Pure formatting and config-coercion helpers shared by the controller and tool.
 */

/** Display-key mapping for stored Chinese event kinds. */
export const KIND_KEYS = {
  审批: 'kindApproval',
  提问: 'kindQuestion',
  完成: 'kindFinish',
  出错: 'kindError',
  自检: 'kindSelfCheck',
}

/**
 * Human-readable duration for a Session's running window.
 * @param {number} milliseconds - elapsed time.
 * @param {Record<string, string>} t - active message table.
 * @param {(template: string, variables?: Record<string, unknown>) => string} fmt - template formatter.
 * @returns {string} compact duration such as `3 分 12 秒` or `3m 12s`.
 */
export function duration(milliseconds, t, fmt) {
  const total = Math.max(0, Math.round(milliseconds / 1000))
  if (total < 60) return fmt(t.durationSeconds, { value: total })
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) {
    return seconds === 0
      ? fmt(t.durationMinutes, { value: minutes })
      : fmt(t.durationMinutesSeconds, { minutes, seconds })
  }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0
    ? fmt(t.durationHours, { value: hours })
    : fmt(t.durationHoursMinutes, { hours, minutes: rest })
}

/**
 * Local wall-clock label for the status line.
 * @param {string} iso - ISO timestamp.
 * @returns {string} `HH:MM:SS`, or an empty string for an empty/invalid timestamp.
 */
export function clock(iso) {
  if (typeof iso !== 'string' || iso === '') return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleTimeString('zh-CN', { hour12: false })
}

/**
 * Clamp one numeric Config value, falling back when it is not finite.
 * @param {unknown} value
 * @param {number} minimum
 * @param {number} maximum
 * @param {number} fallback
 * @returns {number}
 */
export function clampNumber(value, minimum, maximum, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(maximum, Math.max(minimum, number))
}

/**
 * Resolve finish-reminder quiet strategy (`focused` by default).
 * @param {(field: string) => unknown} read
 * @returns {'off' | 'focused' | 'idle'}
 */
export function resolveQuietMode(read) {
  const mode = read('finishQuiet')
  if (mode === 'off' || mode === 'focused' || mode === 'idle') return mode
  return 'focused'
}

/**
 * Translate a stored event kind into the active language.
 * @param {string} kind
 * @param {Record<string, string>} t
 * @returns {string}
 */
export function kindLabel(kind, t) {
  return t[KIND_KEYS[kind] ?? 'kindApproval']
}

/**
 * Format the last recorded event sentence.
 * @param {{ lastLabel?: string, lastAt?: string, lastKind?: string }} state
 * @param {Record<string, string>} t
 * @returns {string}
 */
export function formatLastEvent(state, t) {
  const label = String(state?.lastLabel ?? '')
  if (label === '') return ''
  return `${clock(String(state?.lastAt ?? ''))} ${kindLabel(String(state?.lastKind ?? ''), t)} ${label}`
}

/**
 * Format a delivery outcome's sound status in the active language.
 * @param {{ soundMode?: string, tone?: string, soundError?: string, sound?: string }} outcome
 * @param {Record<string, string>} t
 * @param {(template: string, variables?: Record<string, unknown>) => string} fmt
 * @returns {string}
 */
export function formatSoundLabel(outcome, t, fmt) {
  if (outcome?.soundMode === 'system') return fmt(t.soundSystem, { tone: outcome.tone })
  if (outcome?.soundMode === 'afplay') return fmt(t.soundAfplay, { tone: outcome.tone })
  if (outcome?.soundMode === 'error') return String(outcome.soundError ?? outcome.sound ?? 'failed')
  return t.soundOff
}
