# 部署与更新指南

[返回首页](../README.md) · [云端一键部署](#方式一云端一键部署推荐) · [命令行部署](#方式二命令行部署) · [验证部署](#验证部署结果) · [更新服务](#更新已有服务)

每个车队只需由一位管理员部署一次，准备一个 Cloudflare 账号即可。若已有运行中的车队，请直接查看 [更新已有服务](#更新已有服务)，勿重复新建实例。

## 方式一：云端一键部署（推荐）

手机和电脑均可操作，无需下载代码。

1. 点击项目首页的 **Deploy to Cloudflare** 按钮。
2. 登录 Cloudflare，按提示授权连接 GitHub / GitLab。
3. 在 `ADMIN_TOKEN` 一栏填入管理员密码（至少 15 位，切勿填写 NAI 密钥），保留默认 `QUEUE` 绑定并点击部署。
4. 若页面未出现 `ADMIN_TOKEN` 输入框，部署完成后进入 **Workers & Pages → 目标 Worker → Settings → Variables and Secrets**，新增 `ADMIN_TOKEN`（类型选 **Secret**），保存并重新部署。
5. 打开 Worker 生产地址，确认页面显示「邀请制已就绪」。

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

更新代码不会影响原有域名、管理员密钥、成员与用量数据，**切勿删除 Durable Objects 存储或修改绑定名称**。

### 自动更新（云端一键部署）

通过 GitHub 云端一键部署的实例已内置自动同步任务：**每天凌晨自动检查并拉取上游最新版本**，同步后 Cloudflare 自动完成构建上线，无需手动操作。

> 若仓库超过 60 天无更新，GitHub 会自动暂停定时任务，按下方手动步骤点一次即可恢复。

### 手动立即更新

- **GitHub 网页端**：打开自己账号下的 `nai-queue` 仓库 → 点击顶部 **Actions** → 左侧选择 **同步上游更新** → 点击 **Run workflow**，等待约 1 分钟即自动上线。
- **本地命令行**：在新版源码根目录依次执行（无需重设密钥）：
  ```sh
  npm ci
  npm run check
  npx wrangler deploy
  ```

## 更换管理员密钥

忘记密钥或怀疑泄露时，直接在原 Worker 上**覆盖更新** `ADMIN_TOKEN`（切勿先删除密钥，以免短暂退回兼容模式）：

- **Cloudflare 网页端**：进入 **Settings → Variables and Secrets**，修改 `ADMIN_TOKEN` 并保存部署。
- **命令行**：核对目标账号后执行 `npx wrangler secret put ADMIN_TOKEN`。

---

### 维护者参考

- **本地预览**：将 `.dev.vars.example` 复制为 `.dev.vars`，填入测试用 `ADMIN_TOKEN` 后运行 `npm run dev`（切勿提交 `.dev.vars`）。
- **发布前配置**：公开仓库前运行 `npm run prepare-release -- https://github.com/OWNER/REPO`，自动写入一键部署按钮、部署助手地址与上游自动同步配置。
