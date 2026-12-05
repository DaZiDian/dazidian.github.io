package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// 账户设置：改密码、改显示名、换绑邮箱。
// 换绑邮箱用一次性 token，token 存在 data/email_changes.json，避免给 users 表加列。

type emailChange struct {
	Token    string `json:"token"`
	Email    string `json:"email"`     // 原邮箱
	NewEmail string `json:"new_email"` // 新邮箱
	Expiry   string `json:"expiry"`
}

var (
	changeMu    sync.Mutex
	changeCache []emailChange
	changeReady bool
)

func changesPath() string {
	if v := strings.TrimSpace(os.Getenv("EMAIL_CHANGES_PATH")); v != "" {
		return v
	}
	return sitePath("email_changes.json")
}

func loadChangesLocked() {
	if changeReady {
		return
	}
	changeReady = true
	raw, err := os.ReadFile(changesPath())
	if err != nil {
		return
	}
	_ = json.Unmarshal(raw, &changeCache)
}

func persistChangesLocked() {
	if err := writeJSONFile(changesPath(), changeCache); err != nil {
		log.Printf("account: persist email changes: %v", err)
	}
}

func changePasswordHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "message": "请先登录"})
		return
	}
	var req struct {
		Current string `json:"current"`
		Next    string `json:"next"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
		return
	}
	if len(req.Next) < 8 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "weak_password", "message": "新密码至少 8 位"})
		return
	}
	if u.PasswordHash != "" && !verifyPassword(u.PasswordHash, req.Current) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "wrong_password", "message": "当前密码不正确"})
		return
	}
	hash, err := hashPassword(req.Next)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "hash_failed"})
		return
	}
	u.PasswordHash = hash
	u.VerifyToken, u.VerifyExpiry = "", ""
	if db != nil {
		_, _ = db.Exec(`update users set password_hash = $2 where lower(email) = lower($1)`, u.Email, hash)
	} else {
		usersMu.Lock()
		_ = persistUsersLocked()
		usersMu.Unlock()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func updateProfileHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "message": "请先登录"})
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 32 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_name", "message": "昵称需要 1–32 个字符"})
		return
	}
	u.Name = name
	if db != nil {
		_, _ = db.Exec(`update users set name = $2 where lower(email) = lower($1)`, u.Email, name)
	} else {
		usersMu.Lock()
		_ = persistUsersLocked()
		usersMu.Unlock()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "name": name})
}

func requestEmailChangeHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "message": "请先登录"})
		return
	}
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
		return
	}
	if u.PasswordHash != "" && !verifyPassword(u.PasswordHash, req.Password) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "wrong_password", "message": "密码不正确"})
		return
	}
	newEmail := strings.ToLower(strings.TrimSpace(req.Email))
	if !emailRe.MatchString(newEmail) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_email", "message": "邮箱格式不正确"})
		return
	}
	if _, exists := lookupUser(newEmail); exists {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "email_taken", "message": "这个邮箱已经注册过了"})
		return
	}
	token := newVerifyToken()
	changeMu.Lock()
	loadChangesLocked()
	exp := time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)
	changeCache = append(changeCache, emailChange{Token: token, Email: u.Email, NewEmail: newEmail, Expiry: exp})
	persistChangesLocked()
	changeMu.Unlock()

	link := emailBase(r) + "/api/go/auth/email/change/verify?token=" + token
	m := mailerFromEnv()
	sent := false
	if m.configured() {
		if err := m.send(newEmail, "确认换绑邮箱 · "+siteCfg().Name, verificationHTML(u.Name, link)); err != nil {
			log.Printf("account: send change mail to %s: %v", newEmail, err)
		} else {
			sent = true
			log.Printf("account: email change link for %s -> %s: %s", u.Email, newEmail, link)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "sent": sent, "to": newEmail})
}

func verifyEmailChangeHandler(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" {
		http.Redirect(w, r, frontendBase()+"/?email_changed=0", http.StatusFound)
		return
	}
	changeMu.Lock()
	loadChangesLocked()
	idx := -1
	var rec emailChange
	for i, c := range changeCache {
		if c.Token == token {
			idx = i
			rec = c
			break
		}
	}
	if idx < 0 {
		changeMu.Unlock()
		http.Redirect(w, r, frontendBase()+"/?email_changed=0", http.StatusFound)
		return
	}
	changeCache = append(changeCache[:idx], changeCache[idx+1:]...)
	persistChangesLocked()
	changeMu.Unlock()

	if exp, err := time.Parse(time.RFC3339, rec.Expiry); err == nil && time.Now().After(exp) {
		http.Redirect(w, r, frontendBase()+"/?email_changed=expired", http.StatusFound)
		return
	}

	usersMu.Lock()
	u, ok := usersCache[strings.ToLower(rec.Email)]
	if !ok || u.Email != rec.Email {
		usersMu.Unlock()
		http.Redirect(w, r, frontendBase()+"/?email_changed=0", http.StatusFound)
		return
	}
	delete(usersCache, strings.ToLower(u.Email))
	u.Email = rec.NewEmail
	u.Verified = true
	usersCache[rec.NewEmail] = u
	_ = persistUsersLocked()
	usersMu.Unlock()
	if db != nil {
		_, _ = db.Exec(`update users set email = $2, email_verified = true where lower(email) = lower($1)`, rec.Email, rec.NewEmail)
	}
	if u.OAuth != nil {
		// OAuth 绑定不受影响，邮箱只是身份标识之一。
		_ = persistUserSecurity(u)
	}
	http.Redirect(w, r, frontendBase()+"/?email_changed=1", http.StatusFound)
}
