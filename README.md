# NAI Queue v1.0

面向多人共用 NovelAI 账号的云端排队与用量协调服务。部署于 Cloudflare Workers，通过邀请链接接入，支持拟绘及其他兼容客户端按成员轮流生图。

[管理员指南](docs/Admin.md) · [成员指南](docs/Members.md) · [部署与更新](docs/Deploy.md) · [JS SDK 接入](docs/SDK.md) · [HTTP API 参考](docs/API.md)

## 核心特性

- **按成员轮流排队**：每人每轮生成 1 张（如 A、B 各提交多张时按 `A1 → B1 → A2 → B2` 交替执行），避免单人批量提交阻塞队列。
- **邀请制成员管理**：发放 24 小时一次性邀请链接，支持暂停、恢复、补发与移出；同一成员最多绑定 6 台设备，共享排位与用量统计。
- **实时状态与自动容错**：控制台实时展示当前生成、上次完成与等待队列；支持主动取消，失联任务自动过期释放锁。
- **V5 用量保护**：统计近 1 小时、24 小时及 7 天估算消耗，提供**弹性共享**、**公平均分**、**仅统计**三种策略，余量偏低时自动收紧并为队友预留保底。
- **隐私安全**：客户端直连 NovelAI 生图，本服务不接收或存储明文 NAI 密钥、提示词及生成图片。

![管理控制台](docs/console.png)

## 快速开始

每个车队由一位管理员部署一个 `nai-queue` 实例；成员无需部署，凭邀请链接加入即可（见 [成员指南](docs/Members.md)）。

### 1. 部署服务

1. 打开 [Cloudflare 部署助手](https://nai-queue-deploy.sanjkkx.workers.dev/)，点击「开始部署」。
2. 登录并授权目标 Cloudflare 账户（新账户可在确认页设置免费的 `workers.dev` 子域名）。
3. 设置至少 **15 位**独立管理员密码（勿使用 NAI 密钥），确认部署并等待上线检测通过。

> 无需 Fork、本地环境或自定义域名。权限说明与异常处理见 [部署与更新](docs/Deploy.md#cloudflare-授权部署)。

<details>
<summary>备用部署方式（GitHub 副本 / 命令行 / Deploy 按钮）</summary>

- [通过 GitHub 副本部署](docs/Deploy.md#方式一连接-github-副本)
- [通过命令行（Wrangler）部署](docs/Deploy.md#方式二命令行部署)

<!-- deploy:start -->
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Sanjs333/nai-queue)
<!-- deploy:end -->

若官方按钮提示无法获取仓库内容，请改用上方部署助手或连接自己的 GitHub 副本。

</details>

### 2. 绑定车队

访问 `https://<你的域名>/admin`，使用部署时设置的 `ADMIN_TOKEN` 登录：

1. 点击「邀请新人」，先为**自己**生成首条邀请链接。
2. 在客户端选中共用 NAI 档案并粘贴加入，即完成车队绑定。详见 [首次配置](docs/Admin.md#首次配置)。

### 3. 邀请成员

1. 在控制台点击「邀请新人」，将完整链接私发给对应成员（单次有效，24 小时过期）。
2. 成员在客户端粘贴加入即可开始排队生图，详见 [成员指南](docs/Members.md#加入车队)。
3. 可在控制台右上角「V5 用量策略」中按需切换保护模式，详见 [V5 用量保护策略](docs/Admin.md#v5-用量保护策略)。

## 第三方插件与 API 接入

第三方客户端接入同一服务后，可共用同一套邀请链接、成员编号、实时队列与 V5 用量保护：

- **JavaScript / TypeScript 插件**：引入内置 SDK，用 `queue.run()` 包裹单张生图函数即可完成排队、续租与上报，详见 [JS SDK 接入](docs/SDK.md)。
- **其他语言 / 自定义客户端**：基于 HTTPS + JSON 实现协议 3，包含健康检查、邀请兑换、排队取锁、续租、上报与管理员接口，详见 [HTTP API 参考](docs/API.md)（Python 示例见 [examples/status.py](examples/status.py)）。

> V5 用量统计与限制依赖客户端主动上报，绕过队列的直接生图请求无法归属或拦截。
