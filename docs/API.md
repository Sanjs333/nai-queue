# HTTP API 参考（协议 3）

[返回首页](../README.md) · [JS SDK 接入](SDK.md) · [快速接入](#快速接入) · [端点与约定](#端点与传输约定) · [身份凭证](#身份凭证计算) · [成员接口](#成员接口) · [任务接口](#任务接口) · [管理员接口](#管理员接口) · [错误码](#错误码与重试规范)

本文档定义 NAI Queue **协议 3** 的完整 HTTP 接口规范，适用于非 JavaScript 插件或自定义客户端。JavaScript / TypeScript 插件推荐直接使用 [JS SDK](SDK.md)；Python 参考示例见 [examples/status.py](../examples/status.py)。

## 快速接入

1. **检查服务**：请求 `GET /health`，确认 `mode === "managed"` 且 `protocols` 包含 `3`。
2. **绑定设备**：首次使用时生成并持久化设备 UUID v4，按规范计算 `key_hash` 与 `member_id`，调用 `POST /`（`action: "redeem"`）兑换邀请；后续启动调用 `status` 恢复状态。
3. **排队取锁**：每张图生成全新 `task_id`，调用 `join` 入队；等待期间按返回的 `poll_after_ms` 轮询 `my-turn`。
4. **续租与释放**：获准后仅发起一次 NovelAI 生图请求，生成期间每 **15 秒**调用 `renew` 续租；拿到明确结果后调用 `complete` 上报并释放锁，中途取消调用 `leave`。

## 端点与传输约定

| 方法与路径 | 说明 |
| --- | --- |
| `GET /`、`GET /help` | 服务首页与帮助页（HTML） |
| `GET /status` | 服务状态页（配置、运行模式与版本，HTML） |
| `GET /health` | 健康检查，返回 `{ ok, version, mode, protocols }`（配置异常返回 HTTP 503） |
| `GET /admin` | 邀请制管理控制台（HTML） |
| `GET /logo.png`、`GET /favicon.ico` | 服务图标（PNG），支持 `HEAD` |
| `GET /avatar/{number}?v={avatar_ver}` | 公开读取成员头像（图片或 HTTP 404） |
| `POST /` | 成员接口与任务接口（按请求体 `action` 分派） |
| `POST /admin` | 管理员接口（密钥或会话令牌认证） |
| `OPTIONS` | CORS 预检（HTTP 204） |

- **传输安全**：必须使用 HTTPS，禁用 Cookie、缓存、重定向与 Referer，并为每次请求设置独立超时。
- **数据格式**：`Content-Type: application/json`，正文为单个 JSON 对象，上限 **4096 字节**（`avatar` 上传上限 **28 KiB**）；成功返回 HTTP 200 JSON（上限 **96 KiB**），客户端应忽略未识别的新增字段。
- **时间单位**：时间戳为 Unix 毫秒，时长为毫秒；HTTP 响应头 `Retry-After` 为秒。

## 身份凭证计算

邀请链接格式为 `https://queue.example.org/#invite=<32位小写十六进制>`。客户端须在本地解析 `#invite=`，**禁止将片段发送至 URL 路径、日志或第三方统计**。

1. 首次使用生成随机小写 **UUID v4** 并持久化至用户私有配置。
2. 取规范化 HTTPS 根地址（含末尾 `/`，不含默认端口与片段），计算 64 位小写十六进制 SHA-256：

```js
async function sha256Hex(value) {
    const bytes = new TextEncoder().encode(value);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

const address = new URL(invitationLink).origin + '/';
const key_hash = await sha256Hex(apiKey.trim());
const member_id = await sha256Hex(JSON.stringify([address, key_hash, deviceUUID]));
```

- **序列化一致性**：非 JS 语言序列化 JSON 数组须与 `JSON.stringify` 一致，**不含多余空格**（如 Python 使用 `separators=(',', ':')`）。
- **敏感边界**：`key_hash` 与 `member_id` 均为敏感凭证；严禁发送明文 NAI 密钥、原始设备 UUID、提示词或图片。成员编号 `number` 仅用于展示，不可替代 `member_id`。

## 成员接口

路径：`POST /`（无需 `protocol` 与 `task_id`）。所有请求均须携带 `action`、`key_hash`、`member_id`。

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `redeem` | `invite`、`nickname`、`motto` | 兑换 32 位邀请码并绑定设备（补发链接保留原昵称与用语） |
| `status` | 无 | 获取成员资料、车队策略与个人用量 |
| `profile` | `nickname`、`motto` | 更新昵称与用语并返回最新状态 |
| `unbind` | 无 | 解绑当前设备，返回 `{ "unbound": true }` |
| `avatar` | `avatar` | 上传 Base64 Data URL（WebP/JPEG/PNG，解码后 ≤ 16 KiB，建议 64×64）；传 `""` 清除。返回 `{ number, avatar_ver }` |

`redeem` 请求示例

```json
{
  "action": "redeem",
  "key_hash": "<64位小写hex>",
  "member_id": "<64位小写hex>",
  "invite": "<32位小写hex>",
  "nickname": "小鱼",
  "motto": ""
}
```

- **文本约束**：`nickname` 去空白后非空且 ≤ 24 个 UTF-16 代码单元；`motto` ≤ 80 个（无内容传 `""`）；禁止控制字符与双向文本控制符，前端须按纯文本渲染。
- **返回字段**：`redeem`、`status`、`profile` 返回 `number`（如 `"001"`）、`nickname`、`motto`、`activeCount`、可选 `avatar_ver`、`usage` 及策略字段。若兑换响应丢失，先调用 `status` 确认是否已绑定成功。

## 任务接口

路径：`POST /`。每张图片对应一个任务，所有请求均须携带 `protocol: 3`、`action`、`key_hash`、`member_id`、`task_id`（新随机 UUID，允许 `1–128` 位 `[A-Za-z0-9_-]`）。**禁止传入多余字段**，同一任务的所有动作沿用同一 `task_id`。

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `join` | `cost`（必填）；可选成对 `balance`、`rate` | 入队并尝试获取生成许可 |
| `my-turn` | 无 | 查询排位、续期等待心跳，轮到时获取许可 |
| `renew` | `lock_token` | 续租当前许可并返回新租期 |
| `complete` | `lock_token`、`success`（布尔） | 上报最终结果并释放许可；仅 `success: true` 计入 V5 账本与上一位完成者 |
| `leave` | 持锁时传 `lock_token` | 取消等待或释放未使用许可，不计用量 |

### V5 计量字段

| 字段 | 范围与单位 | 说明 |
| --- | --- | --- |
| `cost` | `0–100`（百分点） | 邀请制 `join` **必填**。非 V5 任务填 `0`；V5 估算公式：`max(0.001, round(1000 * width * height * steps / (832 * 1216 * 23 * 17)) / 1000)` |
| `balance` | `0–100`（百分点） | 刚获取最新余额读数时与 `rate` 成对发送；无新读数时**同时省略**，切勿用 `0` 代替未知值 |
| `rate` | `0–100`（百分点/天） | 每日恢复百分点；有余额但恢复速度未知时填 `0` |

### 许可状态机

获准生成响应示例

```json
{
  "protocol": 3,
  "position": 0,
  "queue_size": 2,
  "managed": true,
  "warning": false,
  "lock_token": "sample-lease-id",
  "lease_ms": 60000,
  "poll_after_ms": 1500,
  "roster": {
    "current": { "number": "001", "nickname": "小鱼", "motto": "", "self": true },
    "previous": null,
    "waiting": [{ "number": "002", "nickname": "月亮", "motto": "", "self": false }]
  }
}
```

1. **等待（`position > 0`）**：`position` 为前方任务数；按 `poll_after_ms`（默认 1500 ms）轮询 `my-turn`。等待任务 **120 秒**无心跳自动过期，队列上限 **100** 项。
2. **获准生成**：须同时满足 `protocol === 3`、`managed === true`、`position === 0`、`lock_token` 非空、`lease_ms > 0` 方可发起生图请求。单次租期最长 **60 秒**（本地截止时间应扣除网络耗时）。`warning: true` 仅提醒，允许继续。
3. **续租（`renew`）**：生图期间每 **15 秒**携原 `lock_token` 续租，校验返回 `lock_token` 一致且 `lease_ms > 0`；续租失败或本地租期已过须**立即中止本地请求**。
4. **完成（`complete`）**：停止续租后上报 `success: true` 或 `false`。回执丢失可重试 `complete`（切勿重复生图）；若上游结果未知，停止续租等待租约自然过期。
5. **取消（`leave`）**：尚未生图时调用 `leave`（使用独立短超时）。若因授权回执丢失导致无令牌 `leave` 返回 409，先调一次 `my-turn`，已持锁再携令牌释放。

> 完成或离队后，响应返回 `position: -1`、`lock_token: null`、`lease_ms: 0`。

## 管理员接口

路径：`POST /admin`，仅供管理员可信环境调用。请求须携带与服务同源的 `Origin` 头（如 `https://queue.example.org`），跨站前端无法调用。

### 认证方式

- **密钥认证**：每次请求携带 `action` 与完整 `secret`（即 `ADMIN_TOKEN`）。
- **会话认证**：先请求 `{ "action": "login", "secret": "<ADMIN_TOKEN>", "remember": false }` 获取 `{ "session": "<令牌>" }`，后续携带 `action` 与 `session`。默认有效期 **8 小时**，`remember: true` 为 **30 天**。
- **失效规则**：更换 `ADMIN_TOKEN` 会使全部旧会话失效；会话失效返回 HTTP 403（`DENIED`）。网页退出仅清除本地存储，不提供单独撤销会话接口。

### 操作列表

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `list` | 无 | 获取车队完整快照 |
| `invite` | 新建传 `note`（≤ 40 字符，可选）；补发传 `id` | 生成 24 小时一次性邀请码（明文仅本次返回，同时作废旧未用链接） |
| `update` | `id`、`active`（布尔）、`note`（字符串） | 启用/暂停成员并更新备注 |
| `revoke` | `id` | 暂停成员并撤销其全部设备绑定与未用邀请 |
| `clear_avatar` | `id` | 清除成员自定义头像 |
| `remove` | `id` | 彻底移除成员记录、头像及全部绑定 |
| `policy` | `mode`、`daily`、`reserve` | 更新 V5 用量策略 |
| `update_info` | 无 | 查询更新方式：授权部署返回 `{ oauth: true }`，其余返回 `{ enabled, repo }` |
| `update_start` | 无 | 触发已配置的 GitHub 副本同步，成功返回 HTTP 202 与 `{ accepted: true }` |

除登录与更新操作外，均返回车队快照：包含 `version`、`bound`、`queue`（`current` / `previous` / `waiting` / `size`）、`members[]`、策略字段及（创建邀请时的）`invite`。

## 策略与账本字段

出现在成员状态响应及管理员快照的 `members[].usage` 中：

| 字段 | 说明 |
| --- | --- |
| `mode` | 策略模式：`protect`（弹性共享）、`fair`（公平均分）、`observe`（仅统计） |
| `daily` / `reserve` | 备用日恢复（0–100）/ 安全余量（0–50，默认 1） |
| `rate` / `balance` / `asOf` | 生效日恢复速度 / 推算公共余额（未知为 `null`）/ 最近采样时间戳（无采样为 `0`） |
| `usage.hour` / `day` / `week` | 近 1 小时、24 小时、7 天成功 V5 统计 `{ count, cost }` |
| `usage.credit` | 个人结余百分点（负数为已透支） |
| `usage.borrowLimit` | 当前透支上限百分点（`0` 为不可透支，`null` 为仅提醒） |
| `usage.draining` | 布尔值，全队近 24 小时或 7 天消耗是否超过同期预计恢复量 |
| `usage.resumeCredit` / `until` | 解冻目标结余（未冻结为 `null`）/ 预计解冻时间戳（未知或未冻结为 `0`） |

## 错误码与重试规范

| HTTP | `error` | 处理建议 |
| --- | --- | --- |
| 400 | `BAD_JSON`、`BAD_REQUEST`、`INVALID` | 检查 JSON 格式、字段类型、必填项与长度 |
| 400 | `INVITE_INVALID`、`ALREADY_JOINED` | 先调 `status` 核对绑定状态，必要时由管理员补发 |
| 400 | `KEY_MISMATCH`、`DEVICE_BUSY` | 核对共用 NAI 档案，或等待当前生图结束后再解绑 |
| 400 | `NOT_FOUND`、`LIMIT` | 刷新列表，核对编号或成员/设备上限（64 / 6） |
| 403 | `DENIED` | 检查密钥、会话、设备绑定、成员状态与 NAI 档案 |
| 405 / 413 / 415 | `METHOD_NOT_ALLOWED`、`BODY_TOO_LARGE`、`BAD_CONTENT_TYPE` | 检查请求方法、体积上限与 `Content-Type` |
| 409 | `LEASE_LOST` | 无法确认锁所有权，立即停止本地生图，禁止继续使用原许可 |
| 426 | `UPGRADE_REQUIRED` | 检查 `protocol` 及邀请制 `join` 计量字段 |
| 429 | `pace`、`cooldown`、`quota`、`reserve` | 任务已移出队列，按下方 429 规范处理 |
| 503 | `QUEUE_FULL`、`QUEUE_UNAVAILABLE`、`RESPONSE_TOO_LARGE`、`ADMIN_CONFIGURATION` | 队满退避；服务异常停止请求并提示检查配置 |

### HTTP 429 专项处理

在 `join` 或 `my-turn` 收到 429 时，**任务已被移出队列**，切勿继续轮询 `my-turn`。响应头附带 `X-Team-Reason` 与向上取整的 `Retry-After`（秒），响应体含 `{ error, retryMs }`（`retryMs: 0` 表示无可靠预计时间，禁止自动重试）：

| `error` | 含义 | 处理建议 |
| --- | --- | --- |
| `pace` | 透支状态下未到下一张间隔时间 | 等待指定秒数后最多自动重新 `join` 一次 |
| `cooldown` | 个人额度已冻结 | 提示解冻目标与预计时间，由用户稍后刷新 `status` |
| `quota` | 本张预计超出个人可用额度 | 提示降低分辨率/步数或等待额度恢复 |
| `reserve` | 扣除全队预留后公共余量不足 | 提示等待公共余量恢复后重试 |

> **旧版兼容说明**：未配置 `ADMIN_TOKEN` 的 `legacy` 实例按 `key_hash` 分组，无成员兑换与管理接口，支持协议 2（匿名 FIFO）与旧版协议 3。邀请制客户端认证失败时**严禁静默降级至旧协议**。
