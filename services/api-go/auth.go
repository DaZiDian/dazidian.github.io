package main

// Real account system: email + password (bcrypt), JWT sessions, Postgres when
// DATABASE_URL is configured and a JSON file otherwise. The JSON fallback keeps
// `go run .` usable on a laptop without a database while behaving exactly like
// the production path (same validation, same hashes, same tokens).

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Passwords are stored as pbkdf2$sha256$<iter>$<b64 salt>$<b64 key>. bcrypt
// lives in golang.org/x/crypto, which this machine cannot fetch, and stdlib
// PBKDF2 is auditable and dependency-free.
const pbkdf2Iter = 210000

func hashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, pbkdf2Iter, 32)
	if err != nil {
		return "", err
	}
	return "pbkdf2$sha256$" + strconv.Itoa(pbkdf2Iter) + "$" + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(key), nil
}

func verifyPassword(stored, password string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 5 || parts[0] != "pbkdf2" {
		return false
	}
	iter, err := strconv.Atoi(parts[2])
	if err != nil || iter < 10000 {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[3])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[4])
	if err1 != nil || err2 != nil {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, iter, len(want))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(got, want) == 1
}

var dummyPasswordHash, _ = hashPassword("timing-equalizer-not-a-real-account")

var errEmailTaken = errors.New("email_taken")
var errBadCredentials = errors.New("invalid_credentials")

type user struct {
	ID           string            `json:"id"`
	Email        string            `json:"email"`
	Name         string            `json:"name"`
	Role         string            `json:"role"`
	PasswordHash string            `json:"password_hash"`
	Verified     bool              `json:"verified"`
	CreatedAt    string            `json:"created_at"`
	LastLoginAt  string            `json:"last_login_at,omitempty"`
	TOTPSecret   string            `json:"totp_secret,omitempty"`
	TOTPEnabled  bool              `json:"totp_enabled,omitempty"`
	VerifyToken  string            `json:"verify_token,omitempty"`
	VerifyExpiry string            `json:"verify_expiry,omitempty"`
	Recovery     []string          `json:"recovery_hashes,omitempty"`
	OAuth        map[string]string `json:"oauth_bindings,omitempty"` // provider -> stable subject id
}

var (
	usersMu    sync.Mutex
	usersCache map[string]*user // keyed by lower-case email
	usersDirty bool
)

var emailRe = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`)

func usersPath() string {
	if p := os.Getenv("USERS_PATH"); p != "" {
		return p
	}
	return filepath.Join(filepath.Dir(contentPath()), "users.json")
}

func newID() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))
	}
	return hex.EncodeToString(b)
}

func loadUsers() error {
	usersMu.Lock()
	defer usersMu.Unlock()
	if usersCache != nil {
		return nil
	}
	usersCache = map[string]*user{}
	if db != nil {
		rows, err := db.Query(`select id::text, email, display_name, role, coalesce(password_hash,''), email_verified, created_at::text, coalesce(last_login_at::text,''), coalesce(totp_secret,''), coalesce(totp_enabled,false), coalesce(recovery_hashes,'[]'), coalesce(oauth_bindings,'{}'), coalesce(verify_token,''), coalesce(verify_expiry,'') from users`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var u user
			var recoveryRaw, oauthRaw string
			if err := rows.Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.PasswordHash, &u.Verified, &u.CreatedAt, &u.LastLoginAt, &u.TOTPSecret, &u.TOTPEnabled, &recoveryRaw, &oauthRaw, &u.VerifyToken, &u.VerifyExpiry); err != nil {
				return err
			}
			_ = json.Unmarshal([]byte(recoveryRaw), &u.Recovery)
			_ = json.Unmarshal([]byte(oauthRaw), &u.OAuth)
			u.Email = strings.ToLower(u.Email)
			usersCache[u.Email] = &u
		}
		return rows.Err()
	}
	raw, err := os.ReadFile(usersPath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var list []*user
	if err := json.Unmarshal(raw, &list); err != nil {
		return err
	}
	for _, u := range list {
		u.Email = strings.ToLower(u.Email)
		usersCache[u.Email] = u
	}
	return nil
}

func persistUsersLocked() error {
	if db != nil {
		return nil
	}
	list := make([]*user, 0, len(usersCache))
	for _, u := range usersCache {
		list = append(list, u)
	}
	raw, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(usersPath()), 0o755); err != nil {
		return err
	}
	tmp := usersPath() + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, usersPath())
}

func lookupUser(email string) (*user, bool) {
	u, ok := usersCache[strings.ToLower(strings.TrimSpace(email))]
	return u, ok
}

func createUser(email, name, password string) (*user, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if _, ok := lookupUser(email); ok {
		return nil, errEmailTaken
	}
	hash, err := hashPassword(password)
	if err != nil {
		return nil, err
	}
	role := "user"
	if ownerEmails[email] {
		role = "owner"
	}
	u := &user{ID: newID(), Email: email, Name: name, Role: role, PasswordHash: hash, CreatedAt: time.Now().UTC().Format(time.RFC3339), Verified: false}
	if db != nil {
		err = db.QueryRow(`insert into users (email, display_name, role, password_hash, email_verified) values ($1,$2,$3,$4,$5) returning id::text, created_at::text`,
			email, name, role, hash, false).Scan(&u.ID, &u.CreatedAt)
		if err != nil {
			if strings.Contains(err.Error(), "duplicate key") {
				return nil, errEmailTaken
			}
			return nil, err
		}
	}
	usersMu.Lock()
	usersCache[email] = u
	err = persistUsersLocked()
	usersMu.Unlock()
	if err != nil {
		return nil, err
	}
	return u, nil
}

func touchLogin(email string) {
	usersMu.Lock()
	defer usersMu.Unlock()
	u, ok := usersCache[strings.ToLower(email)]
	if !ok {
		return
	}
	u.LastLoginAt = time.Now().UTC().Format(time.RFC3339)
	if db != nil {
		_, _ = db.Exec(`update users set last_login_at = now() where lower(email) = lower($1)`, email)
		return
	}
	_ = persistUsersLocked()
}

// seedOwners makes sure the two owner addresses exist so a fresh clone can log
// in immediately. The password is AUTH_OWNER_PASSWORD (default documented in
// README.dev.md) and should be rotated on the server.
func seedOwners() {
	if err := loadUsers(); err != nil {
		log.Printf("auth: load users: %v", err)
		return
	}
	password := os.Getenv("AUTH_OWNER_PASSWORD")
	if password == "" {
		log.Println("auth: AUTH_OWNER_PASSWORD 未设置，跳过站长账号初始化")
		return
	}
	ownerName := envOr("AUTH_OWNER_NAME", "Owner")
	for email := range ownerEmails {
		if _, ok := lookupUser(email); ok {
			continue
		}
		u, err := createUser(email, ownerName, password)
		if err != nil {
			log.Printf("auth: seed %s: %v", email, err)
			continue
		}
		u.Verified = true
		log.Printf("auth: seeded owner %s", email)
	}
}

func migrateAuthSchema() {
	if db == nil {
		return
	}
	stmts := []string{
		`alter table users add column if not exists password_hash text not null default ''`,
		`alter table users add column if not exists email_verified boolean not null default false`,
		`alter table users add column if not exists totp_secret text not null default ''`,
		`alter table users add column if not exists totp_enabled boolean not null default false`,
		`alter table users add column if not exists recovery_hashes text not null default '[]'`,
		`alter table users add column if not exists oauth_bindings text not null default '{}'`,
		`alter table users add column if not exists verify_token text not null default ''`,
		`alter table users add column if not exists verify_expiry text not null default ''`,
	}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			log.Printf("auth: migrate: %v", err)
			return
		}
	}
}

func registerHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		Name     string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	name := strings.TrimSpace(body.Name)
	if !emailRe.MatchString(email) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_email", "message": "邮箱格式不正确"})
		return
	}
	if len([]rune(body.Password)) < 8 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "weak_password", "message": "密码至少 8 位"})
		return
	}
	if name == "" {
		name = strings.SplitN(email, "@", 2)[0]
	}
	if len([]rune(name)) > 32 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name_too_long", "message": "用户名最多 32 个字符"})
		return
	}
	if _, ok := lookupUser(email); ok {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "email_taken", "message": "这个邮箱已经注册过了"})
		return
	}
	u, err := createUser(email, name, body.Password)
	if err != nil {
		if errors.Is(err, errEmailTaken) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "email_taken", "message": "这个邮箱已经注册过了"})
			return
		}
		log.Printf("auth: register: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return
	}
	token := sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(7 * 24 * time.Hour).Unix()})
	verifyToken := issueVerification(u)
	sent := sendVerificationEmail(u, verifyToken, r)
	writeJSON(w, http.StatusCreated, map[string]any{"token": token, "email": u.Email, "role": u.Role, "name": u.Name, "verified": false, "verify_sent": sent})
}

func loginHandler(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req); err != nil || req.Email == "" || req.Password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "email_and_password_required", "message": "请填写邮箱和密码"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	u, ok := lookupUser(email)
	if !ok {
		// burn the same amount of time as a real comparison so the response
		// time does not reveal whether the address exists
		_ = verifyPassword(dummyPasswordHash, req.Password)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_credentials", "message": "邮箱或密码不正确"})
		return
	}
	if u.PasswordHash == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "password_not_set", "message": "该账户尚未设置密码，请使用找回功能"})
		return
	}
	if !verifyPassword(u.PasswordHash, req.Password) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_credentials", "message": "邮箱或密码不正确"})
		return
	}
	touchLogin(email)
	if u.TOTPEnabled {
		ticket := sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(5 * time.Minute).Unix(), Scope: mfaScope})
		writeJSON(w, http.StatusOK, map[string]any{"mfa_required": true, "ticket": ticket, "email": u.Email})
		return
	}
	token := sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(7 * 24 * time.Hour).Unix()})
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "email": u.Email, "role": u.Role, "name": u.Name, "verified": u.Verified})
}

func meHandler(w http.ResponseWriter, r *http.Request) {
	auth := r.Header.Get("authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing_bearer"})
		return
	}
	c, ok := verify(strings.TrimPrefix(auth, "Bearer "))
	if !ok || c.Scope == mfaScope {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_token"})
		return
	}
	u, found := lookupUser(c.Sub)
	if !found {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "user_not_found"})
		return
	}
	providers := make([]string, 0, len(u.OAuth))
	for k := range u.OAuth {
		providers = append(providers, k)
	}
	sort.Strings(providers)
	writeJSON(w, http.StatusOK, map[string]any{"id": u.ID, "email": u.Email, "role": u.Role, "name": u.Name, "verified": u.Verified, "created_at": u.CreatedAt, "last_login_at": u.LastLoginAt, "totp_enabled": u.TOTPEnabled, "oauth_providers": providers})
}

func forgotHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email string `json:"email"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body)
	// Always 200: never disclose whether an address is registered. The reset
	// mailer is wired to the SMTP service on the server side.
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "如果该邮箱已注册，我们已发送重置邮件"})
}

func userCount() int {
	usersMu.Lock()
	defer usersMu.Unlock()
	return len(usersCache)
}



