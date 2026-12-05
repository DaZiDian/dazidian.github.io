package main

// Two-factor authentication (TOTP, RFC 6238) with single-use recovery codes.
//
// The implementation is stdlib-only on purpose: this machine cannot reach
// proxy.golang.org, so no x/crypto or otp library is available. HMAC-SHA1 with a
// 30 second step and six digits is exactly what Google Authenticator, Microsoft
// Authenticator, 1Password, Authy and friends expect.
//
// A successful password (or OAuth) login on an account with 2FA enabled returns
// a short-lived ticket instead of a session JWT; POST /api/go/auth/2fa/verify
// exchanges that ticket plus a code for the real session.

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// totpIssuer is the label shown in authenticator apps; override with SITE_NAME.
func totpIssuer() string { return siteCfg().Name }

const (
	mfaScope     = "mfa"
	totpPeriod   = 30
	totpDigits   = 6
	recoveryCode = 16 // 16 symbols -> 80 bits of entropy per code
	mfaTicketTTL = 5 * time.Minute
)

// ---------- TOTP primitives ----------

func newTOTPSecret() (string, error) {
	b := make([]byte, 20) // 160 bit, the RFC 4226 recommendation
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b), nil
}

func totpAt(secret string, counter uint64) (string, error) {
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(strings.TrimSpace(secret)))
	if err != nil {
		return "", err
	}
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], counter)
	mac := hmac.New(sha1.New, key)
	mac.Write(buf[:])
	sum := mac.Sum(nil)
	off := sum[len(sum)-1] & 0x0f
	bin := (uint32(sum[off]&0x7f) << 24) | (uint32(sum[off+1]) << 16) | (uint32(sum[off+2]) << 8) | uint32(sum[off+3])
	return fmt.Sprintf("%0*d", totpDigits, bin%1_000_000), nil
}

func totpCode(secret string, t time.Time) (string, error) {
	return totpAt(secret, uint64(t.Unix()/totpPeriod))
}

// verifyTOTPAccepts one step of clock drift on each side, which is what almost
// every server does and what users expect when their phone clock is a bit off.
func verifyTOTP(secret, code string, now time.Time) bool {
	code = strings.TrimSpace(code)
	if len(code) != totpDigits {
		return false
	}
	for _, drift := range []int64{-1, 0, 1} {
		c, err := totpCode(secret, now.Add(time.Duration(drift)*totpPeriod*time.Second))
		if err == nil && subtle.ConstantTimeCompare([]byte(c), []byte(code)) == 1 {
			return true
		}
	}
	return false
}

func otpauthURL(account, secret string) string {
	label := url.PathEscape(totpIssuer() + ":" + account)
	q := url.Values{}
	q.Set("secret", secret)
	q.Set("issuer", totpIssuer())
	q.Set("algorithm", "SHA1")
	q.Set("digits", fmt.Sprint(totpDigits))
	q.Set("period", fmt.Sprint(totpPeriod))
	q.Set("image", siteCfg().URL+siteCfg().Avatar)
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// ---------- recovery codes ----------

const recoveryAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no I, O, 0, 1

func newRecoveryCodes(n int) ([]string, []string, error) {
	codes := make([]string, 0, n)
	hashes := make([]string, 0, n)
	for i := 0; i < n; i++ {
		raw := make([]byte, recoveryCode)
		if _, err := rand.Read(raw); err != nil {
			return nil, nil, err
		}
		var b strings.Builder
		for j, v := range raw {
			if j > 0 && j%4 == 0 {
				b.WriteByte('-')
			}
			b.WriteByte(recoveryAlphabet[int(v)%len(recoveryAlphabet)])
		}
		code := b.String()
		codes = append(codes, code)
		hashes = append(hashes, hashRecovery(code))
	}
	return codes, hashes, nil
}

func hashRecovery(code string) string {
	sum := sha256.Sum256([]byte(strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(code), "-", ""))))
	return hex.EncodeToString(sum[:])
}

func consumeRecovery(u *user, code string) bool {
	want := hashRecovery(code)
	for i, h := range u.Recovery {
		if subtle.ConstantTimeCompare([]byte(h), []byte(want)) == 1 {
			u.Recovery = append(u.Recovery[:i], u.Recovery[i+1:]...)
			return true
		}
	}
	return false
}

// ---------- session helpers ----------

// sessionUser resolves the Bearer token to a live user, refusing mfa tickets.
func sessionUser(r *http.Request) (*user, bool) {
	auth := r.Header.Get("authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return nil, false
	}
	c, ok := verify(strings.TrimPrefix(auth, "Bearer "))
	if !ok || c.Scope == mfaScope {
		return nil, false
	}
	return lookupUser(c.Sub)
}

func persistUserSecurity(u *user) error {
	if db != nil {
		recovery, _ := json.Marshal(u.Recovery)
		bindings, _ := json.Marshal(u.OAuth)
		_, err := db.Exec(`update users set totp_secret = $2, totp_enabled = $3, recovery_hashes = $4, oauth_bindings = $5, verify_token = $6, verify_expiry = $7 where lower(email) = lower($1)`,
			u.Email, u.TOTPSecret, u.TOTPEnabled, string(recovery), string(bindings), u.VerifyToken, u.VerifyExpiry)
		return err
	}
	usersMu.Lock()
	defer usersMu.Unlock()
	return persistUsersLocked()
}

func sessionPayload(u *user) map[string]any {
	return map[string]any{
		"token":    sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(7 * 24 * time.Hour).Unix()}),
		"email":    u.Email,
		"role":     u.Role,
		"name":     u.Name,
		"verified": u.Verified,
	}
}

// ---------- HTTP handlers ----------

func twoFAStatusHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":       u.TOTPEnabled,
		"recovery_left": len(u.Recovery),
		"issuer":        totpIssuer(),
	})
}

func twoFASetupHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	if u.TOTPEnabled {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "already_enabled", "message": "两步验证已经开启"})
		return
	}
	secret, err := newTOTPSecret()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return
	}
	u.TOTPSecret = secret
	if err := persistUserSecurity(u); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "persist_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":   secret,
		"otpauth":  otpauthURL(u.Email, secret),
		"issuer":   totpIssuer(),
		"account":  u.Email,
		"digits":   6,
		"period":   30,
		"recovery": false,
	})
}

func twoFAEnableHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	if u.TOTPEnabled {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "already_enabled"})
		return
	}
	if u.TOTPSecret == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "setup_required", "message": "请先生成密钥"})
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	if !verifyTOTP(u.TOTPSecret, body.Code, time.Now()) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_code", "message": "验证码不正确，请检查手机时间"})
		return
	}
	codes, hashes, err := newRecoveryCodes(10)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return
	}
	u.TOTPEnabled = true
	u.Recovery = hashes
	if err := persistUserSecurity(u); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "persist_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"enabled":        true,
		"recovery_codes": codes,
		"message":        "两步验证已开启，请把恢复码保存到安全的地方",
	})
}

func twoFADisableHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	if !u.TOTPEnabled {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "not_enabled"})
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	valid := verifyTOTP(u.TOTPSecret, body.Code, time.Now()) || consumeRecovery(u, body.Code)
	if !valid {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_code", "message": "验证码不正确"})
		return
	}
	u.TOTPEnabled = false
	u.TOTPSecret = ""
	u.Recovery = nil
	if err := persistUserSecurity(u); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "persist_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "enabled": false, "message": "两步验证已关闭"})
}

// twoFAVerifyHandler exchanges an MFA ticket + TOTP/recovery code for a session.
func twoFAVerifyHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Ticket string `json:"ticket"`
		Code   string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil || body.Ticket == "" || body.Code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ticket_and_code_required", "message": "请输入验证码"})
		return
	}
	c, ok := verify(body.Ticket)
	if !ok || c.Scope != mfaScope {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_ticket", "message": "登录已超时，请重新登录"})
		return
	}
	u, found := lookupUser(c.Sub)
	if !found || !u.TOTPEnabled {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_ticket"})
		return
	}
	if !verifyTOTP(u.TOTPSecret, body.Code, time.Now()) {
		if !consumeRecovery(u, body.Code) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_code", "message": "验证码不正确"})
			return
		}
		if err := persistUserSecurity(u); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "persist_failed"})
			return
		}
	}
	touchLogin(u.Email)
	writeJSON(w, http.StatusOK, sessionPayload(u))
}

// mfaTicket issues the short-lived ticket returned by password/OAuth login.
func mfaTicket(u *user) string {
	return sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(mfaTicketTTL).Unix(), Scope: mfaScope})
}
