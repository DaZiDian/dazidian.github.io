# SEO 上线手册（dz1d.vip）

目标：搜索 **DaZiDian**、**大大大字典**、**dz1d.vip** 时，第一页出现本站，且两个名字被搜索引擎当作同一个实体。

## 一、已经做好的技术层

站点是 SPA + hash 路由，搜索引擎对 `#/blog/xxx` 这类地址基本不收录。为此构建期会额外产出**静态可爬页面**：

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| 文章页 | `/posts/<slug>/` | 每篇 Markdown 渲染成独立 HTML，带 `<title>`、description、canonical、`BlogPosting` JSON-LD |
| 文章索引 | `/posts/` | `CollectionPage`，列出全部文章 |
| 关于页 | `/about/` | `AboutPage`，把 DaZiDian / 大大大字典 / DZID 写进正文与 JSON-LD，是「实体合并」的锚点 |
| 收藏集 | `/collections/` | `ImageGallery`，23 张照片按 4 个分类列出，带标题/日期/说明 |

## 字体与特殊符号

`Minecraft AE` 是像素字体，内部带 `.notdef` 占位字形，导致 `© ® ™ × ¥ · ° … —` 这类符号不会回退到中文字体，而是直接画方框。两个 `@font-face`（`apps/web/public/console.css` 与 `apps/web/src/mock/mock.css`）都加了 `unicode-range`，把像素字体限制在 ASCII + 拉丁字母，其它字符交给 `Microsoft YaHei / PingFang SC` 回退：

```css
unicode-range: U+0020-007E, U+00A0-00A4, U+00A6-00A8, U+00AA-00AD,
               U+00AF, U+00B1-00B6, U+00B8-00D6, U+00D8-00FF, U+0100-024F;
```

以后新增动态 DOM（后台预览、分类标签等）不需要再手动包 `.sym`。
| 作品页 | `/works/` | `CollectionPage` + `ItemList(SoftwareSourceCode)`，6 个开源项目与仓库链接 |
| 日志页 | `/diary/` | `CollectionPage` + `ItemList`，7 条随笔/诗/项目，指向各自的静态文章页 |
| 友链页 | `/friends/` | `CollectionPage` + `ItemList`，7 位朋友的名称、地址与签名（对外链接也是给对方的信号） |
| 站点地图 | `/sitemap.xml` | 首页 + `/posts/` + 17 篇文章 + privacy/terms |
| 抓取规则 | `/robots.txt` | 放行全站，屏蔽 `/api/`、`/admin.html`、`/dashboard.html` |
| RSS | `/feed.xml` | 条目指向静态文章页 |
| 实体标注 | `/` 的 `@graph` | `WebSite` + `Person`，`alternateName` 含 DaZiDian / 大大大字典 / DZID，`sameAs` 指向 GitHub、B 站、X、Telegram 等 |

生成逻辑在 `scripts/prerender.mjs`，`pnpm run build:cloudflare` 时自动执行；新增文章只要写进 `data/posts.json`（`status: "published"`），重新构建就会生成页面并进入 sitemap。

## 二、提交入口（本周内完成，一次性）

0. **IndexNow（已完成，自动化）** — 不需要登录任何后台。
   - 密钥文件：`apps/web/public/3efdf94771d7432c0d512dcb57556027.txt`（线上 `https://dz1d.vip/3efdf94771d7432c0d512dcb57556027.txt`）。
   - 提交命令：`pnpm run submit:indexnow`（默认推送 `sitemap.xml` 全部 URL，也可跟在命令后指定单个 URL）。
   - 2026-12-06 已提交 21 条，返回 `202`；Bing / Yandex / Seznam / Naver 会在数小时内抓取，后续新增文章可重复执行。

1. **Google Search Console** — <https://search.google.com/search-console>
   - 添加「网域」属性 `dz1d.vip`，按提示加 DNS TXT 记录（域名在 Vercel/Cloudflare 都可以加）。
   - 验证后提交 `https://dz1d.vip/sitemap.xml`。
2. **Bing Webmaster Tools** — <https://www.bing.com/webmasters>
   - 可直接从 GSC 导入站点，省一次验证；提交同一个 sitemap。
   - Bing 是 ChatGPT/Copilot 检索的底层索引，权重比想象中高。
3. **百度搜索资源平台** — <https://ziyuan.baidu.com>
   - 添加站点 `https://dz1d.vip`，选 HTML 标签或 CNAME 验证。
   - 提交 sitemap；百度对静态 HTML 收录明显优于 JS 渲染，`/posts/` 这批页面就是为它准备的。
   - 国内站点建议完成 ICP 备案（页脚已有备案号占位），否则百度收录会非常慢。
4. 顺手提交：**360 站长**、**搜狗站长**、**神马**（移动端），都有 sitemap 提交入口。

提交后 3–7 天用 `site:dz1d.vip` 观察收录；Google 用 `site:` + GSC 的「已编入索引」页数。

## 三、让「DaZiDian」和「大大大字典」等价

实体一致性的完整执行清单（平台、简介模板、季度检查、百度 API 推送）见 [`entity-playbook.md`](./entity-playbook.md)。

站内已完成：
- `index.html` 与 `/about/` 共用同一个 `Person @id https://dz1d.vip/#person`，`sameAs` 9 条社交链接
- 17 篇文章的 `BlogPosting.author.@id` 全部指向该 Person
- `alternateName` 覆盖 大大大字典 / DZID / Z1D1an / dazidian

搜索引擎靠**共现**和**实体链接**判断两个名字是不是同一个人，不是靠关键词堆砌。要做的是让两个名字在同一批可信页面上反复一起出现：

1. **站内固定搭配**：首页 hero、关于页第一段、页脚、每篇文章作者行，统一写「DaZiDian（大大大字典）」。别只在 meta 里写。
2. **站外同源资料**（每个都填 `sameAs` 里的链接，简介里同时出现两个名字）：
   - GitHub profile（`DaZiDian`）— README 与 bio 写「DaZiDian / 大大大字典」
   - B 站空间签名、知乎、CSDN/掘金、V2EX、X、Telegram 频道
   - Minecraft 相关的 MCBBS 替代社区、DarkStation 官网（如有）
3. **交叉引用**：文章里出现「我是 DaZiDian」的地方，链接到 `/about`；关于页写明「网名 DaZiDian，也被叫作大大大字典／DZID」。这让 `alternateName` 有页面内容支撑，而不是孤立的 JSON-LD。
4. **一致的头像与 LOGO**：`/img/LOGO.jpg` 已用于 favicon、og:image、JSON-LD `image`，站外资料尽量用同一张，视觉上强化同一实体。

## 四、内容与权重（持续）

- **先做长尾**：`SQLCipher`、`QQ 数据库解密`、`MIUI 备份提取`、`Minecraft Velocity 代理` 这类词竞争小、意图明确，容易进前 3；品牌词会随长尾流量自然上来。
- **内链**：每篇文章末尾手动加 2–3 条相关文章链接（静态页的「上一篇/下一篇」已自动生成，但主题相关的手动链接更有效）。
- **更新频率**：sitemap 的 `lastmod` 跟着 `data/posts.json` 的 `updated` 走，改旧文也会被重新抓取。
- **性能**：静态页无 JS、无字体阻塞，LCP 很低；SPA 首页已做传送门预加载与 `immutable` 缓存，Core Web Vitals 不会拖后腿。

## 五、验收清单

```powershell
# 静态页与 SEO 文件是否在线
curl.exe -sI https://dz1d.vip/posts/19-y-o/            # 200
curl.exe -s  https://dz1d.vip/sitemap.xml | Select-String "<loc>"
curl.exe -s  https://dz1d.vip/robots.txt
curl.exe -s  https://dz1d.vip/posts/ | Select-String "全部文章"
# 结构化数据
# 打开 https://search.google.com/test/rich-results 粘贴 https://dz1d.vip/posts/19-y-o/
```

三周后再看：GSC「效果」里品牌词 `DaZiDian` 与 `大大大字典` 是否都开始有展示；两条曲线重合即说明实体合并成功。
