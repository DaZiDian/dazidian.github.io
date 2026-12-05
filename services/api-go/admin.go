package main

import (
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// 控制台的「用户」与「设置」两块真实数据源。两者都只给 owner。

type consoleUser struct {
	Email       string `json:"email"`
	Name        string `json:"name"`
	Role        string `json:"role"`
	Verified    bool   `json:"verified"`
	CreatedAt   string `json:"created_at"`
	LastLoginAt string `json:"last_login_at,omitempty"`
	TOTPEnabled bool   `json:"totp_enabled"`
}

func siteUsersHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	if err := loadUsers(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	usersMu.Lock()
	list := make([]consoleUser, 0, len(usersCache))
	for _, u := range usersCache {
		list = append(list, consoleUser{
			Email:       u.Email,
			Name:        u.Name,
			Role:        u.Role,
			Verified:    u.Verified,
			CreatedAt:   u.CreatedAt,
			LastLoginAt: u.LastLoginAt,
			TOTPEnabled: u.TOTPEnabled,
		})
	}
	usersMu.Unlock()
	sort.Slice(list, func(i, j int) bool { return list[i].CreatedAt < list[j].CreatedAt })
	writeJSON(w, http.StatusOK, map[string]any{"users": list, "count": len(list)})
}

func siteMetaHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	m := mailerFromEnv()
	mode := "json"
	if db != nil {
		mode = "postgres"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version": "2.0.0",
		"mode":    mode,
		"paths": map[string]string{
			"content":     contentPath(),
			"users":       usersPath(),
			"collections": collectionsPath(),
			"site":        filepath.Dir(sitePath("messages.json")),
		},
		"frontend": defaultStr(strings.TrimSpace(os.Getenv("FRONTEND_URL")), "http://localhost:5175"),
		"api_base": defaultStr(strings.TrimSpace(os.Getenv("APP_API_BASE")), "通过请求 Host 推导"),
		"smtp": map[string]any{
			"configured": m.configured(),
			"host":       m.Host,
			"port":       m.Port,
			"user":       m.User,
			"from":       m.From,
			"name":       m.Name,
		},
	})
}

