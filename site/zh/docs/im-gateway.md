---
title: 即时通信网关与平台接入
description: 通过 @iki/im 接入飞书 / Lark 等即时通信平台、配置网关策略，以及实现新的 IM 平台适配器。
---

# 即时通信网关与平台接入

`@iki/im` 是 iKi 的即时通信（IM）网关壳层，将飞书 / Lark、Telegram、Discord、Slack、企微等消息平台接入同一套 `@iki/harness` 运行时、`@iki/system-prompt` 人格体系与 MCP 工具生态，同时保持内核零 IM 概念、零角色或租户耦合。

## 快速上手（飞书 / Lark） {#quick-start}

飞书 / Lark 适配器完全基于 Node 24+ 原生 `fetch` 与 `WebSocket` 实现，**零三方 SDK 依赖**，支持终端扫码一键创建并绑定个人机器人：

```bash
# 1. 终端扫码完成一键配对（国际版使用 iki connect lark）
iki connect feishu

# 2. 启动网关（默认隔离运行在 ~/.iki/home 工作区）
iki gateway
```

常用参数：

- `iki gateway --personality friendly|pragmatic|none` — 覆盖默认 IM 回复风格
- `iki gateway -C /path/to/workspace` — 指定自定义工作区（覆盖默认的 `~/.iki/home`）
- `iki connect feishu --no-start` — 仅完成绑定并落盘配置，暂不启动网关

### 对话内控制命令

在已接入的聊天窗口中可直接发送：

- `/pair <配对码>` — 使用一次性、带有效期的配对码将外部账号绑定为本地 Owner
- `/new` — 重置当前私聊或群话题的上下文会话
- `/stop` — 立即中止正在执行的回合

## 内置治理与安全边界 {#governance}

任意通过 `@iki/im` 接入的平台，都会免费获得以下整套能力：

- **身份认主与 Default-Deny**：外部账号一律以平台认证的不可变用户 ID 为主键（绝不使用昵称）；未认主成员默认不开放内置工具，且完全不可见 `owner_only` MCP 服务。
- **群聊防失控**：入站幂等去重、防 Bot 互刷（`ignoreBots`）、群聊 `@` 唤醒检查、未 `@` 背景消息环形缓冲（`group_buffer.ts`）以及单群滑窗冷却熔断。
- **会话路由与系统提示词**：持久化维护 `SessionRoute` ↔ `ikiThreadId` 映射（支持私聊、群聊、话题子线程与按成员隔离），自动加载多轮历史、`PERSONA.md` 与 `<im_context>`。
- **消息发送容错**：代码块感知的 Markdown 安全分片（遵守 `maxMessageLength`）、支持 `edit()` 的平台自动启用节流流式卡片更新，目标消息被用户撤回时立即中止后续重试。

## 网关配置（`[im]`） {#settings}

可在 `~/.iki/settings.toml` 中调整默认行为：

```toml
[im]
defaultPersonality = "friendly"   # "friendly" | "pragmatic" | "none"
busyPolicy = "queue"              # "queue" | "steer" | "reject"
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

## 接入一个新的 IM 平台 {#implementing-a-platform}

在 iKi 中新增一个消息平台（如 Telegram、Discord、Slack、企业微信），只需要实现 **2 个接口 + 1 行注册**，网关编排、会话路由、身份认主、权限策略与 CLI 命令全部无需修改。

### 1. 实现 `PlatformAdapter`（运行时收发适配器）

契约定义在 `packages/core/src/types/im.ts`。与把 `send()` 绑在消息事件子类上的框架不同，iKi 将**纯数据消息（`UnifiedMessage`）**与**传输适配器（`PlatformAdapter`）**分离——这样后台任务完成通知、定时任务 `cron` 等没有入站事件的主动推送场景，也能直接按 `SessionRoute` 发消息。

**必填项（1 份能力声明 + 3 个方法）**：

| 成员 | 职责 |
|---|---|
| `instanceId` / `platform` | 实例标识与平台类型（如 `'telegram'`、`'discord'`） |
| `capabilities` | 声明 `streaming`（`'edit_message'` \| `'final_only'`）、`streamEditIntervalMs`、`proactiveSend`、`threads`、`typingIndicator`、`maxMessageLength`、`markdownDialect` |
| `start(sink)` | 建立平台连接（WebSocket / 长轮询 / Webhook），将入站消息标准化为 `UnifiedMessage` 并推给 `sink({ kind: 'message', message })` |
| `stop()` | 优雅断开连接并清理定时器，确保 `SIGINT` 干净退出 |
| `send(route, message)` | 按 `SessionRoute` 发送消息（支持 `replyToMessageId`），返回 `ExternalMessageRef` |

**可选项（平台不支持时直接省略，网关自动降级）**：

| 成员 | 职责 |
|---|---|
| `edit?(ref, message)` | 编辑已发消息用于流式进度卡片；未实现时自动退化为完成后一次性 `send()` |
| `sendTyping?(route)` | 发送“正在输入”状态 |
| `getBotDisplayName?()` | 返回机器人显示名，供 `<im_context>` 与群 `@` 剥离使用 |

**标准化 `UnifiedMessage` 规范**：

- `sender.id` 必须是平台不可变用户 ID，严禁使用可变昵称。
- 准确填充 `route`（`chatType: 'private' | 'group' | 'channel'`，话题/子线程回复额外携带 `threadId`）。
- 准确识别群聊是否 `@` 了自己（`isMentioningSelf`），并将 `plainText` 中针对机器人自身的 `@` 占位符清理干净。
- 若消息引用了历史消息，尽量在 `parts` 中附上 `{ type: 'reply', messageId, quotedText }`。

### 2. 实现 `PlatformProvider`（接入向导 + 工厂）

契约定义在 `packages/im/src/registry.ts`，负责打包 `iki connect <platform>` 引导流程与适配器实例化：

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
    // 引导用户完成凭据配置或扫码授权并返回通用配置；
    // 平台凭据统一放在 `settings` 中，由 instance_store 以 0600 权限原子落盘。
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
    // 校验 `instance.settings` 并构造 PlatformAdapter；
    // 就绪后调用 `hooks?.onConnected?.({ instanceId, platform, botName, botId })`。
    return createMyAdapter(/* ... */);
  },
};
```

完整参考实现见 `packages/im/src/platforms/feishu/`（`provider.ts` 与 `adapter.ts`）。新平台适配器建议优先使用 Node 24+ 原生 `fetch`、`WebSocket` 与 `crypto`，避免引入沉重的三方 SDK。

### 3. 注册平台

在 `packages/im/src/registry.ts` 的 `createDefaultPlatformRegistry()` 中加一行注册：

```ts
registry.register(myPlatformProvider);
```

注册完成后，`iki connect <kind|alias>`、`iki gateway`、`~/.iki/im-instances.json` 持久化与全部治理策略自动生效。

### 4. 端到端验证

建议直接为新平台编写端到端测试（本地模拟平台服务 + 真实 `iki gateway` 子进程，参考 `tests/integration/e2e/run_gateway_feishu_e2e.mjs`）：

```bash
pnpm run test:e2e:gateway:faux
pnpm run test:e2e:gateway:live
pnpm run ci:quality
```
