# 部署第一个车队

一位管理员部署一次，所有成员接入同一个服务。网页、排队 API、成员记录和用量账本随 Worker 一起提供。一个邀请制实例对应一个车队和一个共用 NAI 档案。已有实例请先看[升级指南](Upgrade.md)。

## 先准备好

- 能使用 Workers 和 Durable Objects 的 Cloudflare 账号。使用快速部署按钮还需要 GitHub 或 GitLab 账号，以及创建代码仓库的权限。
- 在密码管理器里生成一串独立随机字符作为 `ADMIN_TOKEN`，建议 32 位以上，至少 24 位。保存在管理员自己的密码库里。不要使用 NAI Key、Cloudflare 令牌、常用密码或仓库示例值。
- 首次创建前核对账号与项目名。默认名称为 `nai-queue`，若已有同名服务请先确认用途，避免覆盖其他车队。

## 方式一 · 在浏览器中部署

下载源码后，双击打开 [部署助手](../web/deploy.html)，可离线生成管理员密钥。若发布者已经预填仓库地址，直接进入 Cloudflare 即可。密钥不会随跳转提交，请自行保存在密码管理器里。

![首次部署助手](setup.png)

适用于发布者已提供 **Deploy to Cloudflare** 按钮的公开仓库。若手上是本地源码包，使用下方命令行方式。

1. 从项目首页点击 **Deploy to Cloudflare**。核对来源仓库，选择自己的 Cloudflare 账号。
2. 按页面提示连接 GitHub 或 GitLab，确认新仓库归属和 Worker 名称。Cloudflare 会在你的 Git 账号下创建项目副本并配置构建。
3. 在密钥配置中填写 `ADMIN_TOKEN`，使用第一步准备的独立密钥。保留项目自带的 `QUEUE` 绑定与 SQLite 迁移。无需填写任何成员资料或 NAI Key。
4. 确认部署并等待构建完成。在 Workers 控制台选择这个 Worker，打开生产地址。若没有生产网址，先在域名与路由设置中启用自己的 `workers.dev` 地址。
5. 若向导没有显示密钥输入框，先到该 Worker 的 **Settings → Variables and Secrets**，新增类型为 **Secret** 的 `ADMIN_TOKEN` 并部署更改。然后按下面的步骤验收。

> 缺少密钥时，兼容模式可能允许旧客户端按 Key 哈希直接排队。确认邀请制已启用后再分发地址。不要将真实密钥写入 Git、构建日志或普通变量示例文件。

## 方式二 · 从独立源码部署

建议使用 Node.js 24 和 npm。在包含 `wrangler.toml` 的项目根目录打开终端。

```sh
npm ci
npx wrangler login
npx wrangler whoami
npm run deploy
npx wrangler secret put ADMIN_TOKEN
```

登录后先检查目标账号再执行部署。最后一条命令会交互式读取密钥，请在提示出现后粘贴。不要把值拼到命令行中。首次部署到设置好密钥之间不要分发地址。若使用新名称，请在首次部署前确认 `wrangler.toml` 中的 `name` 与目标一致，后续维护同一实例时保留该名称。

## 用两台设备验收

![部署后的服务首页](home.png)

1. 打开服务首页，再打开同一地址的 `/health`，检查状态、协议和模式。这个响应只能说明服务配置状态，仍需实际验证存储和排队。
2. 进入 `/admin`，用独立管理员密钥登录。先切到「仅统计」，为自己生成第一条链接，在客户端选对共用 NAI 档案并加入。**首次成功加入会绑定共用 Key 的哈希。**
3. 查看自己的成员编号。刷新控制台后这条记录仍应存在。再为第二位成员生成不同的链接，私下发送。具体操作见[管理员指南](Admin.md)和[成员指南](Members.md)。
4. 用两个客户端验证排队。若要测试实际生图，先确认愿意承担 NAI 消耗。两人各提交多张，观察同一时刻只有一位获得授权。确认 V5 估算与实际余量变化接近后再考虑开启保护。

浏览器直连无需安装酒馆后端。使用拟绘后台生图的成员还需要其酒馆管理员[配置排队来源](Members.md)。

## 费用与官方说明

排队轮询、续租、存储和构建都可能消耗 Cloudflare 额度。部署前请核对账号套餐和用量，尤其是长期运行的多人车队。

- [快速部署按钮和自动配置](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
- [Worker 密钥管理](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Durable Objects 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/)
