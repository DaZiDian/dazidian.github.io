package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// site.go owns the "living" content that the site edits at runtime:
// guestbook messages, friend links, and friend applications. A single JSON
// document per collection keeps local development dependency-free; when
// DATABASE_URL is set these could be moved to Postgres without touching the
// HTTP contract.

type siteMessage struct {
	ID       string `json:"id"`
	Nickname string `json:"nickname"`
	Content  string `json:"content"`
	Date     string `json:"date"`
	Status   string `json:"status"` // approved | pending | rejected
	UA       string `json:"ua,omitempty"`
	IP       string `json:"ip,omitempty"`
	Location string `json:"location,omitempty"`
	Email    string `json:"email,omitempty"`
	Reply    string `json:"reply,omitempty"`
}

type friendLink struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	URL        string `json:"url"`
	Desc       string `json:"desc"`
	Logo       string `json:"logo"`
	Since      string `json:"since,omitempty"`
	OwnerEmail string `json:"owner_email,omitempty"` // 认领后写入，前端据此显示“管理”
	ClaimToken string `json:"claim_token,omitempty"`
	ClaimExp   string `json:"claim_expiry,omitempty"`
}

type friendApplication struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	URL     string `json:"url"`
	Desc    string `json:"desc"`
	Logo    string `json:"logo"`
	Email   string `json:"email"`
	Message string `json:"message"`
	Date    string `json:"date"`
	Status  string `json:"status"` // pending | approved | rejected
	UA      string `json:"ua,omitempty"`
	IP      string `json:"ip,omitempty"`
}

var (
	siteMu      sync.Mutex
	msgCache    []siteMessage
	friendCache []friendLink
	appCache    []friendApplication
)

func sitePath(name string) string {
	if p := os.Getenv("SITE_PATH"); p != "" {
		return filepath.Join(p, name)
	}
	return filepath.Join(filepath.Dir(contentPath()), name)
}

func loadSite() {
	siteMu.Lock()
	defer siteMu.Unlock()
	if msgCache == nil {
		msgCache = readJSON[[]siteMessage](sitePath("messages.json"), []siteMessage{})
	}
	if friendCache == nil {
		friendCache = readJSON[[]friendLink](sitePath("friends.json"), []friendLink{})
	}
	if appCache == nil {
		appCache = readJSON[[]friendApplication](sitePath("friend_apps.json"), []friendApplication{})
	}
}

func readJSON[T any](path string, fallback T) T {
	raw, err := os.ReadFile(path)
	if err != nil {
		return fallback
	}
	var out T
	if json.Unmarshal(raw, &out) != nil {
		return fallback
	}
	return out
}

func writeJSONFile(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func permissionSitePersist() {
	if err := writeJSONFile(sitePath("messages.json"), msgCache); err != nil {
		log.Printf("site: write messages.json: %v", err)
	}
	if err := writeJSONFile(sitePath("friends.json"), friendCache); err != nil {
		log.Printf("site: write friends.json: %v", err)
	}
	if err := writeJSONFile(sitePath("friend_apps.json"), appCache); err != nil {
		log.Printf("site: write friend_apps.json: %v", err)
	}
}

func clientIP(r *http.Request) string {
	if v := r.Header.Get("CF-Connecting-IP"); v != "" {
		return v
	}
	if v := r.Header.Get("X-Forwarded-For"); v != "" {
		return strings.Split(v, ",")[0]
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func siteID(prefix string) string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		return prefix + time.Now().UTC().Format("150405.000")
	}
	return prefix + hex.EncodeToString(b)
}

func siteToday() string { return time.Now().In(time.FixedZone("CST", 8*3600)).Format("2006-01-02") }

// --- messages -----------------------------------------------------------

func publicMessages(limit int) []siteMessage {
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	out := make([]siteMessage, 0, len(msgCache))
	for _, m := range msgCache {
		if m.Status == "approved" {
			out = append(out, m)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

func messagesHandler(w http.ResponseWriter, r *http.Request) {
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	all := make([]siteMessage, len(msgCache))
	copy(all, msgCache)

	owner := false
	if auth, ok := sessionUser(r); ok && auth != nil && auth.Role == "owner" {
		owner = true
	}
	if !owner {
		filtered := all[:0]
		for _, m := range all {
			if m.Status == "approved" {
				filtered = append(filtered, m)
			}
		}
		all = filtered
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].Date > all[j].Date })
	writeJSON(w, http.StatusOK, map[string]any{"messages": all, "count": len(all)})
}

func myMessagesHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	out := make([]siteMessage, 0, 8)
	for _, m := range msgCache {
		if strings.EqualFold(m.Email, auth.Email) {
			out = append(out, m)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	writeJSON(w, http.StatusOK, map[string]any{"messages": out, "count": len(out)})
}

func createMessageHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Nickname string    `json:"nickname"`
		Content  string    `json:"content"`
		Email    string    `json:"email"`
		Pow      *powProof `json:"pow"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	content := strings.TrimSpace(body.Content)
	if content == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content_required"})
		return
	}
	if len([]rune(content)) > 1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content_too_long"})
		return
	}
	nickname := strings.TrimSpace(body.Nickname)
	if nickname == "" {
		nickname = "游客"
	}
	status := "pending"
	isOwner := false
	if auth, ok := sessionUser(r); ok && auth != nil && auth.Role == "owner" {
		status = "approved"
		isOwner = true
	}
	if !isOwner {
		if code := verifyPow(r, body.Pow); code != "" {
			powError(w, code)
			return
		}
	}
	loadSite()
	siteMu.Lock()
	msg := siteMessage{
		ID:       siteID("m"),
		Nickname: nickname,
		Content:  content,
		Date:     siteToday(),
		Status:   status,
		UA:       r.UserAgent(),
		IP:       clientIP(r),
		Email:    strings.ToLower(strings.TrimSpace(body.Email)),
	}
	msgCache = append(msgCache, msg)
	permissionSitePersist()
	siteMu.Unlock()

	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "status": status, "message": msg})
}

func patchMessageHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil || auth.Role != "owner" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	id := r.PathValue("id")
	var body struct {
		Status string `json:"status"`
		Reply  string `json:"reply"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	for i := range msgCache {
		if msgCache[i].ID == id {
			if body.Status != "" {
				msgCache[i].Status = body.Status
			}
			if body.Reply != "" {
				msgCache[i].Reply = body.Reply
			}
			permissionSitePersist()
			writeJSON(w, http.StatusOK, msgCache[i])
			return
		}
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
}

func deleteMessageHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil || auth.Role != "owner" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	id := r.PathValue("id")
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	out := msgCache[:0]
	found := false
	for _, m := range msgCache {
		if m.ID == id {
			found = true
			continue
		}
		out = append(out, m)
	}
	msgCache = out
	if found {
		permissionSitePersist()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deleted": found})
}

// --- friends ------------------------------------------------------------

func friendsHandler(w http.ResponseWriter, r *http.Request) {
	loadSite()
	email := ""
	if u, ok := sessionUser(r); ok && u != nil {
		email = strings.ToLower(u.Email)
	}
	siteMu.Lock()
	type publicFriend struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		URL     string `json:"url"`
		Desc    string `json:"desc"`
		Logo    string `json:"logo"`
		Since   string `json:"since,omitempty"`
		Claimed bool   `json:"claimed"`
		Mine    bool   `json:"mine"`
	}
	friends := make([]publicFriend, 0, len(friendCache))
	for _, f := range friendCache {
		claimed := strings.TrimSpace(f.OwnerEmail) != ""
		friends = append(friends, publicFriend{
			ID: f.ID, Name: f.Name, URL: f.URL, Desc: f.Desc, Logo: f.Logo, Since: f.Since,
			Claimed: claimed,
			Mine:    claimed && email != "" && strings.EqualFold(f.OwnerEmail, email),
		})
	}
	apps := make([]friendApplication, 0)
	for _, a := range appCache {
		if a.Status == "approved" {
			a.Email = ""
			a.IP = ""
			apps = append(apps, a)
		}
	}
	siteMu.Unlock()
	sort.SliceStable(apps, func(i, j int) bool { return apps[i].Date > apps[j].Date })
	writeJSON(w, http.StatusOK, map[string]any{"friends": friends, "count": len(friends), "recent": apps})
}

func createApplicationHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name    string    `json:"name"`
		URL     string    `json:"url"`
		Desc    string    `json:"desc"`
		Logo    string    `json:"logo"`
		Email   string    `json:"email"`
		Message string    `json:"message"`
		Pow     *powProof `json:"pow"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	name := strings.TrimSpace(body.Name)
	url := strings.TrimSpace(body.URL)
	if name == "" || url == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name_and_url_required"})
		return
	}
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_url"})
		return
	}
	if len([]rune(strings.TrimSpace(body.Message))) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "message_too_long"})
		return
	}
	if _, isOwner := sessionUser(r); !isOwner {
		if code := verifyPow(r, body.Pow); code != "" {
			powError(w, code)
			return
		}
	}
	loadSite()
	siteMu.Lock()
	for _, a := range appCache {
		if strings.EqualFold(a.URL, url) && a.Status == "pending" {
			siteMu.Unlock()
			writeJSON(w, http.StatusConflict, map[string]string{"error": "duplicate_pending"})
			return
		}
	}
	app := friendApplication{
		ID:      siteID("a"),
		Name:    name,
		URL:     url,
		Desc:    strings.TrimSpace(body.Desc),
		Logo:    strings.TrimSpace(body.Logo),
		Email:   strings.ToLower(strings.TrimSpace(body.Email)),
		Message: strings.TrimSpace(body.Message),
		Date:    siteToday(),
		Status:  "pending",
		UA:      r.UserAgent(),
		IP:      clientIP(r),
	}
	appCache = append(appCache, app)
	permissionSitePersist()
	siteMu.Unlock()
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "application": app})
}

func applicationsHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil || auth.Role != "owner" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	loadSite()
	siteMu.Lock()
	out := make([]friendApplication, len(appCache))
	copy(out, appCache)
	siteMu.Unlock()
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	writeJSON(w, http.StatusOK, map[string]any{"applications": out, "count": len(out)})
}

func reviewApplicationHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil || auth.Role != "owner" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	id := r.PathValue("id")
	action := r.PathValue("action")
	if action != "approve" && action != "reject" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_action"})
		return
	}
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	for i := range appCache {
		if appCache[i].ID != id {
			continue
		}
		if action == "approve" {
			appCache[i].Status = "approved"
			exists := false
			for _, f := range friendCache {
				if strings.EqualFold(f.URL, appCache[i].URL) {
					exists = true
					break
				}
			}
			if !exists {
				friendCache = append(friendCache, friendLink{
					ID:    siteID("f"),
					Name:  appCache[i].Name,
					URL:   appCache[i].URL,
					Desc:  appCache[i].Desc,
					Logo:  appCache[i].Logo,
					Since: time.Now().UTC().Format("2006"),
				})
			}
		} else {
			appCache[i].Status = "rejected"
		}
		permissionSitePersist()
		writeJSON(w, http.StatusOK, appCache[i])
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
}

func statsHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil || auth.Role != "owner" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	loadSite()
	siteMu.Lock()
	pendingMsgs, pendingApps := 0, 0
	for _, m := range msgCache {
		if m.Status == "pending" {
			pendingMsgs++
		}
	}
	for _, a := range appCache {
		if a.Status == "pending" {
			pendingApps++
		}
	}
	friends := len(friendCache)
	msgs := len(msgCache)
	siteMu.Unlock()

	posts := readJSON[[]json.RawMessage](sitePath("posts.json"), nil)
	photos, categories := 0, 0
	cols := readJSON[map[string]any](sitePath("collections.json"), map[string]any{})
	if cats, ok := cols["categories"].([]any); ok {
		categories = len(cats)
		for _, c := range cats {
			if m, ok := c.(map[string]any); ok {
				if list, ok := m["photos"].([]any); ok {
					photos += len(list)
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"users":            userCount(),
		"posts":            len(posts),
		"messages":         msgs,
		"messages_pending": pendingMsgs,
		"friends":          friends,
		"apps_pending":     pendingApps,
		"collections":      categories,
		"photos":           photos,
	})
}



// myApplicationsHandler 只返回当前登录用户提交过的友链申请。
func myApplicationsHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	who := strings.ToLower(auth.Email)
	out := make([]friendApplication, 0, 4)
	for _, a := range appCache {
		if strings.EqualFold(a.Email, who) {
			out = append(out, a)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	writeJSON(w, http.StatusOK, map[string]any{"applications": out, "count": len(out)})
}

// --- 友链认领 ------------------------------------------------------------

func normURL(u string) string {
	u = strings.TrimSpace(strings.ToLower(u))
	u = strings.TrimRight(u, "/")
	return u
}

// claimFriendHandler 用申请时填写的邮箱发起认领，向该邮箱发确认链接。
func claimFriendHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email string `json:"email"`
		URL   string `json:"url"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	want := normURL(body.URL)
	if !emailRe.MatchString(email) || want == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "email_and_url_required", "message": "请填写申请时用的邮箱和站点地址"})
		return
	}
	loadSite()
	siteMu.Lock()
	allowed := false
	for _, a := range appCache {
		if a.Status == "approved" && strings.EqualFold(a.Email, email) && normURL(a.URL) == want {
			allowed = true
			break
		}
	}
	if !allowed {
		siteMu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_claimable", "message": "没有找到这个邮箱对应的已通过申请"})
		return
	}
	token := ""
	for i := range friendCache {
		if normURL(friendCache[i].URL) != want {
			continue
		}
		if friendCache[i].OwnerEmail != "" && !strings.EqualFold(friendCache[i].OwnerEmail, email) {
			siteMu.Unlock()
			writeJSON(w, http.StatusConflict, map[string]string{"error": "already_claimed", "message": "这条友链已经被其他人认领"})
			return
		}
		token = newVerifyToken()
		friendCache[i].ClaimToken = token
		friendCache[i].ClaimExp = time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)
		break
	}
	if token == "" {
		siteMu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "friend_not_found", "message": "这个站点还不在友链列表里"})
		return
	}
	permissionSitePersist()
	siteMu.Unlock()

	link := emailBase(r) + "/api/go/site/friends/claim/confirm?token=" + token
	m := mailerFromEnv()
	sent := false
	if m.configured() {
		if err := m.send(email, "认领你的友链 · "+siteCfg().Name, verificationHTML("朋友", link)); err != nil {
			log.Printf("site: send claim mail to %s: %v", email, err)
		} else {
			sent = true
			log.Printf("site: friend claim link for %s: %s", email, link)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "sent": sent, "to": email})
}

// confirmFriendClaimHandler 邮箱里的链接落到这里，绑定 owner_email 后回前端。
func confirmFriendClaimHandler(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" {
		http.Redirect(w, r, frontendBase()+"/#/friends?claimed=0", http.StatusFound)
		return
	}
	loadSite()
	siteMu.Lock()
	idx := -1
	for i := range friendCache {
		if friendCache[i].ClaimToken != "" && friendCache[i].ClaimToken == token {
			idx = i
			break
		}
	}
	if idx < 0 {
		siteMu.Unlock()
		http.Redirect(w, r, frontendBase()+"/#/friends?claimed=0", http.StatusFound)
		return
	}
	f := &friendCache[idx]
	if f.ClaimExp != "" {
		if exp, err := time.Parse(time.RFC3339, f.ClaimExp); err == nil && time.Now().After(exp) {
			f.ClaimToken, f.ClaimExp = "", ""
			permissionSitePersist()
			siteMu.Unlock()
			http.Redirect(w, r, frontendBase()+"/#/friends?claimed=expired", http.StatusFound)
			return
		}
	}
	// 认领邮箱来自已经通过审核的申请，重新取一次以确认。
	owner := ""
	for _, a := range appCache {
		if a.Status == "approved" && normURL(a.URL) == normURL(f.URL) {
			owner = strings.ToLower(a.Email)
			break
		}
	}
	if owner == "" {
		siteMu.Unlock()
		http.Redirect(w, r, frontendBase()+"/#/friends?claimed=0", http.StatusFound)
		return
	}
	f.OwnerEmail = owner
	f.ClaimToken, f.ClaimExp = "", ""
	permissionSitePersist()
	siteMu.Unlock()
	http.Redirect(w, r, frontendBase()+"/#/friends?claimed=1", http.StatusFound)
}

// updateFriendHandler 让认领者（或站长）修改自己那条友链的资料。
func updateFriendHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := sessionUser(r)
	if !ok || u == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "message": "请先登录"})
		return
	}
	id := r.PathValue("id")
	var body struct {
		Name string `json:"name"`
		URL  string `json:"url"`
		Desc string `json:"desc"`
		Logo string `json:"logo"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
		return
	}
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	for i := range friendCache {
		if friendCache[i].ID != id {
			continue
		}
		f := &friendCache[i]
		if u.Role != "owner" && !strings.EqualFold(f.OwnerEmail, u.Email) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden", "message": "这条友链还没有认领到你的账户"})
			return
		}
		if s := strings.TrimSpace(body.Name); s != "" {
			f.Name = s
		}
		if s := strings.TrimSpace(body.URL); s != "" {
			if !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_url"})
				return
			}
			f.URL = s
		}
		f.Desc = strings.TrimSpace(body.Desc)
		if s := strings.TrimSpace(body.Logo); s != "" {
			f.Logo = s
		}
		permissionSitePersist()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "friend": f})
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "friend_not_found"})
}


