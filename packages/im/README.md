# @iki/im

iKi 的即时通信（IM）平台网关壳层。通过 `PlatformProvider` / `PlatformAdapter` 契约将 IM 平台桥接到 `@iki/harness`（`ThreadMailbox`）与 `@iki/system-prompt`，同时保持内核零 IM 概念、零租户耦合。

> **当前已实现平台**：目前仅内置 **飞书 / Lark**（`src/platforms/feishu/`）一个平台适配器；下文中的 Telegram / Discord 等仅作为扩展 `PlatformProvider` 的示例说明。

## 目录结构

```text
src/
├── index.ts                # 统一导出入口
├── registry.ts             # PlatformProvider 契约与平台注册表（createDefaultPlatformRegistry）
├── instance_store.ts       # 通用 0600 凭据与实例持久化（~/.iki/im-instances.json）
├── gateway.ts              # 网关编排：收发调度、流式编辑节流、撤回中止、控制命令（/pair /new /stop）
├── identity.ts             # 跨平台身份认主与一次性 TTL 配对码（im_identities）
├── policy.ts               # Default-Deny 能力授权（Capability-as-Data）、owner_only MCP 隔离
├── access_gate.ts          # 入站幂等去重、防 Bot 回环、群 @ 唤醒门禁、单群滑窗冷却熔断
├── group_buffer.ts         # 群聊未 @ 背景消息环形缓冲
├── session_router.ts       # SessionRoute ↔ ikiThreadId 持久化路由（im_sessions）
├── format.ts               # 代码块感知的 Markdown 安全分片
├── qr.ts                   # 零依赖 ISO 18004 终端二维码渲染
└── platforms/
    └── feishu/             # 飞书 / Lark 零外部依赖实现（Node 24+ 原生 fetch / WebSocket）
        ├── provider.ts     # PlatformProvider（扫码一键建 Bot + Adapter 工厂）
        ├── adapter.ts      # PlatformAdapter（长连接 WS + Card JSON 2.0 + 引用/富文本解析）
        ├── registration.ts # PersonalAgent OAuth 2.0 Device Flow 注册
        └── pbbp2.ts        # 飞书长连接 Proto2 帧编解码
```

---

## 接入一个新的 IM 平台

在 iKi 中接入任意新平台只需 **2 个接口 + 1 行注册**，无需修改网关编排、会话路由、权限策略、系统提示词或 CLI 命令。

### 1. 实现 `PlatformAdapter`（运行时收发适配器）

契约位于 [`packages/core/src/types/im.ts`](../core/src/types/im.ts)。iKi 将**纯数据消息（`UnifiedMessage`）**与**传输通道（`PlatformAdapter`）**分离，以便支持后台任务回调、定时推送等无入站事件的主动发消息场景。

**必填项（1 份能力声明 + 3 个方法）**：

| 成员 | 职责 |
|---|---|
| `instanceId` / `platform` | 当前连接实例标识与平台类型（如 `'feishu'`，或新增的 `'telegram'`、`'discord'`） |
| `capabilities: PlatformCapabilities` | 声明平台能力：`streaming`（`'edit_message'` \| `'final_only'`）、`streamEditIntervalMs`、`proactiveSend`、`threads`、`typingIndicator`、`maxMessageLength`、`markdownDialect` |
| `start(sink)` | 建立平台连接（WebSocket / 长轮询 / Webhook），收到消息后标准化为 `UnifiedMessage` 并调用 `sink({ kind: 'message', message })` |
| `stop()` | 停止监听、清理定时器与长连接，保证 `SIGINT` 可干净退出 |
| `send(route, message)` | 按 `SessionRoute` 发送消息（支持 `replyToMessageId`），返回 `ExternalMessageRef` |

**可选项（平台不支持时直接省略，Gateway 自动降级）**：

| 成员 | 职责 |
|---|---|
| `edit?(ref, message)` | 编辑已发送消息，实现流式思考/工具进度卡片；未实现时 Gateway 自动退化为最终一次性 `send` |
| `sendTyping?(route)` | 发送“正在输入”状态 |
| `getBotDisplayName?()` | 返回机器人当前显示名（注入 `<im_context>` 并用于群聊 `@` 剥离） |

**标准化 `UnifiedMessage` 与 `SessionRoute` 的注意事项**：

- **`sender.id` 必须是平台认证的不可变用户 ID**（如飞书 `open_id`、Telegram `user.id`、Discord snowflake），严禁使用可变昵称作为身份主键。
- **准确填写 `route`**：
  - 私聊：`{ platform, instanceId, chatType: 'private', chatId: <peerId> }`
  - 普通群聊：`{ platform, instanceId, chatType: 'group', chatId: <groupId> }`
  - 话题/子线程群聊：额外填 `threadId: <topicId>`
- **群聊 `@` 识别与剥离**：
  - 判断消息是否 `@` 了机器人本身，准确设置 `isMentioningSelf: boolean`；
  - 将 `plainText` 中针对机器人自身的 `@BotName` 占位符清理干净，避免干扰模型理解；
  - 若消息回复/引用了历史消息，尽量补充 `{ type: 'reply', messageId, quotedText }` 到 `parts` 中。
- **撤回/已删除消息容错**：若目标消息已被用户撤回导致 `send` / `edit` 返回不可恢复错误，抛出携带平台错误码的 Error 即可，Gateway 会及时中止后续编辑重试。

### 2. 实现 `PlatformProvider`（接入向导 + 工厂）

契约位于 [`src/registry.ts`](./src/registry.ts)：

```ts
import type { PlatformAdapter } from '@iki/core/types/im';
import type { PlatformInstanceConfig } from '../../instance_store';
import type {
  PlatformAdapterHooks,
  PlatformConnectContext,
  PlatformProvider,
} from '../../registry';

export const myPlatformProvider: PlatformProvider = {
  kind: 'telegram',
  displayName: 'Telegram',
  aliases: ['tg'],
  supportsOneClickSetup: false,

  async connect(ctx: PlatformConnectContext): Promise<PlatformInstanceConfig | null> {
    // 引导用户完成凭据配置或扫码授权，校验通过后返回通用配置对象；
    // 凭据统一放在 `settings` 字段中，由 instance_store 以 0600 权限落盘。
    const now = new Date().toISOString();
    return {
      instanceId: ctx.instanceId ?? 'telegram-main',
      platform: 'telegram',
      enabled: true,
      settings: { botToken: '...' },
      createdAt: now,
      updatedAt: now,
    };
  },

  createAdapter(
    instance: PlatformInstanceConfig,
    hooks?: PlatformAdapterHooks
  ): PlatformAdapter {
    // 校验 instance.settings 并构造 PlatformAdapter；
    // 连接就绪后调用 hooks?.onConnected?.({ instanceId, platform, botName, botId })。
    return createMyAdapter(/* ... */);
  },
};
```

完整参考实现见飞书适配器：[`src/platforms/feishu/provider.ts`](./src/platforms/feishu/provider.ts) 与 [`src/platforms/feishu/adapter.ts`](./src/platforms/feishu/adapter.ts)。

### 3. 注册平台

在 [`src/registry.ts`](./src/registry.ts) 的 `createDefaultPlatformRegistry()` 中添加一行注册：

```ts
registry.register(myPlatformProvider);
```

完成后，以下能力自动对新平台生效：

- CLI 命令：`iki connect <kind|alias>` 与 `iki gateway`
- 配置持久化：`~/.iki/im-instances.json`（`0600` 权限，原子写入）
- 跨平台身份认主：`/pair` 一次性配对码与 Owner 自动识别
- Default-Deny 工具/MCP 上限裁剪：未认主用户默认无内置工具与 `owner_only` MCP
- 群聊治理：去重、防 Bot 互刷、`@` 唤醒、背景消息缓冲、滑窗熔断冷却
- 会话与系统提示词：多轮历史回放、`PERSONA.md` + `personality` + `<im_context>`、`/new` / `/stop`
- 输出保护：代码块感知安全分片、流式编辑节流

---

## 网关配置（`~/.iki/settings.toml` `[im]` 段）

网关行为由 `@iki/core/domain/settings`（[`packages/core/src/domain/settings.ts`](../core/src/domain/settings.ts)）的 `ImSettingsSchema` 统一定义，通过 DI 注入到 `createImGateway`（[`packages/cli/src/gateway_cli.ts`](../cli/src/gateway_cli.ts)）：

```toml
[im]
defaultPersonality = "friendly"   # "default" | "concise" | "friendly"
busyPolicy = "queue"              # "queue" | "steer"
groupIsolation = "shared"         # "shared" | "per_user"
maxConcurrentTurns = 4
ignoreBots = true
requireMentionInGroups = true
groupMaxTriggersPerWindow = 12
groupWindowMs = 60000
groupCooldownMs = 60000
groupHistoryLimit = 20
pairCodeTtlMs = 300000
```

---

## 权限边界与当前限制

- **已生效的运行时约束**：`gateway.ts` 会将 `policy.ts` 计算出的 `allowedTools` 与 `allowedMcpServerIds` 上限传给本轮执行；默认情况下非 Owner 成员 `memberTools` 为 `[]`，且 `owner_only` MCP 不向群聊或非 Owner 暴露。
- **`sandboxMode` 尚未在 OS 层强制执行**：`policy.ts` 会计算并按 Deny-Wins 收敛 `sandboxMode`（`'none' | 'workspace-write' | 'read-only'`），但当前 `gateway.ts` 与底层 shell 工具均无 OS 级沙箱（无 Seatbelt / Landlock / 容器隔离），`sandboxMode` 目前仅作为策略模型字段保留，运行时不会限制 shell 进程权限。因此请勿为不可信成员开启 `bash`/`ptc` 等内置工具。
- **平台覆盖**：当前仅实现飞书 / Lark 适配器，单机单 Owner 模式运行。

---

## 架构与依赖边界

- **单向外层壳**：`@iki/im` 只向下依赖 `@iki/core`、`@iki/store`、`@iki/system-prompt`、`@iki/harness`（由 `.dependency-cruiser.cjs` 的 `im-is-an-outer-shell` 与 `im-stays-pure` 门禁强制检查）。
- **零反向污染**：任何下层包以及 `@iki/desktop` / `@iki/web` 都禁止 import `@iki/im`。
- **优先零三方依赖**：新平台适配器优先使用 Node 24+ 原生 `fetch` / `WebSocket` / `crypto`，减少打包体积与供应链风险。

---

## 验证

当前 IM 契约单测在 `packages/core/tests/im.test.ts`，完整网关流程由无密钥 / 真实模型 E2E 覆盖：

```sh
# 无密钥确定性 E2E（本地模拟 OpenAI + 本地模拟飞书 WS/Card 服务）
pnpm run test:e2e:gateway:faux

# 真实模型 E2E（验证真实 LLM 多轮、工具、提示词缓存与撤回容错）
pnpm run test:e2e:gateway:live

# 全量架构、类型与死代码门禁
pnpm run ci:quality
```
