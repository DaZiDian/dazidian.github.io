package main

import (
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"strconv"
	"strings"
	"time"
)

// Transactional mail. The notification mailbox is a QQ Mail account; QQ wants
// an app password ("授权码") rather than the account password. Port 465 speaks
// implicit TLS, 587 upgrades with STARTTLS, so both are supported.
type mailer struct {
	Host string
	Port int
	User string
	Pass string
	From string
	Name string
}

func mailerFromEnv() mailer {
	port := 465
	if v := os.Getenv("SMTP_PORT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			port = n
		}
	}
	host := os.Getenv("SMTP_HOST")
	if host == "" {
		host = "smtp.qq.com"
	}
	user := os.Getenv("SMTP_USER")
	if user == "" {
		user = ""
	}
	from := os.Getenv("SMTP_FROM")
	if from == "" {
		from = user
	}
	name := os.Getenv("SMTP_NAME")
	if name == "" {
		name = siteCfg().Name
	}
	return mailer{Host: host, Port: port, User: user, Pass: os.Getenv("SMTP_PASS"), From: from, Name: name}
}

func (m mailer) configured() bool { return m.User != "" && m.Pass != "" }

func (m mailer) send(to, subject, htmlBody string) error {
	if !m.configured() {
		return errors.New("smtp_not_configured")
	}
	addr := net.JoinHostPort(m.Host, strconv.Itoa(m.Port))
	var client *smtp.Client
	var err error
	if m.Port == 465 {
		conn, derr := tls.Dial("tcp", addr, &tls.Config{ServerName: m.Host})
		if derr != nil {
			return derr
		}
		client, err = smtp.NewClient(conn, m.Host)
	} else {
		client, err = smtp.Dial(addr)
		if err == nil {
			if ok, _ := client.Extension("STARTTLS"); ok {
				err = client.StartTLS(&tls.Config{ServerName: m.Host})
			}
		}
	}
	if err != nil {
		return err
	}
	defer client.Close()

	if ok, _ := client.Extension("AUTH"); ok {
		if err := client.Auth(smtp.PlainAuth("", m.User, m.Pass, m.Host)); err != nil {
			return err
		}
	}
	if err := client.Mail(m.From); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write([]byte(m.compose(to, subject, htmlBody))); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return client.Quit()
}

func (m mailer) compose(to, subject, htmlBody string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "From: %s <%s>\r\n", mime.BEncoding.Encode("UTF-8", m.Name), m.From)
	fmt.Fprintf(&b, "To: <%s>\r\n", to)
	fmt.Fprintf(&b, "Subject: %s\r\n", mime.BEncoding.Encode("UTF-8", subject))
	fmt.Fprintf(&b, "Date: %s\r\n", time.Now().Format(time.RFC1123Z))
	fmt.Fprintf(&b, "Message-ID: <%s@%s>\r\n", randomID(), strings.SplitN(m.From, "@", 2)[len(strings.SplitN(m.From, "@", 2))-1])
	b.WriteString("MIME-Version: 1.0\r\n")
	b.WriteString("Content-Type: text/html; charset=\"UTF-8\"\r\n")
	b.WriteString("Content-Transfer-Encoding: base64\r\n\r\n")
	enc := base64.StdEncoding.EncodeToString([]byte(htmlBody))
	for len(enc) > 76 {
		b.WriteString(enc[:76] + "\r\n")
		enc = enc[76:]
	}
	b.WriteString(enc + "\r\n")
	return b.String()
}

func randomID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(buf)
}

// notifyEmail renders the shared shell for notification mail.
func notifyEmail(title, body string) string {
	return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f0e7;font-family:Georgia,'Times New Roman',serif;color:#1d241b">
<div style="max-width:560px;margin:0 auto;border:1px solid #d2c9b6;background:#fbf8ef">
<div style="padding:14px 18px;border-bottom:1px solid #d2c9b6;font:600 11px/1.4 Menlo,Consolas,monospace;letter-spacing:.18em;color:#4f7a2d">` + strings.ToUpper(siteCfg().ShortName) + ` · NOTIFY</div>
<div style="padding:22px 18px">
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">` + title + `</h1>
<div style="font-size:14px;line-height:1.8;color:#3e4838">` + body + `</div>
</div>
<div style="padding:12px 18px;border-top:1px solid #d2c9b6;font:10px/1.5 Menlo,Consolas,monospace;color:#6b7565">此邮件由系统自动发送，请勿直接回复 · ` + siteCfg().URL + `</div>
</div></body></html>`
}

// POST /api/go/notify/test  { "to": "..." }  (owner only)
func notifyTestHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var req struct {
		To string `json:"to"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad_json"})
		return
	}
	to := strings.TrimSpace(req.To)
	if to == "" {
		to = siteCfg().Email
	}
	if !strings.Contains(to, "@") {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad_email"})
		return
	}
	m := mailerFromEnv()
	if !m.configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "smtp_not_configured"})
		return
	}
	body := notifyEmail("通知通道测试", `<p>这是一封测试邮件，用来确认 <b>daz1d1an@qq.com</b> 的 SMTP 通道可用。</p>
<p>此后注册验证、找回密码、留言提醒等通知都会从这个地址发出。</p>
<p style="color:#4f7a2d">发送时间：`+time.Now().Format("2006-01-02 15:04:05")+` (Asia/Shanghai)</p>`)
	if err := m.send(to, "测试邮件 · 通知通道已就绪", body); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "send_failed", "detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "to": to, "from": m.From})
}
