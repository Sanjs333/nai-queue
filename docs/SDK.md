# 第三方插件接入指南（JavaScript SDK）

[返回首页](../README.md) · [HTTP API 参考](API.md) · [SDK 源码](../sdk/index.js) · [JS 示例](../examples/client.mjs) · [Python 示例](../examples/status.py)

本指南面向希望接入 NAI Queue 车队的 **JavaScript / TypeScript 插件**（如 SillyTavern 扩展、浏览器插件或 Node.js 工具）。其他语言请直接参阅 [HTTP API 参考（协议 3）](API.md)。

## 接入原理

引入项目内置 SDK 后，SDK 会自动完成**邀请兑换、排队轮询、租约续期与结果上报**；插件只需负责三件事：

1. 持久化保存本设备的随机 `deviceId`（UUID v4）与确认后的 `queueUrl`。
2. 在发起单张 NovelAI 生图请求前，用 `queue.run()` 包装原有的生图函数。
3. 通过回调向用户展示排队状态与错误提示。

> **单张原则**：批量生图必须拆分为单张任务，每张调用一次 `queue.run()`。若采用前后端分离架构，仅在最终发请求的一端调用 SDK，避免同一张图重复排队。

## 第 1 步：引入 SDK

将仓库中的 [sdk/](../sdk/) 目录（含 `index.js`、`coordinator.js`、`utils.js`）完整复制到你的插件目录，保持三文件相对路径不变。

- **运行环境**：支持 ES Modules、`fetch`、Web Crypto 与 `AbortController` 的 HTTPS 浏览器环境或 Node.js 24+，**零外部依赖**。

```js
import { createQueue, invitationService, estimateV5Cost } from './sdk/index.js';
```

## 第 2 步：加入车队与恢复连接

加入界面只需让用户输入**完整邀请链接**、**昵称**与可选的**个性用语**，从插件当前选中的 NAI 档案读取 `apiKey`（切勿索要管理员密钥）。

```js
// store 由插件自行实现，用于持久化当前用户与档案对应的 deviceId（保存失败必须抛错）
// trustedOrigin 为用户确认过的服务来源，例如 'https://queue.example.org'

async function joinTeam({ invitationLink, trustedOrigin, apiKey, nickname, motto = '', store }) {
    const queueUrl = invitationService(invitationLink);
    if (new URL(queueUrl).origin !== trustedOrigin) {
        throw new Error('邀请链接与已确认的服务地址不一致');
    }

    // 必须先持久化 deviceId，再发起兑换，防止响应丢失导致无法恢复
    let deviceId = await store.load(queueUrl);
    if (!deviceId) {
        deviceId = crypto.randomUUID();
        await store.save(queueUrl, deviceId);
    }

    const queue = createQueue({ queueUrl, apiKey, deviceId });
    const profile = await queue.redeem({ invitationLink, nickname, motto });
    return { queueUrl, queue, profile };
}

async function resumeTeam({ queueUrl, apiKey, store }) {
    const deviceId = await store.load(queueUrl);
    if (!deviceId) throw new Error('本机无绑定记录，请联系管理员补发邀请');
    const queue = createQueue({ queueUrl, apiKey, deviceId });
    return { queue, profile: await queue.status() };
}
```

- **首次加入**：先保存 `deviceId` 再调用 `redeem()`；成功后保存 `queueUrl`，展示 `profile.number`（成员编号）并清空邀请输入框。
- **重启恢复**：使用同一 `queueUrl`、`apiKey` 和 `deviceId` 调用 `resumeTeam()`，**切勿每次启动或每次生图重新生成 UUID**。
- **服务端接入**：服务端须校验允许访问的队列来源；可通过 `createQueue({ queueUrl, apiKey, deviceId, fetchImpl })` 注入自定义 `fetch`，切勿将服务端明文 `apiKey` 回传至浏览器。

## 第 3 步：包装单张生图函数

假设 `generateOne(parameters, { signal })` 是插件原有的单张生图函数（需将 `signal` 透传给底层请求，成功返回图片结果，HTTP 失败或响应无效时抛错）：

```js
async function generateImage({ queue, parameters, isV5, observation, signal, generateOne, ui }) {
    const cost = isV5 ? estimateV5Cost(parameters) : 0;

    return queue.run({
        cost,
        balance: observation?.balance,
        rate: observation?.rate,
        signal,
        // 必须使用回调传入的 leaseSignal，确保租约失效或用户取消时能及时中止请求
        generate: leaseSignal => generateOne(parameters, { signal: leaseSignal }),
        onWait: state => ui.showQueue(state),
        onAcquired: state => ui.showQueue(state),
        onRoster: roster => ui.showRoster(roster),
        onWarning: () => ui.showUsageNotice(),
        onCleanupError: error => ui.showReportError(error.code),
    });
}
```

### `queue.run()` 参数与回调

| 字段 | 说明 |
| --- | --- |
| `cost` | **必填**。V5 任务调用 `estimateV5Cost({ width, height, steps })` 计算（三者须为正整数）；非 V5 任务填 `0` |
| `balance` / `rate` | **可选（须成对传入）**。刚获取新账户余额时传入，单位均为百分点（0–100，如 `balance: 72, rate: 12`）；无新读数时同时省略 |
| `signal` | **可选**。外部 `AbortSignal`，用于用户主动取消排队或生图 |
| `generate` | **必填**。获准生成后执行的函数，接收 `leaseSignal`，返回最终生图结果 |
| `onWait` / `onAcquired` | **可选**。接收 `{ position, queue_size, roster, warning? }`，分别在等待排队与获准生成时触发 |
| `onRoster` | **可选**。续租时接收最新名单 `{ current, previous, waiting }`（昵称与用语必须按纯文本渲染） |
| `onWarning` | **可选**。收到用量提醒或短暂限速重排时触发，不代表任务失败 |
| `onCleanupError` | **可选**。释放许可或上报结果失败时触发；若已拿到图片请保留图片并提示统计可能缺失，切勿自动重画 |

> SDK 不主动查询 NovelAI 余额。若客户端不提供 `balance`/`rate` 采样，队列轮转与用量统计仍正常工作，但 V5 保护仅作提醒。

## 第 4 步：成员资料与状态管理

| 方法 | 说明 |
| --- | --- |
| `await queue.status()` | 获取成员编号、资料、车队策略与 `usage`（含近 1 小时/24 小时/7 天用量及个人结余，字段见 [策略与账本](API.md#策略与账本字段)） |
| `await queue.profile({ nickname, motto })` | 更新昵称与个性用语并返回最新状态（省略 `motto` 会清空原用语） |
| `await queue.unbind()` | 解绑当前设备；确认返回 `unbound === true` 后再清除本地配置 |
| 上传 / 清除头像 | 当前 SDK 未封装头像接口，请直接调用 [HTTP 成员接口](API.md#成员接口) 的 `avatar` 动作 |

## 第 5 步：错误处理规范

| 错误类型 / `error.code` | 建议处理方式 |
| --- | --- |
| `TypeError`、`RangeError` | 检查邀请链接格式、UUID、资料长度、图片参数或计量数值范围 |
| `INVITE_INVALID`、`ALREADY_JOINED`、`KEY_MISMATCH` | 提示核对当前 NAI 档案与本机绑定，必要时联系管理员补发链接 |
| `DENIED`、`QUEUE_MEMBER`、`DEVICE_BUSY` | 提示检查成员状态；本机正在生成时需等任务结束后再解绑 |
| `QUEUE_PROTECTION` | 展示 `error.message` 与 `error.retryAfter`（秒，`0` 表示无预计时间）。SDK 在前台短暂限速时会自动重排一次；其余限制交由用户决定是否重试 |
| `QUEUE_LEASE_LOST`、`QUEUE_RUN_FAILED`、`AbortError` | 停止当前任务；若已发出上游请求，提示用户先核对是否出图，避免重复扣费 |
| `QUEUE_TIMEOUT`、`QUEUE_NETWORK_ERROR`、`QUEUE_UNAVAILABLE` | 提示检查网络或排队服务状态，**严禁跳过排队直接生图** |
| `QUEUE_BAD_RESPONSE`、`QUEUE_UPGRADE_REQUIRED`、`QUEUE_HTTP_ERROR` | 提示核对服务地址与版本，停止本次任务 |

> **释放锁标记**：仅当你确定 NovelAI 请求**尚未执行**（例如参数校验失败或明确返回 HTTP 错误）时，才可在 `generate` 抛出的错误上设置 `error.queueReleaseSafe = true`（SDK 也会将 `error.code === 'NAI_HTTP_ERROR'` 视为可立即释放）。超时、断网或结果不明时切勿设置，SDK 会停止续租并等待租约自然过期。

## 接入自检清单

1. 在测试车队中用两个不同 `deviceId` 加入，重启插件后两者成员编号均保持不变。
2. 用模拟异步函数代替真实生图，同时提交多张任务，确认每次仅执行 1 个任务且两成员按轮次交替。
3. 测试主动取消等待任务（应立即离队），以及模拟续租失败（`leaseSignal` 应触发中止）。
4. 分别测试成功、失败、取消三种路径，确认仅「成功且 `cost > 0`」的 V5 任务计入用量统计。
