# HTTP API 参考（协议 3）

[返回首页](../README.md) · [JS SDK 接入](SDK.md) · [身份计算](#身份凭证计算) · [成员接口](#成员接口) · [任务接口](#任务接口) · [管理员接口](#管理员接口) · [错误码](#错误码与重试规范)

本文档定义 NAI Queue 协议 3 的完整 HTTP 规范，适用于非 JavaScript 插件或自定义客户端。JavaScript / TypeScript 插件建议直接使用 [JavaScript SDK](SDK.md)；Python 客户端可参考 [examples/status.py](../examples/status.py)。

## 接入流程

1. **检查服务**：请求 `GET /health`，确认 `mode === "managed"` 且 `protocols` 包含 `3`。
2. **绑定身份**：首次使用生成并持久化设备 UUID v4，按规则计算 `key_hash` 与 `member_id`，调用 `redeem` 兑换邀请；后续启动直接调用 `status` 恢复状态。
3. **排队取锁**：每张图生成全新 `task_id`，调用 `join` 入队；等待期间按 `poll_after_ms` 轮询 `my-turn`。
4. **续租与上报**：获准后仅发起一次 NovelAI 生图请求；生成期间每 15 秒调用 `renew` 续租；拿到明确结果后调用 `complete` 上报并释放锁，取消等待调用 `leave`。

## 端点与传输约定

| 方法与路径 | 用途 |
| --- | --- |
| `GET /`、`GET /help` | 公共状态页、帮助页（HTML） |
| `GET /health` | 服务健康与模式检查，返回 `{ ok, version, mode, protocols }`（配置异常返回 HTTP 503） |
| `GET /admin` | 邀请制管理控制台网页 |
| `GET /avatar/{number}?v={avatar_ver}` | 公开读取成员头像（返回图片或 HTTP 404） |
| `POST /` | 成员接口与任务接口（按请求体 `action` 分派） |
| `POST /admin` | 管理员接口（需携带 `secret`） |
| `OPTIONS` | CORS 预检（HTTP 204） |

- **传输安全**：必须使用 HTTPS，仅请求已核对来源，禁用 Cookie、缓存、重定向与 Referer，每次请求设置独立超时。
- **请求格式**：`Content-Type: application/json`，正文为单个 JSON 对象，上限 **4096 字节**（`avatar` 上传上限 **28 KiB**）。
- **响应格式**：成功返回 HTTP 200 JSON（上限 **96 KiB**），客户端应忽略未识别的新增字段。
- **时间单位**：时间戳均为 Unix 毫秒，时长为毫秒；HTTP 响应头 `Retry-After` 为秒。

## 身份凭证计算

邀请链接格式为 `https://queue.example.org/#invite=<32位小写十六进制>`。客户端应在本地解析 `#invite=`，**切勿将片段发送至 URL 路径、日志或统计服务**。

1. 首次使用时生成随机 **UUID v4**（小写）并持久化至用户私有配置。
2. 取规范化的 HTTPS 根地址（含末尾 `/`，不含默认端口与片段），按以下公式计算 64 位小写十六进制 SHA-256 摘要：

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

> - 非 JS 语言序列化 JSON 数组时必须与 `JSON.stringify` 一致：**无多余空格**（如 Python 使用 `separators=(',', ':')`）。
> - `key_hash` 与 `member_id` 均属于敏感凭证，请妥善保管；严禁向排队服务发送明文 NAI 密钥、原始设备 UUID、提示词或图片。
> - 成员编号 `number` 仅用于展示，不可替代 `member_id`。

## 成员接口

路径：`POST /`（无需 `protocol` 与 `task_id`）。所有请求均须携带 `action`、`key_hash`、`member_id`。

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `redeem` | `invite`、`nickname`、`motto` | 兑换 32 位邀请码并绑定设备（补发链接保留原昵称与用语） |
| `status` | 无 | 获取成员资料、车队策略与个人用量 |
| `profile` | `nickname`、`motto` | 更新昵称与用语并返回最新状态 |
| `unbind` | 无 | 解绑当前设备，返回 `{ "unbound": true }` |
| `avatar` | `avatar` | 上传 Base64 Data URL（WebP/JPEG/PNG，解码后 ≤ 16 KiB，建议 64×64）；传 `""` 清除。返回 `{ number, avatar_ver }` |

**`redeem` 请求示例：**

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

- **文本约束**：`nickname` 去空白后非空且 ≤ 24 个 UTF-16 代码单元；`motto` ≤ 80 个（无内容传 `""`）；禁止控制字符与双向文本控制符，展示时须按纯文本渲染。
- **响应字段**：`redeem`、`status`、`profile` 成功返回 `number`（如 `"001"`）、`nickname`、`motto`、`activeCount`、可选 `avatar_ver`、`usage` 及公共策略字段。若兑换响应丢失，先用原身份调用 `status` 确认是否已成功。

## 任务接口

路径：`POST /`。每张图片对应一个任务，所有请求均须携带 `protocol: 3`、`action`、`key_hash`、`member_id`、`task_id`（新随机 UUID，允许 `1–128` 位 `[A-Za-z0-9_-]`）。**严禁传入多余字段**，同一任务的所有动作沿用同一 `task_id`。

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `join` | `cost`（必填）；可选成对 `balance`、`rate` | 入队并尝试获取生成许可 |
| `my-turn` | 无 | 查询当前排位、续期等待心跳，轮到时获取许可 |
| `renew` | `lock_token` | 续租当前许可并返回新租期 |
| `complete` | `lock_token`、`success`（布尔） | 上报最终结果并释放许可；仅 `success: true` 计入 V5 账本与上一位完成者 |
| `leave` | 持锁时传 `lock_token` | 取消等待或释放未使用许可，不计用量 |

### V5 计量字段

| 字段 | 范围与单位 | 说明 |
| --- | --- | --- |
| `cost` | `0–100`（百分点） | 邀请制 `join` **必填**。非 V5 任务填 `0`；V5 估算公式：`max(0.001, round(1000 * width * height * steps / (832 * 1216 * 23 * 17)) / 1000)` |
| `balance` | `0–100`（百分点） | 刚取得最新余额读数时与 `rate` 成对发送；无新读数时**同时省略**，切勿用 `0` 代替未知余额 |
| `rate` | `0–100`（百分点/天） | 每日恢复百分点；有余额但恢复速度未知时填 `0` |

### 许可状态机与示例

**获准生成响应示例：**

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

1. **等待中（`position > 0`）**：`position` 为前方任务数；按 `poll_after_ms`（通常 1500 ms）轮询 `my-turn`。等待任务 **120 秒**无更新自动过期。队列上限 100 项。
2. **获准开始**：须同时满足 `protocol === 3`、`managed === true`、`position === 0`、`lock_token` 非空、`lease_ms > 0` 方可发起生图请求。单次租期最长 **60 秒**（本地计算截止时间应扣除网络耗时）。`warning: true` 仅作提醒，允许继续。
3. **续租（`renew`）**：生成期间每 **15 秒**携带原 `lock_token` 续租，校验返回 `lock_token` 一致且 `lease_ms > 0`。若续租失败或本地租期已过，**立即中止本地请求**。
4. **完成（`complete`）**：停止续租后上报 `success: true`（确认出图）或 `success: false`（确认失败）。完成回执丢失时可重试 `complete`，切勿重复生图；若上游结果未知，停止续租等待租约自然过期。
5. **取消（`leave`）**：尚未生图时发送 `leave`（使用独立短超时）。若此前授权响应丢失导致无令牌 `leave` 返回 409，先调一次 `my-turn`，若已持锁再携令牌释放。

> 完成或离队后，响应返回 `position: -1`、`lock_token: null`、`lease_ms: 0`。

## 管理员接口

路径：`POST /admin`（仅限管理员可信环境使用，严禁内置于普通成员客户端）。所有请求均须携带 `action` 与完整管理员密钥 `secret`。

| `action` | 附加字段 | 说明 |
| --- | --- | --- |
| `list` | 无 | 获取车队完整快照 |
| `invite` | 新建可传 `note`（≤ 40 字符）；补发传原 `id` | 生成 24 小时有效的一次性邀请码（明文仅此次返回，同时作废原未用链接） |
| `update` | `id`、`active`（布尔）、`note`（字符串） | 启用/暂停成员并更新备注 |
| `revoke` | `id` | 暂停成员并撤销其全部设备绑定与未用邀请 |
| `clear_avatar` | `id` | 清除成员头像 |
| `remove` | `id` | 彻底移除成员记录、头像及全部绑定 |
| `policy` | `mode`、`daily`、`reserve` | 更新 V5 用量策略 |

成功响应返回 `version`、`bound`（是否已绑定共用 Key）、`queue`（`current`/`previous`/`waiting`/`size`）、`members[]`（含 `id`/`note`/`nickname`/`active`/`devices`/`pending`/`usage`）、策略字段及（创建邀请时的）`invite`。

## 策略与账本字段

以下字段出现在成员状态响应与管理员快照的 `members[].usage` 中：

| 字段 | 含义 |
| --- | --- |
| `mode` | 策略模式：`protect`（弹性共享）、`fair`（公平均分）、`observe`（仅统计） |
| `daily` / `reserve` | 备用日恢复（0–100）/ 安全余量（0–50，默认 1） |
| `rate` / `balance` / `asOf` | 当前生效日恢复速度 / 推算公共余额（未知为 `null`）/ 最近采样时间戳（无观测为 `0`） |
| `usage.hour` / `day` / `week` | 近 1 小时、24 小时、7 天成功 V5 统计 `{ count, cost }` |
| `usage.credit` | 个人结余百分点（负数为已透支） |
| `usage.borrowLimit` | 当前透支上限百分点（`0` 为不可透支，`null` 为仅提醒） |
| `usage.draining` | 布尔值，全队近 24 小时或 7 天消耗是否超过同期预计恢复量 |
| `usage.resumeCredit` / `until` | 解冻目标结余（未冻结为 `null`）/ 预计解冻时间戳（无法估计或未冻结为 `0`） |

## 错误码与重试规范

| HTTP | `error` | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_JSON`、`BAD_REQUEST`、`INVALID` | 检查 JSON 结构、字段类型、必填项与长度 |
| 400 | `INVITE_INVALID`、`ALREADY_JOINED` | 先调用 `status` 核对本机状态，必要时由管理员补发 |
| 400 | `KEY_MISMATCH`、`DEVICE_BUSY` | 切换正确 NAI 档案，或等待当前生图结束后再解绑 |
| 400 | `NOT_FOUND`、`LIMIT` | 刷新列表，检查成员编号或成员/设备数量上限（64 / 6） |
| 403 | `DENIED` | 检查密钥、设备绑定、成员启用状态与 NAI 档案 |
| 405 / 413 / 415 | `METHOD_NOT_ALLOWED`、`BODY_TOO_LARGE`、`BAD_CONTENT_TYPE` | 检查请求方法、体积上限与 `Content-Type` |
| 409 | `LEASE_LOST` | 无法确认锁所有权，立即停止本地生图，禁止继续使用原许可 |
| 426 | `UPGRADE_REQUIRED` | 检查 `protocol` 及邀请制 `join` 计量字段 |
| 429 | `pace`、`cooldown`、`quota`、`reserve` | 任务已移出队列，见下方 429 专项处理 |
| 503 | `QUEUE_FULL`、`QUEUE_UNAVAILABLE`、`RESPONSE_TOO_LARGE`、`ADMIN_CONFIGURATION` | 队满时退避；服务异常时停止请求并提示检查配置 |

### HTTP 429 专项处理

在 `join` 或 `my-turn` 阶段收到 429 时，**任务已被移出队列**，切勿继续轮询 `my-turn`；响应头附带 `X-Team-Reason` 与向上取整到秒的 `Retry-After`（响应体含 `{ error, retryMs }`，`retryMs: 0` 表示无可靠预计时间，禁止自动重试）：

| `error` | 含义 | 客户端建议 |
| --- | --- | --- |
| `pace` | 透支状态下未到下一张间隔时间 | 等待指定秒数后最多自动重新 `join` 一次 |
| `cooldown` | 个人额度已冻结 | 提示解冻目标与预计时间，交由用户稍后刷新 `status` |
| `quota` | 本张预计超出个人可用额度 | 提示降低分辨率/步数或等待恢复 |
| `reserve` | 扣除全队预留后公共余量不足 | 提示等待公共余量恢复后重试 |

> **旧版兼容说明**：未配置 `ADMIN_TOKEN` 的 `legacy` 实例按 `key_hash` 分组，无成员兑换与管理接口，支持协议 2（匿名 FIFO）与旧版协议 3。邀请制客户端认证失败时**严禁静默降级至旧协议**。
