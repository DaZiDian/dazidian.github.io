# Postgres（本地）

当前用于 v2 内容读写的本地数据层。

```powershell
# 如果 Docker Hub 拉取超时，可先走镜像站再打本地 tag：
# docker pull docker.m.daocloud.io/library/postgres:16-alpine
# docker tag docker.m.daocloud.io/library/postgres:16-alpine postgres:16-alpine
docker run -d --name z1d1an-postgres `
  -e POSTGRES_USER=zidian -e POSTGRES_PASSWORD=zidian_dev -e POSTGRES_DB=zidian `
  -p 5432:5432 postgres:16-alpine
# 生产请加 `-v z1d1an-pg:/var/lib/postgresql/data` 并替换密码/网络暴露。

# 在仓库根目录执行
Get-Content -Raw infra/postgres/schema.sql | docker exec -i z1d1an-postgres psql -U zidian -d zidian -v ON_ERROR_STOP=1
python infra/postgres/seed.py
Get-Content -Raw infra/postgres/seed.sql | docker exec -i z1d1an-postgres psql -U zidian -d zidian -v ON_ERROR_STOP=1
```

连接串：

```text
postgres://zidian:zidian_dev@127.0.0.1:5432/zidian
```

- Rust `services/api-rust` 配置 `DATABASE_URL` 时读取 `posts` / `public_messages` / approved `friends`，否则回退 `data/content.json`。
- Go `services/api-go` 配置 `DATABASE_URL` 时把管理操作写入 Postgres；未配置时回写 JSON。
- `schema.sql` 可重复执行（`if not exists`），不会清空数据。
- `seed.sql` 由 `seed.py` 从 `data/content.json` 生成；当前种子为 17 篇文章、7 条留言、8 位友链。
- `public_messages` 只暴露 id/昵称/正文/日期，不包含邮箱等 PII。
