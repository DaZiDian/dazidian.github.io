package main

import (
	"encoding/json"
	"net/http"
	"os"
	"sync"
)

// 站点设置：标题 / 描述 / 备案号 / 页脚留言，落 data/settings.json。

type siteSettings struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	ICP         string `json:"icp"`
	Footer      string `json:"footer"`
}

var (
	settingsMu    sync.Mutex
	settingsCache *siteSettings
)

func settingsPath() string { return sitePath("settings.json") }

func defaultSettings() siteSettings {
	return siteSettings{
		Title:       siteCfg().Name,
		Description: siteCfg().Tagline,
		ICP:         siteCfg().ICP,
		Footer:      siteCfg().Tagline,
	}
}

func loadSettings() siteSettings {
	settingsMu.Lock()
	defer settingsMu.Unlock()
	if settingsCache != nil {
		return *settingsCache
	}
	out := defaultSettings()
	if raw, err := os.ReadFile(settingsPath()); err == nil {
		var saved siteSettings
		if json.Unmarshal(raw, &saved) == nil {
			if saved.Title != "" {
				out.Title = saved.Title
			}
			if saved.Description != "" {
				out.Description = saved.Description
			}
			if saved.ICP != "" {
				out.ICP = saved.ICP
			}
			if saved.Footer != "" {
				out.Footer = saved.Footer
			}
		}
	}
	settingsCache = &out
	return out
}

func settingsHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, loadSettings())
}

func updateSettingsHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var body siteSettings
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	cur := loadSettings()
	if body.Title != "" {
		cur.Title = body.Title
	}
	if body.Description != "" {
		cur.Description = body.Description
	}
	if body.ICP != "" {
		cur.ICP = body.ICP
	}
	if body.Footer != "" {
		cur.Footer = body.Footer
	}
	settingsMu.Lock()
	settingsCache = &cur
	err := writeJSONFile(settingsPath(), cur)
	settingsMu.Unlock()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed", "message": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, cur)
}
