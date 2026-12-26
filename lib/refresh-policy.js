/**
 * Pure policy for deciding whether a `settings/document-updated` wakeup was
 * self-triggered by writing `status` / `details` back to config.
 */

/** User-editable configuration keys that affect notification or status behavior. */
export const USER_CONFIG_KEYS = [
  'enabled',
  'approvals',
  'questions',
  'finishes',
  'errors',
  'sound',
  'skipWhenFocused',
  'idleOnly',
  'finishQuiet',
  'idleSeconds',
  'finishCoalesceMs',
  'errorSessionQuietMinutes',
  'errorGlobalWindowMinutes',
  'errorGlobalMax',
  'redactDetails',
  'clickable',
  'osascriptFallback',
  'autoDismiss',
  'scheduled',
  'quietHoursEnabled',
  'quietHoursStart',
  'quietHoursEnd',
  'toneApproval',
  'toneQuestion',
  'toneFinish',
  'toneError',
  'clientLocale',
]

/** One-shot action flags written by the settings page buttons. */
export const ACTION_CONFIG_KEYS = [
  'authorizeNow',
  'testNow',
  'diagnoseNow',
  'openSettingsNow',
  'resetCountersNow',
  'refreshNow',
  'clearMutedSessionsNow',
]

/**
 * Snapshot all user-editable config fields so self-writes of `status`/`details`
 * produce an identical signature.
 * @param {(field: string) => unknown} read - config field reader.
 * @returns {string} serialized signature.
 */
export function configInputSignature(read) {
  return JSON.stringify(USER_CONFIG_KEYS.map(key => [key, read(key)]))
}

/**
 * Whether any one-shot settings button flag or preview request is currently armed.
 * @param {(field: string) => unknown} read - config field reader.
 * @returns {boolean} true when an action flag is true.
 */
export function hasPendingAction(read) {
  if (ACTION_CONFIG_KEYS.some(key => read(key) === true)) return true
  const preview = read('previewToneRequest')
  return typeof preview === 'string' && preview.trim() !== ''
}

/**
 * Whether a scheduled `refresh(reason)` should be skipped as a self-echo.
 * @param {{ reason: string, anyAction: boolean, previousSignature: string, currentSignature: string }} input
 * @returns {boolean} true when skipping preserves the previous action status message.
 */
export function shouldSkipSettingsRefresh({ reason, anyAction, previousSignature, currentSignature }) {
  return reason === 'settings' && !anyAction && previousSignature !== '' && currentSignature === previousSignature
}
