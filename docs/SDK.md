# JavaScript SDK

将整个 `sdk/` 目录放入自己的项目，从 `sdk/index.js` 导入 ES 模块。无需安装运行依赖。使用支持 Fetch、Web Crypto 和 AbortController 的 HTTPS 页面或 Node.js 24。完整示例见 [JavaScript](../examples/client.mjs)。

## 首次加入

在本机为每个用户、每个独立客户端生成一次 `crypto.randomUUID()`。将这个 UUID 安全保存为 `deviceId`，必须等写入成功后再兑换邀请。成员只填写邀请链接和昵称。调用方从自己的凭据存储提供共享 Key。

```js
import { createQueue, invitationService, estimateV5Cost } from './sdk/index.js';

const queueUrl = invitationService(invitationLink);
const queue = createQueue({ queueUrl, apiKey, deviceId });
const profile = await queue.redeem({ invitationLink, nickname, motto: '' });
```

核对链接中的服务域名。兑换成功后仅保留服务地址和原有设备身份，清除链接。SDK 在本地计算哈希，排队服务收不到明文 Key、设备 UUID、提示词或生成结果。请勿在日志中输出邀请、请求体、Key、设备身份和锁令牌。服务端返回的名称和用语应按纯文本展示。

下次通过相同的 `createQueue({ queueUrl, apiKey, deviceId })` 恢复。若兑换后断网，SDK 会请求一次成员状态，仍无法确认时请恢复网络后使用原设备调用 `status()`。若已加入，返回当前绑定，检查成员编号再继续。切换设备请管理员为原成员补发链接。

| 方法 | 用途 |
| --- | --- |
| `await queue.status()` | 查看编号、资料、车队余量和个人 usage.hour、day、week |
| `await queue.profile({ nickname, motto })` | 更新资料，昵称必填，省略 motto 会清空用语 |
| `await queue.unbind()` | 解绑当前设备。等生成结束，确认返回 unbound 为 true 后再清除连接 |

## 每次生成一张

```js
const image = await queue.run({
    cost: estimateV5Cost({ width: 832, height: 1216, steps: 23 }),
    signal: cancelController.signal,
    onWait: ({ position, roster }) => displayQueue(position, roster),
    onWarning: () => showUsageNotice(),
    onCleanupError: error => reportQueueError(error.code),
    generate: signal => generateOneImage({ signal }),
});
```

- 每张图单独调用一次。传入真实宽高和步数，估算单位为公共额度的百分点。非 V5 任务显式传 `cost: 0`。估值未经实际账单校准。
- 可选的 `balance` 和 `rate` 必须成对传入，分别为近期剩余百分点和每日恢复百分点，范围 0 到 100。SDK 不访问 NAI 账户，缺少近期观测时省略两项，避免用过期数据反复覆盖账本。
- 回调必须把收到的 **signal** 传给底层请求，仅在确认成功后返回结果。HTTP 失败也要抛错。确认上游未执行时可令错误的 `queueReleaseSafe = true` 立即释放。超时、取消或结果未知时 SDK 让租约到期，请先核实结果再重试。
- `onWait`、`onAcquired` 接收位置、队列长度和名单，`onRoster` 接收续租时的新名单，`onWarning` 提醒检查用量。触发短暂限速时自动等待一次。持续保护抛出 `QUEUE_PROTECTION`，可读取 `retryAfter` 秒数。遇到 `QUEUE_LEASE_LOST` 时检查生成结果。完成上报失败会通知 `onCleanupError` 并保留已拿到的图片，此次统计可能缺失。
- 旧式服务可直接使用 `withQueue({ queueUrl, apiKey, run })` 走协议 2。追加 `queueMember: { id: deviceId, nickname, motto }` 走旧式协议 3。邀请制请使用上面的 `createQueue`。另导出 `hashKey(apiKey)` 计算去除首尾空白后 Key 的 SHA-256 小写十六进制摘要。

## Python 状态示例

[status.py](../examples/status.py) 使用 Python 3.10+ 标准库。由本地应用安全提供已绑定设备的 `QUEUE_URL`、`QUEUE_DEVICE_ID` 和 `NAI_API_KEY` 环境变量后运行 `python examples/status.py`。地址采用 HTTPS 小写域名，末尾包含 `/`，省略默认端口与邀请片段。脚本仅读取成员编号和近 24 小时统计。不要向其他成员或应用转交设备凭据。
