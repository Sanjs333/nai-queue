# 部署与更新指南

[返回首页](../README.md) · [授权部署](#cloudflare-授权部署) · [GitHub 备用方式](#方式一连接-github-副本) · [命令行部署](#方式二命令行部署) · [验证部署](#验证部署结果) · [更新服务](#更新已有服务)

每个车队由一位管理员部署一个 `nai-queue` Worker。`nai-queue-deploy` 部署助手由项目维护者统一运行，普通管理员无需部署助手，成员无需部署任何服务。已有车队请[更新原服务](#更新已有服务)。

## Cloudflare 授权部署

推荐使用[部署助手](https://nai-queue-deploy.sanjkkx.workers.dev/)。电脑和移动端均可用浏览器操作，无需 GitHub 账号、Fork 仓库、安装 Node.js 或购买域名。

遇到授权失败时，可使用下方 GitHub 或命令行备用方式。

[版本与更新说明](https://nai-queue-deploy.sanjkkx.workers.dev/#updates)展示公开发布版本。[授权维护页](https://nai-queue-deploy.sanjkkx.workers.dev/trial)执行检查、部署、更新和密码重设。更新会上传助手当前提供的代码，同版本也可执行更新。

1. 打开[授权部署](https://nai-queue-deploy.sanjkkx.workers.dev/trial#install)，选择「首次部署」。若账户尚无 workers.dev 地址，助手会在确认部署时注册页面中填写的免费地址前缀。已有地址保持不变。
2. 选择目标 Cloudflare 账户，允许 Workers Edit 和 Admin。权限覆盖所选账户的全部 Worker。若有多个可用账户，按页面提示选择后重新授权。
3. 返回后设置至少 15 个字符的独立管理员密码，并确认新账户的免费地址前缀。该前缀仅在账户尚无 workers.dev 地址时使用，注册后供账户内全部 Worker 共用。部署助手通过 HTTPS 接收密码，作为目标 Worker 的 `ADMIN_TOKEN` 机密提交，不写入助手存储。授权令牌用后立即请求撤销。若页面提示撤销失败，请到 Cloudflare 检查并撤销应用授权。
4. 点击「确认部署」，页面会自动检查当前浏览器能否通过 HTTPS 访问本次部署，通过后打开管理页登录。首次启用地址可能需要等待生效，具体时间以检测结果为准。暂未确认时可点击「重新检查连接」，无需重新授权或部署。离开页面后，可选择「仅检查状态」核对结果。

**更新** — 在管理页选择「检查更新」，发现新版后点击「通过 Cloudflare 更新」，或使用[授权更新](https://nai-queue-deploy.sanjkkx.workers.dev/trial#update)。选择原账户，仅授权 Workers Edit。只更新由该流程创建的 `nai-queue`，保留原管理员密码和队列。其他方式部署的服务请使用原更新方式。

<details>
<summary>备用部署方式与更新方法</summary>

## 方式一：连接 GitHub 副本

准备 GitHub 和 Cloudflare 账号。可使用浏览器操作，无需安装 Node.js 或购买域名。

1. [创建 GitHub 副本](https://github.com/Sanjs333/nai-queue/fork)，保留默认名称，点击 **Create fork**。已有副本可跳过。维护者可以使用原仓库验证构建，但原仓库无法验证副本同步。
2. 打开 [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages)，选择 **创建应用程序 → GitHub**。只授权自己的副本，在列表中选中它。若列表为空，检查登录账号及 Cloudflare 的 GitHub 应用授权范围。
3. 生产分支选择 `main`，使用仓库根目录和默认 Worker 名称 `nai-queue`，部署命令使用 `npx wrangler deploy`，保留 `QUEUE` 绑定。**如有同名服务，请先核对，避免覆盖已有车队。**
4. 在 Worker 的 **设置 → 变量和机密 → 生产** 添加 `ADMIN_TOKEN`，类型选择 **机密**，设置至少 15 个字符的独立密码并部署。切勿填写 NAI 密钥。配置前请勿分享地址。
5. 打开生产地址，[验证部署](#验证部署结果)后登录 `/admin`，按[管理员指南](Admin.md)创建邀请。

官方部署按钮若提示无法读取仓库或解析配置，请用上面的授权列表。若构建仍失败，查看 Cloudflare 构建日志中的首条错误。请勿公开令牌、邀请链接或完整日志。

> 电脑端也可下载解压源码后，双击 `web/deploy.html` 用浏览器离线生成随机密钥。

![部署助手示例](setup.png)

## 方式二：命令行部署

适用于本地源码压缩包部署（需电脑与 Node.js 24+）。在项目根目录打开终端：

```sh
# 1. 安装依赖并登录 Cloudflare
npm ci
npm run check
npx wrangler login
npx wrangler whoami

# 2. 部署并设置管理员密钥（至少 15 位，勿用 NAI 密钥）
npm run deploy
npx wrangler secret put ADMIN_TOKEN
```

终端提示输入时粘贴密钥，完成后打开命令返回的生产地址即可。

</details>

## 验证部署结果

以下路径均基于部署后的生产域名（以 `https://queue.example.org` 为例）：

| 路径 | 预期结果 |
| --- | --- |
| `/` | 页面显示「邀请制已就绪」 |
| `/health` | 返回 `ok: true`、`mode: "managed"`、`protocols: [3]` |
| `/admin` | 输入 `ADMIN_TOKEN` 后可进入管理控制台 |
| `/help` | 显示服务说明与当前配置状态 |

![邀请制服务首页](home.png)

| 异常现象 | 处理方式 |
| --- | --- |
| 显示「旧版兼容模式」 | 未配置 `ADMIN_TOKEN`，请在 Worker 生产环境中添加该 Secret 并重新部署 |
| 显示「配置待修复」或 `/health` 返回 503 | 检查 `ADMIN_TOKEN` 是否满 15 位，以及 `QUEUE` 绑定是否完整 |
| `/admin` 登录失败 | 核对密钥是否完整（注意空格）；忘记密钥请按 [更换管理员密钥](#更换管理员密钥) 重置 |

验证通过后，前往 [管理员指南 · 首次配置](Admin.md#首次配置) 完成车队绑定与邀请。

## 更新已有服务

登录新版管理控制台，在页尾点击「检查更新」可查看新版本和更新步骤。只有点击时才会请求公开版本信息，不发送密码、成员数据或用量。浏览器可能附带服务来源域名。也可直接访问[更新日志](https://nai-queue-deploy.sanjkkx.workers.dev/#updates)。

更新前确认 Cloudflare 账号和 Worker 名称与原服务一致。**切勿删除 Durable Objects 存储或修改绑定名称**。

### Cloudflare 授权更新

通过授权助手部署的服务，可直接打开[授权更新](https://nai-queue-deploy.sanjkkx.workers.dev/trial#update)，选择原账户并授权 Workers Edit。确认更新后等待上线检查完成。无需 Fork 或额外配置更新令牌。

<details>
<summary>GitHub 和命令行部署的更新方法</summary>

### 手动同步（无需额外令牌）

进入自己的 GitHub 副本，点击 **Sync fork → Update branch**。Cloudflare 需已连接副本的 `main` 且启用生产分支自动部署。有冲突时先审查差异，保留自定义改动。若更新包含工作流变更，请先审查工作流。

新版管理页发现新版本后，点击「核对上线结果」，页面最多等待 5 分钟。仅当服务处于邀请制且线上版本达到目标版本才确认上线。同版本修改请在 Cloudflare 部署记录核对提交。超时或失败时依次检查 GitHub Actions、Cloudflare 部署记录和 `/health`。更新完成后刷新控制台。

### 自动同步与网页更新（可选）

**先核对工作流。** v1.0 原始发行版的「同步上游更新」会覆盖自定义源码。先手动同步，确认副本中工作流包含「仅快进同步上游 main」再启用。遇到独立提交导致的分叉或工作流变更，新版会停止同步，需手动处理。

1. 在副本的 **Actions** 中启用「同步上游更新（仅快进）」，允许工作流写入仓库。可直接在 GitHub 点击 **Run workflow**，选择 `main`。每次同步会取得上游 `main` 最新提交，可能包含未发布改动。默认关闭每日同步。
2. 如需在管理页触发同步，在 GitHub 的 **Settings → Developer settings → Personal access tokens → Fine-grained tokens** 创建有期限的令牌。只选自己的副本，授予 **Actions → Read and write**，保留默认 Metadata 读取权限。无需授予 Contents 写权限。令牌可管理所选仓库的 Actions，请勿用于存有其他敏感工作流的仓库。
3. 在自己 Worker 的「设置 → 变量和机密 → 生产」新增两项**机密**并部署。将 `UPDATE_REPO` 设为 `自己的GitHub用户名/nai-queue`，将 `UPDATE_TOKEN` 设为令牌。请勿将令牌填入部署助手、管理员登录框或仓库。到期后更换，不再使用时撤销。
4. 登录 `/admin`，点击「检查更新」。发现新版后，确认副本名称并点击「立即更新」。GitHub 接收请求后还需等待工作流和 Cloudflare 部署完成。首次安装旧版的用户需要先手动同步一次才能使用该功能。

如需**每日自动同步**，在副本的 **Settings → Secrets and variables → Actions → Variables** 新建仓库变量 `AUTO_SYNC`，值为 `true`，并确认计划任务已启用。工作流计划每天北京时间 04:00 执行。删除变量可关闭每日同步。此方式无需 `UPDATE_TOKEN`，长期不活跃的仓库可能需要重新启用计划任务。

### 命令行更新

- **本地命令行**：在新版源码根目录依次执行（无需重设密钥）：
  ```sh
  npm ci
  npm run check
  npx wrangler deploy
  ```

</details>

## 更换管理员密钥

通过授权助手部署的服务，在管理登录页点击「忘记管理员密码？」，使用原 Cloudflare 账户授权后设置新密码。恢复操作会更新原服务代码并重设密码，保留成员、邀请和队列。

其他方式部署的服务，或授权恢复不可用时，在原 Worker 上**覆盖更新** `ADMIN_TOKEN`（切勿先删除密钥，以免短暂退回兼容模式）：

- **Cloudflare 网页端**：进入 **Settings → Variables and Secrets**，修改 `ADMIN_TOKEN` 并保存部署。
- **命令行**：核对目标账号后执行 `npx wrangler secret put ADMIN_TOKEN`。

---

### 维护者参考

- **本地预览**：将 `.dev.vars.example` 复制为 `.dev.vars`，填入测试用 `ADMIN_TOKEN` 后运行 `npm run dev`（切勿提交 `.dev.vars`）。
- **发布前配置**：公开仓库前运行 `npm run prepare-release -- https://github.com/OWNER/REPO`，自动写入一键部署按钮、部署助手地址与上游自动同步配置。

- **维护部署助手**：仅站点维护者需要操作。在仓库根目录执行 `npm ci --prefix installer` 和 `npm --prefix installer run check`。核对 `installer/release.json` 与正式版本、日期和变更内容后，执行 `npm --prefix installer run deploy`。该命令使用 `installer` 内固定的 Wrangler 4，只部署 `nai-queue-deploy`，完成后自动验证接口配置。请勿从项目根目录直接使用旧版 Wrangler 发布助手，否则 `ratelimits` 绑定可能丢失。若修改存储迁移，发布前同步检查 `installer/worker.mjs` 的绑定和迁移。
