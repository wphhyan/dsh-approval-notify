# dsh-approval-notify

**简体中文** | [English](README.en.md)

Agent 停下来等你时，弹一条 macOS 通知中心横幅：工具审批、ask_user_question 提问、会话跑完一轮、会话出错，四个时刻各一个开关；横幅可点击，点一下把 DSH 切到前台。

![platform](https://img.shields.io/badge/platform-macOS-000000)
![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.3.0--rc.1-4B6BFB)
![license](https://img.shields.io/badge/license-MIT-green)
![CI](https://github.com/wphhyan/dsh-approval-notify/actions/workflows/ci.yml/badge.svg)

| 时刻 | 事件源 | 默认 |
| --- | --- | --- |
| **审批** | `approval/request` —— 工具调用需要授权；只在权限模式的审批为「询问」（只读 / 工作区写入）时出现 | 开 |
| **提问** | `user-questions/request` —— Agent 调用 `ask_user_question` | 开 |
| **完成** | `api-session/status` —— 会话跑完一轮开始等你；DSH 在前台时跳过 | 开 |
| **出错** | `api-session/error` —— 会话或回合失败 | 开 |

审批与提问是 Cordis waterfall：插件只旁听、只提醒，然后永远 `next()`。它不会替你做决定，横幅发不出去也不可能卡住工具调用。

## 安装

需要 macOS 和 DSH `^0.3.0-rc.1`。

```sh
dsh plugin --profile <profile> add github:wphhyan/dsh-approval-notify
# 或从 npm 安装
dsh plugin --profile <profile> add @wphhyan/dsh-approval-notify
```

npm 包名是 `@wphhyan/dsh-approval-notify`：`dsh-approval-notify` 这个无作用域名已被另一个项目占用。

然后启用该 bundle，并 **⌘Q 重启桌面端**（Host 半边的 JS 模块只在重启后换成新的一份）。桌面端的 profile 通常是 `desktop`。

插件市场里是同一个包：**插件 → 发现**，搜索 `dsh-approval-notify`，安装、启用、重启。

## 它会做什么

- **横幅可点击，直达来源会话**：插件自带一个约 600 KB 的 `DSH Notify` 小应用（源码在 `helper/`，构建脚本可复现），从它自己的身份发送横幅；点一下横幅会把 DSH 切到前台并打开触发这条通知的会话（DSH 没在运行时用官方 `dsh://open` 拉起，只有 `dsh web` 在跑时则打开页面）。授权只在设置页点「请求通知授权」时请求一次。
- **提示音可按事件自定义**：默认审批 Glass、提问 Ping、完成 Tink、出错 Basso，可在设置页按事件自由切换 14 种 macOS 系统提示音或单独静音；提示音随横幅交给系统播放，专注模式与静音照常生效。
- **处理后自动撤回过期横幅**：在 DSH 中同意/拒绝审批或回答 `ask_user_question` 后，自动从通知中心撤回对应的旧横幅（可在设置页开关）。
- **免打扰时段**：支持自定义 `HH:MM`–`HH:MM`（含跨午夜，如 `23:00`–`08:00`）免打扰时段，静音除测试/自检外的所有通知。
- **该安静时安静**：完成提醒支持三档策略（不跳过 / DSH 前台时跳过 / 离开键盘才提醒）；空闲模式使用系统空闲时间，阈值可调；同一会话 5 秒内只有一条完成提醒；多个会话在 4 秒内同时结束会合并成一条；出错提醒支持同会话间隔与全局窗口上限；同一 `callId` 3 秒内只提醒一次。
- **设置页**在 **设置 → 审批提醒**（也可在 **设置 → 插件** 里打开本插件的配置页）：带状态指示灯的状态卡、十个主开关、完成提醒策略、免打扰时段、四类自定义提示音、五个阈值输入、最近 10 条通知记录，以及六个按钮——**请求通知授权**、**发送测试通知**、**自检**、**打开系统通知设置**、**刷新**、**清零计数**（二次点击确认防误触）。
- **给 Agent 的工具**：`dsh_approval_notify`，支持 `status`、`test`、`diagnose`；旧名 `approval_notify` 保留为别名，已有提示词不用改。
- **文案跟随界面语言**：设置页通过 DSH 的 locale 服务注册中英文字典，切换语言即时生效；Host 侧从页面写入的 `clientLocale` 选择通知、状态行与工具输出的语言（中文用中文，其他语言用英文）。

## 送达与限制

- **点击切回**开启时，横幅由自带的 `DSH Notify` 应用发出，系统里显示为「DSH Notify」，点击把 DSH 切到前台。授权只在你点设置页的「请求通知授权」时请求，**通知本身永远不会弹授权框**；没授权或被拒绝时自动退回兼容通道（横幅照样出现，只是显示为「脚本编辑器」且不能点击），在系统设置 → 通知 → DSH Notify 里允许后也会自动恢复。
- **定时任务默认不提醒**：`dsh-automation-session-*` 这类由定时任务创建的会话不发「完成」「出错」通知，避免每分钟跑一次的坏任务刷屏；需要时打开「定时任务也提醒」。
- **点击切回**关闭（或 helper 缺失）时，退回 `osascript display notification`：无需授权，但 macOS 会把横幅归到 **「脚本编辑器 / Script Editor」** 名下，且不能点击。这条通道始终保留，是兜底。
- 两种通道都需要系统通知权限与未开启专注模式；被静音时都会静默丢弃。
- **helper 会复制到稳定目录**：首次使用时复制到 `~/Library/Application Support/dsh-approval-notify/DSHNotify.app` 并向 LaunchServices 注册，插件升级不会让旧横幅点不开；卸载插件后旧横幅仍会失效。
- **点击直达来源会话**：DSH 0.3.0-rc.3 没有会话级深链接，因此 helper 把被点击的横幅标识写入 `~/Library/Application Support/dsh-approval-notify/clicks.jsonl`，Host 把通知标识映射回来源会话并写入 volatile `focusRequest`，前端调用 `uiWorkspace.openSession(sessionId)` 切换会话。审批、提问、出错直达对应会话；多条「完成」合并为一条时直达最近完成的那个会话。自检通知、未知或过期标识只聚焦 DSH；若前端没有 `uiWorkspace` 或会话已不存在，也会安全退回只聚焦。映射只保存在当前 Host 进程内，DSH 重启前的旧横幅只能聚焦。
- 退出码 0 只代表通知服务**接受了请求**，不代表你看见了：专注模式、在系统设置里把「脚本编辑器」静音、锁屏，都会静默丢弃。插件如实写"已提交"，不假装"已送达"。
- 仅 macOS。其他平台上工具会报告渠道不可用。
- 在「完全访问」权限模式下永远不会触发审批提醒：它直接拒绝需要审批的操作，根本不存在要广播的请求。要验证这条通道，切到「只读」或「工作区写入」。
- 插件只写自己的计数（`plugin-data/dsh-approval-notify/`）和自己的 volatile 配置字段，不直接改 profile 的 patch 文件。

## 排错

1. **设置 → 审批提醒 → 请求通知授权**（也可从 **设置 → 插件** 进入；只有第一次需要，会弹一次系统授权框）；然后 **发送测试通知**：有横幅说明通道可用。
2. **自检**会额外报告前台应用与提示音结果。
3. **打开系统通知设置**跳到 macOS 面板，确认「DSH Notify」（或兼容通道的「脚本编辑器」）未被静音、没开专注模式。
4. 看 `~/.dsh/profiles/<profile>/plugin-data/dsh-approval-notify/debug.log` 里的 `notify(...)` 行，以及 `state.json` 的计数。

## 实现

- `lib/controller.js` / `lib/tool.js` / `lib/format.js` / `lib/quiet-hours.js` —— 与 Cordis 解耦的纯逻辑与编排层，支持全链路端到端单元测试。
- `lib/notify.js` —— 通过 `open -n -g -a` + `fs.watch` 事件驱动回报启动 `helper/DSHNotify.app`（支持 `--dismiss` 自动撤回），失败或关闭时退回 `osascript` / `afplay`。
- `helper/dsh-notify.m` —— 约 200 行 Objective-C：用 `UNUserNotificationCenter` 投递、保持 run loop 等待点击、点击后激活 `com.deepseek.dsh` 或打开 Web GUI；`helper/build.sh` 用 clang 编译 universal（arm64 + x86_64）并 ad-hoc 签名。
- `lib/system.js` —— 用异步 `lsappinfo` / `ioreg` 探测前台应用与系统空闲时间（5 秒缓存）、打开系统通知面板。
- `lib/state.js` —— `plugin-data` 下的原子计数与最近事件，兼容旧版状态文档。
- `client.js` —— 设置页，通过 `ctx.remote.settings` 读写本插件的设置命名空间。

## 开发

```sh
npm run check   # node --check 语法检查
npm test        # node:test：纯函数、状态文档、清单与 helper 校验
```

`helper/build.sh` 用 clang 重新编译 universal 的 `DSH Notify`（需要 macOS 与 Xcode 命令行工具），并把 `package.json` 版本写进 helper 的 `CFBundleShortVersionString`。CI 在 Ubuntu 上跑语法检查、单元测试与 `npm pack` 发布文件清单校验，另有一个 macOS job 负责构建 helper、校验签名/版本并冒烟测试 `--status`。

helper 的调试模式：`--status` 打印通知授权状态（0 未决定 / 1 拒绝 / 2 允许），`--request` 请求一次授权，`--activate-now --focus-url dsh://open` 只做窗口聚焦，无参数启动等同于点击一条过期通知；投递时 Web GUI 地址通过 `0600` 临时文件（`--url-file`，helper 读取后立即删除；手动调试也可使用 `DSH_NOTIFY_URL`）传入，不出现在进程参数里。

## 许可

MIT
