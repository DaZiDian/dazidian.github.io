# 实体一致性套件 · DaZiDian / 大大大字典

> 目的：让搜索引擎把 **DaZiDian**、**大大大字典**、**DZID** 认成**同一个人**，
> 从而在搜「DaZiDian」「大大大字典」时，结果页由你自己的页面占满。
>
> 原理不是技巧，是**信号一致性**：多个平台 → 同一套名字/头像/简介/链接 → 互相指向 → 搜索引擎合并为同一实体。

---

## 0. 唯一身份卡（所有平台照抄）

| 字段 | 值 |
|---|---|
| 主名 | `DaZiDian` |
| 别名 | `大大大字典`、`DZID`、`Z1D1an` |
| 站点 | `https://dz1d.vip` |
| 邮箱 | `dazidian@vip.qq.com` |
| 所在地 | 青岛，山东，中国 |
| 身份 | SDCIT 网络安全技术专业在读 / 微软学生大使 / Minecraft 开发者（DarkStation 联合创始人兼 CEO） |
| 头像 | `https://dz1d.vip/img/LOGO.jpg`（640×640，同一张，不要换） |

### 标准版（GitHub 原文，全平台首选 —— 一行一条，原样复制）

```
🏫 Currently studying at SDCIT, majoring in Network Security Technology.
SDCIT在校生，主修网络安全技术。
🛡️ Focused on cybersecurity, penetration testing, firewall, data recovery, and server O&M.
专注于网络安全、渗透测试、防火墙、数据恢复及服务器运维。
⛏️ A Minecraft Developer, deeply involved in TMC. Familiar with Folia, Velocity;Co-Founder and CEO of DarkStation.
深耕技术生存（生电），熟悉 Folia、Velocity 等高并发架构，DarkStation 联合创始人兼首席执行官。
🌟 Microsoft Student Ambassador. Dedicated to AI, Big Data, and AR assistive software.
微软学生大使，致力于 AI、大数据及 AR 辅助软件系统的开发。
🎮 Love Minecraft, FPS, sandbox games, and Goose Goose Duck.
热爱 Minecraft、FPS、沙盒游戏以及与社区朋友开黑 Goose Goose Duck。
```

> GitHub / 个人站 / 掘金 / Dev.to / About.me 这类允许多行的平台，直接用这一段，**不要改字**。

### 单段压缩版（只允许一段的简介：知乎、豆瓣、小红书、Telegram、Discord、B站）

```
DaZiDian（大大大字典 / DZID）｜SDCIT 网络安全技术专业在读，专注渗透测试、防火墙、数据恢复与服务器运维；Minecraft 开发者，深耕技术生存（生电），熟悉 Folia、Velocity 等高并发架构，DarkStation 联合创始人兼 CEO；微软学生大使，致力于 AI、大数据及 AR 辅助软件；业余爱 Minecraft、FPS、沙盒游戏与 Goose Goose Duck。dz1d.vip
```

### 一句话签名（字数受限：X bio、Steam 摘要、Twitch 面板、GitHub bio）

```
网络安全 / Minecraft 开发者 / 微软学生大使 · dz1d.vip
```

### 各平台用哪一版

| 平台 | 用哪版 | 说明 |
|---|---|---|
| GitHub 个人主页 README | 标准版 | 保留 emoji 与换行 |
| 本站 `/about/` 与首页 | 标准版（分 5 段） | 已同步 |
| 掘金 / Dev.to / About.me | 标准版 | 文末再加作者块 |
| 知乎 / 豆瓣 / 小红书 | 单段压缩版 | 这些平台简介只显示一行 |
| Telegram / Discord / B站 | 单段压缩版或一句话 | B站简介上限 100 字左右，用一句话 |
| X / Steam / Twitch | 一句话签名 | 英文为主，别名放括号 |

---

## 1. 平台清单（按优先级）

> 「状态」自己勾：`☐ 未注册` / `☑ 已一致`

| # | 平台 | 地址 | 关键动作 | 优先级 | 状态 |
|---|---|---|---|---|---|
| 1 | GitHub | github.com/DaZiDian | Profile README 写简介 + 站点链接；仓库 README 回链 | P0 | ☑ |
| 2 | Bilibili | space.bilibili.com/386254163 | 简介写全名+别名+站点；签名同上 | P0 | ☐ |
| 3 | 知乎 | zhihu.com/people/… | 简介 + 3 条相关回答（网络安全/Minecraft） | P0 | ☐ |
| 4 | 掘金 | juejin.cn/user/… | 简介 + 2 篇技术文（带站点署名） | P0 | ☐ |
| 5 | CSDN | blog.csdn.net/… | 简介 + 同步掘金文章 | P1 | ☐ |
| 6 | X | x.com/dazidian | Bio 用英文简介 + 站点 | P0 | ☐ |
| 7 | Telegram | t.me/dazidian | 简介 + 频道/群描述带站点 | P1 | ☐ |
| 8 | Steam | steamcommunity.com/id/dazidian | 个人资料摘要写签名 | P2 | ☐ |
| 9 | YouTube | youtube.com/@dazidian | 频道简介（英文简介） | P2 | ☐ |
| 10 | Twitch | twitch.tv/dazidian | 频道面板写签名 | P2 | ☐ |
| 11 | Discord | discord.gg/dazidian | 服务器简介带站点 | P2 | ☐ |
| 12 | 豆瓣 | douban.com/people/… | 简介写中文简介 | P1 | ☐ |
| 13 | 小红书 | xiaohongshu.com | 简介写签名（中文搜索权重高） | P1 | ☐ |
| 14 | Gravatar | gravatar.com | 用同一邮箱绑定同一头像 → 大量站点自动同步 | P0 | ☐ |
| 15 | About.me | about.me/dazidian | 一页式名片，链到所有平台 | P2 | ☐ |
| 16 | Linktree | linktr.ee/dazidian | 同上，移动端友好 | P2 | ☐ |
| 17 | Dev.to | dev.to/dazidian | 英文技术文，署名带站点 | P2 | ☐ |
| 18 | Medium | medium.com/@dazidian | 同步 Dev.to 文章 | P3 | ☐ |
| 19 | Product Hunt | producthunt.com/@dazidian | 简介 + 作品（VPetEditor） | P3 | ☐ |
| 20 | 即刻 / V2EX | — | 签名带站点，发帖自然提及 | P3 | ☐ |

**规则：一次只铺 3 个，铺完再下一个。** 同一天注册 20 个平台、简介却不一样，反而制造噪声。

---

## 2. 每个平台怎么填（关键细节）

### GitHub（最重要，权重最高）

1. 新建仓库 `DaZiDian/DaZiDian`，`README.md` 写：

```md
### DaZiDian · 大大大字典 · DZID

Cybersecurity student at SDCIT, Qingdao. Pentesting / firewalls / data recovery / server ops.
Minecraft server dev (Folia · Velocity) · Co-founder & CEO of DarkStation.

- Blog: https://dz1d.vip
- About: https://dz1d.vip/about/
- Bilibili: https://space.bilibili.com/386254163
- Telegram: https://t.me/dazidian
```

2. 头像 → 上传 `LOGO.jpg`
3. Name 填 `DaZiDian`，Bio 填一句话签名，Website 填 `https://dz1d.vip`
4. 每个自有仓库 README 底部加一行：`Made by [DaZiDian](https://dz1d.vip)`

### 知乎

- 个人简介：中文简介（去掉换行，压成一段）
- 回答 3 个问题（选已有流量的）：
  - “网络安全专业学什么 / 怎么入门”
  - “Minecraft 服务器怎么优化 / Folia 和 Paper 区别”
  - “个人博客怎么搭建 / 怎么被搜索引擎收录”
- 每个回答末尾：`—— 来自 DaZiDian（大大大字典），dz1d.vip`
- **不要**在回答里硬广，先给完整答案，署名放最后一行

### 掘金 / CSDN

- 文章结尾固定作者块：

```md
---

作者：DaZiDian（大大大字典）
博客：https://dz1d.vip
```

- 同步站内已有文章（VPetEditor、杜比实验室、博客搭建），标题前加 `DaZiDian 的` 前缀

### Bilibili

- 简介：`DaZiDian（大大大字典 / DZID）｜网络安全 / Minecraft 服务端 / 全栈｜dz1d.vip`
- 投稿简介里带站点（B站简介外链不跳转，但文本会被索引）

### Gravatar（性价比最高的一步）

用 `dazidian@vip.qq.com` 注册 → 上传 `LOGO.jpg` → 之后所有支持 Gravatar 的站点（WordPress、GitHub、GitLab、Stack Overflow…）自动显示同一头像，等于免费铺了几十个“同头像”信号。

---

## 3. 站内已完成的实体锚点（不用再动）

| 项 | 状态 |
|---|---|
| `index.html` JSON-LD：`WebSite` + `Person @id https://dz1d.vip/#person` | ✅ 9 条 sameAs |
| `/about/` `AboutPage.mainEntity` = 同一个 `Person` | ✅ 9 条 sameAs |
| 每篇文章 `BlogPosting.author.@id` 指向同一 Person | ✅ 17 篇 |
| `alternateName` 含 大大大字典 / DZID / Z1D1an / dazidian | ✅ |
| 文章静态页 `/posts/<slug>/`、`/about/`、`/collections/`、`/works/`、`/diary/`、`/friends/` | ✅ |
| sitemap 26 条 + robots + RSS | ✅ |

新增平台后，把新链接补进两处：

- `apps/web/index.html` 的 `Person.sameAs`
- `scripts/prerender.mjs` 的 `SOCIAL_FALLBACK`

改完 `pnpm run build:cloudflare` → push `vercel` 分支，即生效。

---

## 4. 内容模板（让名字和具体事物绑定）

标题格式固定：

```
DaZiDian 的 <具体东西>：<一句结论>
```

例子：

- `DaZiDian 的 VPet 修改器：存档 + 内存双模式`
- `DaZiDian 的杜比实验室：SDR 转 HDR10 的完整链路`
- `DaZiDian 的博客是怎么搭的：Vercel + Prisma Postgres`

开头第一段必须出现一次全名（人和别名）：

```
我是 DaZiDian（大大大字典），这篇记录……
```

目的：让「DaZiDian」和「VPet 修改器」「杜比」「Vercel」在同一个页面共现。搜 `DaZiDian VPet` 时，第一页就该是你。

---

## 5. 搜索引擎提交（做完平台再提交，顺序别反）

| 引擎 | 入口 | 动作 |
|---|---|---|
| Google | search.google.com/search-console | sitemap 已提交；`/about/`、`/collections/`、`/posts/` 用「网址检查 → 请求编入索引」 |
| Bing | bing.com/webmasters | sitemap 已提交（23 URL）；IndexNow 已自动推送 |
| 百度 | ziyuan.baidu.com | **必做**：验证站点 → 普通收录 → API 推送（每天推 10 条）→ 提交 sitemap |
| 360 / 搜狗 | zhanzhang.so.com / zhanzhang.sogou.com | 提交 sitemap 即可，别花时间 |

百度 API 推送命令（token 换成自己的）：

```bash
curl -H 'Content-Type:text/plain' --data-binary @urls.txt \
  "http://data.zz.baidu.com/urls?site=https://dz1d.vip&token=YOUR_TOKEN"
```

`urls.txt` 每行一个 URL，优先推：首页、`/about/`、`/posts/`、阅读量最高的 5 篇文章。

---

## 6. 一致性季度检查（10 分钟）

- [ ] 20 个平台的头像是否还是同一张（有没有人换了新图）
- [ ] 简介里的站点是否还是 `https://dz1d.vip`（别写成 www 或 http）
- [ ] GitHub / 知乎 / 掘金 三个高权重平台是否都链回站点
- [ ] `https://dz1d.vip/about/` 的 JSON-LD `sameAs` 数量是否 ≥ 平台数
- [ ] Google 搜 `site:dz1d.vip` 收录数是否在涨
- [ ] 百度搜 `DaZiDian` 是否出现站点

---

## 7. 预期（不要自欺）

| 目标 | 现实时间 |
|---|---|
| Google 搜 `DaZiDian` 出现站点 | 1–2 周 |
| Bing 搜 `DaZiDian` 出现站点 | 1–3 周 |
| 百度搜 `DaZiDian` 出现站点 | 2–8 周（取决于 API 推送） |
| 搜 `大大大字典` 出现站点 | 1–3 个月（词太泛，需持续内容） |
| 搜名字「整页都是你」 | 3–6 个月，且需要 10+ 平台 + 持续内容 |

**为什么不能更快**：搜索引擎合并实体靠的是「多来源、跨时间的重复信号」。`Jianyue Hugo Liang` 那种效果是几年积累 + 名字独特，不是技巧。

**唯一能加速的两件事**：① 名字独特化（`DaZiDian` 已足够独特，别改成 `dazidian`）；② 让高权重平台（GitHub、知乎、掘金）先收录你，小平台会跟着被带起来。
