import { siteConfig } from "./config.js";

type Mail = { to: string; subject: string; html: string };

export function mailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendMail({ to, subject, html }: Mail): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || "noreply@dz1d.vip";
  if (!key) {
    console.warn("[mail] RESEND_API_KEY missing, skip", subject, "->", to);
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: `${siteConfig().name} <${from}>`, to: [to], subject, html }),
  });
  if (!res.ok) {
    console.error("[mail] resend failed", res.status, await res.text());
    return false;
  }
  return true;
}

function shell(title: string, body: string, footerNote = ""): string {
  const cfg = siteConfig();
  return `<!doctype html><html><body style="margin:0;background:#f3f0e7;color:#1d241b;font-family:-apple-system,'Segoe UI','Microsoft YaHei',sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;background:#f3f0e7">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fbf8ef;border:1px solid #d2c9b6;border-radius:10px;overflow:hidden">
        <tr><td style="padding:22px 26px;border-bottom:1px solid #e2dbc9">
          <a href="${cfg.url}" style="text-decoration:none;color:#1d241b;font-size:16px;font-weight:700">${cfg.name}</a>
          <div style="font-size:11px;color:#6b7565;letter-spacing:.14em;margin-top:4px">SURVIVAL LOG / ${cfg.version}</div>
        </td></tr>
        <tr><td style="padding:26px">
          <h1 style="margin:0 0 14px;font-size:20px;color:#1d241b">${title}</h1>
          <div style="font-size:14px;line-height:1.85;color:#33402f">${body}</div>
          ${footerNote ? `<p style="margin:22px 0 0;font-size:12px;color:#6b7565">${footerNote}</p>` : ""}
        </td></tr>
        <tr><td style="padding:16px 26px;background:#f3eee1;font-size:11px;color:#6b7565">
          ${cfg.icp ? cfg.icp + " · " : ""}${cfg.url.replace(/^https?:\/\//, "")}
        </td></tr>
      </table>
    </td></tr>
  </table></body></html>`;
}

export function verificationMail(to: string, link: string): Mail {
  return {
    to,
    subject: "验证你的邮箱",
    html: shell(
      "还差一步：验证邮箱",
      `<p>点下面的按钮完成验证，链接 24 小时内有效：</p>
       <p style="margin:22px 0"><a href="${link}" style="display:inline-block;background:#4f7a2d;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px">验证邮箱</a></p>
       <p style="word-break:break-all;font-size:12px;color:#6b7565">若按钮无效，复制此链接：${link}</p>`,
      "如果不是你本人操作，忽略这封邮件即可。",
    ),
  };
}

export function changedEmailMail(to: string, confirmed: boolean): Mail {
  return {
    to,
    subject: confirmed ? "邮箱换绑成功" : "换绑确认",
    html: shell(
      confirmed ? "邮箱已换绑" : "确认换绑邮箱",
      confirmed
        ? "<p>新的邮箱已经生效，之后请用新邮箱登录。若不是你本人操作，请立刻联系我们。</p>"
        : "<p>我们收到了一次换绑请求，请回到站点输入密码确认。</p>",
    ),
  };
}

export function resetMail(to: string, link: string): Mail {
  return {
    to,
    subject: "重置密码",
    html: shell(
      "重置你的密码",
      `<p>点下面的按钮设置新密码，链接 30 分钟内有效：</p>
       <p style="margin:22px 0"><a href="${link}" style="display:inline-block;background:#4f7a2d;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px">设置新密码</a></p>
       <p style="word-break:break-all;font-size:12px;color:#6b7565">若按钮无效，复制此链接：${link}</p>`,
      "如果不是你本人操作，忽略这封邮件即可，密码不会改变。",
    ),
  };
}
