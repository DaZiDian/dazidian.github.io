# Vercel 部署说明（dz1d.vip）

站点已迁到 Vercel 全免费方案：静态前端 + Node Functions + Prisma Postgres。

- 生产域名：<https://dz1d.vip>
- 项目：`dazidians-projects/dazidian-github-io`
- 仓库：`DaZiDian/dazidian.github.io`，**生产分支 `vercel`**（本地 `master` 推送：`git push origin HEAD:vercel`）
- 构建：`pnpm run build:cloudflare`，输出 `apps/web/dist`
- 安装：`pnpm install --frozen-lockfile --allow-build=esbuild`

## 函数结构（Hobby 上限 12 个，当前 12 个）

Vercel 不会注册 `[...path]` 形式的 catch-all（根级或目录级都不行），所以全部改用「固定深度的动态文件名 + `vercel.json` 显式 rewrite」：

| 文件 | 处理路径 |
|---|---|
| `api/meta/[action].ts` | `/api/health`、`/api/config`、`/api/meta/oauth`、`/api/meta/seed` |
| `api/auth/register.ts` `login.ts` `me.ts` | 注册 / 登录 / 会话 |
| `api/auth/recovery.ts` | `?token=` 验证邮箱；`POST {action: forgot\|reset\|resend}` |
| `api/auth/2fa/[action].ts` | status / setup / enable / disable / verify |
| `api/auth/oauth/[provider]/start.ts` `callback.ts` | GitHub / Google / Microsoft |
| `api/site/[a].ts` + `[a]/[b].ts` + `[a]/[b]/[c].ts` + `[a]/[b]/[c]/[d].ts` | 留言、友链、点赞、歌单、音乐、收藏集、设置、统计（`segs[0] === "collections"` 时转给 `api/_lib/collections.ts`） |

`vercel.json` 里的 rewrite 顺序：先列 `/api/go/collections*` 与 `/api/collections*`（指向 `/api/site/collections…`），再 `/api/go/site/:path*` → `/api/site/:path*`，最后 `/api/go/:path*` → `/api/:path*`。

## 环境变量（Production）

| Key | 说明 |
|---|---|
| `DATABASE_URL` / `POSTGRES_URL` | Prisma Postgres，连接串带 `?options=-c%20search_path%3Dapp%2Cpublic` |
| `AUTH_SECRET` | JWT/HMAC 密钥（≥16 字符） |
| `AUTH_OWNER_EMAILS` / `AUTH_OWNER_NAME` | 站长账号（逗号分隔） |
| `SITE_*` | 站点名、短名、作者、邮箱、URL、ICP、标语、坐标、头像、版本 |
| `SOCIAL_*` | 社交链接 |
| `GITHUB_CLIENT_ID/SECRET` | GitHub OAuth App（回调 `https://dz1d.vip/api/auth/oauth/github/callback`） |
| `GOOGLE_CLIENT_ID/SECRET` | Google OAuth（回调 `https://dz1d.vip/api/auth/oauth/google/callback`） |
| `MICROSOFT_CLIENT_ID/SECRET/TENANT` | Entra 应用（回调 `https://dz1d.vip/api/auth/oauth/microsoft/callback`，`consumers` 租户） |
| `MAIL_FROM` | 发信地址 |
| `RESEND_API_KEY` | Resend 发信（未配置时邮件接口返回 `sent:false`，不报错） |
| `POW_DIFFICULTY` | 可选，留言/申请的工作量证明难度（默认 14） |

## 数据库

- schema `app`（16 表），由 `scripts/db-apply.mjs` 创建；本地 `data/*.json` 用 `scripts/migrate-to-pg.mjs` 迁移。
- 已迁移：2 用户、8 友链、5 歌、4 分类、23 照片、7 留言、5 点赞、1 歌单。
- 一次性补数据：`POST /api/meta/seed`（owner 身份），入参 `{messages,likes,friends,settings,playlists}`，`on conflict do nothing`，可重复调用。

## 验收脚本

```bash
curl -s https://dz1d.vip/api/health        # {"ok":true,...,"db":true}
curl -s https://dz1d.vip/api/meta/oauth    # {"github":true,"google":true,"microsoft":true,"qq":false}
curl -s -X POST https://dz1d.vip/api/go/site/pow   # 拿 challenge，用于匿名提交
```

匿名留言先返回 `428 pow_required`，前端 `pow.ts` 自动求解后重试。

## 仍需处理

1. **Resend**：注册 Resend、验证 `dz1d.vip` 域名，把 API Key 填到 Vercel 的 `RESEND_API_KEY`，否则注册验证/找回密码只会写日志不发信。
2. **Google / Microsoft 回调**：分别把 `https://dz1d.vip/api/auth/oauth/{google,microsoft}/callback` 加进各自控制台的 Authorized redirect URI（GitHub 已加好）。
3. **2FA**：Vercel 的 Redeploy 会要求 Authenticator 6 位验证码；若不便，直接 `git push` 触发部署即可绕过。
