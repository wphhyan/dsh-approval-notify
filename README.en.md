# dsh-approval-notify

[简体中文](README.md) | **English**

Raises a macOS Notification Center banner at the four moments an agent stops and waits for you: a tool approval, an ask_user_question prompt, a finished turn, and a session error — one switch each, and clicking the banner brings DSH back to the front and opens the Session that raised it.

![platform](https://img.shields.io/badge/platform-macOS-000000)
[![npm](https://img.shields.io/npm/v/@wphhyan/dsh-approval-notify?color=CB3837)](https://www.npmjs.com/package/@wphhyan/dsh-approval-notify)
![DSH](https://img.shields.io/badge/DSH-0.3.x%20%7C%200.4.x-4B6BFB)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)
![CI](https://github.com/wphhyan/dsh-approval-notify/actions/workflows/ci.yml/badge.svg)

| Event | Source | Default |
| --- | --- | --- |
| **Approval** | `approval/request` — a tool call needs permission; only exists while the permission preset asks (read-only / workspace-write) | on |
| **Question** | `user-questions/request` — the agent calls `ask_user_question` | on |
| **Finish** | `api-session/status` — a session stops running and waits for you; skipped while DSH is frontmost | on |
| **Error** | `api-session/error` — a session or turn failed | on |

The approval and question events are Cordis waterfalls: the plugin registers with `prepend` ahead of the gateway forwarding listener, listens, announces, and always delegates with `next()`. It never answers, and a missing banner can never block a tool call.

## Install

Requires macOS and DSH `^0.3.0-rc.1 || ^0.4.0-rc.1`.

```sh
dsh plugin --profile <profile> add github:wphhyan/dsh-approval-notify
# or install from npm
dsh plugin --profile <profile> add @wphhyan/dsh-approval-notify
```

The npm name is `@wphhyan/dsh-approval-notify`; the unscoped `dsh-approval-notify` name belongs to another project.

Then enable the bundle, and restart the desktop app (⌘Q) so the Host half loads its module generation. On desktop the profile is usually `desktop`; find it on the **Plugins** sidebar page.

The market install is the same package: **Plugins → Marketplace** (or **Discover** if the custom plugin index extension is enabled), search for `dsh-approval-notify`, install, enable, restart.

## What you get

- **Clickable banners with quick mute.** A ~600 KB `DSH Notify` helper app ships with the plugin (source in `helper/`, reproducible build script) and posts the banner from its own identity: clicking it brings the DSH desktop app to the front and opens the Session that raised the notification (using the app's own `dsh://open` when it is not running), or opens the page when only `dsh web` runs. Expanding the banner action menu also offers **Mute session 10m** to silence that session for 10 minutes without foregrounding DSH, with a one-click unmute button in Settings. The notification permission is requested only by the settings page's request button.
- **Per-event custom alert tones with preview.** Defaults to approval Glass, question Ping, finish Tink, error Basso, and lets you pick from 14 macOS system tones, mute individual event kinds, or preview any tone directly from Settings; the system plays the tone with the banner so Focus/mute rules apply naturally.
- **Auto-dismiss stale banners.** Once you answer an approval or `ask_user_question` in DSH, its stale banner is automatically removed from Notification Center (toggleable in Settings).
- **Quiet hours (Do Not Disturb).** Configure an `HH:MM`–`HH:MM` window (including overnight ranges like `23:00`–`08:00`) that silences all reminders except test/self-check.
- **Simplified notification content.** Optionally hide tool names, question text, and session names from banners — useful for privacy while screen-sharing.
- **Quiet when it should be.** Finish reminders offer three policies (do not skip / skip while DSH is frontmost / only when away); away mode uses system idle time; one finish reminder per session per 5 s; sessions finishing within 4 s merge into one banner; error reminders enforce both per-session and global window caps; the same `callId` is announced once per 3 s.
- **Settings page** under **Settings → Approval notifications** (or from the **Plugins** sidebar page): status card with live indicator dot, three grouped switch cards (Event switches / Behavior & privacy / Delivery & advanced), finish-reminder policy, quiet hours, four custom tone selectors with preview buttons, five thresholds, recent 10 notifications history with click-to-open session links, and six buttons — **Request notification permission**, **Send test notification**, **Self-check**, **Open system notification settings**, **Refresh**, **Reset counters** (two-click confirmation). Action buttons show a busy state and result feedback while running.
- **A tool for your agent**: `dsh_approval_notify` with `status`, `test`, and `diagnose`; the old `approval_notify` name stays as an alias so existing prompts keep working.
- **Copy follows the UI language**: the settings page registers Chinese and English dictionaries with the DSH locale service and switches live; the Host picks its notification, status and tool text from the `clientLocale` the page writes (Chinese for Chinese, English otherwise).

## Delivery and limitations

- With **clickable** on, the helper posts the banner and macOS shows it as **DSH Notify**; clicking it brings DSH to the front and opens the originating Session. The permission is requested only by the **Request notification permission** button in the settings page — a notification itself never opens an authorization dialog. Without permission, or after a denial, delivery does not silently fall back to the compatible channel by default (to avoid opening Script Editor on click); turn on **Allow Script Editor fallback** if you want the fallback, and clickable banners resume once you allow DSH Notify in System Settings → Notifications.
- **Scheduled runs stay quiet by default**: sessions created by `dsh-automation-session-*` (the scheduling plugin) do not raise finish or error reminders, so a broken one-minute task cannot fill the notification center; turn on **Also announce scheduled runs** when you want them.
- Delivery falls back to `osascript display notification` only when **clickable** is turned off or **Allow Script Editor fallback** is explicitly enabled: no permission prompt, but macOS attributes the banner to **Script Editor** (「脚本编辑器」) and it cannot be clicked. When **clickable** is on and the fallback switch stays off, an unauthorized, failed, or missing helper never posts a Script Editor banner (if sound is on, a single fallback tone is played via `afplay`).
- Both channels require macOS notification permission and an inactive Focus mode; muted entries are dropped silently.
- **The helper is copied to a stable directory**: the first run copies it to `~/Library/Application Support/dsh-approval-notify/DSHNotify.app` and registers it with LaunchServices, and plugin upgrades automatically refresh it using the stored version marker so older banners keep working; uninstalling the plugin does not remove that directory automatically, so delete it manually if you want a full cleanup.
- **A click opens the originating Session**: DSH 0.3.x / 0.4.x has no Session-level deep link, so the helper appends the clicked banner's notification identifier to `~/Library/Application Support/dsh-approval-notify/clicks.jsonl` (mode `0600`, containing only the identifier and timestamp). The Host tails new records and maps the identifier back to the Session that raised it (approvals, questions and errors open their own Session; a coalesced finish banner opens the most recently finished one), then publishes a one-shot `focusRequest`. On the settings invalidation event the client calls DSH's own `uiWorkspace.openSession(sessionId)` and acknowledges with `focusAck` — no always-on polling. Self-check notices, unknown or expired identifiers only focus DSH; a missing `uiWorkspace` or Session falls back safely to focusing. The mapping lives in the current Host process, so banners older than a DSH restart only focus.
- Exit code 0 means the notification server **accepted the request**, not that you saw it. Focus modes, muting **DSH Notify** (or **Script Editor** for the fallback channel) in System Settings, or a locked screen drop it silently, so the plugin reports "submitted" instead of "seen".
- macOS only. On other platforms the tool reports the channel as unavailable.
- Approval reminders never appear under the `full-access` preset: it rejects approval-requiring calls outright, so no request exists to announce. Switch to read-only or workspace-write to exercise that channel.
- The plugin writes only its own status counters (`plugin-data/dsh-approval-notify/`), the click log (`Application Support/dsh-approval-notify/clicks.jsonl`, mode `0600`), and its own volatile config fields. It never edits the profile patch file directly.

## Troubleshooting

1. **Settings → Approval notifications → Request notification permission** (or from the **Plugins** sidebar page; once — it shows the single system dialog), then **Send test notification**. If a banner appears, the channel works.
2. **Self-check** also reports the frontmost app and the tone result.
3. **Open system notification settings** jumps to the macOS pane. Note that **DSH Notify** and **DeepSeek Harness** are **two separate entries** in macOS System Settings → Notifications; check that **DSH Notify** (or **Script Editor** for the fallback channel) is allowed and that a Focus mode is not on. After changing permissions, no DSH restart is needed — click **Refresh** on the settings page to re-probe authorization.
4. Check `~/.dsh/profiles/<profile>/plugin-data/dsh-approval-notify/debug.log` for `notify(...)` lines, and `state.json` for the counters.

## Implementation

- `lib/controller.js` / `lib/tool.js` / `lib/format.js` / `lib/quiet-hours.js` — Cordis-decoupled orchestration and pure logic layers with full end-to-end unit tests.
- `lib/platform.js` — cross-platform capability abstraction and adapter registry supporting custom adapter delegation for `deliver` / `dismiss` / `previewTone` and auth probes.
- `lib/notify.js` — dispatches post/dismiss commands through private `inbox` / `reports` (`0700`) directories to the `flock`-guarded single-instance on-demand `helper/DSHNotify.app` daemon (`open -n -g -a`, `createdAt` 60 s expiry, graceful old-daemon `shutdown` on upgrade, auto-dismiss, and cold-click URL persistence); falls back to AppleScript + `osascript` only when click-to-focus is off or `osascriptFallback` is enabled, otherwise plays a fallback tone via `afplay` when sound is enabled.
- `lib/click-bridge.js` — tails newly appended click records from the helper, accepting only complete JSON lines added after startup and ignoring old records or malformed lines.
- `helper/dsh-notify.m` — Objective-C notification helper supporting `flock`-guarded single-instance `--daemon` mode (`_Atomic` thread-safe idle exit), `UNUserNotificationCenter` delivery, per-notification `userInfo` click routing and cold-click URL recovery, bilingual quick actions (`DSH_OPEN_ZH` / `DSH_OPEN`), and click logging; `helper/build.sh` compiles universal (arm64 + x86_64) and requires ad-hoc signing to succeed.
- `lib/system.js` — non-blocking async frontmost-app and idle probes through `lsappinfo` / `ioreg` (5 s cache, short-circuited off macOS), plus opening the notification settings pane; `lib/exec.js` holds the shared short-lived subprocess runner.
- `lib/state.js` — atomic counters, last event, and the recent 10-entry history under `plugin-data` (tolerating older state documents), with automatic `debug.log` rotation above 64 KB.
- `client.js` — the settings page, reading and writing this plugin's settings namespace through `ctx.remote.settings`; listens for `settings/document-updated` for live passive refresh, calls `uiWorkspace.openSession` on a banner click, and writes back `focusAck`.

## Development

```sh
npm run check   # syntax check with node --check
npm test        # node:test: 15 test files (101 tests) covering pure functions, platform abstraction, controller, client, click bridge, state, manifest, and helper
```

`helper/build.sh` rebuilds the universal `DSH Notify` helper with clang (macOS plus the Xcode command line tools) and stamps the `package.json` version into `CFBundleShortVersionString`. CI runs the syntax check, the unit tests and a `npm pack` file-list assertion on Ubuntu, plus a macOS job that builds the helper, verifies its signature/version and smoke-tests `--status`. Pushing a `v*` tag triggers `.github/workflows/publish.yml`, which verifies the tag matches `package.json`, runs checks and tests, publishes to npm via OIDC Trusted Publishing (with Sigstore provenance), and creates the matching GitHub Release automatically.

Helper modes: `--status` prints the notification authorization (0 not determined, 1 denied, 2 allowed, 3 provisional, 4 ephemeral), `--request` asks once, `--dismiss <id>` removes a delivered banner, `--activate-now --focus-url dsh://open` only focuses the window, `--simulate-click <id> --click-file <path>` writes one click record for diagnostics, and a no-argument launch behaves like clicking an older banner. The web GUI URL travels through a `0600` temp file (`--url-file`, deleted immediately after read; `DSH_NOTIFY_URL` remains supported for manual debugging), never in the process arguments.

## License

[MITNC-1.0](LICENSE) (MIT + No Claude)
