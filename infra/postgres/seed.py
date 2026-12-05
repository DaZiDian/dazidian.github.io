"""Generate seed.sql from data/content.json. Run from repo root."""
from __future__ import annotations
import json
from pathlib import Path


def q(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value).replace("'", "''")
    return f"'{text}'"


def tags(values) -> str:
    return "ARRAY[" + ",".join(q(v) for v in values) + "]::text[]"


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    data = json.loads((root / "data/content.json").read_text(encoding="utf-8"))
    lines = ["begin;"]
    for post in data["posts"]:
        lines.append(
            "insert into posts (id,slug,title,content,excerpt,tags,status,published_on,read_minutes) values "
            f"({q(post['id'])},{q(post['slug'])},{q(post['title'])},{q(post.get('content',''))},"
            f"{q(post.get('excerpt',''))},{tags(post.get('tags') or [])},{q(post.get('status','published'))},"
            f"{q(post.get('date'))},{q(post.get('read',1))}) "
            "on conflict (slug) do update set title=excluded.title,content=excluded.content,"
            "excerpt=excluded.excerpt,tags=excluded.tags,status=excluded.status,"
            "published_on=excluded.published_on,read_minutes=excluded.read_minutes,updated_at=now();"
        )
    for index, msg in enumerate(data["messages"], start=1):
        lines.append(
            "insert into messages (id,nickname,content,published_on,status) values "
            f"({index},{q(msg.get('nickname','游客'))},{q(msg.get('content',''))},{q(msg.get('date'))},'approved') "
            "on conflict (id) do update set nickname=excluded.nickname,content=excluded.content,"
            "published_on=excluded.published_on,status=excluded.status;"
        )
    for index, friend in enumerate(data["friends"], start=1):
        lines.append(
            "insert into friends (id,name,url,description,logo_url,status) values "
            f"({index},{q(friend.get('name',''))},{q(friend.get('url',''))},{q(friend.get('desc',''))},"
            f"{q(friend.get('logo',''))},'approved') on conflict (id) do update set "
            "name=excluded.name,url=excluded.url,description=excluded.description,logo_url=excluded.logo_url;"
        )
    lines.append("select setval(pg_get_serial_sequence('messages','id'), (select max(id) from messages));")
    lines.append("select setval(pg_get_serial_sequence('friends','id'), (select max(id) from friends));")
    lines.append(
        "insert into users (email,display_name,role) values "
        "('dazidian@vip.qq.com','DaZiDian','owner'),"
        "('dz1d07@outlook.com','DaZiDian','owner') on conflict (email) do nothing;"
    )
    lines.append("commit;")
    out = Path(__file__).with_name("seed.sql")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(out, len(lines) - 2, "rows")


if __name__ == "__main__":
    main()
