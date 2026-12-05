package main

import (
	"net/http"
	"os"
	"strings"
)

// siteConfig is the branding/config surface that used to be hard-coded.
// Everything here can be overridden from .env, so the same code can be
// re-used for another site by copying .env.example and editing it.
type siteConfig struct {
	Name      string            `json:"name"`
	ShortName string            `json:"short_name"`
	Author    string            `json:"author"`
	Role      string            `json:"role"`
	Email     string            `json:"email"`
	URL       string            `json:"url"`
	ICP       string            `json:"icp"`
	Tagline   string            `json:"tagline"`
	Location  string            `json:"location"`
	Coords    string            `json:"coords"`
	Avatar    string            `json:"avatar"`
	Social    map[string]string `json:"social"`
	Version   string            `json:"version"`
}

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func mailtoOrEmpty() string {
	mail := envOr("SITE_EMAIL", "")
	if mail == "" {
		return ""
	}
	return "mailto:" + mail
}

func siteCfg() siteConfig {
	url := strings.TrimRight(envOr("SITE_URL", "https://dz1d.vip"), "/")
	return siteConfig{
		Name:      envOr("SITE_NAME", "DaZiDian's Blog"),
		ShortName: envOr("SITE_SHORT_NAME", "DAZIDIAN"),
		Author:    envOr("SITE_AUTHOR", "DaZiDian"),
		Role:      envOr("SITE_AUTHOR_ROLE", "站长"),
		Email:     envOr("SITE_EMAIL", ""),
		URL:       url,
		ICP:       envOr("SITE_ICP", "鲁 ICP 备 2026XXXXXX 号"),
		Tagline:   envOr("SITE_TAGLINE", "春风若有怜花意，可否许我再少年？"),
		Location:  envOr("SITE_LOCATION", "QINGDAO, CN"),
		Coords:    envOr("SITE_COORDS", "36.06 N / 120.38 E"),
		Avatar:    envOr("SITE_AVATAR", "/assets/avatar.jpg"),
		Version:   envOr("SITE_VERSION", "2.0.0"),
		Social: map[string]string{
			"github":   envOr("SOCIAL_GITHUB", ""),
			"bilibili": envOr("SOCIAL_BILIBILI", ""),
			"email":    mailtoOrEmpty(),
			"qq":       envOr("SOCIAL_QQ", ""),
			"steam":    envOr("SOCIAL_STEAM", ""),
			"telegram": envOr("SOCIAL_TELEGRAM", ""),
			"youtube":  envOr("SOCIAL_YOUTUBE", ""),
			"twitch":   envOr("SOCIAL_TWITCH", ""),
			"x":        envOr("SOCIAL_X", ""),
			"discord":  envOr("SOCIAL_DISCORD", ""),
		},
	}
}

// ownerEmailSet returns AUTH_OWNER_EMAILS (comma separated) as a set.
func ownerEmailSet() map[string]bool {
	raw := envOr("AUTH_OWNER_EMAILS", "")
	out := map[string]bool{}
	for _, item := range strings.Split(raw, ",") {
		if e := strings.ToLower(strings.TrimSpace(item)); e != "" {
			out[e] = true
		}
	}
	return out
}

func siteConfigHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, siteCfg())
}
