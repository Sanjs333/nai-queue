# NAI Queue v1.0

面向共用 NovelAI 账号的多人排队与用量协调服务。管理员在 Cloudflare 部署一次，成员通过邀请链接加入，拟绘及其他兼容插件即可在同一队列中按成员轮流生图。

**[管理员指南](docs/Admin.md) · [成员指南](docs/Members.md) · [部署与更新](docs/Deploy.md) · [插件接入（SDK）](docs/SDK.md) · [HTTP API](docs/API.md)**

## 核心优势

- **按成员轮流生成**：每人每轮生成一张，避免单人批量提交占满队列（例如 A、B 各提交 3 张，按 `A1 → B1 → A2 → B2 → A3 → B3` 执行）。
- **邀请制统一管理**：管理员发放一次性邀请链接，支持暂停、恢复、移出与补发；同一编号最多绑定 6 台设备，共享排位与用量。
- **实时排队与自动容错**：实时显示当前生成者、上一位完成者与等待名单；支持取消排队，失联任务自动过期释放。
- **V5 智能用量保护**：统计近 1 小时、24 小时和 7 天估算消耗，支持**弹性共享**、**公平均分**、**仅统计**三种模式——余量充足时可借用闲置额度，余量偏低时自动收紧并为队友预留保底，避免单人抽干全车。
- **隐私安全**：客户端直连 NovelAI 生图，本服务不接收明文 NAI 密钥、提示词或生成结果。

![管理控制台](docs/console.png)

## 快速开始

仅管理员需要部署一次，普通成员直接看 [成员指南](docs/Members.md)。

### 1. 部署到 Cloudflare

1. [在 GitHub 创建副本](https://github.com/Sanjs333/nai-queue/fork)。已有副本可跳过。
2. 在 [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) 选择「创建应用程序 → GitHub」，授权自己的副本，从列表选择它和 `main` 分支，保留默认名称并部署。
3. 在 Worker 的生产环境「设置 → 变量和机密」中添加机密 `ADMIN_TOKEN`，设置至少 15 个字符的独立管理员密码并部署。确认首页显示「邀请制已就绪」。

[分步部署指南](docs/Deploy.md) · [更新已有服务](docs/Deploy.md#更新已有服务)

<details>
<summary>其他入口 · Cloudflare 官方部署按钮</summary>

<!-- deploy:start -->
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Sanjs333/nai-queue)
<!-- deploy:end -->

若提示无法获取仓库内容或解析配置，请按上方步骤连接自己的副本。

</details>

### 2. 绑定车队

打开部署后的 `https://<你的域名>/admin`，输入刚才设置的 `ADMIN_TOKEN` 登录：

1. 点击「邀请新人」，先为**自己**生成一条邀请链接。
2. 在客户端选中共用 NAI 档案并加入，完成车队绑定。详见 [首次配置](docs/Admin.md#首次配置)。

### 3. 邀请成员并开始生图

1. 在控制台点击「邀请新人」，给每位成员分别私发完整链接（24 小时有效，仅可使用一次）。
2. 成员粘贴链接即可加入并正常生图，操作见 [成员指南](docs/Members.md#加入车队)。
3. 如需调整用量限制，在控制台「V5 用量策略」中切换模式，说明见 [V5 用量保护策略](docs/Admin.md#v5-用量保护策略)。

## 第三方插件接入

其他插件接入同一队列后，可直接共用同一套邀请链接、成员编号与用量保护：

- **JavaScript / TypeScript 插件**：引入内置 SDK，用 `queue.run()` 包装原有单张生图函数，见 [插件接入指南（SDK）](docs/SDK.md)。
- **其他语言或自定义客户端**：按协议 3 对接，见 [HTTP API 参考](docs/API.md)。

> V5 用量统计与保护依赖客户端上报，未经过排队服务的直接生图请求无法统计或拦截。
