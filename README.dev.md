# DaZiDian's Blog v2 — 开发说明

站点在 `mockups/v2` 原型的基础上按 **1:1** 方式搬到 React + Vite，后端保留 Rust 内容 API 与 Go 认证 API，
用户系统只留接缝（明天接真实服务）。

## 这套代码为什么长这样

原型 `mockups/v2/index.html` 是手写静态 HTML + `styles.css` + `app.js`：页面结构、文案、像素级排版都在 HTML 里，
`app.js` 只负责路由、主题、语言、播放器、弹窗、启动动画和转场。为了做到「原模原样」，前端不再手写 JSX，而是：

```
mockups/v2/index.html ──scripts/html-to-jsx.mjs──▶ apps/web/src/mock/Markup.tsx
mockups/v2/styles.css ───────────────────────────▶ apps/web/src/mock/mock.css
mockups/v2/app.js     ──scripts/wrap-behaviors.mjs─▶ apps/web/src/mock/behaviors.ts
mockups/v2/data/content.js ─────────────────────▶ apps/web/src/mock/data.ts
```

React 只做一件事：`<MockMarkup />` 渲染一次整页标记，`useEffect` 里调用 `startMock()` 把原型的行为层接管过去。
因此 **改页面 = 改 mock，然后重跑脚本**，不要再直接编辑 `Markup.tsx`（文件头有 AUTO-GENERATED 标记）。

重新生成：

```powershell
node scripts/html-to-jsx.mjs E:\ZiDianBlog\mockups\v2\index.html apps\web\src\mock\Markup.tsx MockMarkup
node scripts/wrap-behaviors.mjs
```

`html-to-jsx.mjs` 处理了：`class→className`、`for→htmlFor`、SVG 连字符属性 camelCase、`style="--h:40%"`
→ `style={{"--h":"40%"}}`、HTML 实体解码（`&amp;` 等）、文本节点转成 `{"…"}` 以保留空白、void 标签自闭合。
React 专属的媒体属性也在映射表里：`autoplay→autoPlay`、`playsinline→playsInline`（漏掉 `autoplay` 会让传送门视频停在 poster 上，表现为"入站动画不会动"）。

## 目录

```
apps/web
  index.html                 入口（title / description / 字体 preload / RSS 发现）
  public/                    原样静态资源
    admin.html dashboard.html 管理后台 / 用户中心（原型里的 console 页面，纯视觉）
    console.css console.js    两个 console 页面共用的样式与脚本
    assets/                   mockups/v2/assets + mockups/assets 的全量素材（图标、GIF、portal.mp4、字体、友链图）
  src
    App.tsx                  最小外壳：渲染 Markup + startMock()
    main.tsx                 挂载（刻意没有 StrictMode：行为层直接操作 DOM，二次挂载会绑到旧节点）
    mock/
      Markup.tsx             自动生成，勿手改（登录/注册、日志容器、收藏集挂载点是手工补丁，见文件内注释）
      mock.css               mockups/v2/styles.css 原样 + 文章阅读器 / 收藏集样式追加段
      behaviors.ts           mockups/v2/app.js 移植 + 路由、文章详情、认证、收藏集挂载
      data.ts                sync-content.mjs 生成（文章列表；留言 / 友链暂为原型数据）
      articles.ts            sync-content.mjs 生成（slug → Markdown 正文，懒加载）
      gallery.ts             收藏集：分类切换、图集、查看器、站长管理
      authClient.ts          认证客户端（api 默认 / demo 演示）
services
  api-rust                  内容 API（Axum，:8787）
  api-go                    认证 / 收藏集 / 管理 API（Go，:8788；auth.go、collections.go）
infra/postgres              schema.sql、seed.sql、seed.py
infra/cloudflare            wrangler.toml
data                        blog-api.json（线上文章缓存）、posts.json（含正文）
scripts                     html-to-jsx / wrap-behaviors / sync-content / prerender / smoke / verify-dist / visual-diff / port-console
```

## 本机运行

### 一键启动（推荐）

首次运行先把环境变量准备好（模板覆盖 SMTP、OAuth、数据路径等全部键，且不含真实密钥）：

```powershell
Copy-Item .env.example services/api-go/.env.local   # 然后按需填 SMTP_PASS / GITHUB_CLIENT_SECRET 等
```

之后：

```powershell
pnpm install
pnpm dev:all                 # 前端 + Rust + Go，Ctrl+C 一起停
```

等价的原生入口（不依赖 pnpm 安装根依赖）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/dev.ps1     # Windows
bash scripts/dev.sh                                          # Linux / macOS
```

`scripts/dev.mjs` 会读取 `services/api-go/.env.local`（没有就用默认值），依次拉起：

| 服务 | 端口 | 说明 |
| --- | --- | --- |
| web | 5175 | `pnpm --dir apps/web dev`，固定 `127.0.0.1:5175` |
| rust | 8787 | `cargo run --manifest-path services/api-rust/Cargo.toml` |
| go | 8788 | 优先跑现成 exe；没有或加 `--build` 时先 `go build` |

参数：`--no-api` 只起前端、`--no-web` 只起两个 API、`--build` 强制重编 Go。日志按 `[go]/[rust]/[web]` 前缀输出，
启动完成后打印健康检查结果，关闭窗口或 Ctrl+C 会回收整棵进程树（Windows 用 `taskkill /T`）。

### 分开启动

```powershell
pnpm dev                     # http://127.0.0.1:5175
pnpm api:rust                # http://127.0.0.1:8787
pnpm api:go                  # http://127.0.0.1:8788（go -C services/api-go run .）
```

Vite 代理：`/api/go → 8788`、`/api → 8787`。

Go 服务（认证 / 收藏集）第一次运行会自己播种站长账号，建议显式给出路径与口令：

```powershell
$env:USERS_PATH="E:\ZiDianBlog\v2.0.0\data\users.json"
$env:COLLECTIONS_PATH="E:\ZiDianBlog\v2.0.0\data\collections.json"
$env:CONTENT_PATH="E:\ZiDianBlog\v2.0.0\data\content.json"
$env:AUTH_OWNER_PASSWORD="换成你自己的口令"
$env:AUTH_SECRET="随机长字符串"
pnpm api:go
```

原型调试参数全部保留：`?noboot=1`、`?bootfreeze=1`、`?side=1`、`?collapsed=1`、`?entry=1`、`?exit=1`、`?gif=1`、`?arrive=1`、
`?portal=1`、`?theme=light`、`?account=1`，以及 `?modal=account|guestbook|friend`、
`?login=1`、`?denied=admin`。`?collapsed=1` 用于直接预览「侧栏完全收起 + 箱子按钮」的状态。

## 数据来源

前端文章数据不再来自原型快照，而是从线上站点同步：

```powershell
node scripts/sync-content.mjs            # 用 data/blog-api.json 的缓存重新生成
node scripts/sync-content.mjs --refetch  # 重新请求 https://dz1d.vip/api/blog
```

脚本产出三份文件：

| 文件 | 用途 |
| --- | --- |
| `apps/web/src/mock/data.ts` | 列表与首页用（`id/slug/title/date/kind/tags/excerpt/read`） |
| `apps/web/src/mock/articles.ts` | `slug → Markdown` 正文，详情页懒加载后交给 `marked` 渲染 |
| `data/posts.json` | 带 `content` 的完整数据，供 Rust API / Postgres 播种 |

分类与描述写在脚本的 `META` 表里（人工补的摘要、标签、`kind: diary | blog`），
`read` 按 `Math.max(1, Math.ceil(content.length / 380))` 估算。
当前 17 篇：**日志 7 / 博客 10**。留言（7）和友链（8）仍是原型数据，等后台编辑接上后替换。
技术栈、作品、收藏集分类页脚等区块依旧来自 mock 的静态标记。

## 用户系统

登录已经是真实后端（默认 `api` 模式），不再是原型里的“输入邮箱即登录”：

- 账号存储：设置了 `DATABASE_URL` 走 Postgres `users` 表，否则读写 `data/users.json`
  （`USERS_PATH` 可覆盖，写入用临时文件 + rename）。
- 口令哈希：Go 1.27 标准库 `crypto/pbkdf2`（PBKDF2-HMAC-SHA256，210000 轮），
  存储格式 `pbkdf2$sha256$<iter>$<salt>$<key>`，比较用 `subtle.ConstantTimeCompare`。
  没有引入 `golang.org/x/crypto`（本机访问 proxy.golang.org 超时）。
- 会话：HMAC-SHA256 签名的 JWT，7 天过期，`AUTH_SECRET` 为签名密钥（缺省 `dev-only-change-me`）。
- 站长种子账号：`dazidian@vip.qq.com`、`dz1d07@outlook.com`，初始口令由
  `AUTH_OWNER_PASSWORD` 决定（**没有默认值**，未设置时启动会跳过站长创建并打印提示）。

```
POST /api/go/auth/register   {email,name,password} → 201 {email,name,role,token}
POST /api/go/auth/login      {email,password}      → {email,name,role,token,verified}
GET  /api/go/auth/me         Authorization: Bearer <token>
POST /api/go/auth/forgot     {email}               → 恒 200（不泄露账号是否存在）
```

`demo` 模式仍保留（`localStorage.v2_auth_mode = "demo"` 或 `VITE_AUTH_MODE=demo`），
便于没有后端时演示。

### GitHub 登录（已打通）

`services/api-go/oauth.go` 实现了标准的授权码流程，登录弹窗里的 GitHub 按钮不再只是占位：

```
GET /api/go/auth/oauth/github/start     302 → github.com/login/oauth/authorize
GET /api/go/auth/oauth/github/callback  302 → <FRONTEND_URL>/?oauth=github&token=<jwt>
```- state 放在 HttpOnly cookie（`v2_oauth_state`，SameSite=Lax，600 秒），回调用
  `subtle.ConstantTimeCompare` 比对后立即清掉，防 CSRF。
- scope 只要 `read:user user:email`；先读 `/user`，邮箱为空时读 `/user/emails`，
  只信 primary 且 verified 的地址。GitHub 的 access token **不会**落库，会话用本站 JWT。
- 首次登录会按邮箱建本地账户（`Verified=true`，无密码哈希），站长邮箱仍然获得 owner 角色。
- 前端在 `behaviors.ts` 的 `consumeOAuthReturn()` 里消费 `?oauth=…&token=…`，
  写入 `v2_auth` 后把这两个参数从地址栏抹掉。

需要设置的变量：

| 变量 | 说明 |
|---|---|
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth App 的凭据 |
| `OAUTH_PUBLIC_BASE` | 外部可达的 API 源，如 `https://api.dz1d.vip`；不设则按请求 Host 推导 |
| `FRONTEND_URL` | 登录完成后跳回的前端地址，如 `https://dz1d.vip` 或 `http://127.0.0.1:5175` |

GitHub OAuth App 里要登记的 Callback URL（最多 10 条，可同时放本地与线上）：

```
https://api.dz1d.vip/api/go/auth/oauth/github/callback
http://127.0.0.1:8788/api/go/auth/oauth/github/callback
```

> 本地联调时 GitHub 会跳回 `127.0.0.1:8788`，因为 Vite 代理把 Host 改写成后端端口；
> 线上务必设置 `OAUTH_PUBLIC_BASE`，否则回调地址会跟着请求 Host 走。

### Microsoft 登录（已打通）

`oauth.go` 里的 Microsoft 分支复用同一套 state cookie 与本地账户逻辑：

```
GET /api/go/auth/oauth/microsoft/start     302 → login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize
GET /api/go/auth/oauth/microsoft/callback  302 → <FRONTEND_URL>/?oauth=microsoft&token=<jwt>
```

- 授权 scope 为 `openid profile email User.Read`，回调后用 Graph `/me` 取
  `mail`（为空时退回 `userPrincipalName`）与 `displayName`；租户由 `MICROSOFT_TENANT` 控制，默认 `common`，
  本地这套 App 是「个人 Microsoft 账户」所以设成了 `consumers`。
- Entra 应用「身份验证 → Web」里要登记：
  `https://api.dz1d.vip/api/go/auth/oauth/microsoft/callback` 与
  `http://localhost:8788/api/go/auth/oauth/microsoft/callback`。
- **本地必须用 `http://localhost:5175` 打开站点**：Entra 只接受 `https://` 或 `http://localhost`
  的 Web 重定向地址，`127.0.0.1` 会被拒绝；state cookie 也按主机名隔离，用 `127.0.0.1` 打开会丢 cookie。
- 本地 `.env.local` 里固定 `OAUTH_PUBLIC_BASE=http://localhost:8788`、
  `FRONTEND_URL=http://localhost:5175`；线上部署时删掉这两行或改成
  `https://api.dz1d.vip` / `https://dz1d.vip`。
- 实测链路：授权页 → 邮箱 → Authenticator 数字匹配 → 「接受」同意页 → 回调写入
  `data/users.json`（`last_login_at` 更新）→ 前端 toast「登录成功」、头像菜单显示 OWNER。

### Google 登录

`oauth.go` 里实现了 Google 分支（授权、token、userinfo 全走标准 OIDC，
要求 `email_verified=true`）。代码已就绪，**只差凭据**：

1. 在 <https://console.cloud.google.com/apis/credentials> 建一个「OAuth 客户端 ID → Web 应用」。
2. 已获授权的重定向 URI 填两条：
   - `http://localhost:8788/api/go/auth/oauth/google/callback`
   - `https://api.dz1d.vip/api/go/auth/oauth/google/callback`
3. 把 Client ID / Secret 写进 `services/api-go/.env.local` 的 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`，
   重启 API。
4. 登录弹窗里 Google 按钮目前是半透明禁用状态——它读 `/api/go/auth/oauth/providers`，
   三个平台哪个没配凭据就禁用哪个，鼠标悬停会提示缺哪个变量。填好后自动点亮。

QQ 登录**刻意不做**：QQ 互联需要备案主体与审核，本站目前不接；
登录弹窗里对应按钮已移除，`oauthSupported()` 只放行 github / microsoft / google。

### 三方账号绑定规则

`findOrCreateOAuthUser(email, name, provider, subject)`（`oauth.go`）按下面的规则处理：

- 同一个邮箱可以分别绑定 Microsoft / GitHub / Google 三家，登录后是**同一个本地账户**。
- 一个第三方身份（`provider + subject`）一旦绑定到某个邮箱，就不能再绑到第二个邮箱，
  否则返回 `errIdentityBound`，前端提示「这个第三方账号已经绑定到另一个邮箱」。
- 同一个邮箱在同一平台只能有一个身份，重复绑定返回 `errProviderBound`，
  提示「这个邮箱已经绑定了另一个同平台账号，请先解绑」。
- 绑定关系存 `user.OAuth[provider] = subject`；JSON 模式写在 `data/users.json`，
  Postgres 模式写在 `oauth_bindings` 列。

### 注册邮箱验证

`services/api-go/verify.go`。注册成功后立刻发验证邮件；`user.VerifyToken` 24 小时有效，验证后清空。

```
GET  /api/go/auth/email/verify?token=…  → 302 到 {FRONTEND_URL}/?verified=1（失败 verified=0/expired）
POST /api/go/auth/email/resend {email}  → 恒 200 {ok:true}，只对「存在且未验证」的邮箱发信
```

- 邮件由 `mail.go` 的 QQ SMTP 通道发出，主题「验证你的邮箱 · DAZIDIAN's Blog」。
- 链接域取 `APP_API_BASE`（推荐线上填 `https://api.dz1d.vip`），未配置时回退 `OAUTH_PUBLIC_BASE`，
  再回退请求 Host；本地默认就是 `http://localhost:8788`。
- 前端：注册成功 toast 提示查收；未验证账号登录时提示可用账户菜单的「验证邮箱」重发；
  `?verified=1` 会自动 toast 并清掉查询参数。
- 本地调试时明文 token 存在 `data/users.json` 的 `verify_token`，可以直接拼链接测（服务端日志也会打印）。

### 两步验证（2FA）

`services/api-go/twofa.go` 是纯标准库实现（没有 `pquerna/otp`，本机 `go get` 不可用）：

```
GET  /api/go/auth/2fa/status           → {enabled, recovery_left, issuer}
POST /api/go/auth/2fa/setup            → {secret, otpauth, issuer, account}（已开启则 409）
POST /api/go/auth/2fa/enable  {code}   → {recovery_codes:[…10 个…]}
POST /api/go/auth/2fa/disable {code}   → 关闭并清空密钥
POST /api/go/auth/2fa/verify  {ticket, code} → 会话（也接受恢复码）
```

- TOTP 按 RFC 6238：HMAC-SHA1、30 秒步长、6 位，校验允许前后各一个步长（时钟漂移）。
- 恢复码 10 个，每个 16 个字符、四位一组（`VCBU-3QR2-E4BR-6N6M`），
  只存 SHA-256，使用一次即删除；`status` 里的 `recovery_left` 会递减。
- 登录时若账号开了 2FA，`/login` 返回 `{mfa_required:true, ticket}`（ticket 5 分钟、
  `scope=mfa`，不能当会话 token 用）；`/2fa/verify` 换成正式 JWT。
- 第三方登录若账号开了 2FA，回调会变成 `?oauth=<provider>&mfa=<ticket>`，
  前端继续弹两步验证框，验证完再换正式会话。
- 二维码里的 issuer 是 `DAZIDIAN's Blog`，并带 `image=https://dz1d.vip/assets/avatar.jpg`，
  Authenticator 里会显示站点 LOGO；前端用 `qrcode` 包在浏览器里画二维码，不经过第三方服务。
- 关闭 2FA 需要输入当前动态码或任意恢复码；全部恢复码用完只能靠 Authenticator，
  所以「我已保存」按钮之外，界面会明确提示恢复码只显示这一次。

本机启动建议用 `scripts/run-api-go.ps1`：它从 `services/api-go/.env.local`
（已在 `.gitignore` 里）读取 `AUTH_SECRET`、`GITHUB_*`、`SMTP_*`、`*_PATH` 等变量后再拉起 exe。

已完成：邮箱验证发送/重发、换绑邮箱、修改密码、修改昵称、两步验证（TOTP + 恢复码）、友链认领。
仍未做：通行密钥（WebAuthn）、PoW 提交验证、站内信、头像与动态头像上传、
ZiDianDolbyLab 的视频/歌单导入、TME / 网易云 / B 站的真实点歌接口（当前音乐盒只放本地缓存的曲目）。

账户设置与友链认领接口：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/go/auth/password` | 修改密码（当前密码 + 新密码 ≥ 8 位） |
| PATCH | `/api/go/auth/profile` | 修改昵称（1–32 字） |
| POST | `/api/go/auth/email/change` | 申请换绑邮箱，向新邮箱发确认链接（24h） |
| GET | `/api/go/auth/email/change/verify?token=` | 确认换绑，成功回跳 `/?email_changed=1` |
| POST | `/api/go/site/friends/claim` | 用申请时的邮箱 + 站点 URL 发起认领，发确认信（24h） |
| GET | `/api/go/site/friends/claim/confirm?token=` | 确认认领，回跳 `/#/friends?claimed=1` |
| PATCH | `/api/go/site/friends/{id}` | 站长或认领邮箱本人可改 name/url/desc/logo |

公开的 `/api/go/site/friends` 只回 `{claimable, claimed, mine}`，不暴露申请邮箱与认领 token；
认领成功后用户中心会出现该友链，并可在「我的友链」里内联编辑。

需要的环境变量：`GITHUB_CLIENT_ID/SECRET`、`MICROSOFT_CLIENT_ID/SECRET`、`GOOGLE_CLIENT_ID/SECRET`、
`AUTH_SECRET`；2FA 不需要额外依赖。

## 通知邮件

通知邮箱是 `daz1d1an@qq.com`（QQ 邮箱，必须用 SMTP 授权码，不是登录密码）。
`services/api-go/mail.go` 只用标准库实现了隐式 TLS（465）与 STARTTLS（587）两条路径。

| 变量 | 说明 |
| --- | --- |
| `SMTP_HOST` | 默认 `smtp.qq.com` |
| `SMTP_PORT` | 默认 `465`（SSL）；`587` 走 STARTTLS |
| `SMTP_USER` | 登录账号，默认 `daz1d1an@qq.com` |
| `SMTP_PASS` | 授权码，**只放环境变量，不要提交** |
| `SMTP_FROM` | 发件地址，默认同 `SMTP_USER` |
| `SMTP_NAME` | 发件人显示名，默认 `DaZiDian's Blog` |

```
POST /api/go/notify/test   Authorization: Bearer <owner token>   {to?}
```

缺省发往 `dazidian@vip.qq.com`，成功返回 `{ok,from,to}`，失败返回 `{ok:false,error,detail}`。
注册验证、找回密码、留言提醒、友链审核等后续通知都从这条通道发出（目前只接了测试入口）。

## 收藏集

分类与照片存在 `data/collections.json`（`COLLECTIONS_PATH` 可覆盖），前端图集在
`src/mock/gallery.ts`：分类切换、瓦片布局、图片查看器（EXIF 面板）、站长管理弹窗。

照片条目字段：`id/src/pattern/label/title/date/category/note/meta`，其中
`meta` 包含 `camera/lens/aperture/shutter/iso/focal/takenAt/location`。
查看器只展示机型、镜头、光圈、快门、ISO、焦距、拍摄时间与**省市**，
刻意不提供经纬度字段——隐私要求（m01669）是硬约束。

接口（写操作需要站长 Bearer token）：

```
GET    /api/go/collections                       公开
POST   /api/go/collections/categories            {name,en}
PATCH  /api/go/collections/categories/{id}       {name,en}
DELETE /api/go/collections/categories/{id}
POST   /api/go/collections/photos                {src|pattern,category,title,date,note,meta}
PATCH  /api/go/collections/photos/{id}
DELETE /api/go/collections/photos/{id}
```

批量导入照片（读取 EXIF 的机型/光圈/快门/ISO/焦距/拍摄时间，并按 EXIF GPS 只反查省市级）由
`scripts/import-photos.mjs` 完成。

本仓库里的 27 张照片来自 `E:\ZiDianBlog\素材`（2025 年 7 月至 12 月，Xiaomi 12S Ultra 拍摄）。
这批原片的 EXIF **没有 GPS**，所以地点不是反查出来的，而是逐张看图后写成「山东 · 青岛」：

```
python scripts/exif-dump.py "E:\ZiDianBlog\素材" apps\web\public\assets\collections --max 2000 > exif-out.json
python scripts/build-collections.py      # 读 exif-out.json，写 data/collections.json
```

`build-collections.py` 里的 `META` 表维护每张照片的「分类 / 标题 / 一句话说明」，
分类目前是 城市 11、海岸 10、建筑 3、日常 3。改完标题或说明直接重跑即可。
`PATCH /api/go/collections/photos/{id}` 支持 `title/label/date/note/category/src/meta`；
带 `category` 时会把照片移动到新分类（目标不存在返回 400 `category_not_found`）。

站长在前端点开任意一张照片，查看器底部会出现「编辑」：可以改标题、标签、类别、
日期、说明，保存后立即 PATCH 并刷新图集——这就是后台直接编辑内容的入口，
不需要另外登录 admin.html。

## 侧栏收纳与箱子

侧栏有三态：`64px` 紧凑（默认）、`304px` 展开（`.side-toggle` / `side-open`）、完全收起
（`body.side-collapsed`）。完全收起时 `#app` 让出右边距，侧栏与播放器整体 `translateX(112%)`
淡出并加 `inert` / `aria-hidden`，页面上只留右下角的 MC 箱子按钮（`#chestToggle`）。

箱子是手写的 16×16 像素 SVG，箱盖 `.chest-lid` 绕后沿 `rotateX(-104deg)`（`perspective:180px`）
模拟 Minecraft 的开盖；点击顺序为「开盖 → 210ms 后切侧栏 → 280ms 后合盖」，反向同理。
按钮位置是 `right: calc(var(--side) - 14px)`，收起后 `right:14px`，会跟着侧栏一起滑动。

顶栏九宫格、账户/语言按钮、站内切换 GIF 字幕在 `mock.css` 末尾有完整的
`[data-theme="light"]` 覆盖，亮色是米纸底墨绿字，不是反色。

## 站点数据接口（Go）

留言、友链、申请、统计都走后端，JSON 模式下落在 `data/*.json`（用 `SITE_PATH` 可改目录）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/go/site/messages` | 公开只回 `approved`；带 owner Bearer 回全部 |
| GET | `/api/go/site/messages/mine` | 当前登录用户自己的留言 |
| POST | `/api/go/site/messages` | 新建留言（≤1024 字；owner 直接通过，游客 `pending`） |
| PATCH/DELETE | `/api/go/site/messages/{id}` | owner 审核 / 撤下 / 删除 |
| GET | `/api/go/site/friends` | 友链列表 + 已通过的最近申请 |
| POST | `/api/go/site/friends/applications` | 提交友链申请（同 URL 待审返回 409 `duplicate_pending`） |
| GET | `/api/go/site/applications` | owner 查看全部申请 |
| POST | `/api/go/site/applications/{id}/approve\|reject` | owner 审核，通过时写入友链并去重 |
| GET | `/api/go/site/stats` | 文章 / 留言 / 友链 / 收藏 / 用户统计（控制台用） |
| GET | /api/go/site/music | 音乐盒曲库（公开） |
| POST/PATCH/DELETE | /api/go/admin/music[/{id}] | owner 增删改曲目 |
| GET | /api/go/auth/oauth/providers | 三个 OAuth 平台是否已配凭据 |

分页在前端做：`PAGE_SIZE = 6`，博客与日志各自维护 `listState`，搜索词与页码互不干扰。

## 桌面歌词

播放器的歌词抽屉右上角有「桌面歌词」开关：开启后左下角浮出一块可拖动的歌词条，显示当前行 + 下一行，右上角 × 关闭；开关状态存在 `localStorage.v2_desk_lyrics`，刷新后保持。拖动用 Pointer Events，位置不持久化（下次开启回到左下默认位）。

播放列表里的 `＋` / `×` 已换成内联 SVG（`#i-plus` / `#i-close`），行宽用 grid `minmax(0,1fr) 26px` 约束，不会挤出横向滚动条。
## 播放列表

后端 `services/api-go/playlists.go`，数据落 `data/playlists.json`（`SITE_PATH` 同目录），按登录邮箱隔离。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/go/site/playlists` | 当前用户的歌单列表（含每单曲目数） |
| POST | `/api/go/site/playlists` | 新建，body `{"name":"夜间驾驶"}`；名字为空则用「我的歌单」，>24 字 400 |
| GET | `/api/go/site/playlists/{id}` | 单张歌单，`songs` 展开为曲目对象 |
| PATCH | `/api/go/site/playlists/{id}` | 改名 |
| DELETE | `/api/go/site/playlists/{id}` | 删除整张 |
| POST | `/api/go/site/playlists/{id}/songs` | 加歌，body `{"song_id":"..."}`；重复返回 `duplicated: true` |
| DELETE | `/api/go/site/playlists/{id}/songs/{songId}` | 移出 |

前端在播放器的「播放列表」抽屉里：`曲库 / 我的歌单 / ＋` 三个入口，曲库行尾的 ＋ 加进当前歌单，我的歌单里点歌名播放、× 移出或删单。未登录只显示曲库。
## 音乐盒

侧栏播放器是真实的 `<audio>`，曲库存在 `data/music.json`，前端启动时拉 `GET /api/go/site/music`，接口不可用时回退到 `/data/music.json`。

- 曲目字段：`id / title / artist / album / src / cover / lyrics / duration / order`。
- 歌词用标准 LRC：`[mm:ss.xx]文本`；同一行可以写多个时间标签；增强 LRC 的 `<mm:ss.xx>字` 会被解析成字级高亮。
- 播放器支持上/下一曲、循环、进度跳转、音量（滑块 + 静音，音量写进 `localStorage.v2_volume`，默认 0.85）。
- 歌词抽屉打开时会自动把当前行滚到中间；用户手动滚轮/触摸后 4 秒内暂停自动滚动；点任意歌词行会跳到该时间点。
- 后台「音乐盒」面板可增删曲目并自动重排 `order`。

生成演示曲目（无版权、纯合成，仅在空库时做占位）：

```powershell
python scripts/make-demo-music.py
```

脚本用 numpy 合成 pad / 旋律 / 混响，ffmpeg 转 192k MP3，PIL 画 512×512 封面，并把三首歌写进 `data/music.json`。输出的音频在 `apps/web/public/assets/music/`，封面在同目录 `covers/`。

### 导入自己的歌（mp3 / flac / mp4 + lrc + 封面）

把音频、同名 `.lrc`、同名封面（`.webp/.jpg/.png`，也可用音频内嵌封面）放进同一个目录，然后：

```powershell
python scripts/import-music.py "E:\ZiDianBlog\素材\Music"
```

脚本会：

1. 从文件名解析「歌名 - 歌手」（`_歌词` 之类的后缀会被去掉）；
2. 用 ffmpeg 转 320k MP3（`loudnorm` 到 -16 LUFS）到 `public/assets/music/`；
3. 把封面裁成 512×512 JPEG 放到 `covers/`；
4. 把 `.lrc` 原文写进 `data/music.json` 的 `lyrics` 字段；
5. 用 ffprobe 填 `duration`。

跑完重启 Go API（`music.go` 有进程内缓存）即可在音乐盒里看到。

杜比（5.1.4）版本由 ZiDianDolbyLab 另出，不进站点静态目录：

```powershell
cd E:\ZiDianBlog\ZiDianDolbyLab
.\.venv\Scripts\python.exe scripts\lab.py audio "<歌曲文件>" `
  -o work\music\song.wav --demucs --ec3 out\music-dolby\song.5.1.ec3
```

产物是 `out/music-dolby/<歌名>.5.1.4.mka`（WavPack 10ch）与 `<歌名>.5.1.ec3`（6ch 兼容轨）。浏览器 `<audio>` 播不了 10ch WavPack，所以网页里固定用立体声 MP3。

## 管理后台 / 用户中心

`public/admin.html`、`public/dashboard.html` 是真实的控制台外壳，数据由 `public/console-live.js` 注入：

- 两者共用 `v2_auth`；未登录或非 owner 访问 admin 时，页面内显示「需要登录」面板并给出登录入口，不再展示假数据。
- admin：统计卡、发布节奏柱状图（按 `/api/posts` 的月份聚合）、系统状态 meters、留言审核（通过/撤下/删除）、友链申请审核、发送测试邮件、刷新数据。
- dashboard：按当前邮箱拉 `/site/messages/mine`、2FA 状态、收藏集与友链，展示真实的账户安全清单。

```powershell
node scripts/port-console.mjs   # 仅当 mock 的 console.html 需要重新同步时
```

## 项目清理

仓库只保留长期有用的东西，一次性的迁移脚本与旧实现都进了 `.archive/`（已被 `.gitignore` 忽略）：

| 位置 | 内容 |
| --- | --- |
| `.archive/scripts/` | 早期一次性 `patch-*.cjs`（改 console 页面时用过，已被正式脚本取代） |
| `.archive/` | 旧 `App.legacy.tsx`、`styles.legacy.css`、contact-sheet 等移植期产物 |
| `data/geo/` | 行政区 GeoJSON 缓存（导入照片时生成，可重新下载） |

已删除：`services/api-go/api-go.exe`（旧的独立二进制成品）、`.diff/`（视觉回归的临时文本）、
`.wrangler/`（Pages 预览缓存）、`*.log` / `*.tmp` 运行日志。`.gitignore` 现在覆盖
`node_modules/`、`apps/web/dist/`、`services/api-rust/target/`、`.wrangler/`、`*.log`、`*.err`、`.archive/`、`data/geo/`。

## 构建与部署

```powershell
pnpm run build:cloudflare    # vite build → prerender → verify-dist
pnpm run smoke               # 需要先起 Rust + Go 两个 API
pnpm run check               # tsc + cargo check + go vet
```

`prerender.mjs` 只产出 `feed.xml`、`sitemap.xml`、`robots.txt`：站点是 hash 路由 SPA，文章详情是
`#/blog/<slug>`，所以不生成 `/blog/<slug>/` 静态页；feed 的 `<link>` 指向对应的 hash 详情地址。
`verify-dist.mjs` 校验入口、404、两个 console 页面、console.css、feed、sitemap 与体积。

> 修改 `behaviors.ts` / `Markup.tsx` 后如果 dev server 的模块图没有刷新（页面空白、缺少最新 import），
> 先 `Touch` 一下文件或重启 Vite —— 本机 Windows 文件监听偶发不触发。

Cloudflare Pages：

```powershell
npx wrangler pages deploy apps/web/dist --project-name dazidian-blog-v2
```

## 视觉回归

`scripts/visual-diff.mjs`（端口 4320）把 `dist` 挂在 `/`、`mockups/v2` 挂在 `/mock/`，再用
`/__harness.html?route=home|about|diary|blog|works|collections|guestbook|friends|shop` 同时加载两边，
按「文本节点 + 出现序号」比对每段文字的 x/y/w/h/fontSize，把两侧 innerText 落到 `.diff/<route>.{mock,app}.txt`。

> 注意：文章列表已经从 mock 的 17 条静态数据换成线上同步数据，`blog` / `diary` 的文本不再与原型逐字相同，
> 这两条路由只适合看布局，不宜再当 0 差异基线。

```powershell
node scripts/visual-diff.mjs
# 打开 http://127.0.0.1:4320/__harness.html?route=home
```

## 已知取舍

- 原型里 `?modal=` / `?login=` 这类预览参数依赖 URLSearchParams，生产环境同样可用，不影响正常访问。
- `Markup.tsx` 是单文件大标记（约 62KB），构建后 tree-shaking 无能为力，但换来的是零漂移的 1:1。
- 动态能力的边界就是原型的能力边界：搜索、分页、友链申请仍只在前端演示；留言、文章、收藏集的写库走 Go API。
- 正文渲染引入 `marked`（唯一新增运行时依赖，约 130KB 懒加载 chunk）；没有做 HTML 白名单，只移除 `<script>`，
  因为文章源是站长自己的内容。
- 本机 Go 模块代理不可达，认证哈希用标准库 `crypto/pbkdf2` 实现；OAuth / 2FA / WebAuthn 的第三方库需要在能联网的
  机器上 `go mod vendor` 后再离线构建。





