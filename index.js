/**
 * Approval notifications — Host half (Cordis adapter).
 *
 * All notification orchestration lives in `lib/controller.js` and the agent tool
 * lives in `lib/tool.js`; this entry point owns only the Cordis schema, event
 * wiring, serialized volatile config writes, and lifecycle disposal.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import {
  CLICK_EVENTS_FILE,
  deliver,
  dismissNotification,
  helperAuthorization,
  helperAvailable,
  isSupported,
  previewTone,
  refreshHelperAuthorization,
  requestAuthorization,
} from './lib/notify.js'
import { readState, resetState, trace, writeState } from './lib/state.js'
import { DSH_BUNDLE_ID, getDshIsFrontmost, getFrontmost, getIdleSeconds, openNotificationSettings } from './lib/system.js'
import { createController } from './lib/controller.js'
import { createClickWatcher } from './lib/click-bridge.js'
import { createToolAlias, createToolDefinition } from './lib/tool.js'

export const name = 'approval-notify'

export const inject = ['tools']

/**
 * Load the schema factory, falling back to the running DSH installation when
 * this bundle is linked outside the profile's `node_modules`.
 * @returns {Promise<object>} schemastery factory.
 */
async function loadSchema() {
  try {
    return (await import('@deepseek-ai/schemastery')).default
  } catch {}
  const require = createRequire(import.meta.url)
  const anchors = [
    process.env.DSH_INSTALL_DIR,
    process.env.DSH_HOME,
    path.dirname(process.execPath),
    process.cwd(),
    path.dirname(fileURLToPath(import.meta.url)),
  ].filter(value => typeof value === 'string' && value !== '')
  let lastError
  for (const anchor of anchors) {
    try {
      const resolved = require.resolve('@deepseek-ai/schemastery', { paths: [anchor] })
      const loaded = require(resolved)
      return loaded.default ?? loaded
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`@deepseek-ai/schemastery is not resolvable; set DSH_INSTALL_DIR (${lastError?.message ?? 'unknown error'})`)
}

const z = await loadSchema()

export const Config = z.object({
  enabled: z.boolean().default(true).volatile()
    .description('总开关：关闭后审批、提问、完成、出错都不再发送任何通知。'),
  approvals: z.boolean().default(true).volatile()
    .description('工具调用需要你授权时提醒。只在权限模式的审批为「询问」（只读 / 工作区写入）时才会发生。'),
  questions: z.boolean().default(true).volatile()
    .description('Agent 通过 ask_user_question 向你提问时提醒。'),
  finishes: z.boolean().default(true).volatile()
    .description('一个会话跑完一轮、开始等你时提醒。默认开启；DSH 在前台时会跳过。'),
  errors: z.boolean().default(true).volatile()
    .description('会话出错（模型请求失败、回合异常结束）时提醒。'),
  sound: z.boolean().default(true).volatile()
    .description('通知随横幅播放提示音，可按事件自定义提示音。'),
  skipWhenFocused: z.boolean().default(true).volatile()
    .description('已弃用：由 finishQuiet 取代；仅用于读取旧配置。'),
  idleOnly: z.boolean().default(false).volatile()
    .description('已弃用：由 finishQuiet 取代；仅用于读取旧配置。'),
  finishQuiet: z.string().default('').volatile()
    .description('完成提醒的安静策略：focused（DSH 在前台时跳过）/ idle（离开键盘才提醒）/ off（不跳过）；空值兼容旧开关。'),
  idleSeconds: z.number().default(60).volatile()
    .description('空闲模式的阈值（秒）：空闲满这么久才发「完成」提醒。'),
  finishCoalesceMs: z.number().default(4000).volatile()
    .description('多个会话同时完成时的合并窗口（毫秒）。'),
  errorSessionQuietMinutes: z.number().default(5).volatile()
    .description('同一会话两次出错提醒的最短间隔（分钟）。'),
  errorGlobalWindowMinutes: z.number().default(10).volatile()
    .description('全局出错提醒窗口（分钟）。'),
  errorGlobalMax: z.number().default(3).volatile()
    .description('全局窗口内最多几条出错提醒。'),
  redactDetails: z.boolean().default(false).volatile()
    .description('通知内容从简：不在横幅里显示工具名、提问内容或会话名。'),
  clickable: z.boolean().default(true).volatile()
    .description('横幅可点击：点击后把 DSH 切到前台，横幅显示为「DSH Notify」。'),
  osascriptFallback: z.boolean().default(false).volatile()
    .description('允许退回脚本编辑器兼容通道：默认关闭，避免 DSH Notify 未授权或异常时弹出「脚本编辑器」横幅（点击会误打开脚本编辑器）。'),
  autoDismiss: z.boolean().default(true).volatile()
    .description('审批或提问在 DSH 中处理完成后，自动从通知中心撤回对应的过期横幅。'),
  scheduled: z.boolean().default(false).volatile()
    .description('定时任务产生的会话（dsh-automation-session-*）也发完成 / 出错提醒。'),
  quietHoursEnabled: z.boolean().default(false).volatile()
    .description('免打扰时段开关：在起止时间内静音除自检外的所有通知。'),
  quietHoursStart: z.string().default('23:00').volatile()
    .description('免打扰开始时间（24 小时制 HH:MM）。'),
  quietHoursEnd: z.string().default('08:00').volatile()
    .description('免打扰结束时间（24 小时制 HH:MM）。'),
  toneApproval: z.string().default('Glass').volatile()
    .description('审批提醒提示音（macOS 系统提示音名，或 none 静音）。'),
  toneQuestion: z.string().default('Ping').volatile()
    .description('提问提醒提示音（macOS 系统提示音名，或 none 静音）。'),
  toneFinish: z.string().default('Tink').volatile()
    .description('回合完成提示音（macOS 系统提示音名，或 none 静音）。'),
  toneError: z.string().default('Basso').volatile()
    .description('出错提醒提示音（macOS 系统提示音名，或 none 静音）。'),
  authorizeNow: z.boolean().default(false).volatile()
    .description('「请求通知授权」：打开后向 macOS 请求一次 DSH Notify 的通知权限，完成后自动关闭。'),
  testNow: z.boolean().default(false).volatile()
    .description('「发送测试通知」：打开后立即发一条测试通知，完成或失败后自动关闭。'),
  diagnoseNow: z.boolean().default(false).volatile()
    .description('「自检」：打开后发一条测试通知并报告通道、前台应用与兜底音源，完成后自动关闭。'),
  openSettingsNow: z.boolean().default(false).volatile()
    .description('「打开系统通知设置」：打开后跳到 macOS 通知设置面板，完成后自动关闭。'),
  resetCountersNow: z.boolean().default(false).volatile()
    .description('「清零计数」：打开后将四类通知计数与最近事件清零，完成后自动关闭。'),
  refreshNow: z.boolean().default(false).volatile()
    .description('「刷新」：打开后重新探测 DSH Notify 的授权状态并刷新页面状态，完成后自动关闭。'),
  clearMutedSessionsNow: z.boolean().default(false).volatile()
    .description('「解除会话静音」：打开后清除所有通过通知横幅临时静音的会话，完成后自动关闭。'),
  previewToneRequest: z.string().default('').volatile()
    .description('「试听提示音」：写入 macOS 系统提示音名后播放一次试听音效，完成后自动清空。'),
  clientLocale: z.string().default('zh').volatile()
    .description('由设置页写入的界面语言（zh / en）；Host 用它选择通知与状态文案。'),
  status: z.string().default('').volatile()
    .description('只读状态：渠道、计数与最近一次事件，由插件写回，无需编辑。'),
  details: z.string().default('').volatile()
    .description('只读：渠道、前台应用、声音来源与排查提示。'),
  historyJson: z.string().default('[]').volatile()
    .description('只读：最近 10 条已投递通知的 JSON 摘要，供设置页展示。'),
  statusMetaJson: z.string().default('{}').volatile()
    .description('只读：状态灯与最近一次按钮动作的结构化 JSON 元数据，供设置页稳定渲染。'),
  focusRequest: z.string().default('').volatile()
    .description('只读：点击通知后由 Host 写入的会话定位请求（含 sessionId 与一次性 nonce），供本插件前端消费。'),
  focusAck: z.string().default('').volatile()
    .description('只读：前端完成会话定位后的回执，用于诊断点击直达会话是否生效。'),
})

/**
 * @param {object} ctx - plugin context.
 * @param {object} config - live plugin configuration.
 */
export function apply(ctx, config) {
  let configWriteQueue = Promise.resolve()

  const read = field => {
    const value = config?.[field]
    return typeof value?.get === 'function' ? value.get() : value
  }

  const hmr = () => {
    try { return ctx.get('hmr') } catch { return undefined }
  }

  const outsideHmr = operation => {
    const storage = hmr()?.executing
    if (storage !== undefined && typeof storage.exit === 'function') return storage.exit(operation)
    return operation()
  }

  const writeConfigNow = async patch => {
    const entry = ctx.fiber?.entry
    const editor = ctx.get('configEditor')
    if (entry === undefined || editor === undefined) return false
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await outsideHmr(() => editor.edit(entry, current => ({ ...current, ...patch })))
        trace(`config write ok: ${JSON.stringify(patch)}`)
        return true
      } catch (error) {
        trace(`config write attempt ${String(attempt + 1)} failed: ${error?.message ?? String(error)}`)
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1) ** 2))
      }
    }
    return false
  }

  const writeConfig = patch => {
    const task = configWriteQueue.then(() => writeConfigNow(patch))
    configWriteQueue = task.catch(() => {})
    return task
  }

  const guiUrl = () => {
    try {
      const url = ctx.get('webApp')?.getAdvertisedUrl?.()
      return typeof url === 'string' ? url : ''
    } catch {
      return ''
    }
  }

  const controller = createController({
    read,
    writeConfig,
    deliver,
    dismiss: dismissNotification,
    previewTone,
    getFrontmost,
    getDshIsFrontmost,
    getIdleSeconds,
    readState,
    writeState,
    resetState,
    refreshHelperAuthorization,
    requestAuthorization,
    openNotificationSettings,
    guiUrl,
    isSupported,
    helperAvailable,
    helperAuthorization,
    trace,
    bundleId: DSH_BUNDLE_ID,
  })

  // Native clicks carry only the notification identifier. The helper appends it
  // to CLICK_EVENTS_FILE; resolve it here to the session that produced the banner
  // and publish a volatile focusRequest for the renderer half.
  const stopClickWatcher = createClickWatcher({
    file: CLICK_EVENTS_FILE,
    onIdentifier: (identifier, record) => { controller.handleClick(identifier, record?.action) },
    trace,
  })
  ctx.effect(() => () => stopClickWatcher())

  let lastFocusAck = ''
  const waterfall = announce => (request, next) => {
    const announced = Promise.resolve()
      .then(() => announce(request))
      .catch(error => {
        trace(`announce failed: ${error?.stack ?? String(error)}`)
        return ''
      })
    const result = next()
    void Promise.resolve(result).finally(() => {
      void announced.then(identifier => {
        if (typeof identifier === 'string' && identifier !== '') {
          controller.dismissIfEnabled(identifier)
        }
      })
    })
    return result
  }

  const emit = listener => (...args) => {
    try {
      listener(...args)
    } catch (error) {
      trace(`listener failed: ${error?.stack ?? String(error)}`)
    }
  }

  ctx.effect(() => ctx.on('approval/request', waterfall(controller.announceApproval), { prepend: true }))
  ctx.effect(() => ctx.on('user-questions/request', waterfall(controller.announceQuestion), { prepend: true }))
  ctx.effect(() => ctx.on('api-session/added', emit(controller.rememberSession)))
  ctx.effect(() => ctx.on('api-session/status', emit(controller.onSessionStatus)))
  ctx.effect(() => ctx.on('api-session/error', emit(controller.onSessionError)))
  ctx.effect(() => ctx.on('api-session/removed', emit(controller.removeSession)))
  ctx.effect(() => ctx.on('settings/document-updated', emit(ns => {
    if (typeof ns === 'string' && ns !== 'approval-notify') return
    const ack = read('focusAck')
    if (typeof ack === 'string' && ack !== '' && ack !== lastFocusAck) {
      lastFocusAck = ack
      trace(`renderer focus ack ${ack}`)
    }
    controller.schedule('settings')
  })))
  ctx.effect(() => ctx.on('plugin-manager/operation', emit(operation => {
    if (operation?.phase !== 'settled') return
    controller.schedule('plugin-manager')
  })))

  try {
    controller.seedAgents(ctx.get('agents')?.list?.() ?? [])
  } catch (error) {
    trace(`agent list unavailable: ${error?.message ?? String(error)}`)
  }
  const snap = controller.getSnapshot()
  trace(`activated on ${process.platform}; approvals=${String(snap.state.approvals)} questions=${String(snap.state.questions)} finishes=${String(snap.state.finishes)} errors=${String(snap.state.errors)}`)

  ctx.inject(['settings'], child => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })

  ctx.effect(() => () => controller.dispose())

  const initial = setTimeout(() => {
    void controller.refresh('activate')
  }, 80)
  ctx.effect(() => () => clearTimeout(initial))

  const definition = createToolDefinition({
    controller,
    read,
    isSupported,
    getFrontmost,
    refreshHelperAuthorization,
    helperAuthorization,
  })
  const alias = createToolAlias(definition)

  ctx.effect(() => {
    const disposeDefinition = ctx.tools.register(definition)
    const disposeAlias = ctx.tools.register(alias)
    return () => {
      disposeAlias()
      disposeDefinition()
    }
  })
}
