# dsh-approval-notify

[简体中文](README.md) | **English**

Raises a macOS Notification Center banner at the four moments an agent stops and waits for you: a tool approval, an ask_user_question prompt, a finished turn, and a session error — one switch each, and clicking the banner brings DSH back to the front.

![platform](https://img.shields.io/badge/platform-macOS-000000)
![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.3.0--rc.1-4B6BFB)
![license](https://img.shields.io/badge/license-MIT-green)
![CI](https://github.com/wphhyan/dsh-approval-notify/actions/workflows/ci.yml/badge.svg)

| Event | Source | Default |
| --- | --- | --- |
| **Approval** | `approval/request` — a tool call needs permission; only exists while the permission preset asks (read-only / workspace-write) | on |
| **Question** | `user-questions/request` — the agent calls `ask_user_question` | on |
| **Finish** | `api-session/status` — a session stops running and waits for you; skipped while DSH is frontmost | on |
| **Error** | `api-session/error` — a session or turn failed | on |

The approval and question events are Cordis waterfalls: the plugin listens, announces, and always delegates with `next()`. It never answers, and a missing banner can never block a tool call.

## Install

Requires macOS and DSH `^0.3.0-rc.1`.

```sh
dsh plugin --profile <profile> add github:wphhyan/dsh-approval-notify
# or install from npm
dsh plugin --profile <profile> add @wphhyan/dsh-approval-notify
```

The npm name is `@wphhyan/dsh-approval-notify`; the unscoped `dsh-approval-notify` name belongs to another project.

Then enable the bundle, and restart the desktop app (⌘Q) so the Host half loads its module generation. On desktop the profile is usually `desktop`; find it in **Settings → Plugins**.

The market install is the same package: **Plugins → Discover**, search for `dsh-approval-notify`, install, enable, restart.

## What you get

- **Clickable banners that open the originating Session.** A ~600 KB `DSH Notify` helper app ships with the plugin (source in `helper/`, reproducible build script) and posts the banner from its own identity: clicking it brings the DSH desktop app to the front and opens the Session that raised the notification (using the app's own `dsh://open` when it is not running), or opens the page when only `dsh web` runs. The notification permission is requested only by the settings page's request button.
- **Per-event custom alert tones.** Defaults to approval Glass, question Ping, finish Tink, error Basso, and lets you pick from 14 macOS system tones or mute individual event kinds; the system plays the tone with the banner so Focus/mute rules apply naturally.
- **Auto-dismiss stale banners.** Once you answer an approval or `ask_user_question` in DSH, its stale banner is automatically removed from Notification Center (toggleable in Settings).
- **Quiet hours (Do Not Disturb).** Configure an `HH:MM`–`HH:MM` window (including overnight ranges like `23:00`–`08:00`) that silences all reminders except test/self-check.
- **Quiet when it should be.** Finish reminders offer three policies (do not skip / skip while DSH is frontmost / only when away); away mode uses system idle time; one finish reminder per session per 5 s; sessions finishing within 4 s merge into one banner; error reminders enforce both per-session and global window caps; the same `callId` is announced once per 3 s.
- **Settings page** under **Settings → Approval notifications** (or from **Settings → Plugins**): status card with live indicator dot, ten switches, finish-reminder policy, quiet hours, four custom tone selectors, five thresholds, recent 10 notifications history, and six buttons — **Request notification permission**, **Send test notification**, **Self-check**, **Open system notification settings**, **Refresh**, **Reset counters** (two-click confirmation).
- **A tool for your agent**: `dsh_approval_notify` with `status`, `test`, and `diagnose`; the old `approval_notify` name stays as an alias so existing prompts keep working.
- **Copy follows the UI language**: the settings page registers Chinese and English dictionaries with the DSH locale service and switches live; the Host picks its notification, status and tool text from the `clientLocale` the page writes (Chinese for Chinese, English otherwise).

## Delivery and limitations

- With **clickable** on, the helper posts the banner and macOS shows it as **DSH Notify**; clicking it brings DSH to the front. The permission is requested only by the **Request notification permission** button in the settings page — a notification itself never opens an authorization dialog. Without permission, or after a denial, delivery falls back to the compatible channel automatically (banners still arrive, shown as Script Editor) until you allow DSH Notify in System Settings → Notifications.
- **Scheduled runs stay quiet by default**: sessions created by `dsh-automation-session-*` (the scheduling plugin) do not raise finish or error reminders, so a broken one-minute task cannot fill the notification center; turn on **Also notify scheduled runs** when you want them.
- With **clickable** off (or the helper missing), delivery falls back to `osascript display notification`: no permission prompt, but macOS attributes the banner to **Script Editor** (「脚本编辑器」) and it cannot be clicked. That channel stays as the safety net.
- **The helper is copied to a stable directory**: the first run copies it to `~/Library/Application Support/dsh-approval-notify/DSHNotify.app` and registers it with LaunchServices, so plugin upgrades cannot break older banners; removing the plugin still invalidates them.
- **A click opens the originating Session**: DSH 0.3.0-rc.3 has no Session-level deep link, so the helper appends the clicked banner's identifier to `~/Library/Application Support/dsh-approval-notify/clicks.jsonl`. The Host maps that identifier back to the Session that raised the banner and publishes a volatile `focusRequest`; the web client calls `uiWorkspace.openSession(sessionId)`. Approvals, questions and errors open their own Session; a coalesced finish banner opens the most recently finished one. Self-check notifications, unknown or expired identifiers only focus DSH, and a missing `uiWorkspace` or Session falls back to focusing. The mapping lives in the current Host process, so banners older than a DSH restart only focus.
- Exit code 0 means the notification server **accepted the request**, not that you saw it. Focus modes, muting Script Editor in System Settings, or a locked screen drop it silently, so the plugin reports "submitted" instead of "seen".
- macOS only. On other platforms the tool reports the channel as unavailable.
- Approval reminders never appear under the `full-access` preset: it rejects approval-requiring calls outright, so no request exists to announce. Switch to read-only or workspace-write to exercise that channel.
- The plugin writes only its own status counters (`plugin-data/dsh-approval-notify/`) and its own volatile config fields. It never edits the profile patch file directly.

## Troubleshooting

1. **Settings → Approval notifications → Request notification permission** (or from **Settings → Plugins**; once — it shows the single system dialog), then **Send test notification**. If a banner appears, the channel works.
2. **Self-check** also reports the frontmost app and the tone result.
3. **Open system notification settings** jumps to the macOS pane; check that **DSH Notify** (or **Script Editor** for the fallback channel) is allowed and that a Focus mode is not on.
4. Check `~/.dsh/profiles/<profile>/plugin-data/dsh-approval-notify/debug.log` for `notify(...)` lines, and `state.json` for the counters.

## Implementation

- `lib/controller.js` / `lib/tool.js` / `lib/format.js` / `lib/quiet-hours.js` — Cordis-decoupled orchestration and pure logic layers with full end-to-end unit tests.
- `lib/notify.js` — launches `helper/DSHNotify.app` via `open -n -g -a` with event-driven `fs.watch` report detection (plus `--dismiss` for stale banners), falling back to AppleScript + `osascript` and `afplay`.
- `helper/dsh-notify.m` — about 200 lines of Objective-C: deliver through `UNUserNotificationCenter`, keep a run loop alive for the click, then activate `com.deepseek.dsh` or open the web GUI URL; `helper/build.sh` compiles universal (arm64 + x86_64) and ad-hoc signs it.
- `lib/system.js` — non-blocking async frontmost-app and idle probes through `lsappinfo` / `ioreg` (5 s cache), plus opening the notification settings pane.
- `lib/state.js` — atomic counters and last event under `plugin-data`, tolerating an older state document.
- `client.js` — the settings page, reading and writing this plugin's settings namespace through `ctx.remote.settings`.

## Development

```sh
npm run check   # syntax check with node --check
npm test        # node:test: pure functions, state document, manifest, helper
```

`helper/build.sh` rebuilds the universal `DSH Notify` helper with clang (macOS plus the Xcode command line tools) and stamps the `package.json` version into `CFBundleShortVersionString`. CI runs the syntax check, the unit tests and a `npm pack` file-list assertion on Ubuntu, plus a macOS job that builds the helper, verifies its signature/version and smoke-tests `--status`.

Helper modes: `--status` prints the notification authorization (0 not determined, 1 denied, 2 allowed), `--request` asks once, `--activate-now --focus-url dsh://open` only focuses the window, and a no-argument launch behaves like clicking an older banner. The web GUI URL travels through a `0600` temp file (`--url-file`, deleted immediately after read; `DSH_NOTIFY_URL` remains supported for manual debugging), never in the process arguments.

## License

MIT
