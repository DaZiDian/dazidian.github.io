package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type claims struct {
	Sub   string `json:"sub"`
	Role  string `json:"role"`
	Exp   int64  `json:"exp"`
	Scope string `json:"scope,omitempty"` // "mfa" marks a short-lived second-factor ticket
}

var ownerEmails = ownerEmailSet()

var contentMu sync.Mutex

var db *sql.DB

func secret() []byte {
	if s := os.Getenv("AUTH_SECRET"); s != "" {
		return []byte(s)
	}
	return []byte("dev-only-change-me")
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func sign(c claims) string {
	header := b64([]byte(`{"alg":"HS256","typ":"JWT"}`))
	body, _ := json.Marshal(c)
	unsigned := header + "." + b64(body)
	mac := hmac.New(sha256.New, secret())
	mac.Write([]byte(unsigned))
	return unsigned + "." + b64(mac.Sum(nil))
}

func verify(token string) (claims, bool) {
	var c claims
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return c, false
	}
	unsigned := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, secret())
	mac.Write([]byte(unsigned))
	want := b64(mac.Sum(nil))
	if !hmac.Equal([]byte(want), []byte(parts[2])) {
		return c, false
	}
	body, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(body, &c) != nil || c.Exp < time.Now().Unix() {
		return c, false
	}
	return c, true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("access-control-allow-origin", "*")
		w.Header().Set("access-control-allow-methods", "GET, POST, PATCH, DELETE, OPTIONS")
		w.Header().Set("access-control-allow-headers", "content-type, authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func requireOwner(w http.ResponseWriter, r *http.Request) bool {
	auth := r.Header.Get("authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing_bearer"})
		return false
	}
	c, ok := verify(strings.TrimPrefix(auth, "Bearer "))
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_token"})
		return false
	}
	if c.Role != "owner" {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "owner_required"})
		return false
	}
	if c.Scope == mfaScope {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "mfa_ticket_not_a_session"})
		return false
	}
	return true
}

func contentPath() string {
	if p := os.Getenv("CONTENT_PATH"); p != "" {
		return p
	}
	return filepath.Join("..", "..", "data", "content.json")
}

func loadContent() (map[string]any, error) {
	raw, err := os.ReadFile(contentPath())
	if err != nil {
		return nil, err
	}
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, err
	}
	return root, nil
}

func saveContent(root map[string]any) error {
	raw, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return err
	}
	path := contentPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(raw, '\n'), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

type adminPost struct {
	ID      int64    `json:"id"`
	Slug    string   `json:"slug"`
	Title   string   `json:"title"`
	Content string   `json:"content"`
	Excerpt string   `json:"excerpt"`
	Tags    []string `json:"tags"`
	Status  string   `json:"status"`
	Date    string   `json:"date"`
	Read    int      `json:"read"`
}

type postInput struct {
	Slug    string   `json:"slug"`
	Title   string   `json:"title"`
	Content string   `json:"content"`
	Excerpt string   `json:"excerpt"`
	Tags    []string `json:"tags"`
	Status  string   `json:"status"`
	Date    string   `json:"date"`
	Read    int      `json:"read"`
}

type postPatch struct {
	Title   *string   `json:"title"`
	Content *string   `json:"content"`
	Excerpt *string   `json:"excerpt"`
	Tags    *[]string `json:"tags"`
	Status  *string   `json:"status"`
	Date    *string   `json:"date"`
	Read    *int      `json:"read"`
}

func validStatus(value string) bool {
	return value == "draft" || value == "published"
}

func validSlug(value string) bool {
	if value == "" || len(value) > 120 {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			continue
		}
		return false
	}
	return true
}

func validDate(value string) bool {
	if value == "" {
		return true
	}
	_, err := time.Parse("2006-01-02", value)
	return err == nil
}

func tagsJSON(tags []string) string {
	raw, _ := json.Marshal(tags)
	return string(raw)
}

func adminListPosts(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	if db == nil {
		root, err := loadContent()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"posts": root["posts"], "store": "json"})
		return
	}

	rows, err := db.QueryContext(r.Context(),
		`select id, slug, title, content, excerpt, coalesce(array_to_json(tags)::text, '[]'),
		        status, published_on::text, read_minutes
		 from posts order by published_on desc, id desc`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_query_failed"})
		return
	}
	defer rows.Close()

	items := make([]adminPost, 0)
	for rows.Next() {
		var item adminPost
		var tags string
		if err := rows.Scan(&item.ID, &item.Slug, &item.Title, &item.Content, &item.Excerpt, &tags, &item.Status, &item.Date, &item.Read); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_scan_failed"})
			return
		}
		_ = json.Unmarshal([]byte(tags), &item.Tags)
		if item.Tags == nil {
			item.Tags = []string{}
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_rows_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"posts": items, "store": "postgres"})
}

func adminCreatePost(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var body postInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	body.Slug = strings.TrimSpace(body.Slug)
	body.Title = strings.TrimSpace(body.Title)
	body.Excerpt = strings.TrimSpace(body.Excerpt)
	if !validSlug(body.Slug) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_slug"})
		return
	}
	if body.Title == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "title_required"})
		return
	}
	if body.Status == "" {
		body.Status = "draft"
	}
	if !validStatus(body.Status) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_status"})
		return
	}
	if !validDate(body.Date) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_date"})
		return
	}
	if body.Read < 1 {
		body.Read = 3
	}
	if body.Tags == nil {
		body.Tags = []string{}
	}

	if db != nil {
		var id int64
		err := db.QueryRowContext(r.Context(),
			`insert into posts (id, slug, title, content, excerpt, tags, status, published_on, read_minutes)
			 select coalesce(max(id), 0) + 1, $1, $2, $3, $4,
			        array(select json_array_elements_text($5::json)),
			        $6, case when $7 = '' then current_date else $7::date end, $8
			 from posts returning id`,
			body.Slug, body.Title, body.Content, body.Excerpt, tagsJSON(body.Tags), body.Status, body.Date, body.Read,
		).Scan(&id)
		if err != nil {
			if strings.Contains(strings.ToLower(err.Error()), "duplicate key") {
				writeJSON(w, http.StatusConflict, map[string]string{"error": "slug_exists"})
				return
			}
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_write_failed"})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "id": id, "slug": body.Slug, "store": "postgres"})
		return
	}

	contentMu.Lock()
	defer contentMu.Unlock()
	root, err := loadContent()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_unavailable"})
		return
	}
	posts, _ := root["posts"].([]any)
	for _, item := range posts {
		if post, ok := item.(map[string]any); ok && post["slug"] == body.Slug {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "slug_exists"})
			return
		}
	}
	var maxID int64
	for _, item := range posts {
		if post, ok := item.(map[string]any); ok {
			if id, ok := post["id"].(float64); ok && int64(id) > maxID {
				maxID = int64(id)
			}
		}
	}
	if body.Date == "" {
		body.Date = time.Now().Format("2006-01-02")
	}
	post := map[string]any{
		"id": maxID + 1, "slug": body.Slug, "title": body.Title, "content": body.Content,
		"excerpt": body.Excerpt, "tags": body.Tags, "status": body.Status,
		"date": body.Date, "read": body.Read,
	}
	posts = append(posts, post)
	root["posts"] = posts
	if err := saveContent(root); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_write_failed"})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "id": maxID + 1, "slug": body.Slug, "store": "json"})
}

func adminUpdatePost(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	slug := r.PathValue("slug")
	var body postPatch
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	if body.Status != nil && !validStatus(*body.Status) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_status"})
		return
	}
	if body.Date != nil && !validDate(*body.Date) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_date"})
		return
	}
	if body.Title != nil && strings.TrimSpace(*body.Title) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "title_required"})
		return
	}

	if db != nil {
		var item adminPost
		var tags string
		err := db.QueryRowContext(r.Context(),
			`select id, slug, title, content, excerpt, coalesce(array_to_json(tags)::text, '[]'),
			        status, published_on::text, read_minutes
			 from posts where slug = $1`, slug,
		).Scan(&item.ID, &item.Slug, &item.Title, &item.Content, &item.Excerpt, &tags, &item.Status, &item.Date, &item.Read)
		if err == sql.ErrNoRows {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "post_not_found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_query_failed"})
			return
		}
		_ = json.Unmarshal([]byte(tags), &item.Tags)
		if item.Tags == nil {
			item.Tags = []string{}
		}
		if body.Title != nil {
			item.Title = strings.TrimSpace(*body.Title)
		}
		if body.Content != nil {
			item.Content = *body.Content
		}
		if body.Excerpt != nil {
			item.Excerpt = strings.TrimSpace(*body.Excerpt)
		}
		if body.Tags != nil {
			item.Tags = *body.Tags
		}
		if body.Status != nil {
			item.Status = *body.Status
		}
		if body.Date != nil && *body.Date != "" {
			item.Date = *body.Date
		}
		if body.Read != nil && *body.Read > 0 {
			item.Read = *body.Read
		}
		if item.Title == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "title_required"})
			return
		}
		if _, err := db.ExecContext(r.Context(),
			`update posts set title = $1, content = $2, excerpt = $3,
			 tags = array(select json_array_elements_text($4::json)),
			 status = $5, published_on = $6::date, read_minutes = $7, updated_at = now()
			 where slug = $8`,
			item.Title, item.Content, item.Excerpt, tagsJSON(item.Tags), item.Status, item.Date, item.Read, slug,
		); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_write_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "slug": item.Slug, "store": "postgres"})
		return
	}

	contentMu.Lock()
	defer contentMu.Unlock()
	root, err := loadContent()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_unavailable"})
		return
	}
	posts, _ := root["posts"].([]any)
	found := false
	for _, entry := range posts {
		post, ok := entry.(map[string]any)
		if !ok || post["slug"] != slug {
			continue
		}
		if body.Title != nil {
			post["title"] = strings.TrimSpace(*body.Title)
		}
		if body.Content != nil {
			post["content"] = *body.Content
		}
		if body.Excerpt != nil {
			post["excerpt"] = strings.TrimSpace(*body.Excerpt)
		}
		if body.Tags != nil {
			post["tags"] = *body.Tags
		}
		if body.Status != nil {
			post["status"] = *body.Status
		}
		if body.Date != nil && *body.Date != "" {
			post["date"] = *body.Date
		}
		if body.Read != nil && *body.Read > 0 {
			post["read"] = *body.Read
		}
		found = true
		break
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "post_not_found"})
		return
	}
	if err := saveContent(root); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "slug": slug, "store": "json"})
}

func adminDeleteMessage(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	index, err := strconv.Atoi(r.PathValue("index"))
	if err != nil || index < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_index"})
		return
	}

	if db != nil {
		result, err := db.ExecContext(r.Context(), `delete from messages where id = $1`, int64(index))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_write_failed"})
			return
		}
		affected, _ := result.RowsAffected()
		if affected == 0 {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "message_not_found"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": index, "store": "postgres"})
		return
	}

	contentMu.Lock()
	defer contentMu.Unlock()
	root, err := loadContent()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_unavailable"})
		return
	}
	messages, _ := root["messages"].([]any)
	if index >= len(messages) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "message_not_found"})
		return
	}
	removed := messages[index]
	root["messages"] = append(messages[:index], messages[index+1:]...)
	if err := saveContent(root); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": removed})
}

func adminDeleteFriend(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	url := r.URL.Query().Get("url")
	if url == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "url_required"})
		return
	}

	if db != nil {
		result, err := db.ExecContext(r.Context(), `delete from friends where url = $1`, url)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_write_failed"})
			return
		}
		affected, _ := result.RowsAffected()
		if affected == 0 {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "friend_not_found"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "url": url, "store": "postgres"})
		return
	}

	contentMu.Lock()
	defer contentMu.Unlock()
	root, err := loadContent()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_unavailable"})
		return
	}
	friends, _ := root["friends"].([]any)
	next := make([]any, 0, len(friends))
	removed := false
	for _, item := range friends {
		friend, ok := item.(map[string]any)
		if ok && friend["url"] == url {
			removed = true
			continue
		}
		next = append(next, item)
	}
	if !removed {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "friend_not_found"})
		return
	}
	root["friends"] = next
	if err := saveContent(root); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "content_write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "url": url})
}

func main() {
	if _, err := loadContent(); err != nil {
		if os.Getenv("DATABASE_URL") == "" {
			log.Fatal(errors.New("cannot load content: " + err.Error()))
		}
		log.Printf("content snapshot unavailable, using Postgres only: %v", err)
	}

	if url := os.Getenv("DATABASE_URL"); url != "" {
		opened, err := sql.Open("pgx", url)
		if err != nil {
			log.Fatal("open postgres: ", err)
		}
		if err := opened.Ping(); err != nil {
			log.Fatal("ping postgres: ", err)
		}
		db = opened
		defer db.Close()
		log.Println("postgres: connected")
	} else {
		log.Println("postgres: not configured, using content.json")
	}

	migrateAuthSchema()
	seedOwners()
	loadSite()
	startFriendHealthLoop()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/go/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": "dazidian-auth", "version": "0.2.0"})
	})

	mux.HandleFunc("POST /api/go/auth/register", registerHandler)
	mux.HandleFunc("POST /api/go/auth/login", loginHandler)
	mux.HandleFunc("GET /api/go/auth/me", meHandler)
	mux.HandleFunc("POST /api/go/auth/forgot", forgotHandler)
	mux.HandleFunc("GET /api/go/auth/email/verify", verifyEmailHandler)
	mux.HandleFunc("POST /api/go/auth/email/resend", resendVerifyHandler)
	mux.HandleFunc("GET /api/go/auth/2fa/status", twoFAStatusHandler)
	mux.HandleFunc("POST /api/go/auth/2fa/setup", twoFASetupHandler)
	mux.HandleFunc("POST /api/go/auth/2fa/enable", twoFAEnableHandler)
	mux.HandleFunc("POST /api/go/auth/2fa/disable", twoFADisableHandler)
	mux.HandleFunc("POST /api/go/auth/2fa/verify", twoFAVerifyHandler)
	mux.HandleFunc("GET /api/go/auth/oauth/{provider}/start", oauthStartHandler)
	mux.HandleFunc("GET /api/go/auth/oauth/{provider}/callback", oauthCallbackHandler)
	mux.HandleFunc("POST /api/go/notify/test", notifyTestHandler)
	mux.HandleFunc("GET /api/go/collections", collectionsHandler)
	mux.HandleFunc("POST /api/go/collections/categories", createCategoryHandler)
	mux.HandleFunc("PATCH /api/go/collections/categories/{id}", patchCategoryHandler)
	mux.HandleFunc("DELETE /api/go/collections/categories/{id}", deleteCategoryHandler)
	mux.HandleFunc("POST /api/go/collections/photos", createPhotoHandler)
	mux.HandleFunc("PATCH /api/go/collections/photos/{id}", patchPhotoHandler)
	mux.HandleFunc("DELETE /api/go/collections/photos/{id}", deletePhotoHandler)
	mux.HandleFunc("POST /api/go/messages", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Nickname string `json:"nickname"`
			Content  string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len([]rune(strings.TrimSpace(body.Content))) == 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content_required"})
			return
		}
		if len([]rune(body.Content)) > 1024 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content_too_long"})
			return
		}
		nickname := strings.TrimSpace(body.Nickname)
		if nickname == "" {
			nickname = "游客"
		}
		if db != nil {
			if _, err := db.ExecContext(r.Context(),
				`insert into messages (nickname, content, published_on, status)
				 values ($1, $2, current_date, 'pending')`, nickname, body.Content); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db_write_failed"})
				return
			}
			writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "moderation": "pending", "store": "postgres"})
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "moderation": "pending"})
	})

	mux.HandleFunc("GET /api/go/admin/posts", adminListPosts)
	mux.HandleFunc("POST /api/go/admin/posts", adminCreatePost)
	mux.HandleFunc("PATCH /api/go/admin/posts/{slug}", adminUpdatePost)
	mux.HandleFunc("DELETE /api/go/admin/messages/{index}", adminDeleteMessage)
	mux.HandleFunc("DELETE /api/go/admin/friends", adminDeleteFriend)

	mux.HandleFunc("GET /api/go/site/messages", messagesHandler)
	mux.HandleFunc("GET /api/go/site/messages/mine", myMessagesHandler)
	mux.HandleFunc("POST /api/go/site/pow", powChallengeHandler)
	mux.HandleFunc("POST /api/go/site/messages", createMessageHandler)
	mux.HandleFunc("PATCH /api/go/site/messages/{id}", patchMessageHandler)
	mux.HandleFunc("DELETE /api/go/site/messages/{id}", deleteMessageHandler)
	mux.HandleFunc("GET /api/go/site/friends", friendsHandler)
	mux.HandleFunc("GET /api/go/site/friends/health", friendsHealthHandler)
	mux.HandleFunc("POST /api/go/site/friends/health", friendsHealthHandler)
	mux.HandleFunc("POST /api/go/site/friends/applications", createApplicationHandler)
	mux.HandleFunc("GET /api/go/site/applications", applicationsHandler)
	mux.HandleFunc("GET /api/go/site/applications/mine", myApplicationsHandler)
	mux.HandleFunc("GET /api/go/site/likes", likesHandler)
	mux.HandleFunc("GET /api/go/site/likes/mine", myLikesHandler)
	mux.HandleFunc("POST /api/go/site/likes", toggleLikeHandler)
	mux.HandleFunc("POST /api/go/site/applications/{id}/{action}", reviewApplicationHandler)
	mux.HandleFunc("GET /api/go/site/stats", statsHandler)
	mux.HandleFunc("GET /api/go/site/users", siteUsersHandler)
	mux.HandleFunc("GET /api/go/site/meta", siteMetaHandler)
	mux.HandleFunc("GET /api/go/site/config", siteConfigHandler)
	mux.HandleFunc("GET /api/go/site/settings", settingsHandler)
	mux.HandleFunc("PUT /api/go/site/settings", updateSettingsHandler)

	mux.HandleFunc("POST /api/go/auth/password", changePasswordHandler)
	mux.HandleFunc("PATCH /api/go/auth/profile", updateProfileHandler)
	mux.HandleFunc("POST /api/go/auth/email/change", requestEmailChangeHandler)
	mux.HandleFunc("GET /api/go/auth/email/change/verify", verifyEmailChangeHandler)
	mux.HandleFunc("POST /api/go/site/friends/claim", claimFriendHandler)
	mux.HandleFunc("GET /api/go/site/friends/claim/confirm", confirmFriendClaimHandler)
	mux.HandleFunc("PATCH /api/go/site/friends/{id}", updateFriendHandler)

	mux.HandleFunc("GET /api/go/site/music", musicHandler)
	mux.HandleFunc("POST /api/go/admin/music", adminCreateSong)
	mux.HandleFunc("PATCH /api/go/admin/music/{id}", adminUpdateSong)
	mux.HandleFunc("DELETE /api/go/admin/music/{id}", adminDeleteSong)
	mux.HandleFunc("GET /api/go/site/playlists", myPlaylistsHandler)
	mux.HandleFunc("POST /api/go/site/playlists", createPlaylistHandler)
	mux.HandleFunc("GET /api/go/site/playlists/{id}", playlistDetailHandler)
	mux.HandleFunc("PATCH /api/go/site/playlists/{id}", renamePlaylistHandler)
	mux.HandleFunc("DELETE /api/go/site/playlists/{id}", deletePlaylistHandler)
	mux.HandleFunc("POST /api/go/site/playlists/{id}/songs", addPlaylistSongHandler)
	mux.HandleFunc("DELETE /api/go/site/playlists/{id}/songs/{songId}", removePlaylistSongHandler)
	mux.HandleFunc("GET /api/go/auth/oauth/providers", oauthProvidersHandler)

	handler := withCORS(mux)
	log.Println("dazidian-auth listening on http://127.0.0.1:8788")
	if err := http.ListenAndServe("127.0.0.1:8788", handler); err != nil {
		log.Fatal(err)
	}
}


