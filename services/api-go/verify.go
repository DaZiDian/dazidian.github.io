package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

// 注册邮箱验证：token 存在 user 上，24 小时有效，验证后清空。
// 这里存明文 token 而不是哈希，是为了本地调试时能从 data/users.json 里直接取出来跑通链路；
// 线上如果要在日志/备份里更谨慎，可以改成 sha256(token) 存储。

func newVerifyToken() string {
	return randomID() + randomID()
}

func emailBase(r *http.Request) string {
	if v := strings.TrimRight(strings.TrimSpace(os.Getenv("APP_API_BASE")), "/"); v != "" {
		return v
	}
	if v := strings.TrimRight(strings.TrimSpace(os.Getenv("OAUTH_PUBLIC_BASE")), "/"); v != "" {
		return v
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func frontendBase() string {
	return strings.TrimRight(defaultStr(os.Getenv("FRONTEND_URL"), "http://localhost:5175"), "/")
}

func issueVerification(u *user) string {
	token := newVerifyToken()
	u.VerifyToken = token
	u.VerifyExpiry = time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)
	if err := persistUserSecurity(u); err != nil {
		log.Printf("auth: persist verify token: %v", err)
	}
	return token
}

func verificationHTML(name, link string) string {
	return `<div style="background:#f3f0e7;padding:32px 16px;font-family:-apple-system,'Segoe UI',sans-serif;color:#1d241b">
  <div style="max-width:520px;margin:0 auto;background:#fbf8ef;border:1px solid #d2c9b6;border-radius:10px;padding:26px 26px 22px">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:18px">
      <img src="` + siteCfg().URL + siteCfg().Avatar + `" alt="` + siteCfg().ShortName + `" width="40" height="40" style="border-radius:8px;border:1px solid #d2c9b6">
      <b style="font-size:15px;letter-spacing:.04em">` + siteCfg().Name + `</b>
    </div>
    <h2 style="margin:0 0 10px;font-size:18px;color:#1d241b">验证你的邮箱</h2>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.8;color:#4a5445">
      ` + name + `，欢迎来到 ` + siteCfg().Name + `。点下面的按钮完成注册验证，链接 24 小时内有效。
    </p>
    <p style="margin:0 0 20px">
      <a href="` + link + `" style="display:inline-block;background:#4f7a2d;color:#f7f4ea;text-decoration:none;padding:11px 20px;border-radius:6px;font-size:14px">验证邮箱 →</a>
    </p>
    <p style="margin:0 0 6px;font-size:12px;color:#6b7565">如果按钮点不开，复制这个地址到浏览器：</p>
    <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#4f7a2d">` + link + `</p>
    <p style="margin:0;font-size:12px;color:#8a9283">如果不是你本人操作，忽略这封邮件即可。</p>
  </div>
</div>`
}

func sendVerificationEmail(u *user, token string, r *http.Request) bool {
	m := mailerFromEnv()
	if !m.configured() {
		return false
	}
	link := emailBase(r) + "/api/go/auth/email/verify?token=" + token
	if err := m.send(u.Email, "验证你的邮箱 · DAZIDIAN's Blog", verificationHTML(u.Name, link)); err != nil {
		log.Printf("auth: send verify mail to %s: %v", u.Email, err)
		return false
	}
	log.Printf("auth: verification link for %s: %s", u.Email, link)
	return true
}

func verifyEmailHandler(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" {
		http.Redirect(w, r, frontendBase()+"/?verified=0", http.StatusFound)
		return
	}
	usersMu.Lock()
	var target *user
	for _, u := range usersCache {
		if u.VerifyToken != "" && u.VerifyToken == token {
			target = u
			break
		}
	}
	if target == nil {
		usersMu.Unlock()
		http.Redirect(w, r, frontendBase()+"/?verified=0", http.StatusFound)
		return
	}
	if target.VerifyExpiry != "" {
		if exp, err := time.Parse(time.RFC3339, target.VerifyExpiry); err == nil && time.Now().After(exp) {
			target.VerifyToken, target.VerifyExpiry = "", ""
			_ = persistUsersLocked()
			usersMu.Unlock()
			http.Redirect(w, r, frontendBase()+"/?verified=expired", http.StatusFound)
			return
		}
	}
	target.Verified = true
	target.VerifyToken, target.VerifyExpiry = "", ""
	if db != nil {
		_, _ = db.Exec(`update users set email_verified = true, verify_token = '', verify_expiry = '' where lower(email) = lower($1)`, target.Email)
	} else {
		_ = persistUsersLocked()
	}
	usersMu.Unlock()
	http.Redirect(w, r, frontendBase()+"/?verified=1", http.StatusFound)
}

func resendVerifyHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email string `json:"email"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body)
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if u, ok := lookupUser(email); ok && !u.Verified {
		token := issueVerification(u)
		sendVerificationEmail(u, token, r)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}


func defaultStr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}
