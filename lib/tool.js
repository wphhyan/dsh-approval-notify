/**
 * Agent tool registration (`dsh_approval_notify` and deprecated `approval_notify`).
 */

import { fmt } from './messages.js'

/**
 * Create the primary `dsh_approval_notify` tool definition.
 * @param {object} deps - controller and runtime probes.
 */
export function createToolDefinition({
  controller,
  read,
  isSupported,
  getFrontmost,
  refreshHelperAuthorization,
  helperAuthorization,
}) {
  return {
    name: 'dsh_approval_notify',
    description:
      'Inspect, test, or diagnose the desktop notifications this profile sends while an agent waits for you. `status` reports the '
      + 'switches, the counters, and the last event; `test` sends one notification through the same channel as a real event; '
      + '`diagnose` sends it and also reports the frontmost app and the tone channel. Approval requests only exist while the '
      + 'permission preset asks for approval; under a preset that never asks, nothing is announced. The plugin notifies only — it '
      + 'never answers an approval or a question.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'test', 'diagnose'],
          description: 'status reads the switches and counters; test sends one notification; diagnose adds the channel checks.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'test', 'diagnose'] },
          supported: { type: 'boolean' },
          enabled: { type: 'boolean' },
          approvals: { type: 'boolean' },
          questions: { type: 'boolean' },
          finishes: { type: 'boolean' },
          errors: { type: 'boolean' },
          sound: { type: 'boolean' },
          finishQuiet: { type: 'string', enum: ['off', 'focused', 'idle'] },
          idleSeconds: { type: 'integer' },
          redactDetails: { type: 'boolean' },
          clickable: { type: 'boolean' },
          scheduled: { type: 'boolean' },
          helperAuthorization: { type: 'string' },
          approvalsSeen: { type: 'integer' },
          questionsSeen: { type: 'integer' },
          finishesSeen: { type: 'integer' },
          errorsSeen: { type: 'integer' },
          mutedSessionsCount: { type: 'integer' },
          lastEvent: { type: 'string' },
          channel: { type: 'string' },
          frontmost: { type: 'string' },
          message: { type: 'string' },
        },
        required: [
          'action',
          'supported',
          'enabled',
          'approvals',
          'questions',
          'finishes',
          'errors',
          'sound',
          'finishQuiet',
          'idleSeconds',
          'redactDetails',
          'clickable',
          'scheduled',
          'helperAuthorization',
          'approvalsSeen',
          'questionsSeen',
          'finishesSeen',
          'errorsSeen',
          'mutedSessionsCount',
          'lastEvent',
          'channel',
          'frontmost',
          'message',
        ],
        additionalProperties: false,
      },
      render(_args, value) {
        const t = controller.text()
        const onOff = candidate => (candidate ? t.on : t.off)
        const lines = [
          value.supported ? value.channel : t.toolUnsupported,
          fmt(t.toolCounters, {
            approvals: value.approvalsSeen,
            questions: value.questionsSeen,
            finishes: value.finishesSeen,
            errors: value.errorsSeen,
            last: value.lastEvent === '' ? t.statusNever : value.lastEvent,
          }),
          fmt(t.toolSwitches, {
            enabled: onOff(value.enabled),
            approvals: onOff(value.approvals),
            questions: onOff(value.questions),
            finishes: onOff(value.finishes),
            errors: onOff(value.errors),
            sound: onOff(value.sound),
            clickable: onOff(value.clickable),
            scheduled: value.scheduled ? t.scheduledOn : t.scheduledOff,
          }),
          fmt(t.toolPolicy, {
            quiet: value.finishQuiet,
            idle: value.idleSeconds,
            redact: onOff(value.redactDetails),
            auth: value.helperAuthorization,
          }),
          fmt(t.toolFrontmost, { app: value.frontmost }),
        ]
        if (value.mutedSessionsCount > 0) {
          lines.push(fmt(t.detailMutedSessions, { count: value.mutedSessionsCount }))
        }
        if (value.message !== '') lines.push(value.message)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted()
      const action = args?.action === 'test' ? 'test' : args?.action === 'diagnose' ? 'diagnose' : 'status'
      await refreshHelperAuthorization()
      let message = ''
      if (action === 'test') {
        const outcome = await controller.runTest()
        message = outcome.message
        await controller.publish(message, { force: true })
      } else if (action === 'diagnose') {
        message = await controller.runDiagnose()
        await controller.publish(message, { force: true })
      }
      const app = await getFrontmost()
      const snap = controller.getSnapshot()
      const t = controller.text()
      return {
        action,
        supported: isSupported(),
        enabled: read('enabled') === true,
        approvals: read('approvals') === true,
        questions: read('questions') === true,
        finishes: read('finishes') === true,
        errors: read('errors') === true,
        sound: read('sound') === true,
        finishQuiet: snap.quietMode,
        idleSeconds: snap.idleSeconds,
        redactDetails: read('redactDetails') === true,
        clickable: read('clickable') === true,
        scheduled: read('scheduled') === true,
        helperAuthorization: helperAuthorization(),
        approvalsSeen: Number(snap.state.approvals ?? 0),
        questionsSeen: Number(snap.state.questions ?? 0),
        finishesSeen: Number(snap.state.finishes ?? 0),
        errorsSeen: Number(snap.state.errors ?? 0),
        mutedSessionsCount: Number(snap.mutedSessionsCount ?? 0),
        lastEvent: snap.lastEvent,
        channel: fmt(snap.clickReady ? t.toolChannelHelper : t.toolChannelOsascript, {
          sound: read('sound') === true ? t.toneSuffix : '',
        }),
        frontmost: app.name === '' ? app.bundleId : app.name,
        message,
      }
    },
  }
}

/**
 * Create the deprecated `approval_notify` alias pointing to `dsh_approval_notify`.
 * @param {object} definition - primary tool definition.
 */
export function createToolAlias(definition) {
  return {
    ...definition,
    name: 'approval_notify',
    description: `Deprecated alias of \`dsh_approval_notify\`; use that name. ${definition.description}`,
  }
}
