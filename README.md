# NAI Queue

一人部署，成员按张轮流生图。管理员在网页分发一次性邀请链接，查看等待顺序和 V5 估算用量。拟绘及第三方客户端可以共用同一个队列。服务与管理页一起运行在 Cloudflare Workers，成员和用量保存在 Durable Objects 中。

<!-- deploy:start -->
**[首次部署指南](docs/Deploy.md)** · 本地源码包可直接双击打开 [部署助手](web/deploy.html)。有公开仓库地址时可从助手进入 Cloudflare，尚未发布的源码请使用命令行部署。
<!-- deploy:end -->

> 已经有车队？使用[更新与迁移指南](docs/Upgrade.md)更新原服务，保留域名、存储与成员记录。

## 先选择自己的角色

| 角色 | 从这里开始 |
| --- | --- |
| 管理员 | [首次部署](docs/Deploy.md) · [管理成员、查看队列和设置保护](docs/Admin.md) · [常见问题](docs/FAQ.md) |
| 成员 | [通过邀请加入](docs/Members.md) · 只需在已有客户端粘贴完整链接并填写昵称 |
| 开发者 | [HTTP 协议](docs/API.md) · [JavaScript SDK](docs/SDK.md) · [JavaScript 接入](examples/client.mjs) · [Python 查询](examples/status.py) |

## 部署后第一分钟

1. 打开服务首页，确认显示「邀请制已配置」。如显示旧版模式，请先配置独立密钥 `ADMIN_TOKEN`。无需在服务中填写 NAI Key。
2. 进入 `/admin`，使用管理员密钥登录。首次建议在「V5 用量设置」保存为「仅统计」。先给自己发一条链接，在正确的共用档案下加入，确认编号。
3. 给每人私发一条不同的邀请。换设备或换插件时，在原编号下补发链接。链接 24 小时有效，仅可兑换一次。

![管理控制台示例，使用虚构数据](docs/console.png)

## 协作范围

- 一个邀请制 Worker 对应一个车队，首次成功兑换绑定共用 Key 的哈希。客户端直接请求生图服务，队列仅协调许可和用量。
- 依赖客户端正确上报。未经过队列的直接请求无法归属到成员。V5 消耗和恢复均为估算，建议先观察再开启保护。
- 邀请制使用协议 3。未设置管理员密钥时为兼容模式，按 Key 哈希分组，支持协议 2 和 3，无法管理邀请。
- Cloudflare 轮询和存储可能产生费用。升级请保留原 Worker 名称、域名、QueueDO 绑定和迁移历史。

## 本地开发

使用 Node.js 24。独立安装和测试，无需拟绘、酒馆、Cloudflare 登录或真实 NAI 账号。

```sh
npm ci
npm run check
npx wrangler deploy --dry-run
```

测试包含超过 60 秒的本地续租、取消和重启验证。要体验管理网页，在本地创建 `.dev.vars`，为 ADMIN_TOKEN 填写独立的测试值，再运行 `npm run dev`。勿提交该文件。

## 发布者

首次发布前运行 `npm run prepare-release -- https://github.com/OWNER/REPO`，用自己的公开仓库地址替换示例。也支持 GitLab。命令会更新本地 README 的部署按钮并预填部署助手的仓库地址，不会推送、创建远程仓库或部署。核对差异后再发布。接入者不需要运行这个命令。

[版本记录](CHANGELOG.md)
