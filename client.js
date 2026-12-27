window.__ModuleLoader__.load({
  id: '@wphhyan/dsh-approval-notify',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    /** Profile entry id of this plugin, the settings namespace. */
    const NS = 'approval-notify'

    /**
     * Unwrap the DSH 0.3/0.4 gateway RemoteResult (`{ ok, value }` / `{ ok, error }`).
     * Older hosts and test doubles may return the raw value instead.
     * @param {unknown} result - value returned by a remote settings call.
     * @returns {unknown} the value, or the raw result when it is not a RemoteResult.
     */
    function unwrapRemote(result) {
      if (result !== null && typeof result === 'object' && typeof result.ok === 'boolean') {
        if (!result.ok) {
          const error = result.error
          throw error instanceof Error
            ? error
            : new Error(typeof error?.message === 'string' ? error.message : String(error ?? 'remote call failed'))
        }
        if ('value' in result) return result.value
      }
      return result
    }

    /** Shared in-flight namespace read so nearby describe() calls reuse one request. */
    let describeInFlight
    function describeNamespace(settings, fresh = false) {
      if (!fresh && describeInFlight !== undefined) return describeInFlight
      const task = Promise.resolve()
        .then(() => settings.describe())
        .then(described => (unwrapRemote(described)?.namespaces ?? []).find(entry => entry?.ns === NS))
        .finally(() => {
          if (describeInFlight === task) describeInFlight = undefined
        })
      if (!fresh) describeInFlight = task
      return task
    }

    const styles = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 2px', maxWidth: '760px' },
      card: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      },
      label: { fontSize: '12px', letterSpacing: '0.02em', color: 'var(--dsw-alias-label-secondary)' },
      statusHeader: { display: 'flex', alignItems: 'center', gap: '8px' },
      dot: { width: '8px', height: '8px', borderRadius: '999px', flexShrink: 0 },
      status: { fontSize: '14px', lineHeight: 1.55, color: 'var(--dsw-alias-label-primary)' },
      detail: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
      historyList: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' },
      historyRow: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '10px',
        fontSize: '12px',
        padding: '6px 8px',
        borderRadius: '8px',
        border: '1px solid transparent',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        width: '100%',
        textAlign: 'left',
      },
      historyRowClickable: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      historyMeta: { color: 'var(--dsw-alias-label-secondary)', flexShrink: 0 },
      historyAction: { color: 'var(--dsw-alias-label-primary)', fontWeight: 500, marginLeft: '6px' },
      toneControls: { display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 },
      previewButton: {
        padding: '6px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        fontSize: '12px',
        flexShrink: 0,
      },
      row: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' },
      fieldRow: {
        display: 'flex',
        gap: '12px',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '6px 0',
      },
      fieldText: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 auto' },
      select: {
        minWidth: '220px',
        padding: '6px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
      },
      input: {
        width: '110px',
        padding: '6px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        textAlign: 'right',
      },
      switchRow: {
        display: 'flex',
        gap: '12px',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        padding: '8px 0',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
      },
      switchText: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 auto' },
      name: { fontSize: '13px', color: 'var(--dsw-alias-label-primary)' },
      hint: { fontSize: '12px', lineHeight: 1.45, color: 'var(--dsw-alias-label-secondary)' },
      pill: {
        minWidth: '52px',
        padding: '5px 12px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        fontSize: '12px',
      },
      pillOff: {
        minWidth: '52px',
        padding: '5px 12px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
        fontSize: '12px',
      },
      button: {
        padding: '6px 14px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        fontSize: '13px',
      },
      busy: { opacity: 0.55, cursor: 'default' },
      error: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary)' },
      feedback: {
        fontSize: '12px',
        lineHeight: 1.5,
        padding: '8px 12px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        borderLeft: '3px solid #22c55e',
      },
      feedbackWarn: { borderLeftColor: '#f59e0b' },
      feedbackError: { borderLeftColor: 'var(--dsw-alias-state-error-primary)' },
      pre: {
        margin: 0,
        padding: '8px 10px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2)',
        fontSize: '11px',
        lineHeight: 1.45,
        overflowX: 'auto',
        color: 'var(--dsw-alias-label-secondary)',
      },
    }

    /** Client copy registered with the locale service (both baseline locales). */
    const UI = {
      zh: {
        tab: '审批提醒',
        labelStatus: '状态',
        labelMoments: '事件开关',
        labelBehavior: '行为与隐私',
        labelDelivery: '投递通道与高级选项',
        statusEmpty: '（暂无状态，点「刷新」重试）',
        rawSummary: '命名空间原始值',
        historySummary: '最近通知记录（{count}）',
        historyEmpty: '暂无通知记录。',
        historyOpen: '打开会话',
        historyJumpHint: '点击带有来源会话的记录可直接跳转。',
        pillOn: '开',
        pillOff: '关',
        buttonAuthorize: '请求通知授权',
        buttonTest: '发送测试通知',
        buttonDiagnose: '自检',
        buttonSettings: '打开系统通知设置',
        buttonRefresh: '刷新',
        buttonReset: '清零计数',
        buttonResetConfirm: '确认清零？',
        buttonUnmuteSessions: '解除会话静音（{count}）',
        buttonPreview: '试听',
        buttonWorking: '处理中…',
        feedbackRefreshOk: '状态已刷新。',
        feedbackActionDone: '已执行，结果见上方状态。',
        feedbackTestOk: '测试通知已发送，请查看系统通知。',
        feedbackTestFailed: '测试通知未送达：DSH Notify 通知权限未授权。请到「系统设置 → 通知 → DSH Notify」里允许后重试。',
        feedbackDiagnoseOk: '自检通过。',
        feedbackDiagnoseFail: '自检发现问题，详情见上方状态与提示。',
        feedbackAuthorizeOk: '通知授权已允许，点击横幅即可切回 DSH。',
        feedbackAuthorizeDenied: '通知授权被拒绝。请到「系统设置 → 通知 → DSH Notify」里手动允许，再点「刷新」。',
        feedbackAuthorizePending: '授权请求已发出，等待系统确认。',
        feedbackSettingsOk: '已打开系统通知设置。',
        feedbackSettingsFail: '无法打开系统设置，请手动进入「系统设置 → 通知」。',
        feedbackResetOk: '计数已清零。',
        feedbackUnmuteOk: '已解除所有会话的临时静音。',
        feedbackPreviewOk: '提示音试听已播放。',
        feedbackPreviewFail: '无法播放该提示音，请检查系统声音设置。',
        feedbackJumpUnavailable: '当前界面不支持直接打开会话，请手动切换。',
        labelFinishQuiet: '完成提醒策略',
        labelFinishQuietMode: '静音条件',
        finishQuietHint: '控制「回合完成」何时静音：不跳过、DSH 在前台时跳过，或离开键盘满空闲阈值才提醒。审批、提问和出错不受影响。',
        quietOff: '不跳过',
        quietFocused: 'DSH 在前台时跳过',
        quietIdle: '离开键盘时才提醒',
        labelQuietHours: '免打扰时段',
        quietHoursName: '启用免打扰时段',
        quietHoursHint: '在设定时间段内静音除「自检 / 测试通知」外的所有提醒（支持跨午夜，如 23:00–08:00）。',
        quietHoursStartLabel: '开始时间（HH:MM）',
        quietHoursEndLabel: '结束时间（HH:MM）',
        labelTones: '自定义提示音',
        toneNone: '静音',
        toneApprovalLabel: '审批提醒提示音',
        toneQuestionLabel: '提问提醒提示音',
        toneFinishLabel: '回合完成提示音',
        toneErrorLabel: '出错提醒提示音',
        labelThresholds: '阈值',
        idleSecondsLabel: '空闲阈值（秒）',
        idleSecondsHint: '「离开键盘」模式下，空闲满这么久才发完成提醒。',
        finishCoalesceLabel: '完成合并窗口（秒）',
        finishCoalesceHint: '这段时间内结束的多个会话会合并成一条横幅。',
        errorQuietLabel: '同会话出错间隔（分钟）',
        errorQuietHint: '同一个会话在这段时间内最多一条出错提醒。',
        errorWindowLabel: '全局出错窗口（分钟）',
        errorWindowHint: '统计全局出错上限的时间窗口。',
        errorMaxLabel: '全局窗口内最多出错提醒',
        errorMaxHint: '全局上限，防止坏任务刷屏。',
        hintBanner: '点击切回开启时，横幅由插件自带的小应用「DSH Notify」发送；它和「DeepSeek Harness」在系统通知设置里是两个不同条目，授权只在点「请求通知授权」时请求，通知不会再自己弹授权框。未授权或异常时默认不再自动退回「脚本编辑器」（避免点击横幅误打开脚本编辑器）；如需兼容通道，可手动开启「允许退回『脚本编辑器』通道」。收不到时先看系统设置 → 通知 → DSH Notify 是否打开，再看是否开着专注模式。',
        hintMasterOff: '总开关关着：下面的事件开关保存了也不会发通知。',
        errorChannel: '读取设置通道失败：{reason}',
        errorNoRemote: '客户端拿不到 ctx.remote.settings，页面无法读取状态；请把这条信息反馈给插件作者。',
        errorNoNamespace: '设置里没有 {ns} 命名空间。',
        errorRead: '读取状态失败：{reason}',
        errorWrite: '操作失败：{reason}',
        switchEnabledName: '总开关',
        switchEnabledHint: '关掉后审批、提问、完成、出错都不再提醒。',
        switchApprovalsName: '审批提醒',
        switchApprovalsHint: '工具调用需要你授权时提醒。只在权限模式的审批为「询问」（只读 / 工作区写入）时才会发生；「完全访问」会直接拒绝，不会有审批请求。',
        switchQuestionsName: '提问提醒',
        switchQuestionsHint: 'Agent 用 ask_user_question 停下来问你时提醒。',
        switchFinishesName: '回合完成提醒',
        switchFinishesHint: '一个会话跑完、开始等你时提醒。这是最容易触发的一类。',
        switchErrorsName: '出错提醒',
        switchErrorsHint: '会话出错、回合异常结束时提醒。',
        switchSoundName: '提示音',
        switchSoundHint: '提示音随横幅交给系统播放：审批 Glass、提问 Ping、完成 Tink、出错 Basso。',
        switchClickableName: '点击横幅切回 DSH',
        switchClickableHint: '横幅由自带的 DSH Notify 小应用发送，点击即把 DSH 切到前台。需要一次通知授权：点页面下方的「请求通知授权」显式发起，通知本身永远不会弹授权框。',
        switchOsascriptFallbackName: '允许退回「脚本编辑器」通道',
        switchOsascriptFallbackHint: '默认关：DSH Notify 未授权或异常时不再退回 osascript，避免点击横幅误打开「脚本编辑器」。',
        switchAutoDismissName: '处理后自动撤回过期横幅',
        switchAutoDismissHint: '在 DSH 中同意/拒绝审批或回答提问后，自动从通知中心撤回对应的旧横幅。',
        switchRedactName: '通知内容从简',
        switchRedactHint: '不在横幅里显示工具名、提问内容和会话名；只提示有事件，回到 DSH 查看。',
        switchScheduledName: '定时任务也提醒',
        switchScheduledHint: '默认关：定时任务（@michengai/dsh-automation）产生的会话不发完成 / 出错提醒，避免每分钟跑一次的坏任务刷屏。',
      },
      en: {
        tab: 'Approval notifications',
        labelStatus: 'Status',
        labelMoments: 'Event switches',
        labelBehavior: 'Behavior & privacy',
        labelDelivery: 'Delivery & advanced',
        statusEmpty: '(no status yet — press Refresh)',
        rawSummary: 'Raw namespace values',
        historySummary: 'Recent notifications ({count})',
        historyEmpty: 'No notifications recorded yet.',
        historyOpen: 'Open session',
        historyJumpHint: 'Click an entry with a source session to jump directly.',
        pillOn: 'On',
        pillOff: 'Off',
        buttonAuthorize: 'Request notification permission',
        buttonTest: 'Send test notification',
        buttonDiagnose: 'Self-check',
        buttonSettings: 'Open system notification settings',
        buttonRefresh: 'Refresh',
        buttonReset: 'Reset counters',
        buttonResetConfirm: 'Confirm reset?',
        buttonUnmuteSessions: 'Unmute sessions ({count})',
        buttonPreview: 'Preview',
        buttonWorking: 'Working…',
        feedbackRefreshOk: 'Status refreshed.',
        feedbackActionDone: 'Done — see the status above.',
        feedbackTestOk: 'Test notification sent; check your system notifications.',
        feedbackTestFailed: 'Test notification not delivered: DSH Notify is not authorized. Allow it in System Settings → Notifications → DSH Notify and try again.',
        feedbackDiagnoseOk: 'Self-check passed.',
        feedbackDiagnoseFail: 'Self-check found a problem; see the status and hints above.',
        feedbackAuthorizeOk: 'Notification permission is allowed; clicking a banner now returns to DSH.',
        feedbackAuthorizeDenied: 'Notification permission was denied. Allow DSH Notify in System Settings → Notifications, then press Refresh.',
        feedbackAuthorizePending: 'Authorization requested; waiting for the system to confirm.',
        feedbackSettingsOk: 'System notification settings opened.',
        feedbackSettingsFail: 'Could not open System Settings; open System Settings → Notifications manually.',
        feedbackResetOk: 'Counters reset.',
        feedbackUnmuteOk: 'Temporary session mutes cleared.',
        feedbackPreviewOk: 'Alert tone preview played.',
        feedbackPreviewFail: 'Could not play the selected alert tone.',
        feedbackJumpUnavailable: 'Direct session jump is unavailable in this view.',
        labelFinishQuiet: 'Finish reminder policy',
        labelFinishQuietMode: 'Quiet policy',
        finishQuietHint: 'Controls when turn-finished reminders stay quiet: never skip, skip while DSH is frontmost, or wait until you have been idle. Approvals, questions and errors are unaffected.',
        quietOff: 'Do not skip',
        quietFocused: 'Skip while DSH is frontmost',
        quietIdle: 'Only remind me when I am away',
        labelQuietHours: 'Quiet hours',
        quietHoursName: 'Enable quiet hours',
        quietHoursHint: 'Silence all reminders except test/self-check during this window (overnight ranges like 23:00–08:00 are supported).',
        quietHoursStartLabel: 'Start time (HH:MM)',
        quietHoursEndLabel: 'End time (HH:MM)',
        labelTones: 'Custom alert tones',
        toneNone: 'Mute',
        toneApprovalLabel: 'Approval tone',
        toneQuestionLabel: 'Question tone',
        toneFinishLabel: 'Turn finished tone',
        toneErrorLabel: 'Error tone',
        labelThresholds: 'Thresholds',
        idleSecondsLabel: 'Idle threshold (seconds)',
        idleSecondsHint: 'In away mode, finish reminders need this much keyboard/mouse inactivity.',
        finishCoalesceLabel: 'Finish merge window (seconds)',
        finishCoalesceHint: 'Sessions finishing within this window are merged into one banner.',
        errorQuietLabel: 'Error interval per session (minutes)',
        errorQuietHint: 'At most one error reminder per session within this period.',
        errorWindowLabel: 'Global error window (minutes)',
        errorWindowHint: 'Time window used for the global error reminder cap.',
        errorMaxLabel: 'Max error reminders per window',
        errorMaxHint: 'A global cap so a broken task cannot flood the notification center.',
        hintBanner: 'With click-to-focus on, the banner is posted by the bundled "DSH Notify" helper; it is a separate entry from "DeepSeek Harness" in System Settings → Notifications. Permission is requested only by Request notification permission, and a notification never opens an authorization dialog by itself. When unauthorized or on failure, it does not silently fall back to Script Editor by default (to avoid opening Script Editor on click); turn on "Allow Script Editor fallback" if you want the compatible channel. If nothing appears, check that DSH Notify is enabled in System Settings → Notifications and any Focus mode.',
        hintMasterOff: 'The master switch is off: event switches save, but nothing is sent.',
        errorChannel: 'Settings channel failed: {reason}',
        errorNoRemote: 'ctx.remote.settings is unavailable, so the page cannot read the status; please report this to the plugin author.',
        errorNoNamespace: 'The settings namespace {ns} is missing.',
        errorRead: 'Reading the status failed: {reason}',
        errorWrite: 'The operation failed: {reason}',
        switchEnabledName: 'Master switch',
        switchEnabledHint: 'Turning it off silences approval, question, finish and error reminders.',
        switchApprovalsName: 'Approval reminders',
        switchApprovalsHint: 'Raised when a tool call needs your permission. Only exists while the permission preset asks (read-only or workspace-write); full access rejects those calls outright.',
        switchQuestionsName: 'Question reminders',
        switchQuestionsHint: 'Raised when the agent stops on ask_user_question.',
        switchFinishesName: 'Turn finished',
        switchFinishesHint: 'Raised when a session stops and waits for you; the most frequent kind.',
        switchErrorsName: 'Session errors',
        switchErrorsHint: 'Raised when a session or turn fails.',
        switchSoundName: 'Alert tone',
        switchSoundHint: 'The system plays the tone with the banner: approval Glass, question Ping, finish Tink, error Basso.',
        switchClickableName: 'Click a banner to return to DSH',
        switchClickableHint: 'The bundled DSH Notify helper posts the banner; clicking it brings DSH forward. Request permission once with Request notification permission; a notification never opens that dialog itself.',
        switchOsascriptFallbackName: 'Allow Script Editor fallback',
        switchOsascriptFallbackHint: 'Off by default: when DSH Notify is unauthorized or fails, do not fall back to osascript (clicking an osascript banner opens Script Editor).',
        switchAutoDismissName: 'Auto-dismiss stale banners',
        switchAutoDismissHint: 'Automatically remove an approval or question banner from Notification Center once you answer it in DSH.',
        switchRedactName: 'Simplified notification content',
        switchRedactHint: 'Hide tool names, question text and session names from banners; just say something happened and return to DSH.',
        switchScheduledName: 'Also announce scheduled runs',
        switchScheduledHint: 'Off by default: sessions created by the scheduling plugin skip finish and error reminders, so a broken one-minute task cannot fill the notification center.',
      },
    }

    /** Grouped switch definitions rendered as three focused cards. */
    const SWITCH_GROUPS = [
      {
        labelKey: 'labelMoments',
        items: [
          { key: 'enabled', nameKey: 'switchEnabledName', hintKey: 'switchEnabledHint' },
          { key: 'approvals', nameKey: 'switchApprovalsName', hintKey: 'switchApprovalsHint' },
          { key: 'questions', nameKey: 'switchQuestionsName', hintKey: 'switchQuestionsHint' },
          { key: 'finishes', nameKey: 'switchFinishesName', hintKey: 'switchFinishesHint' },
          { key: 'errors', nameKey: 'switchErrorsName', hintKey: 'switchErrorsHint' },
        ],
      },
      {
        labelKey: 'labelBehavior',
        items: [
          { key: 'sound', nameKey: 'switchSoundName', hintKey: 'switchSoundHint' },
          { key: 'redactDetails', nameKey: 'switchRedactName', hintKey: 'switchRedactHint', defaultOn: false },
          { key: 'autoDismiss', nameKey: 'switchAutoDismissName', hintKey: 'switchAutoDismissHint' },
          { key: 'scheduled', nameKey: 'switchScheduledName', hintKey: 'switchScheduledHint', defaultOn: false },
        ],
      },
      {
        labelKey: 'labelDelivery',
        items: [
          { key: 'clickable', nameKey: 'switchClickableName', hintKey: 'switchClickableHint' },
          { key: 'osascriptFallback', nameKey: 'switchOsascriptFallbackName', hintKey: 'switchOsascriptFallbackHint', defaultOn: false },
        ],
      },
    ]

    const TONE_OPTIONS = [
      'Glass', 'Ping', 'Tink', 'Basso', 'Hero', 'Pop', 'Purr',
      'Submarine', 'Funk', 'Frog', 'Bottle', 'Morse', 'Sosumi', 'Blow',
    ]

    const TONE_FIELDS = [
      { key: 'toneApproval', labelKey: 'toneApprovalLabel', fallback: 'Glass' },
      { key: 'toneQuestion', labelKey: 'toneQuestionLabel', fallback: 'Ping' },
      { key: 'toneFinish', labelKey: 'toneFinishLabel', fallback: 'Tink' },
      { key: 'toneError', labelKey: 'toneErrorLabel', fallback: 'Basso' },
    ]

    /** Action buttons rendered in the first toolbar row. */
    const ACTION_BUTTONS = [
      { key: 'authorizeNow', labelKey: 'buttonAuthorize' },
      { key: 'testNow', labelKey: 'buttonTest' },
      { key: 'diagnoseNow', labelKey: 'buttonDiagnose' },
      { key: 'openSettingsNow', labelKey: 'buttonSettings' },
      { key: 'refreshNow', labelKey: 'buttonRefresh' },
    ]

    /** Fill `{name}` placeholders in one translated template. */
    function fill(template, variables) {
      return String(template ?? '').replace(/\{([a-zA-Z]+)\}/gu, (match, key) =>
        (variables !== undefined && key in variables ? String(variables[key]) : match))
    }

    /** Coerce a numeric config value safely, falling back on NaN/undefined. */
    function safeNumber(candidate, fallback) {
      const number = Number(candidate)
      return Number.isFinite(number) ? number : fallback
    }

    /** Fallback translator used before or without the locale service. */
    const fallbackLanguage = String(typeof navigator === 'undefined' ? '' : navigator.language ?? '')
      .toLowerCase().startsWith('zh') ? 'zh' : 'en'
    const fallback = key => UI[fallbackLanguage][key] ?? key

    /**
     * Read this plugin's settings namespace through the client settings channel.
     * @param {() => object | undefined} remote - resolves `ctx.remote` lazily.
     * @param {(view: object) => void} onView - receives the namespace view.
     * @param {(message: string) => void} onError - receives a readable failure.
     * @param {(key: string, variables?: object) => string} t - translator.
     */
    function createLoader(remote, onView, onError, t) {
      return async (fresh = false) => {
        let settings
        try {
          settings = remote()?.settings
        } catch (error) {
          onError(fill(t('errorChannel'), { reason: error?.message ?? error }))
          return false
        }
        if (settings === undefined || typeof settings.describe !== 'function') {
          onError(t('errorNoRemote'))
          return false
        }
        try {
          const view = await describeNamespace(settings, fresh)
          if (view === undefined) {
            onError(fill(t('errorNoNamespace'), { ns: NS }))
            return false
          }
          onView(view)
          return true
        } catch (error) {
          onError(fill(t('errorRead'), { reason: error?.message ?? error }))
          return false
        }
      }
    }

    /**
     * One labelled switch row.
     * @param {{ name: string, hint: string, value: boolean, disabled: boolean, onToggle: () => void, t: Function }} props - row props.
     */
    function Switch({ name, hint, value, disabled, onToggle, t }) {
      const style = value ? styles.pill : styles.pillOff
      return h('div', { style: styles.switchRow },
        h('div', { style: styles.switchText },
          h('div', { style: styles.name }, name),
          h('div', { style: styles.hint }, hint),
        ),
        h('button', {
          style: disabled ? { ...style, ...styles.busy } : style,
          disabled,
          onClick: onToggle,
        }, value ? t('pillOn') : t('pillOff')),
      )
    }

    /**
     * One numeric threshold row, committed on blur/Enter.
     * @param {{ label: string, hint: string, value: number, min: number, max: number, disabled: boolean, onCommit: (value: number) => void }} props - field props.
     */
    function NumberField({ label, hint, value, min, max, disabled, onCommit }) {
      const [draft, setDraft] = useState(String(value))
      useEffect(() => { setDraft(String(value)) }, [value])
      return h('label', { style: styles.fieldRow },
        h('div', { style: styles.fieldText },
          h('div', { style: styles.name }, label),
          hint === '' ? null : h('div', { style: styles.hint }, hint),
        ),
        h('input', {
          style: styles.input,
          type: 'number',
          min,
          max,
          value: draft,
          disabled,
          onChange: event => setDraft(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter') event.currentTarget.blur()
          },
          onBlur: () => {
            if (draft.trim() === '') {
              setDraft(String(value))
              return
            }
            const number = Number(draft)
            if (!Number.isFinite(number)) {
              setDraft(String(value))
              return
            }
            const clamped = Math.min(max, Math.max(min, Math.round(number)))
            setDraft(String(clamped))
            if (clamped !== value) void onCommit(clamped)
          },
        }),
      )
    }

    /** One HH:MM time input row, committed on blur/Enter. */
    function TimeField({ label, value, disabled, onCommit }) {
      const [draft, setDraft] = useState(value)
      useEffect(() => { setDraft(value) }, [value])
      return h('label', { style: styles.fieldRow },
        h('div', { style: styles.fieldText },
          h('div', { style: styles.name }, label),
        ),
        h('input', {
          style: styles.input,
          type: 'text',
          placeholder: '23:00',
          value: draft,
          disabled,
          onChange: event => setDraft(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter') event.currentTarget.blur()
          },
          onBlur: () => {
            const trimmed = draft.trim()
            if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
              const normalized = trimmed.length === 4 ? `0${trimmed}` : trimmed
              setDraft(normalized)
              if (normalized !== value) void onCommit(normalized)
            } else {
              setDraft(value)
            }
          },
        }),
      )
    }

    const ACTION_KEYS = ['authorizeNow', 'testNow', 'diagnoseNow', 'openSettingsNow', 'resetCountersNow', 'refreshNow', 'clearMutedSessionsNow']

    /**
     * Notification settings page under Settings → Approval notifications (and Plugins row config).
     * @param {object} props - slot props plus the lazy remote resolver and translator.
     */
    function PageView({ remote, t, locale, view: viewMode, onSyncLocale, onOpenSession }) {
      const [view, setView] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [pendingAction, setPendingAction] = useState(null)
      const [feedback, setFeedback] = useState(null)
      const [confirmReset, setConfirmReset] = useState(false)
      const [, setLocaleRevision] = useState(0)
      const mountedRef = useRef(true)
      const busyRef = useRef(false)
      const resetConfirmTimerRef = useRef(null)
      const passiveRefreshTimerRef = useRef(null)

      useEffect(() => () => {
        mountedRef.current = false
        if (resetConfirmTimerRef.current !== null) clearTimeout(resetConfirmTimerRef.current)
        if (passiveRefreshTimerRef.current !== null) clearTimeout(passiveRefreshTimerRef.current)
      }, [])

      useEffect(() => {
        busyRef.current = busy
      }, [busy])

      // `bind()` reads the active locale at call time, but React needs a
      // subscription to re-render the mounted page when the user switches
      // languages in Settings → General.
      useEffect(() => {
        if (locale === undefined || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setLocaleRevision(value => value + 1))
      }, [locale])

      const load = useCallback(
        createLoader(
          remote,
          next => {
            if (!mountedRef.current) return
            setView(next)
            setError(null)
          },
          message => {
            if (mountedRef.current) setError(message)
          },
          t,
        ),
        [remote, t],
      )

      useEffect(() => {
        void load()
        if (typeof onSyncLocale === 'function') {
          void Promise.resolve(onSyncLocale()).then(changed => {
            if (changed === true && mountedRef.current && typeof setTimeout === 'function') {
              setTimeout(() => {
                if (mountedRef.current) void load()
              }, 450)
            }
          })
        }
      }, [load, onSyncLocale])

      // Keep counters, history, and the unmute button fresh while the settings
      // page stays open and background notifications or banner actions arrive.
      useEffect(() => {
        let service
        try {
          service = remote()
        } catch {
          return undefined
        }
        if (service === undefined || typeof service.$on !== 'function') return undefined
        const dispose = service.$on('settings/document-updated', ns => {
          if (typeof ns === 'string' && ns !== '' && ns !== NS) return
          if (busyRef.current || !mountedRef.current) return
          if (passiveRefreshTimerRef.current !== null) clearTimeout(passiveRefreshTimerRef.current)
          passiveRefreshTimerRef.current = setTimeout(() => {
            passiveRefreshTimerRef.current = null
            if (mountedRef.current && !busyRef.current) void load(true)
          }, 250)
        })
        return () => {
          if (passiveRefreshTimerRef.current !== null) {
            clearTimeout(passiveRefreshTimerRef.current)
            passiveRefreshTimerRef.current = null
          }
          if (typeof dispose === 'function') {
            try { dispose() } catch {}
          }
        }
      }, [remote, load])

      const parseStatusMeta = raw => {
        if (typeof raw !== 'string' || raw === '') return null
        try {
          const parsed = JSON.parse(raw)
          return parsed !== null && typeof parsed === 'object' ? parsed : null
        } catch {
          return null
        }
      }

      const feedbackForAction = (action, statusText, statusMeta = null) => {
        const structured = statusMeta?.lastAction?.action === action ? statusMeta.lastAction.outcome : null
        if (structured !== null) {
          if (action === 'refreshNow') return { tone: 'ok', message: t('feedbackRefreshOk') }
          if (action === 'testNow') {
            return structured === 'ok'
              ? { tone: 'ok', message: t('feedbackTestOk') }
              : { tone: 'warn', message: t('feedbackTestFailed') }
          }
          if (action === 'diagnoseNow') {
            return structured === 'ok'
              ? { tone: 'ok', message: t('feedbackDiagnoseOk') }
              : { tone: 'warn', message: t('feedbackDiagnoseFail') }
          }
          if (action === 'authorizeNow') {
            if (structured === 'ok') return { tone: 'ok', message: t('feedbackAuthorizeOk') }
            if (structured === 'denied' || structured === 'missing') return { tone: 'warn', message: t('feedbackAuthorizeDenied') }
            return { tone: 'ok', message: t('feedbackAuthorizePending') }
          }
          if (action === 'openSettingsNow') {
            return structured === 'ok'
              ? { tone: 'ok', message: t('feedbackSettingsOk') }
              : { tone: 'warn', message: t('feedbackSettingsFail') }
          }
          if (action === 'resetCountersNow') return { tone: 'ok', message: t('feedbackResetOk') }
          if (action === 'clearMutedSessionsNow') return { tone: 'ok', message: t('feedbackUnmuteOk') }
          if (action === 'previewTone') {
            return structured === 'ok'
              ? { tone: 'ok', message: t('feedbackPreviewOk') }
              : { tone: 'warn', message: t('feedbackPreviewFail') }
          }
        }
        const text = String(statusText ?? '')
        const lower = text.toLowerCase()
        if (action === 'refreshNow') {
          return { tone: 'ok', message: t('feedbackRefreshOk') }
        }
        if (action === 'testNow') {
          const delivered = text.includes('已提交') || lower.includes('submitted')
          if (delivered) return { tone: 'ok', message: t('feedbackTestOk') }
          const failed = text.includes('失败') || text.includes('兼容通道')
            || lower.includes('failed') || lower.includes('unauthorized')
            || lower.includes('denied') || lower.includes('compatible')
          return failed
            ? { tone: 'warn', message: t('feedbackTestFailed') }
            : { tone: 'ok', message: t('feedbackActionDone') }
        }
        if (action === 'diagnoseNow') {
          const failed = text.includes('失败') || lower.includes('failed')
          if (failed) return { tone: 'warn', message: t('feedbackDiagnoseFail') }
          const passed = text.includes('通过') || lower.includes('passed')
          return passed
            ? { tone: 'ok', message: t('feedbackDiagnoseOk') }
            : { tone: 'ok', message: t('feedbackActionDone') }
        }
        if (action === 'authorizeNow') {
          if (text.includes('被拒绝') || lower.includes('denied')) {
            return { tone: 'warn', message: t('feedbackAuthorizeDenied') }
          }
          if (text.includes('已允许') || lower.includes('allowed')) {
            return { tone: 'ok', message: t('feedbackAuthorizeOk') }
          }
          if (text.includes('等待') || lower.includes('pending')) {
            return { tone: 'ok', message: t('feedbackAuthorizePending') }
          }
          return { tone: 'ok', message: t('feedbackActionDone') }
        }
        if (action === 'openSettingsNow') {
          const failed = text.includes('无法') || lower.includes('could not')
          return failed
            ? { tone: 'warn', message: t('feedbackSettingsFail') }
            : { tone: 'ok', message: t('feedbackSettingsOk') }
        }
        if (action === 'resetCountersNow') {
          return { tone: 'ok', message: t('feedbackResetOk') }
        }
        if (action === 'clearMutedSessionsNow') {
          return { tone: 'ok', message: t('feedbackUnmuteOk') }
        }
        return { tone: 'ok', message: t('feedbackActionDone') }
      }

      const handleResetClick = () => {
        if (!confirmReset) {
          setConfirmReset(true)
          if (resetConfirmTimerRef.current !== null) clearTimeout(resetConfirmTimerRef.current)
          resetConfirmTimerRef.current = setTimeout(() => {
            resetConfirmTimerRef.current = null
            if (mountedRef.current) setConfirmReset(false)
          }, 3500)
          return
        }
        if (resetConfirmTimerRef.current !== null) {
          clearTimeout(resetConfirmTimerRef.current)
          resetConfirmTimerRef.current = null
        }
        setConfirmReset(false)
        void write({ resetCountersNow: true })
      }

      const write = async patch => {
        let settings
        try {
          settings = remote()?.settings
        } catch (caught) {
          if (mountedRef.current) setError(String(caught?.message ?? caught))
          return
        }
        if (settings === undefined || typeof settings.update !== 'function') {
          if (mountedRef.current) setError(t('errorNoRemote'))
          return
        }
        const triggered = ACTION_KEYS.filter(key => patch[key] === true)
        const previewing = typeof patch.previewToneRequest === 'string' && patch.previewToneRequest !== ''
        const activeAction = triggered[0] ?? (previewing ? 'previewTone' : null)
        busyRef.current = true
        setBusy(true)
        setPendingAction(activeAction)
        setFeedback(null)
        try {
          unwrapRemote(await settings.update(NS, patch, undefined))
          let latestStatus = ''
          let latestMeta = null
          if (triggered.length > 0 || previewing) {
            let latestView
            if (typeof settings.describe === 'function') {
              const deadline = Date.now() + (patch.authorizeNow === true ? 12000 : previewing ? 3500 : 6000)
              let delay = previewing ? 180 : 250
              while (mountedRef.current && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, delay))
                delay = previewing ? 250 : 400
                if (!mountedRef.current) return
                const candidate = await describeNamespace(settings, true)
                if (candidate !== undefined) {
                  latestView = candidate
                  const flagsDone = triggered.every(key => candidate.value?.[key] !== true)
                  const previewDone = !previewing || String(candidate.value?.previewToneRequest ?? '') === ''
                  if (flagsDone && previewDone) break
                }
              }
            }
            if (!mountedRef.current) return
            if (latestView !== undefined) {
              setView(latestView)
              setError(null)
              latestStatus = latestView.value?.status ?? ''
              latestMeta = parseStatusMeta(latestView.value?.statusMetaJson)
            } else {
              await load()
            }
          } else if (typeof settings.describe === 'function') {
            // The update already carries the patch; wait only until it becomes
            // visible, never for unrelated derived status/details text to change.
            const patchedEntries = Object.entries(patch)
            let nextView
            const delays = [0, 80, 200]
            for (const delay of delays) {
              if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
              if (!mountedRef.current) return
              const candidate = await describeNamespace(settings, true)
              if (candidate !== undefined) nextView = candidate
              if (nextView !== undefined
                && patchedEntries.every(([key, value]) => nextView.value?.[key] === value)) break
            }
            if (!mountedRef.current) return
            if (nextView !== undefined) {
              setView(nextView)
              setError(null)
            } else {
              await load()
            }
          } else {
            await load()
          }
          if (activeAction !== null && mountedRef.current) {
            setFeedback(feedbackForAction(activeAction, latestStatus, latestMeta))
          }
        } catch (caught) {
          if (mountedRef.current) {
            const message = fill(t('errorWrite'), { reason: caught?.message ?? caught })
            setError(message)
            setFeedback({ tone: 'error', message })
          }
        } finally {
          busyRef.current = false
          if (mountedRef.current) {
            setBusy(false)
            setPendingAction(null)
          }
        }
      }

      const values = view?.value ?? {}
      const status = typeof values.status === 'string' ? values.status : ''
      const details = typeof values.details === 'string' ? values.details : ''
      const enabled = values.enabled !== false
      const quietHoursEnabled = values.quietHoursEnabled === true
      let history = []
      try {
        const parsed = JSON.parse(typeof values.historyJson === 'string' ? values.historyJson : '[]')
        if (Array.isArray(parsed)) history = parsed
      } catch {}
      const statusMeta = parseStatusMeta(values.statusMetaJson)
      const mutedSessionsCount = Number(statusMeta?.mutedSessionsCount ?? 0)
      const dotReady = typeof statusMeta?.clickReady === 'boolean'
        ? statusMeta.clickReady
        : (status.includes('点击切回开') || status.includes('click-to-focus on'))
      const dotColor = !enabled
        ? '#94a3b8'
        : dotReady
          ? '#22c55e'
          : '#f59e0b'
      const quietMode = values.finishQuiet === 'off' || values.finishQuiet === 'focused' || values.finishQuiet === 'idle'
        ? values.finishQuiet
        : 'focused'
      const switchValue = entry => (entry.defaultOn === false
        ? values[entry.key] === true
        : values[entry.key] !== false)

      if (viewMode === 'summary') {
        return h('span', { style: styles.detail }, status === '' ? t('statusEmpty') : status)
      }

      return h('div', { style: styles.wrap },
        h('div', { style: styles.card },
          h('div', { style: styles.statusHeader },
            h('span', { style: { ...styles.dot, background: dotColor } }),
            h('div', { style: styles.label }, t('labelStatus')),
          ),
          h('div', { style: styles.status }, status === '' ? t('statusEmpty') : status),
          details === '' ? null : h('div', { style: styles.detail }, details),
        ),
        h('div', { style: styles.row },
          ...ACTION_BUTTONS.map(action => h('button', {
            key: action.key,
            style: busy ? { ...styles.button, ...styles.busy } : styles.button,
            disabled: busy,
            onClick: () => void write({ [action.key]: true }),
          }, pendingAction === action.key ? t('buttonWorking') : t(action.labelKey))),
          h('button', {
            style: busy ? { ...styles.button, ...styles.busy } : styles.button,
            disabled: busy,
            onClick: handleResetClick,
          }, pendingAction === 'resetCountersNow' ? t('buttonWorking') : confirmReset ? t('buttonResetConfirm') : t('buttonReset')),
          mutedSessionsCount > 0 ? h('button', {
            key: 'clearMutedSessionsNow',
            style: busy ? { ...styles.button, ...styles.busy } : styles.button,
            disabled: busy,
            onClick: () => void write({ clearMutedSessionsNow: true }),
          }, pendingAction === 'clearMutedSessionsNow' ? t('buttonWorking') : fill(t('buttonUnmuteSessions'), { count: mutedSessionsCount })) : null,
        ),
        feedback === null ? null : h('div', {
          style: {
            ...styles.feedback,
            ...(feedback.tone === 'warn' ? styles.feedbackWarn : {}),
            ...(feedback.tone === 'error' ? styles.feedbackError : {}),
          },
          role: feedback.tone === 'ok' ? 'status' : 'alert',
        }, feedback.message),
        ...SWITCH_GROUPS.map(group => h('div', { key: group.labelKey, style: styles.card },
          h('div', { style: styles.label }, t(group.labelKey)),
          ...group.items.map(entry => h(Switch, {
            key: entry.key,
            name: t(entry.nameKey),
            hint: t(entry.hintKey),
            value: switchValue(entry),
            disabled: busy,
            t,
            onToggle: () => void write({ [entry.key]: !switchValue(entry) }),
          })),
        )),
        h('div', { style: styles.card },
          h('div', { style: styles.label }, t('labelFinishQuiet')),
          h('div', { style: styles.fieldRow },
            h('div', { style: styles.fieldText },
              h('div', { style: styles.name }, t('labelFinishQuietMode')),
              h('div', { style: styles.hint }, t('finishQuietHint')),
            ),
            h('select', {
              style: styles.select,
              value: quietMode,
              disabled: busy,
              onChange: event => void write({ finishQuiet: event.target.value }),
            },
              h('option', { value: 'off' }, t('quietOff')),
              h('option', { value: 'focused' }, t('quietFocused')),
              h('option', { value: 'idle' }, t('quietIdle')),
            ),
          ),
        ),
        h('div', { style: styles.card },
          h('div', { style: styles.label }, t('labelQuietHours')),
          h(Switch, {
            key: 'quietHoursEnabled',
            name: t('quietHoursName'),
            hint: t('quietHoursHint'),
            value: quietHoursEnabled,
            disabled: busy,
            t,
            onToggle: () => void write({ quietHoursEnabled: !quietHoursEnabled }),
          }),
          h(TimeField, {
            label: t('quietHoursStartLabel'),
            value: typeof values.quietHoursStart === 'string' && values.quietHoursStart !== '' ? values.quietHoursStart : '23:00',
            disabled: busy || !quietHoursEnabled,
            onCommit: value => void write({ quietHoursStart: value }),
          }),
          h(TimeField, {
            label: t('quietHoursEndLabel'),
            value: typeof values.quietHoursEnd === 'string' && values.quietHoursEnd !== '' ? values.quietHoursEnd : '08:00',
            disabled: busy || !quietHoursEnabled,
            onCommit: value => void write({ quietHoursEnd: value }),
          }),
        ),
        h('div', { style: styles.card },
          h('div', { style: styles.label }, t('labelTones')),
          ...TONE_FIELDS.map(entry => {
            const current = typeof values[entry.key] === 'string' && values[entry.key] !== ''
              ? values[entry.key]
              : entry.fallback
            const canPreview = !busy && current !== 'none'
            return h('div', { key: entry.key, style: styles.fieldRow },
              h('div', { style: styles.fieldText },
                h('div', { style: styles.name }, t(entry.labelKey)),
              ),
              h('div', { style: styles.toneControls },
                h('select', {
                  style: styles.select,
                  value: current,
                  disabled: busy,
                  onChange: event => void write({ [entry.key]: event.target.value }),
                },
                  h('option', { value: 'none' }, t('toneNone')),
                  ...TONE_OPTIONS.map(tone => h('option', { key: tone, value: tone }, tone)),
                ),
                h('button', {
                  type: 'button',
                  style: canPreview ? styles.previewButton : { ...styles.previewButton, ...styles.busy },
                  disabled: !canPreview,
                  onClick: () => void write({ previewToneRequest: current }),
                }, t('buttonPreview')),
              ),
            )
          }),
        ),
        h('div', { style: styles.card },
          h('div', { style: styles.label }, t('labelThresholds')),
          h(NumberField, {
            label: t('idleSecondsLabel'),
            hint: t('idleSecondsHint'),
            value: safeNumber(values.idleSeconds, 60),
            min: 15,
            max: 3600,
            disabled: busy,
            onCommit: value => void write({ idleSeconds: value }),
          }),
          h(NumberField, {
            label: t('finishCoalesceLabel'),
            hint: t('finishCoalesceHint'),
            value: Math.round(safeNumber(values.finishCoalesceMs, 4000) / 1000),
            min: 1,
            max: 30,
            disabled: busy,
            onCommit: value => void write({ finishCoalesceMs: Math.round(value * 1000) }),
          }),
          h(NumberField, {
            label: t('errorQuietLabel'),
            hint: t('errorQuietHint'),
            value: safeNumber(values.errorSessionQuietMinutes, 5),
            min: 1,
            max: 60,
            disabled: busy,
            onCommit: value => void write({ errorSessionQuietMinutes: value }),
          }),
          h(NumberField, {
            label: t('errorWindowLabel'),
            hint: t('errorWindowHint'),
            value: safeNumber(values.errorGlobalWindowMinutes, 10),
            min: 1,
            max: 120,
            disabled: busy,
            onCommit: value => void write({ errorGlobalWindowMinutes: value }),
          }),
          h(NumberField, {
            label: t('errorMaxLabel'),
            hint: t('errorMaxHint'),
            value: safeNumber(values.errorGlobalMax, 3),
            min: 1,
            max: 20,
            disabled: busy,
            onCommit: value => void write({ errorGlobalMax: value }),
          }),
        ),
        h('div', { style: styles.hint }, t('hintBanner')),
        enabled ? null : h('div', { style: styles.hint }, t('hintMasterOff')),
        error === null ? null : h('div', { style: styles.error }, error),
        view === null ? null : h('details', {},
          h('summary', { style: styles.hint }, fill(t('historySummary'), { count: history.length })),
          history.length === 0
            ? h('div', { style: styles.hint }, t('historyEmpty'))
            : h('div', { style: styles.historyList },
                history.some(item => typeof item.sessionId === 'string' && item.sessionId !== '')
                  ? h('div', { style: styles.hint }, t('historyJumpHint'))
                  : null,
                ...history.map((item, idx) => {
                  const hasSession = typeof item.sessionId === 'string' && item.sessionId !== ''
                  const metaText = `${String(item.at ?? '').slice(11, 19)} · ${item.channel}`
                  if (hasSession) {
                    return h('button', {
                      key: `${item.at}-${idx}`,
                      type: 'button',
                      style: { ...styles.historyRow, ...styles.historyRowClickable },
                      onClick: () => {
                        const opened = typeof onOpenSession === 'function' ? onOpenSession(item.sessionId) : false
                        if (!opened) setFeedback({ tone: 'warn', message: t('feedbackJumpUnavailable') })
                      },
                    },
                      h('span', {}, `${item.kind} · ${item.label}`),
                      h('span', { style: styles.historyMeta },
                        metaText,
                        h('span', { style: styles.historyAction }, t('historyOpen')),
                      ),
                    )
                  }
                  return h('div', { key: `${item.at}-${idx}`, style: styles.historyRow },
                    h('span', {}, `${item.kind} · ${item.label}`),
                    h('span', { style: styles.historyMeta }, metaText),
                  )
                }),
              ),
        ),
        view === null ? null : h('details', {},
          h('summary', { style: styles.hint }, t('rawSummary')),
          h('pre', { style: styles.pre }, JSON.stringify(values, undefined, 2)),
        ),
      )
    }

    return {
      // Keep dot notation for dual compatibility: DSH 0.3.x (cordis@4.2) registers
      // `remote.settings`, while DSH 0.4.x (cordis@4.3) normalizes `.` → `:` via
      // `normalizeServiceName` so both runtimes resolve `remote:settings`.
      inject: ['slots', 'remote', 'remote.settings'],
      apply(ctx) {
        // `ctx.remote` is a service property and throws unless injected; the
        // optional `ctx.get` route is the only safe way to read it from a
        // plugin that did not declare it as a hard dependency.
        const remote = () => {
          try {
            if (typeof ctx.get === 'function') {
              const service = ctx.get('remote')
              if (service !== undefined) return service
            }
          } catch {}
          try { return ctx.remote } catch { return undefined }
        }

        // Register the dictionary with the client locale service when it exists;
        // otherwise the page keeps the Chinese baseline.
        let t = fallback
        let locale
        try {
          locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined
          if (locale === undefined) {
            try { locale = ctx.locale } catch {}
          }
          if (locale !== undefined && typeof locale.register === 'function') {
            // 0.3.x / 0.4.x keep the untyped three-argument form for namespaces outside
            // LocaleNamespaceMap; register both baseline locales explicitly.
            const register = () => {
              const disposers = [
                locale.register(NS, 'zh', UI.zh),
                locale.register(NS, 'en', UI.en),
              ]
              return () => {
                for (const dispose of disposers) {
                  try { dispose() } catch {}
                }
              }
            }
            if (typeof ctx.effect === 'function') ctx.effect(register)
            else register()
            if (typeof locale.bind === 'function') {
              const bound = locale.bind(NS)
              const translate = typeof bound === 'function'
                ? bound
                : typeof bound?.t === 'function' ? bound.t.bind(bound) : undefined
              if (translate !== undefined) t = key => translate(key)
            }
          }
        } catch {}

        let disposed = false
        let localeRetryTimer = null
        let localeSyncDebounce = null
        let localeSyncPromise
        let localeSyncQueued = false
        const resolveLocale = () => {
          if (locale !== undefined) return locale
          try {
            if (typeof ctx.get === 'function') {
              const service = ctx.get('locale')
              if (service !== undefined) return service
            }
          } catch {}
          try { return ctx.locale } catch { return undefined }
        }
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            disposed = true
            localeSyncQueued = false
            if (localeRetryTimer !== null && typeof clearTimeout === 'function') {
              clearTimeout(localeRetryTimer)
              localeRetryTimer = null
            }
            if (localeSyncDebounce !== null && typeof clearTimeout === 'function') {
              clearTimeout(localeSyncDebounce)
              localeSyncDebounce = null
            }
          })
        }

        const requestLocaleSync = () => {
          if (disposed) return
          if (localeSyncPromise !== undefined) {
            localeSyncQueued = true
            return
          }
          if (localeSyncDebounce !== null && typeof clearTimeout === 'function') clearTimeout(localeSyncDebounce)
          localeSyncDebounce = setTimeout(() => {
            localeSyncDebounce = null
            void reportLocale()
          }, 120)
        }

        const scheduleLocaleRetry = attempt => {
          if (disposed || attempt >= 2 || typeof setTimeout !== 'function') return
          if (localeRetryTimer !== null && typeof clearTimeout === 'function') clearTimeout(localeRetryTimer)
          localeRetryTimer = setTimeout(() => {
            localeRetryTimer = null
            void reportLocale(attempt + 1)
          }, attempt === 0 ? 1500 : 4000)
        }

        const syncLocaleNow = async attempt => {
          if (disposed) return false
          try {
            const settings = remote()?.settings
            if (settings === undefined || typeof settings.describe !== 'function'
              || typeof settings.update !== 'function') {
              scheduleLocaleRetry(attempt)
              return false
            }
            const activeLocale = resolveLocale()
            // `apps/web/index.html` ships `<html lang="en">` until the async
            // locale plugin activates and calls `syncDocumentLanguage`. Wait
            // briefly for `locale` on cold start instead of overwriting a saved
            // `zh` preference with the HTML placeholder.
            if (activeLocale === undefined && attempt < 2 && typeof setTimeout === 'function') {
              scheduleLocaleRetry(attempt)
              return false
            }
            const readLocaleId = candidate => {
              if (typeof candidate === 'string') return candidate
              if (candidate !== null && typeof candidate === 'object' && typeof candidate.active === 'string') {
                return candidate.active
              }
              return ''
            }
            const language = String(
              readLocaleId(activeLocale?.current)
              || readLocaleId(activeLocale?.locale)
              || (typeof activeLocale?.getLocale === 'function' ? readLocaleId(activeLocale.getLocale()) : '')
              || (typeof activeLocale?.getSnapshot === 'function' ? readLocaleId(activeLocale.getSnapshot()) : '')
              || (typeof document !== 'undefined' ? document.documentElement?.lang : '')
              || (typeof navigator !== 'undefined' ? navigator.language : '')
              || '',
            )
            const next = language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
            const entry = await describeNamespace(settings)
            if (entry === undefined) {
              scheduleLocaleRetry(attempt)
              return false
            }
            const current = entry.value?.clientLocale
            if (current !== next) {
              unwrapRemote(await settings.update(NS, { clientLocale: next }, undefined))
              return true
            }
            return false
          } catch {
            scheduleLocaleRetry(attempt)
            return false
          }
        }

        /** Mirror the active UI language into the Host so it can localize notifications. */
        const reportLocale = (attempt = 0) => {
          if (disposed) return Promise.resolve(false)
          if (localeSyncPromise !== undefined) return localeSyncPromise
          const task = syncLocaleNow(attempt).finally(() => {
            if (localeSyncPromise === task) localeSyncPromise = undefined
            if (localeSyncQueued && !disposed) {
              localeSyncQueued = false
              requestLocaleSync()
            }
          })
          localeSyncPromise = task
          return task
        }
        void reportLocale()
        try {
          if (locale !== undefined && typeof locale.subscribe === 'function' && typeof ctx.effect === 'function') {
            ctx.effect(() => locale.subscribe(() => { requestLocaleSync() }))
          } else if (locale === undefined && typeof ctx.inject === 'function') {
            ctx.inject(['locale'], child => {
              locale = child.locale
              if (typeof child.locale?.subscribe === 'function') {
                child.effect(() => child.locale.subscribe(() => { requestLocaleSync() }))
              }
              void reportLocale()
            })
          }
        } catch {}
        try {
          if (typeof MutationObserver === 'function' && typeof ctx.effect === 'function') {
            const observer = new MutationObserver(() => { requestLocaleSync() })
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
            ctx.effect(() => () => observer.disconnect())
          }
        } catch {}

        // ── Click-through: bring the exact session that raised the banner ──
        // The native helper writes a click record; the Host maps the notification
        // identifier to its session and publishes the volatile `focusRequest`
        // field. Watch that field through the settings invalidation event (plus
        // window focus as a cheap fallback) and use DSH's own workspace service.
        let lastFocusRequest
        let focusPollBusy = false
        let focusPollQueued = false
        let warnedMissingWorkspace = false
        const openClickedSession = sessionId => {
          let workspace
          try {
            workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
          } catch {}
          if (workspace === undefined) {
            try { workspace = ctx.uiWorkspace } catch {}
          }
          if (workspace === undefined || typeof workspace.openSession !== 'function') {
            if (!warnedMissingWorkspace) {
              warnedMissingWorkspace = true
              console.warn('[approval-notify] uiWorkspace.openSession is unavailable; notification clicks only focus DSH')
            }
            return false
          }
          try {
            workspace.openSession(sessionId)
            return true
          } catch (error) {
            console.warn('[approval-notify] could not open the clicked notification session', error)
            return false
          }
        }
        const acknowledgeFocus = async (nonce, ok, sessionId) => {
          try {
            const settings = remote()?.settings
            if (settings === undefined || typeof settings.update !== 'function') return
            await settings.update(NS, {
              focusAck: JSON.stringify({ nonce, ok, sessionId, at: new Date().toISOString() }),
            }, undefined)
          } catch {}
        }
        const pollFocusRequest = async (fresh = false) => {
          if (disposed || focusPollBusy) {
            if (!disposed) focusPollQueued = true
            return
          }
          focusPollBusy = true
          try {
            const settings = remote()?.settings
            if (settings === undefined || typeof settings.describe !== 'function') return
            const entry = await describeNamespace(settings, fresh)
            const raw = entry?.value?.focusRequest
            const token = typeof raw === 'string' ? raw : ''
            if (lastFocusRequest === undefined) {
              lastFocusRequest = token
              return
            }
            if (token === '' || token === lastFocusRequest) return
            lastFocusRequest = token
            let request
            try { request = JSON.parse(token) } catch { return }
            if (request === null || typeof request !== 'object'
              || typeof request.sessionId !== 'string' || request.sessionId === '') return
            const opened = openClickedSession(request.sessionId)
            await acknowledgeFocus(String(request.nonce ?? ''), opened, request.sessionId)
          } catch {} finally {
            focusPollBusy = false
            if (focusPollQueued && !disposed) {
              focusPollQueued = false
              void pollFocusRequest(true)
            }
          }
        }
        const subscribeFocusRequest = () => {
          const cleanups = []
          const requestCheck = () => { void pollFocusRequest(true) }
          try {
            const service = remote()
            if (service !== undefined && typeof service.$on === 'function') {
              const dispose = service.$on('settings/document-updated', ns => {
                if (typeof ns === 'string' && ns !== '' && ns !== NS) return
                requestCheck()
              })
              if (typeof dispose === 'function') cleanups.push(dispose)
            }
          } catch {}
          try {
            if (typeof ctx.on === 'function') {
              const dispose = ctx.on('connection/reset', requestCheck)
              if (typeof dispose === 'function') cleanups.push(dispose)
            }
          } catch {}
          try {
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
              window.addEventListener('focus', requestCheck)
              cleanups.push(() => window.removeEventListener('focus', requestCheck))
              if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
                document.addEventListener('visibilitychange', requestCheck)
                cleanups.push(() => document.removeEventListener('visibilitychange', requestCheck))
              }
            }
          } catch {}
          return () => {
            for (const dispose of cleanups) {
              try { dispose() } catch {}
            }
          }
        }
        try {
          const startFocusWatch = () => {
            const dispose = subscribeFocusRequest()
            // Seed the baseline from the settings this session already loaded
            // (shared in-flight read) and react to later host writes without polling.
            void pollFocusRequest(false)
            return dispose
          }
          if (typeof ctx.effect === 'function') ctx.effect(startFocusWatch)
          else startFocusWatch()
        } catch {}

        function SectionIcon({ size = 16, active = false }) {
          const edge = typeof size === 'number' && size > 0 ? size : 16
          return h('svg', {
            width: edge,
            height: edge,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: active ? 1.85 : 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': 'true',
          },
            h('path', { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' }),
            h('path', { d: 'M13.73 21a2 2 0 0 1-3.46 0' }),
          )
        }

        const Page = props => h(PageView, { ...props, remote, t, locale, onSyncLocale: reportLocale, onOpenSession: openClickedSession })

        // DSH 0.3.x / 0.4.x: the row's configure page on the Plugins page and a
        // Settings navigation entry. Both receive the standard slot props.
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@wphhyan/dsh-approval-notify#approval-notify',
        }, Page))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'approval-notify',
          order: 56,
          label: () => t('tab'),
        }, Page))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'approval-notify',
        }, SectionIcon))

      },
    }
  },
})
