# HTTP API · 协议 3

本服务提供排队许可。图片生成仍由客户端调用上游。优先使用 [JavaScript SDK](SDK.md)。直接实现 HTTP 的客户端应按下文处理授权、续租和取消。

## 路径与传输

| 方法与路径 | 说明 |
| --- | --- |
| `GET /`、`GET /help` | 公共首页、使用帮助，返回 HTML |
| `GET /health` | 配置状态，返回 `{ok, version, mode, protocols}`。`managed` 支持 [3]，`legacy` 支持 [2,3]，`invalid` 返回 HTTP 503 和空协议列表 |
| `GET /admin` | 邀请制管理网页；未正确配置邀请制时显示说明 |
| `POST /` | 成员和任务动作，按 `action` 分派 |
| `POST /admin` | 邀请制管理员动作 |
| `OPTIONS` | CORS 预检，HTTP 204 |

所有 POST 使用 `Content-Type: application/json`，请求为单个 JSON 对象，上限 4096 字节。正常返回 HTTP 200 和 JSON，响应大小上限 96 KiB。生产使用 HTTPS，固定可信来源，拒绝重定向，禁用凭据、缓存和 Referer。请求应设独立超时。错误时先看 HTTP 状态和 `error` 字段，不向用户直接展示原始响应。所有时间戳为 Unix 毫秒，持续时间字段除 `Retry-After` 外均为毫秒。

## 设备与身份

邀请链接形式为 `https://queue.example.org/#invite=<32位小写十六进制>`。在本地解析片段，核对来源后仅向同一服务的根路径提交兑换请求。不要把片段放进请求路径、日志或分析工具。邀请链接和设备凭据具有授权能力，均应保密。

1. 设备首次使用时创建随机 UUID v4，兑换前持久保存到该用户的私有配置中。以下 `sha256Hex` 代表 UTF-8 编码的 SHA-256 小写十六进制摘要。
2. 计算与拟绘兼容的字段。URL 应去掉片段，使用规范化的根地址，含末尾的 `/`。其他语言注意数组顺序、紧凑 JSON 和无空格编码。

```js
const address = new URL(invitationLink).origin + '/';
const key_hash = await sha256Hex(apiKey.trim());
const member_id = await sha256Hex(JSON.stringify([address, key_hash, deviceUUID]));
```

3. 提交时只发送 `key_hash` 和 `member_id`，两者均为 64 位小写十六进制。不要发送真实密钥、设备 UUID、提示词或图片。成员编号 `number` 是展示字段，不能代替 `member_id`。首次成功兑换将车队绑定到一个 `key_hash`。

### 成员动作

`POST /`，邀请制可用。每次请求包含 `action`、`key_hash`、`member_id`。不需要任务 ID。

| action | 其他请求字段 | 结果 |
| --- | --- | --- |
| `redeem` | `invite`、`nickname`、`motto` | 兑换一次性邀请并绑定设备。已有编号的补发链接保留原昵称与用语 |
| `status` | 无 | 读取个人资料和用量 |
| `profile` | `nickname`、`motto` | 更新资料及返回最新状态 |
| `unbind` | 无 | 解绑当前设备，返回 `{"unbound":true}` |

昵称去除首尾空白后不能为空，最多 24 个 UTF-16 代码单元。个性用语最多 80 个，无内容时发送空字符串。禁用控制字符和双向文本控制符。所有用户文本均按纯文本展示。

前三个动作成功后返回 `number`（字符串，如 `"001"`）、`nickname`、`motto`、`activeCount`（已启用且已绑定设备的成员数）、`usage` 和公共策略字段。兑换响应丢失时先以原身份查询 `status`。确认未成功再尝试原链接。换设备时由管理员在同一编号下补发邀请。

## 排队动作

每张图一个任务。`POST /` 每次都带 `protocol: 3`、`action`、`key_hash`、`member_id` 和 `task_id`。任务 ID 使用全新随机 UUID，允许 1–128 个英文字母、数字、`_` 或 `-`。同一任务所有动作沿用相同身份和 ID，重试同一等待任务不会重复占位。结束后的新任务必须使用新 ID。严格按表传字段，多余字段可能被拒绝。

| action | 其他请求字段 | 行为 |
| --- | --- | --- |
| `join` | 邀请制必传 `cost`，可选成对的 `balance`、`rate`。协议 3 可带 `nickname`、`motto` | 入队并尝试取得许可。邀请制使用服务端成员资料 |
| `my-turn` | 无 | 查询位置，刷新等待时间，轮到自己时申请许可 |
| `renew` | `lock_token` | 续租并返回新租期 |
| `complete` | `lock_token`、`success`（布尔，建议始终传） | 确认成功或已知失败，并释放许可。只有 `true` 更新上一位成功者和对应 V5 账本 |
| `leave` | 持锁时传 `lock_token` | 取消等待或释放未使用的许可，不记用量 |

邀请制入队示意，哈希为格式占位值，实际请求必须使用已绑定的身份。

```json
{
  "protocol": 3,
  "action": "join",
  "key_hash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "member_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "task_id": "a310c52f-45df-4924-bf4c-d2f04863f677",
  "cost": 0.059,
  "balance": 72,
  "rate": 12
}
```

`cost` 是本次 V5 预计消耗的百分点，非 V5 任务填 0。拟绘参考估算为 `width × height × steps / (832 × 1216 × 23 × 17)`，取三位小数且至少 0.001。`balance` 是当前公共余额，`rate` 是预计每天恢复的百分点，未知时填 0。三者取值范围都是 0–100。只有获得新鲜的账户读数时才上传后两项，否则一起省略。以上为估算，不能用作官方账单。

### 解析响应与生命周期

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

1. **等待**。`position > 0` 为前方任务数，按 `poll_after_ms` 调用 `my-turn`，通常间隔 1500 毫秒。等待者 120 秒无更新会过期。`position === -1` 表示已离队。队列最多 100 项，`queue_size` 包含正在生成的任务。
2. **开始**。仅当 `position === 0`、`lock_token` 非空、`lease_ms > 0` 同时成立时可开始一次上游请求。租期最长 60 秒，应保守扣除网络耗时。邀请制才有 `managed` 和 `warning`。提醒本身允许继续。
3. **续租**。正常每 15 秒携带原令牌续租，检查令牌一致、租期有效。续租失败或本地期限已过，立即中止本地生成并停止出新请求。中止本地请求无法保证上游停算。
4. **完成**。停止续租，收到明确成功时发送 `complete` 加 `success:true`，明确失败用 `false`。完成回执丢失时，可用原令牌重试完成动作。已移除任务的成功响应不证明曾经计入账本。上游已接收而结果未知时，停止续租并等租约过期，先核对结果再决定是否重试。
5. **取消**。尚未生成时发送 `leave`。若授权响应丢失，先以原身份执行 `my-turn`，如仍持锁则携令牌释放。取消清理使用独立短超时，避免复用已经中止的信号。

`roster.current` 和 `previous` 可为 null，队列清空时上一位随之清空。`waiting` 按轮次排列并按成员去重，当前成员也可能另有等待任务。成员的 `self` 表示是否为同一编号。仅邀请制有 `number`。

### 旧版兼容

`legacy` 以 `key_hash` 分组，没有成员兑换和管理接口。协议 3 保持成员轮转，但 `join` 省略 `cost`、`balance`、`rate`，可附昵称与个性用语。协议 2 仅支持匿名任务，省略 `member_id`、成员资料、计量字段和 `success`，响应无 `roster`。不得在邀请制认证失败时静默降级。

## 管理员接口

仅限管理员可信环境使用。`POST /admin` 每次提交 `action` 和 `secret`，后者为完整管理员密钥。不要将其集成到普通成员客户端、URL、公开仓库或日志。

| action | 请求附加字段 | 效果 |
| --- | --- | --- |
| `list` | 无 | 读取车队快照 |
| `invite` | 新建时可传 `note`，补发传原 `id` | 额外返回 `invite`，有效 24 小时。新链接使此前未使用的链接失效 |
| `update` | `id`、`active`（布尔）、`note`（字符串） | 更新启用状态与备注 |
| `revoke` | `id` | 停用该成员，撤销所有绑定及未用邀请 |
| `remove` | `id` | 仅删除尚未成功加入的成员记录 |
| `policy` | `mode`、`daily`、`reserve` | 更新车队策略 |

`id` 为成员编号字符串，保留前导零。备注上限 40 个 UTF-16 代码单元。最多 64 条成员记录，每个成员最多 6 台设备。将 `invite` 填入同一可信根地址的 `#invite=` 片段即可构成完整邀请链接。仅创建或补发时返回明文。

成功响应包含 `version`、`bound`（已绑定共用 Key 哈希）、`queue`（`current`、`previous`、`waiting`、`size`）、`members` 数组与公共策略字段。成员条目含 `id`、`note`、`nickname`、`active`、`devices`（数量）、`pending`（有未过期邀请）、`usage`。

### 策略和个人账本

- `mode` 为 `observe`（仅统计）或 `protect`（保护）。与 `/health` 的服务模式不同。
- `daily` 是备用每日恢复百分点，0–100。`reserve` 是公共预留百分点，0–50。`rate` 是生效的日恢复速度。`balance` 是推算公共余额，未知时为 null。`asOf` 是最近账户观测时间，无观测时为 0。
- `usage.hour`、`usage.day`、`usage.week` 都是 `{count,cost}`，分别统计近 1 小时、24 小时、7 天的成功 V5 次数和消耗百分点。`usage.credit` 是个人积攒份额，可为负。`usage.until` 是冷却结束时间或 0。具体分配见[管理员指南](Admin.md)。

## 失败与重试

| HTTP | error | 客户端行为 |
| --- | --- | --- |
| 400 | `BAD_JSON`、`BAD_REQUEST`、`INVALID` | 修正 JSON 类型、字段和长度 |
| 400 | `INVITE_INVALID`、`ALREADY_JOINED` | 先核对本机状态，再由管理员补发 |
| 400 | `KEY_MISMATCH`、`DEVICE_BUSY` | 选择正确档案，或等本机当前生成结束再解绑 |
| 400 | `NOT_FOUND`、`LIMIT` | 刷新管理列表，检查编号与设备或成员上限 |
| 403 | `DENIED` | 检查管理员凭据、设备绑定、成员状态和档案 |
| 405、413、415 | `METHOD_NOT_ALLOWED`、`BODY_TOO_LARGE`、`BAD_CONTENT_TYPE` | 检查 HTTP 方法、请求大小与媒体类型 |
| 409 | `LEASE_LOST` | 已不能确认所有权，停止本地生成，不要继续使用原许可 |
| 426 | `UPGRADE_REQUIRED` | 检查协议与邀请制 `join` 的计量字段 |
| 429 | `pace`、`cooldown`、`reserve` | 任务已移出队列，按 `retryMs` 等待后再申请。`Retry-After` 为整秒，`X-Team-Reason` 为原因 |
| 503 | `QUEUE_FULL`、`QUEUE_UNAVAILABLE`、`RESPONSE_TOO_LARGE`、`ADMIN_CONFIGURATION` | 队满时退避。服务异常时暂停请求，检查配置或联系管理员 |

`/health` 的 503 使用配置状态对象。第三方客户端应能忽略新增响应字段，遇到未知错误或不完整许可时禁止开始生成。
