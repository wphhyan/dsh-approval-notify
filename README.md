# dsh-approval-notify

**简体中文** | [English](README.en.md)

Agent 停下来等你时，弹一条 macOS 通知中心横幅：工具审批、ask_user_question 提问、会话跑完一轮、会话出错，四个时刻各一个开关；横幅可点击，点一下把 DSH 切到前台并打开触发这条通知的会话。

![platform](https://img.shields.io/badge/platform-macOS-000000)
[![npm](https://img.shields.io/npm/v/@wphhyan/dsh-approval-notify?color=CB3837)](https://www.npmjs.com/package/@wphhyan/dsh-approval-notify)
![DSH](https://img.shields.io/badge/DSH-0.3.x%20%7C%200.4.x-4B6BFB)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)
![CI](https://github.com/wphhyan/dsh-approval-notify/actions/workflows/ci.yml/badge.svg)

| 时刻 | 事件源 | 默认 |
| --- | --- | --- |
| **审批** | `approval/request` —— 工具调用需要授权；只在权限模式的审批为「询问」（只读 / 工作区写入）时出现 | 开 |
| **提问** | `user-questions/request` —— Agent 调用 `ask_user_question` | 开 |
| **完成** | `api-session/status` —— 会话跑完一轮开始等你；DSH 在前台时跳过 | 开 |
| **出错** | `api-session/error` —— 会话或回合失败 | 开 |

审批与提问是 Cordis waterfall：插件以 `prepend` 优先级注册在前端转发监听器之前，只旁听、只提醒，然后永远 `next()`。它不会替你做决定，横幅发不出去也不可能卡住工具调用。

## 安装

需要 macOS 和 DSH `^0.3.0-rc.1 || ^0.4.0-rc.1`。

```sh
dsh plugin --profile <profile> add github:wphhyan/dsh-approval-notify
# 或从 npm 安装
dsh plugin --profile <profile> add @wphhyan/dsh-approval-notify
```

npm 包名是 `@wphhyan/dsh-approval-notify`：`dsh-approval-notify` 这个无作用域名已被另一个项目占用。

然后在侧边栏 **插件** 页启用该 bundle，并 **⌘Q 重启桌面端**（Host 半边的 JS 模块只在重启后换成新的一份）。桌面端的 profile 通常是 `desktop`。

插件市场里是同一个包：**插件 → 插件市场**（启用自定义插件索引后也可在 **发现** 中查看），搜索 `dsh-approval-notify`，安装、启用、重启。

## 它会做什么

- **横幅可点击且支持快捷静音**：插件自带一个约 600 KB 的 `DSH Notify` 小应用（源码在 `helper/`，构建脚本可复现），从它自己的身份发送横幅；点一下横幅就把 DSH 切到前台并打开触发这条通知的会话（DSH 没在运行时用官方 `dsh://open` 拉起），只有 `dsh web` 在跑时则打开页面；展开横幅操作菜单还可直接点 **Mute session 10m**，在不切前台的前提下将该会话临时静音 10 分钟，设置页可随时一键解除。授权只在设置页点「请求通知授权」时请求一次。
- **提示音可按事件自定义并支持试听**：默认审批 Glass、提问 Ping、完成 Tink、出错 Basso，可在设置页按事件自由切换 14 种 macOS 系统提示音或单独静音，并支持一键试听；提示音随横幅交给系统播放，专注模式与静音照常生效。
- **处理后自动撤回过期横幅**：在 DSH 中同意/拒绝审批或回答 `ask_user_question` 后，自动从通知中心撤回对应的旧横幅（可在设置页开关）。
- **免打扰时段**：支持自定义 `HH:MM`–`HH:MM`（含跨午夜，如 `23:00`–`08:00`）免打扰时段，静音除测试/自检外的所有通知。
- **通知内容从简**：可选隐藏横幅中的工具名、提问内容与会话名，仅提示有事件发生，方便在共享屏幕或公共场合保护隐私。
- **该安静时安静**：完成提醒支持三档策略（不跳过 / DSH 前台时跳过 / 离开键盘才提醒）；空闲模式使用系统空闲时间，阈值可调；同一会话 5 秒内只有一条完成提醒；多个会话在 4 秒内同时结束会合并成一条；出错提醒支持同会话间隔与全局窗口上限；同一 `callId` 3 秒内只提醒一次。
- **设置页**在 **设置 → 审批提醒**（也可在侧边栏 **插件** 页打开本插件的配置页）：带状态指示灯的状态卡、三组分类开关（事件开关 / 行为与隐私 / 投递通道与高级选项）、完成提醒策略、免打扰时段、四类自定义提示音与试听按钮、五个阈值输入、可点击直达来源会话的最近 10 条通知记录，以及六个按钮——**请求通知授权**、**发送测试通知**、**自检**、**打开系统通知设置**、**刷新**、**清零计数**（二次点击确认防误触）。点击按钮会显示处理中状态与执行结果反馈。
- **给 Agent 的工具**：`dsh_approval_notify`，支持 `status`、`test`、`diagnose`；旧名 `approval_notify` 保留为别名，已有提示词不用改。
- **文案跟随界面语言**：设置页通过 DSH 的 locale 服务注册中英文字典，切换语言即时生效；Host 侧从页面写入的 `clientLocale` 选择通知、状态行与工具输出的语言（中文用中文，其他语言用英文）。

## 送达与限制

- **点击切回**开启时，横幅由自带的 `DSH Notify` 应用发出，系统里显示为「DSH Notify」，点击把 DSH 切到前台并打开对应会话。授权只在你点设置页的「请求通知授权」时请求，**通知本身永远不会弹授权框**；未授权或被拒绝时默认不再静默退回兼容通道（避免点击横幅误打开「脚本编辑器」），如需退回可在设置页手动开启「允许退回『脚本编辑器』通道」，在系统设置 → 通知 → DSH Notify 里允许后即可恢复可点击横幅。
- **定时任务默认不提醒**：`dsh-automation-session-*` 这类由定时任务创建的会话不发「完成」「出错」通知，避免每分钟跑一次的坏任务刷屏；需要时打开「定时任务也提醒」。
- **点击切回**关闭，或手动开启「允许退回『脚本编辑器』通道」时，才会退回 `osascript display notification`：无需授权，但 macOS 会把横幅归到 **「脚本编辑器 / Script Editor」** 名下，且不能点击。若「点击切回」开启且兜底开关保持关闭，helper 未授权、失败或缺失时不会弹出「脚本编辑器」横幅（若开启了提示音，会通过 `afplay` 播放一次兜底提示音）。
- 两种通道都需要系统通知权限与未开启专注模式；被静音时都会静默丢弃。
- **helper 会复制到稳定目录**：首次使用时复制到 `~/Library/Application Support/dsh-approval-notify/DSHNotify.app` 并向 LaunchServices 注册，插件升级时会按版本标记自动同步更新，避免升级后旧横幅点不开；卸载插件不会自动删除该目录，如需彻底清理可手动移除。
- **点击直达来源会话**：DSH 0.3.x / 0.4.x 没有会话级深链接，因此 helper 把被点击横幅的通知标识追加到 `~/Library/Application Support/dsh-approval-notify/clicks.jsonl`（权限 `0600`，只含标识与时间）。Host 监听新增记录并映射回来源会话（审批、提问、出错对应各自会话；多条「完成」合并时指向最近完成的会话），写入一次性 `focusRequest`；前端收到设置更新事件后调用 DSH 自带的 `uiWorkspace.openSession(sessionId)` 切换会话，不需要常驻轮询。自检通知、未知或过期标识只聚焦 DSH；前端没有 `uiWorkspace` 或会话已不存在时也安全退回只聚焦。映射只保存在当前 Host 进程内，DSH 重启前的旧横幅只能聚焦。
- 退出码 0 只代表通知服务**接受了请求**，不代表你看见了：专注模式、在系统设置里把「DSH Notify」（或兼容通道的「脚本编辑器」）静音、锁屏，都会静默丢弃。插件如实写"已提交"，不假装"已送达"。
- 仅 macOS。其他平台上工具会报告渠道不可用。
- 在「完全访问」权限模式下永远不会触发审批提醒：它直接拒绝需要审批的操作，根本不存在要广播的请求。要验证这条通道，切到「只读」或「工作区写入」。
- 插件只写自己的计数（`plugin-data/dsh-approval-notify/`）、点击日志（`Application Support/dsh-approval-notify/clicks.jsonl`，权限 `0600`）和自己的 volatile 配置字段，不直接改 profile 的 patch 文件。

## 排错

1. **设置 → 审批提醒 → 请求通知授权**（也可从侧边栏 **插件** 页进入；只有第一次需要，会弹一次系统授权框）；然后 **发送测试通知**：有横幅说明通道可用。
2. **自检**会额外报告前台应用与提示音结果。
3. **打开系统通知设置**跳到 macOS 面板，注意 **「DSH Notify」与「DeepSeek Harness」是两个独立条目**；确认「DSH Notify」（或兼容通道的「脚本编辑器」）未被静音、没开专注模式。改完权限后无需重启 DSH，直接点设置页 **刷新** 即可重新探测授权状态。
4. 看 `~/.dsh/profiles/<profile>/plugin-data/dsh-approval-notify/debug.log` 里的 `notify(...)` 行，以及 `state.json` 的计数。

## 实现

- `lib/controller.js` / `lib/tool.js` / `lib/format.js` / `lib/quiet-hours.js` —— 与 Cordis 解耦的纯逻辑与编排层，支持全链路端到端单元测试。
- `lib/platform.js` —— 跨平台通知能力抽象与适配器注册表，支持自定义 adapter 委托 `deliver` / `dismiss` / `previewTone` 与授权探测。
- `lib/notify.js` —— 通过私有 `inbox` / `reports`（`0700`）目录与 `open -n -g -a` 按需拉起 `flock` 单实例守护 `helper/DSHNotify.app`（支持 `createdAt` 60 秒过期丢弃、自动撤回、升级时发送 `shutdown` 优雅替换旧守护及冷点击 URL 持久化）；仅在关闭「点击切回」或手动开启 `osascriptFallback` 时退回 `osascript`，否则仅在开启提示音时通过 `afplay` 播放兜底提示音。
- `lib/click-bridge.js` —— 增量监听 helper 追加的点击记录，只处理启动后新增的完整 JSON 行，忽略旧记录与坏行。
- `helper/dsh-notify.m` —— Objective-C 通知助手：支持 `flock` 单实例按需 `--daemon` 守护（`_Atomic` 线程安全空闲自动退出）、`UNUserNotificationCenter` 投递、按通知独立 `userInfo` 路由与冷启动 URL 恢复、中英双语快捷动作（`DSH_OPEN_ZH` / `DSH_OPEN`）及点击标识记录；`helper/build.sh` 用 clang 编译 universal（arm64 + x86_64）并强制 ad-hoc 签名。
- `lib/system.js` —— 用异步 `lsappinfo` / `ioreg` 探测前台应用与系统空闲时间（5 秒缓存、非 macOS 直接短路）、打开系统通知面板；`lib/exec.js` 提供共用的短命子进程封装。
- `lib/state.js` —— `plugin-data` 下的原子计数、最近事件与最近 10 条历史记录（兼容旧版状态文档），并在 `debug.log` 超过 64 KB 时自动轮转。
- `client.js` —— 设置页，通过 `ctx.remote.settings` 读写本插件的设置命名空间；监听 `settings/document-updated` 事件实现页面被动实时刷新、点击横幅后调用 `uiWorkspace.openSession` 并回写 `focusAck`。

## 开发

```sh
npm run check   # node --check 语法检查
npm test        # node:test：15 个测试文件（101 项），覆盖纯函数、跨平台抽象、控制器、客户端、点击桥、状态文档、清单与 helper 校验
```

`helper/build.sh` 用 clang 重新编译 universal 的 `DSH Notify`（需要 macOS 与 Xcode 命令行工具），并把 `package.json` 版本写进 helper 的 `CFBundleShortVersionString`。CI 在 Ubuntu 上跑语法检查、单元测试与 `npm pack` 发布文件清单校验，另有一个 macOS job 负责构建 helper、校验签名/版本并冒烟测试 `--status`。推送 `v*` 标签会触发 `.github/workflows/publish.yml`，自动校验标签与 `package.json` 版本、运行检查与测试、通过 npm OIDC Trusted Publishing 发布（附带 Sigstore provenance 签名），并自动创建对应的 GitHub Release。

helper 的调试模式：`--status` 打印通知授权状态（0 未决定 / 1 拒绝 / 2 允许 / 3 临时 provisional / 4 瞬时 ephemeral），`--request` 请求一次授权，`--dismiss <id>` 撤回指定横幅，`--activate-now --focus-url dsh://open` 只做窗口聚焦，`--simulate-click <id> --click-file <path>` 只写入一条点击记录用于排查，无参数启动等同于点击一条过期通知；投递时 Web GUI 地址通过 `0600` 临时文件（`--url-file`，helper 读取后立即删除；手动调试也可使用 `DSH_NOTIFY_URL`）传入，不出现在进程参数里。

## 许可

[MITNC-1.0](LICENSE)（MIT + No Claude）
