# DaZiDian's Blog · v2.0.0

一个 Minecraft / 生存日志风格的个人站点模板：React + Vite 前端、Rust 内容 API、Go 认证与站点 API，默认用 JSON 文件存数据，可切换 PostgreSQL。包含完整账户体系（邮箱注册 + 2FA + GitHub / Microsoft / Google 登录）、博客与日志、作品集、摄影收藏集、留言板、友链申请与认领、音乐盒与播放列表、管理后台与用户中心。

> 这份 README 面向“拿到仓库后怎么跑起来、怎么改成自己的站”。工程实现细节（转换管线、视觉回归、迁移记录）在 [README.dev.md](./README.dev.md)。

![首页](docs/v2-home-full.png)

---

## 目录

- [特性](#特性)
- [技术栈](#技术栈)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [环境变量](#环境变量)
- [改造成自己的站](#改造成自己的站)
- [数据与存储](#数据与存储)
- [第三方登录](#第三方登录)
- [构建与部署](#构建与部署)
- [管理后台与用户中心](#管理后台与用户中心)
- [音乐盒](#音乐盒)
- [可选：ZiDianDolbyLab](#可选zidiandolbylab)
- [安全清单](#安全清单)
- [常见问题](#常见问题)

---

## 特性

| 模块 | 说明 |
| --- | --- |
| 页面 | 主页 / 日志 / 博客 / 作品 / 收藏集 / 留言 / 友链 / 商铺 / 关于，九宫格顶栏 + 可收纳侧栏 |
| 阅读 | Markdown 渲染、代码高亮（行号 + 关键字/字符串/注释/数字着色）、阅读进度、标签与搜索 |
| 收藏集 | 分类管理、照片 EXIF 展示（相机/光圈/快门/ISO/焦距/拍摄时间/省市，**不落经纬度**）、红心收藏 |
| 留言板 | 匿名或登录留言、Markdown、1024 字上限、验证码、审核流、站内「我的留言」 |
| 友链 | 申请（自动 UA / IP 属地）、审核、通过后公开展示、邮箱认领后可自行维护 |
| 账户 | 邮箱注册 + 验证邮件、登录、找回密码、PBKDF2 哈希、JWT、TOTP 两步验证 + 恢复码、OAuth 登录与绑定规则 |
| 音乐盒 | 真实 `<audio>` 播放、LRC / 增强 LRC 滚动歌词、桌面歌词浮层、音量持久化、个人歌单、后台曲库管理 |
| 后台 | 统计、发布节奏、留言/友链审核、文章编辑、收藏集与曲库管理、用户与邮件通道、站点设置 |
| 主题 | 苔绿 / 红石 / 紫水晶三套配色 × 昼夜，米纸底墨绿字，全站 Minecraft AE 像素字体 |

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | React 19 + Vite 8 + TypeScript，路由为 hash 模式（`#/home`），静态构建 |
| 内容 API | Rust + Axum（`services/api-rust`，默认 `:8787`） |
| 站点 API | Go 标准库 `net/http`（`services/api-go`，默认 `:8788`）：认证、2FA、留言、友链、音乐、收藏集、后台 |
| 数据 | 默认 JSON 文件（`data/`），可切 PostgreSQL（`infra/postgres`） |
| 部署 | Cloudflare Pages 静态托管 + 反代 API，或任意静态托管 + 自建 API |

---

## 目录结构

```
.
├─ apps/web/                 # React + Vite 前端
│  ├─ src/mock/              # 站点标记、行为、数据与站点配置
│  ├─ public/                # 静态资源、admin.html / dashboard.html、隐私政策与条款
│  └─ dist/                  # 构建产物（生成）
├─ services/
│  ├─ api-go/                # Go API（auth / site / music / collections / mail / oauth / 2fa）
│  └─ api-rust/              # Rust 内容 API（posts / friends / content）
├─ data/                     # JSON 数据（内容、用户、留言、音乐、收藏集…）
├─ infra/
│  ├─ postgres/              # 建表 SQL 与种子数据
│  └─ cloudflare/            # wrangler 与部署说明
├─ scripts/                  # 启动、构建、导入、校验脚本
├─ docs/                     # 截图与设计稿
├─ .env.example              # 配置模板（复制为 services/api-go/.env.local）
└─ README.md
```

---

## 快速开始

### 1. 依赖

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | ≥ 20 | 前端与脚本 |
| pnpm | ≥ 9 | 包管理 |
| Go | ≥ 1.22 | 站点 API |
| Rust | stable | 内容 API（可选，不跑可只用 Go） |
| ffmpeg | 任意较新版本 | 导入音乐 / 照片处理（可选） |
| Python | ≥ 3.10 | 导入脚本（可选） |

### 2. 配置

```bash
cp .env.example services/api-go/.env.local
```

至少填写：

```ini
AUTH_SECRET=<openssl rand -hex 32>     # JWT 签名密钥
AUTH_OWNER_EMAILS=you@example.com      # 站长账号，逗号分隔
AUTH_OWNER_PASSWORD=<至少 8 位>        # 首次启动会自动创建站长
SITE_NAME=你的站点名
SITE_AUTHOR=你的名字
SITE_URL=https://your.domain
SITE_EMAIL=you@example.com
```

不填邮件 / OAuth 也能跑，只是注册验证邮件、第三方登录不可用。

### 3. 安装与启动

```bash
pnpm install

# 一键启动：Go API(8788) + Rust API(8787) + 前端(5175)
pnpm dev:all
```

打开 <http://localhost:5175>。

也可以分开启动：

```bash
pnpm dev            # 仅前端
pnpm api:go         # 仅 Go API
pnpm api:rust       # 仅 Rust API
```

`dev:all` 会读取 `services/api-go/.env.local`，自动探测端口占用（被占用时复用现有进程），Ctrl+C 结束整棵进程树。

### PoW 验证（反刷屏）

公开写接口（留言、友链申请）带工作量证明，防止脚本刷屏，访客无感：

1. 前端 `POST /api/go/site/pow` 取 `{challenge, difficulty, expires_at, sig}`，`sig` 是服务端用 `AUTH_SECRET` 签的 HMAC，无法伪造难度
2. 客户端枚举 `nonce`，直到 `sha256(challenge + ":" + nonce)` 的前 `difficulty` 位为 0（默认 14 位，浏览器约 300 毫秒）
3. 提交时把证明放进 `pow` 字段；服务端校验签名、有效期（10 分钟）、难度、是否重复使用，任一不过返回 `428 pow_required` / `429 pow_replayed`
4. 难度会随同一 IP 一小时内成功次数自动上调（每次 +1，最多 +6）；已登录用户与站长不受影响
5. 可调：`POW_DIFFICULTY`（默认 `14`，范围 8–28）

前端 `apps/web/src/mock/pow.ts` 负责求解；`site.ts` 的写入函数遇到 428/429 会自动求解并重试一次。
### 友链健康监测

后端每 5 分钟对全部已通过友链做一次 HTTP 探测（跟随最多 3 次跳转，超时 6 秒），记录状态码与往返延迟：

- `GET /api/go/site/friends/health` 返回 `{items:[{url,status,latency_ms,ok,error,checked_at}], checked_at, interval_seconds}`
- 4xx / 5xx / 超时 / TLS 失败都算不可达；前端在友链卡片右下角显示 Minecraft 风格的信号条与延迟（<300ms 绿、<1200ms 黄、其余红），不可达显示红色圆点与状态码
- 状态变化（含首次发现不可达）会给 `SITE_EMAIL` 发一封提醒邮件，恢复时再发一封；同一地址 6 小时内不重复告警，时间戳存 `data/friend_alerts.json`
- 可调参数：`FRIENDS_HEALTH_INTERVAL`（默认 `5m`）、`FRIENDS_HEALTH_TIMEOUT`（默认 `6s`）、`FRIENDS_ALERT=0` 关闭邮件
- 站长可用 `POST /api/go/site/friends/health` 立即触发一轮检测
### 4. 常用脚本

| 命令 | 作用 |
| --- | --- |
| `pnpm check` | TypeScript + `cargo check` + `go vet` |
| `pnpm build:cloudflare` | 构建 `apps/web/dist`、生成 sitemap/feed、校验产物 |
| `pnpm smoke` | 构建产物与本地 API 的端到端冒烟（22 项） |
| `python scripts/import-music.py <目录>` | 导入 mp3/flac/mp4 + lrc + 封面到音乐盒 |
| `python scripts/import-photos.mjs <目录>` | 导入收藏集照片（读 EXIF，只落省市） |

---

## 环境变量

全部配置集中在 `.env.example`，按用途分组：

| 分组 | 变量 | 说明 |
| --- | --- | --- |
| 品牌 | `SITE_NAME` `SITE_SHORT_NAME` `SITE_AUTHOR` `SITE_AUTHOR_ROLE` `SITE_EMAIL` `SITE_URL` `SITE_ICP` `SITE_TAGLINE` `SITE_LOCATION` `SITE_COORDS` `SITE_AVATAR` `SITE_VERSION` | 前台展示、邮件标题、2FA 发行方都会用到 |
| 社交 | `SOCIAL_GITHUB` `SOCIAL_BILIBILI` `SOCIAL_QQ` `SOCIAL_STEAM` `SOCIAL_TELEGRAM` `SOCIAL_YOUTUBE` `SOCIAL_TWITCH` `SOCIAL_X` `SOCIAL_DISCORD` | 社交图标链接 |
| 认证 | `AUTH_SECRET` `AUTH_OWNER_EMAILS` `AUTH_OWNER_PASSWORD` `AUTH_OWNER_NAME` | 密钥与站长账号，**敏感** |
| 存储 | `DATABASE_URL` `CONTENT_PATH` `USERS_PATH` `COLLECTIONS_PATH` `SITE_PATH` | 留空 `DATABASE_URL` 用 JSON 文件 |
| 地址 | `FRONTEND_URL` `OAUTH_PUBLIC_BASE` `APP_API_BASE` | OAuth 回跳与邮件链接 |
| 邮件 | `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` `SMTP_FROM` `SMTP_NAME` | QQ 邮箱用授权码而非登录密码 |
| OAuth | `GITHUB_CLIENT_ID/SECRET` `MICROSOFT_CLIENT_ID/SECRET/TENANT` `GOOGLE_CLIENT_ID/SECRET` | 不填则该登录按钮置灰 |

> `.env.local` 已在 `.gitignore` 中，切勿提交；打包/发给别人前务必删除。

---

## 改造成自己的站

这份仓库是一个**模板**：个人品牌写在 `.env`，页面结构、组件与样式不需要改。

1. **改品牌**：编辑 `.env.local` 里的 `SITE_*` 与 `SOCIAL_*`，重启 API。前端启动时读取 `GET /api/go/site/config`，把页面里的示例字符串（站点名、作者名、邮箱、ICP、坐标、诗句、社交链接、头像）整体替换成你的值。
2. **改静态文案**：`apps/web/src/mock/Markup.tsx` 是页面骨架；首页自我介绍、作品卡片等直接改这里。文章与日志正文在 `data/posts.json` / `data/content.json`。
3. **换图片**：`apps/web/public/assets/`（头像 `avatar.jpg`、背景 `dzid-front.png`、收藏集照片、音乐封面等）。
4. **换收录内容**：`data/collections.json`（收藏集）、`data/music.json`（曲库）、`data/friends.json`（友链）。
5. **改静态兜底页**：`apps/web/index.html` 里 `#root` 内的 `.seo-fallback` 是给爬虫看的纯 HTML 首页，记得同步成你的站名与说明（Google OAuth 审核会看它）。
6. **改邮件模板**：`services/api-go/verify.go` / `mail.go`，标题与落款已改为读取 `SITE_*`，样式可自行调整。
7. **清空示例数据**：模板打包时 `data/users.json`、`data/messages.json`、`data/likes.json`、`data/playlists.json`、`data/friend_apps.json` 已被重置为空；首次启动会按 `AUTH_OWNER_*` 自动创建站长。

---

## 数据与存储

默认全部存 JSON（`data/`），无需数据库：

| 文件 | 内容 |
| --- | --- |
| `content.json` / `posts.json` | 文章、日志（Rust API 读取） |
| `users.json` | 账户（PBKDF2 哈希、验证状态、2FA、OAuth 绑定） |
| `messages.json` | 留言（含审核状态、UA、IP 属地） |
| `friends.json` | 友链与认领状态 |
| `friend_apps.json` | 友链申请 |
| `collections.json` | 收藏集分类与照片（EXIF 只存省市，不含经纬度） |
| `music.json` | 曲库（含 LRC 歌词） |
| `playlists.json` | 用户歌单 |
| `likes.json` | 照片 / 文章点赞 |
| `settings.json` | 站点设置（不存在时用 `.env` 默认值） |

写入全部走「临时文件 + 重命名」并加互斥锁，进程崩溃不会写坏文件。备份直接复制 `data/` 即可。

要切 PostgreSQL：在 `infra/postgres` 执行 `schema.sql` 与种子，设置 `DATABASE_URL=postgres://...` 后重启 Go API，会自动建缺失列并迁移用户。

---

## 第三方登录

回调地址统一为：

```
{OAUTH_PUBLIC_BASE}/api/go/auth/oauth/{github|microsoft|google}/callback
```

本地 `OAUTH_PUBLIC_BASE=http://localhost:8788`，线上改成 `https://api.你的域名`。

| 平台 | 控制台 | 注意事项 |
| --- | --- | --- |
| GitHub | Settings → Developer settings → OAuth Apps | 回调逐字符一致；本地与线上各登记一条 |
| Microsoft | Entra 管理中心 → 应用注册 | 重定向 URI 只接受 `https` 或 `http://localhost`，本地必须用 `localhost` 打开站点 |
| Google | Google Cloud → OAuth 客户端（Web） | 需配置「已获授权的 JavaScript 来源」与「重定向 URI」；应用发布状态为「测试」时只有测试用户能登录 |

绑定规则：同一邮箱可绑多个平台；同一第三方身份不能绑到第二个邮箱；同一邮箱不能绑两个同平台身份。

---

## 构建与部署

```bash
pnpm build:cloudflare
```

产物在 `apps/web/dist/`：`index.html`、`404.html`、`_headers`、`_redirects`、静态文章、`sitemap.xml`、`robots.txt`、`feed.xml`。

- **Cloudflare Pages / Vercel**：根目录设为 `apps/web`，构建命令 `pnpm build`，输出 `dist`；API 挂在子域（如 `api.example.com`）或路径反代到 `:8788`。
- 前端与 API 跨域时，配置反向代理让 `/api/*` 指向 Go 服务（开发环境 Vite 已内置代理）。
- `_redirects` 不含 SPA fallback：九宫格是 hash 路由，直接访问 `/#/blog` 不需要服务器改写。
- 上线前把 `FRONTEND_URL`、`OAUTH_PUBLIC_BASE`、`SITE_URL` 改成真实域名，否则邮件链接与 OAuth 回跳会错误。

---

## 管理后台与用户中心

| 地址 | 说明 |
| --- | --- |
| `/admin.html` | 站长后台：总览、留言/友链审核、文章编辑、收藏集、音乐盒、用户、邮件通道、站点设置 |
| `/dashboard.html` | 用户中心：我的留言、我的申请、我点赞的、安全（2FA / 密码 / 换绑邮箱）、设置 |

两个页面共用 `v2_auth`（localStorage）；后台非站长打开只显示登录引导。

---

## 音乐盒

- 曲库在 `data/music.json`，字段：`title/artist/album/src/cover/lyrics/duration/order`。
- 歌词支持标准 LRC `[mm:ss.xx]`、无冒号老格式 `[mmss.xx]`、增强 LRC `<mm:ss.xx>字级`。
- 播放器：音量持久化、循环、进度跳转、歌词居中滚动与点击跳转、桌面歌词浮层（可拖动，状态存 `localStorage`）、个人歌单。
- 导入脚本：

```bash
python scripts/import-music.py "D:\Music\我的歌单"
```

脚本会转 320k MP3（响度归一）、裁封面、配对 LRC、写时长；详情见脚本头部注释。

---

## 可选：ZiDianDolbyLab

`E:\ZiDianBlog\ZiDianDolbyLab` 是一个独立的转换服务（不在本仓库内）：把 SDR 视频转 HDR10、立体声上混 5.1.4，带 WebUI 并通过本站账号 SSO。网页播放器只播立体声，5.1.4 文件作为下载产物单独存放。

---

## 安全清单

- [ ] `AUTH_SECRET` 使用 32 字节以上随机值，轮换后所有会话失效
- [ ] `AUTH_OWNER_PASSWORD` 不是默认值；开启 2FA 并保存恢复码
- [ ] `.env.local` 未提交、未打进压缩包
- [ ] 数据库/JSON 定期备份；`data/users.json` 含哈希，按敏感数据处理
- [ ] 生产环境用 HTTPS；`FRONTEND_URL` / `OAUTH_PUBLIC_BASE` / `SITE_URL` 均为 https
- [ ] OAuth secret 与 SMTP 授权码在截图/聊天中出现过就重新生成
- [ ] 反向代理后确认 `X-Forwarded-For` 透传，否则留言的 IP 属地会记录成代理地址

---

## 常见问题

**页面白屏 / 只看到静态说明？** 打开控制台看报错；若 `#root` 为空且无脚本错误，多半是 Vite 端口冲突或缓存，执行 `pnpm dev` 前清除 `apps/web/node_modules/.vite`。

**登录提示邮箱未验证？** 邮件未配置时不会发信，可在后台「用户」面板点「重发验证」，或直接在数据库把 `email_verified` 置真。

**OAuth 报 `state_missing`？** 站点与 API 的主机名不一致（`127.0.0.1` 与 `localhost` 的 cookie 不共享），统一用 `localhost` 访问。

**改了品牌但页面没变？** 品牌由 API 的 `/api/go/site/config` 提供，改完 `.env.local` 需要重启 Go API。

---

## 许可与致谢

- 字体：Minecraft AE（随项目附带）
- 样式与页面原型源自作者早期的纯 HTML 版本 `mockups/v2`
- 第三方登录遵循各平台开发者条款；站点内容（文章、照片、音乐）版权归原作者所有，模板打包时请自行替换或删除

---

**文档索引**：[README.dev.md](./README.dev.md) — 工程实现、转换管线、历史决策与已知取舍。





### 数据库初始化（Prisma Postgres）

Vercel 版使用独立 schema `app`，避免与库中已有的 `public` 表冲突（例如 Prisma 自带的 `blog_posts`/`messages`）。

```bash
export DATABASE_URL="postgres://USER:PASS@db.prisma.io:5432/postgres?sslmode=require"
node scripts/db-apply.mjs        # 建 schema app 与 16 张表
node scripts/migrate-to-pg.mjs   # 把 data/*.json 迁进 Postgres
```

API 连接池已固定 `search_path=app,public`（见 `api/_lib/db.ts`），无需在连接串里额外加参数。

旧库里的 `public` 表若确认无用，可在 Prisma 控制台手工删除。
## 部署到 Vercel（纯云端，零服务器）

前端是静态导出，后端改成 `api/` 下的 Serverless Functions + Neon Postgres，邮件走 Resend，文件走 Cloudflare R2，定时任务走 GitHub Actions。

### 项目设置

| 项 | 值 |
|---|---|
| Root Directory | `v2.0.0` |
| Framework Preset | Other |
| Build Command | `pnpm run build:cloudflare` |
| Output Directory | `apps/web/dist` |
| Install Command | `pnpm install --frozen-lockfile` |
| Functions | 仓库根目录 `api/`（自动识别） |

`vercel.json` 里已配置 `/api/go/:path*` → `/api/:path*` 的重写，前端不用改任何请求路径。

### 必填环境变量

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | Postgres 连接串（带 `?sslmode=require`），推荐 Prisma Postgres |
| `AUTH_SECRET` | 32 位以上随机串，签 JWT 与 PoW |
| `SITE_URL` | `https://dz1d.vip`（OAuth 回调与邮件链接基于它） |
| `RESEND_API_KEY` / `MAIL_FROM` | 邮件通道 |
| `AUTH_OWNER_EMAILS` / `AUTH_OWNER_PASSWORD` / `AUTH_OWNER_NAME` | 站长账号种子 |
| `GITHUB_*` / `MICROSOFT_*` / `GOOGLE_*` | 三家 OAuth |
| `R2_*` | 对象存储（收藏集/音乐，P2 用） |

### 初始化数据库

```bash
psql "$DATABASE_URL" -f db/schema.sql
```

### OAuth 回调地址（换成 Vercel 域名后要同步改）

```
https://dz1d.vip/api/auth/oauth/github/callback
https://dz1d.vip/api/auth/oauth/microsoft/callback
https://dz1d.vip/api/auth/oauth/google/callback
```

### 已实现接口（P1）

`GET /api/health`、`GET /api/config`、`POST /api/pow`、
`POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`、`GET /api/auth/verify`、
`POST /api/auth/2fa/{setup,enable,disable,verify}`、`GET /api/auth/2fa/status`、
`GET /api/auth/oauth/{provider}/start|callback`（github / microsoft / google）。

其余业务接口（留言、友链、点赞、歌单、收藏集、设置、上传）在 P2/P3 继续补齐；在补齐前，Vercel 版只支持登录/注册/2FA。

