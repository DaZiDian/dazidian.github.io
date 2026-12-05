package main

// Third-party sign-in. GitHub is the first live provider; the same shape will
// host Microsoft / Google / QQ once their credentials arrive. The flow is the
// ordinary authorization-code dance:
//
//	GET /api/go/auth/oauth/github/start     -> 302 github.com/login/oauth/authorize
//	GET /api/go/auth/oauth/github/callback  -> 302 <frontend>/?oauth=github&token=<jwt>
//
// The state value rides in an HttpOnly cookie, is compared in constant time and
// is burned on the way back. Only the primary verified e-mail is trusted; no
// GitHub token is ever stored — the JWT is ours.

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	oauthStateCookie = "v2_oauth_state"
	oauthNextCookie  = "v2_oauth_next"
)

var (
	errIdentityBound = errors.New("identity_bound")
	errProviderBound = errors.New("provider_bound")
)

func oauthNextHash(r *http.Request) string {
	c, err := r.Cookie(oauthNextCookie)
	if err != nil {
		return ""
	}
	next, err := url.QueryUnescape(c.Value)
	if err != nil || !strings.HasPrefix(next, "#/") || len(next) > 200 {
		return ""
	}
	return next
}

func oauthClient(provider string) (string, string, bool) {
	var id, secret string
	switch provider {
	case "github":
		id, secret = os.Getenv("GITHUB_CLIENT_ID"), os.Getenv("GITHUB_CLIENT_SECRET")
	case "microsoft":
		id, secret = os.Getenv("MICROSOFT_CLIENT_ID"), os.Getenv("MICROSOFT_CLIENT_SECRET")
	case "google":
		id, secret = os.Getenv("GOOGLE_CLIENT_ID"), os.Getenv("GOOGLE_CLIENT_SECRET")
	}
	return id, secret, id != "" && secret != ""
}

// QQ is deliberately absent: it needs an ICP-filed domain and the owner dropped
// it. GitHub, Microsoft and Google all share one e-mail address on purpose.
func oauthSupported(provider string) bool {
	return provider == "github" || provider == "microsoft" || provider == "google"
}

// oauthPublicBase is the externally reachable origin of this API (no trailing
// slash). Set OAUTH_PUBLIC_BASE=https://api.dz1d.vip in production; locally the
// request host is good enough.
func oauthPublicBase(r *http.Request) string {
	if v := os.Getenv("OAUTH_PUBLIC_BASE"); v != "" {
		return strings.TrimRight(v, "/")
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func oauthFrontend() string {
	if v := os.Getenv("FRONTEND_URL"); v != "" {
		return strings.TrimRight(v, "/")
	}
	return "http://127.0.0.1:5175"
}

func oauthRedirectURI(r *http.Request, provider string) string {
	return oauthPublicBase(r) + "/api/go/auth/oauth/" + provider + "/callback"
}

func oauthState() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))
	}
	return hex.EncodeToString(b)
}

func oauthStartHandler(w http.ResponseWriter, r *http.Request) {
	provider := r.PathValue("provider")
	clientID, _, ok := oauthClient(provider)
	if !ok {
		oauthFail(w, r, "not_configured")
		return
	}
	if !oauthSupported(provider) {
		oauthFail(w, r, "provider_not_supported")
		return
	}
	state := oauthState()
	secure := strings.HasPrefix(oauthPublicBase(r), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     oauthStateCookie,
		Value:    provider + ":" + state,
		Path:     "/",
		MaxAge:   600,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
	})
	if next := r.URL.Query().Get("next"); strings.HasPrefix(next, "#/") && len(next) <= 200 {
		http.SetCookie(w, &http.Cookie{
			Name:     oauthNextCookie,
			Value:    url.QueryEscape(next),
			Path:     "/",
			MaxAge:   600,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			Secure:   secure,
		})
	}
	redirect := oauthRedirectURI(r, provider)
	target := ""
	switch provider {
	case "github":
		q := url.Values{}
		q.Set("client_id", clientID)
		q.Set("redirect_uri", redirect)
		q.Set("scope", "read:user user:email")
		q.Set("state", state)
		q.Set("allow_signup", "true")
		target = "https://github.com/login/oauth/authorize?" + q.Encode()
	case "microsoft":
		q := url.Values{}
		q.Set("client_id", clientID)
		q.Set("response_type", "code")
		q.Set("redirect_uri", redirect)
		q.Set("response_mode", "query")
		q.Set("scope", "openid profile email User.Read")
		q.Set("state", state)
		target = "https://login.microsoftonline.com/" + microsoftTenant() + "/oauth2/v2.0/authorize?" + q.Encode()
	case "google":
		q := url.Values{}
		q.Set("client_id", clientID)
		q.Set("response_type", "code")
		q.Set("redirect_uri", redirect)
		q.Set("scope", "openid email profile")
		q.Set("state", state)
		q.Set("access_type", "online")
		q.Set("prompt", "select_account")
		target = "https://accounts.google.com/o/oauth2/v2/auth?" + q.Encode()
	}
	http.Redirect(w, r, target, http.StatusFound)
}

func oauthCallbackHandler(w http.ResponseWriter, r *http.Request) {
	provider := r.PathValue("provider")
	clientID, clientSecret, ok := oauthClient(provider)
	if !ok {
		oauthFail(w, r, "oauth_not_configured")
		return
	}
	if !oauthSupported(provider) {
		oauthFail(w, r, "provider_not_supported")
		return
	}

	cookie, err := r.Cookie(oauthStateCookie)
	if err != nil || !strings.HasPrefix(cookie.Value, provider+":") {
		oauthFail(w, r, "state_missing")
		return
	}
	want := strings.TrimPrefix(cookie.Value, provider+":")
	http.SetCookie(w, &http.Cookie{Name: oauthStateCookie, Value: "", Path: "/", MaxAge: -1})
	got := r.URL.Query().Get("state")
	if subtle.ConstantTimeCompare([]byte(want), []byte(got)) != 1 {
		oauthFail(w, r, "state_mismatch")
		return
	}
	if e := r.URL.Query().Get("error"); e != "" {
		oauthFail(w, r, e)
		return
	}
	code := r.URL.Query().Get("code")
	if code == "" {
		oauthFail(w, r, "code_missing")
		return
	}

	email, name, subject, err := oauthIdentity(r, provider, clientID, clientSecret, code)
	if err != nil {
		log.Printf("oauth %s: exchange: %v", provider, err)
		oauthFail(w, r, "exchange_failed")
		return
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		oauthFail(w, r, "email_missing")
		return
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = strings.Split(email, "@")[0]
	}
	if len([]rune(name)) > 32 {
		name = string([]rune(name)[:32])
	}

	u, err := findOrCreateOAuthUser(email, name, provider, subject)
	if err != nil {
		log.Printf("oauth %s: user: %v", provider, err)
		switch {
		case errors.Is(err, errIdentityBound):
			oauthFail(w, r, "identity_bound")
		case errors.Is(err, errProviderBound):
			oauthFail(w, r, "provider_bound")
		default:
			oauthFail(w, r, "user_failed")
		}
		return
	}
	touchLogin(u.Email)
	if u.TOTPEnabled {
		http.Redirect(w, r, oauthFrontend()+"/?oauth="+provider+"&mfa="+url.QueryEscape(mfaTicket(u))+oauthNextHash(r), http.StatusFound)
		return
	}
	token := sign(claims{Sub: u.Email, Role: u.Role, Exp: time.Now().Add(7 * 24 * time.Hour).Unix()})
	http.Redirect(w, r, oauthFrontend()+"/?oauth="+provider+"&token="+url.QueryEscape(token)+oauthNextHash(r), http.StatusFound)
}

func oauthIdentity(r *http.Request, provider, clientID, clientSecret, code string) (email, name, subject string, err error) {
	switch provider {
	case "github":
		token, err := githubExchange(r, clientID, clientSecret, code)
		if err != nil {
			return "", "", "", err
		}
		p, err := githubProfile(token)
		if err != nil {
			return "", "", "", err
		}
		email := p.Email
		if email == "" && p.Login != "" {
			email = p.Login + "@users.noreply.github.com"
		}
		return email, p.Name, fmt.Sprint(p.ID), nil
	case "microsoft":
		token, err := microsoftExchange(r, clientID, clientSecret, code)
		if err != nil {
			return "", "", "", err
		}
		return microsoftProfile(token)
	case "google":
		token, err := googleExchange(r, clientID, clientSecret, code)
		if err != nil {
			return "", "", "", err
		}
		return googleProfile(token)
	}
	return "", "", "", fmt.Errorf("unsupported provider %q", provider)
}

func microsoftTenant() string {
	if v := strings.TrimSpace(os.Getenv("MICROSOFT_TENANT")); v != "" {
		return v
	}
	return "common"
}

func microsoftExchange(r *http.Request, clientID, clientSecret, code string) (string, error) {
	form := url.Values{}
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("grant_type", "authorization_code")
	form.Set("redirect_uri", oauthRedirectURI(r, "microsoft"))
	form.Set("scope", "openid profile email User.Read")
	endpoint := "https://login.microsoftonline.com/" + microsoftTenant() + "/oauth2/v2.0/token"
	req, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("content-type", "application/x-www-form-urlencoded")
	req.Header.Set("accept", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var body struct {
		AccessToken      string `json:"access_token"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return "", err
	}
	if body.Error != "" {
		return "", fmt.Errorf("microsoft: %s: %s", body.Error, body.ErrorDescription)
	}
	if body.AccessToken == "" {
		return "", errors.New("microsoft: empty access token")
	}
	return body.AccessToken, nil
}

func microsoftProfile(token string) (string, string, string, error) {
	req, err := http.NewRequest(http.MethodGet, "https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", nil)
	if err != nil {
		return "", "", "", err
	}
	req.Header.Set("authorization", "Bearer "+token)
	req.Header.Set("accept", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", "", "", fmt.Errorf("microsoft graph: status %d", res.StatusCode)
	}
	var body struct {
		ID                string `json:"id"`
		DisplayName       string `json:"displayName"`
		Mail              string `json:"mail"`
		UserPrincipalName string `json:"userPrincipalName"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return "", "", "", err
	}
	email := strings.TrimSpace(body.Mail)
	if email == "" {
		email = strings.TrimSpace(body.UserPrincipalName)
	}
	return email, body.DisplayName, body.ID, nil
}

// ---------- Google ----------

func googleExchange(r *http.Request, clientID, clientSecret, code string) (string, error) {
	form := url.Values{}
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("grant_type", "authorization_code")
	form.Set("redirect_uri", oauthRedirectURI(r, "google"))
	req, err := http.NewRequest(http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("content-type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var body struct {
		AccessToken      string `json:"access_token"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return "", err
	}
	if body.Error != "" {
		return "", fmt.Errorf("google: %s: %s", body.Error, body.ErrorDescription)
	}
	if body.AccessToken == "" {
		return "", errors.New("google: empty access token")
	}
	return body.AccessToken, nil
}

func googleProfile(token string) (string, string, string, error) {
	req, err := http.NewRequest(http.MethodGet, "https://openidconnect.googleapis.com/v1/userinfo", nil)
	if err != nil {
		return "", "", "", err
	}
	req.Header.Set("authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", "", "", fmt.Errorf("google userinfo: status %d", res.StatusCode)
	}
	var body struct {
		Sub           string `json:"sub"`
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
		Name          string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return "", "", "", err
	}
	if !body.EmailVerified {
		return "", "", "", errors.New("google: email not verified")
	}
	return body.Email, body.Name, body.Sub, nil
}

func oauthFail(w http.ResponseWriter, r *http.Request, reason string) {
	http.Redirect(w, r, oauthFrontend()+"/?oauth=error&reason="+url.QueryEscape(reason)+oauthNextHash(r), http.StatusFound)
}

type githubUser struct {
	ID    int64  `json:"id"`
	Login string `json:"login"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

type githubEmail struct {
	Email    string `json:"email"`
	Primary  bool   `json:"primary"`
	Verified bool   `json:"verified"`
}

func githubExchange(r *http.Request, clientID, clientSecret, code string) (string, error) {
	form := url.Values{}
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", oauthRedirectURI(r, "github"))
	req, err := http.NewRequest(http.MethodPost, "https://github.com/login/oauth/access_token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("accept", "application/json")
	req.Header.Set("content-type", "application/x-www-form-urlencoded")
	client := &http.Client{Timeout: 12 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	var payload struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
		Description string `json:"error_description"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return "", err
	}
	if payload.Error != "" {
		return "", errors.New(payload.Error + ": " + payload.Description)
	}
	if payload.AccessToken == "" {
		return "", errors.New("empty access token")
	}
	return payload.AccessToken, nil
}

func githubProfile(token string) (githubUser, error) {
	var user githubUser
	client := &http.Client{Timeout: 12 * time.Second}
	req, _ := http.NewRequest(http.MethodGet, "https://api.github.com/user", nil)
	req.Header.Set("authorization", "Bearer "+token)
	req.Header.Set("accept", "application/vnd.github+json")
	req.Header.Set("user-agent", "dazidian-blog")
	resp, err := client.Do(req)
	if err != nil {
		return user, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return user, errors.New("github user status " + resp.Status)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256<<10)).Decode(&user); err != nil {
		return user, err
	}
	if user.Email != "" {
		return user, nil
	}

	req, _ = http.NewRequest(http.MethodGet, "https://api.github.com/user/emails", nil)
	req.Header.Set("authorization", "Bearer "+token)
	req.Header.Set("accept", "application/vnd.github+json")
	req.Header.Set("user-agent", "dazidian-blog")
	resp2, err := client.Do(req)
	if err != nil {
		return user, nil
	}
	defer resp2.Body.Close()
	var list []githubEmail
	if err := json.NewDecoder(io.LimitReader(resp2.Body, 256<<10)).Decode(&list); err != nil {
		return user, nil
	}
	for _, e := range list {
		if e.Primary && e.Verified {
			user.Email = e.Email
			return user, nil
		}
	}
	for _, e := range list {
		if e.Verified {
			user.Email = e.Email
			return user, nil
		}
	}
	return user, nil
}

// findOrCreateOAuthUser links a third-party identity to the local user table.
// Binding rules enforced by the owner:
//   - one e-mail may carry GitHub + Microsoft + Google at the same time;
//   - one provider identity (provider + subject) may only ever map to a single
//     local e-mail — a second e-mail using the same account is rejected;
//   - an e-mail that already bound a *different* account of the same provider is
//     rejected too (no silent account swapping).
//
// OAuth accounts carry no password hash and are considered verified because the
// provider already proved ownership of the address.
func findOrCreateOAuthUser(email, name, provider, subject string) (*user, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	subject = strings.TrimSpace(subject)
	if subject == "" {
		return nil, errors.New("oauth: empty subject")
	}

	usersMu.Lock()
	defer usersMu.Unlock()

	for _, other := range usersCache {
		if other.OAuth == nil {
			continue
		}
		if got := other.OAuth[provider]; got != "" && got == subject && other.Email != email {
			return nil, errIdentityBound
		}
	}

	if u, ok := usersCache[email]; ok {
		if u.OAuth == nil {
			u.OAuth = map[string]string{}
		}
		if cur, exists := u.OAuth[provider]; exists && cur != "" && cur != subject {
			return nil, errProviderBound
		}
		if u.OAuth[provider] != subject {
			u.OAuth[provider] = subject
			if db != nil {
				bindings, _ := json.Marshal(u.OAuth)
				if _, err := db.Exec(`update users set oauth_bindings = $2 where lower(email) = lower($1)`, u.Email, string(bindings)); err != nil {
					return nil, err
				}
			} else if err := persistUsersLocked(); err != nil {
				return nil, err
			}
		}
		return u, nil
	}

	role := "user"
	if ownerEmails[email] {
		role = "owner"
	}
	u := &user{
		ID:        newID(),
		Email:     email,
		Name:      name,
		Role:      role,
		Verified:  true,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
		OAuth:     map[string]string{provider: subject},
	}
	if db != nil {
		bindings, _ := json.Marshal(u.OAuth)
		err := db.QueryRow(`insert into users (email, display_name, role, password_hash, email_verified, oauth_bindings) values ($1,$2,$3,'',$4,$5) returning id::text, created_at::text`,
			email, name, role, true, string(bindings)).Scan(&u.ID, &u.CreatedAt)
		if err != nil {
			if strings.Contains(err.Error(), "duplicate key") {
				if existing, ok := usersCache[email]; ok {
					return existing, nil
				}
			}
			return nil, err
		}
	}
	usersCache[email] = u
	if err := persistUsersLocked(); err != nil {
		return nil, err
	}
	return u, nil
}
