/**
 * Cross-platform delivery capability registry.
 *
 * Isolates platform detection and feature flags from `lib/notify.js` and
 * `lib/controller.js` so future Linux (`notify-send` / D-Bus) or Windows
 * (Toast) adapters can register without changing controller orchestration.
 */

const BUILTIN_ADAPTERS = Object.freeze({
  darwin: Object.freeze({
    id: 'macos',
    supported: true,
    capabilities: Object.freeze({
      clickable: true,
      customTones: true,
      autoDismiss: true,
      quickActions: true,
      singleInstanceDaemon: true,
    }),
  }),
  linux: Object.freeze({
    id: 'linux',
    supported: false,
    capabilities: Object.freeze({
      clickable: false,
      customTones: false,
      autoDismiss: false,
      quickActions: false,
      singleInstanceDaemon: false,
    }),
  }),
  win32: Object.freeze({
    id: 'windows',
    supported: false,
    capabilities: Object.freeze({
      clickable: false,
      customTones: false,
      autoDismiss: false,
      quickActions: false,
      singleInstanceDaemon: false,
    }),
  }),
})

const UNSUPPORTED_ADAPTER = Object.freeze({
  id: 'unsupported',
  supported: false,
  capabilities: Object.freeze({
    clickable: false,
    customTones: false,
    autoDismiss: false,
    quickActions: false,
    singleInstanceDaemon: false,
  }),
})

/** @type {Map<string, object>} */
const customAdapters = new Map()

/**
 * Normalize a Node `process.platform` string into a logical platform id.
 * @param {string} [platform]
 * @returns {'macos' | 'linux' | 'windows' | 'unsupported'}
 */
export function resolvePlatform(platform = process.platform) {
  if (platform === 'darwin') return 'macos'
  if (platform === 'linux') return 'linux'
  if (platform === 'win32') return 'windows'
  return 'unsupported'
}

/**
 * Resolve the active platform capability adapter.
 * @param {string} [platform]
 * @returns {{ id: string, supported: boolean, capabilities: { clickable: boolean, customTones: boolean, autoDismiss: boolean, quickActions: boolean, singleInstanceDaemon: boolean } }}
 */
export function getPlatformAdapter(platform = process.platform) {
  if (customAdapters.has(platform)) return customAdapters.get(platform)
  return BUILTIN_ADAPTERS[platform] ?? UNSUPPORTED_ADAPTER
}

/**
 * Return a custom adapter registered for `platform`, if any.
 * @param {string} [platform]
 * @returns {object | undefined}
 */
export function getCustomPlatformAdapter(platform = process.platform) {
  return customAdapters.get(platform)
}

/**
 * Register a custom platform adapter (for future Linux/Windows backends or tests).
 * Supports capability descriptors plus optional backend hooks: `deliver`,
 * `dismiss`, `previewTone`, `helperAvailable`, `helperAuthorization`,
 * `refreshHelperAuthorization`, and `requestAuthorization`.
 * @param {string} platform - Node platform string (e.g. `'linux'`, `'win32'`).
 * @param {object} adapter - adapter descriptor implementing `{ id, supported, capabilities }` and optional backend hooks.
 */
export function registerPlatformAdapter(platform, adapter) {
  if (typeof platform !== 'string' || platform === '' || adapter === null || typeof adapter !== 'object') {
    throw new TypeError('platform and adapter descriptor are required')
  }
  customAdapters.set(platform, adapter)
}

/** Clear all dynamically registered adapters (primarily for tests). */
export function resetPlatformAdapters() {
  customAdapters.clear()
}

/**
 * Whether notifications are supported on the given platform.
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isPlatformSupported(platform = process.platform) {
  return getPlatformAdapter(platform).supported === true
}
