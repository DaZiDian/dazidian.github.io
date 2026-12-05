package main

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
)

// like 是一条「红心」记录：谁在什么时候喜欢了哪一类内容（photo / post）。
type like struct {
	ID     string `json:"id"`
	Email  string `json:"email"`
	Kind   string `json:"kind"`
	Target string `json:"target"`
	At     string `json:"at"`
}

var (
	likeMu    sync.Mutex
	likeCache []like
	likeLoad  bool
)

func loadLikes() {
	likeMu.Lock()
	defer likeMu.Unlock()
	if likeLoad {
		return
	}
	likeCache = readJSON[[]like](sitePath("likes.json"), []like{})
	likeLoad = true
}

func persistLikesLocked() {
	if err := writeJSONFile(sitePath("likes.json"), likeCache); err != nil {
		log.Printf("site: write likes.json: %v", err)
	}
}

func likeKey(kind, target string) string { return strings.ToLower(kind) + ":" + target }

// likesHandler 返回某一类内容的心数统计；带登录态时额外返回「我点过哪些」。
func likesHandler(w http.ResponseWriter, r *http.Request) {
	kind := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("kind")))
	loadLikes()
	likeMu.Lock()
	defer likeMu.Unlock()
	counts := map[string]int{}
	mine := []string{}
	var who string
	if auth, ok := sessionUser(r); ok && auth != nil {
		who = strings.ToLower(auth.Email)
	}
	for _, l := range likeCache {
		if kind != "" && strings.ToLower(l.Kind) != kind {
			continue
		}
		counts[l.Target]++
		if who != "" && strings.ToLower(l.Email) == who {
			mine = append(mine, l.Target)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"counts": counts, "mine": mine})
}

// myLikesHandler 返回当前登录用户点过红心的完整记录，供用户中心展示。
func myLikesHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	loadLikes()
	likeMu.Lock()
	defer likeMu.Unlock()
	who := strings.ToLower(auth.Email)
	out := make([]like, 0, 8)
	for _, l := range likeCache {
		if strings.ToLower(l.Email) == who {
			out = append(out, l)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"likes": out, "count": len(out)})
}

// toggleLikeHandler 点一次加心，再点一次取消。
func toggleLikeHandler(w http.ResponseWriter, r *http.Request) {
	auth, ok := sessionUser(r)
	if !ok || auth == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body struct {
		Kind   string `json:"kind"`
		Target string `json:"target"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	kind := strings.ToLower(strings.TrimSpace(body.Kind))
	target := strings.TrimSpace(body.Target)
	if kind == "" || target == "" || len(target) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "kind_and_target_required"})
		return
	}
	loadLikes()
	likeMu.Lock()
	defer likeMu.Unlock()
	who := strings.ToLower(auth.Email)
	liked := false
	kept := likeCache[:0]
	for _, l := range likeCache {
		if strings.EqualFold(l.Email, who) && strings.ToLower(l.Kind) == kind && l.Target == target {
			liked = true
			continue
		}
		kept = append(kept, l)
	}
	likeCache = kept
	if !liked {
		likeCache = append(likeCache, like{
			ID:     siteID("lk"),
			Email:  who,
			Kind:   kind,
			Target: target,
			At:     siteToday(),
		})
	}
	persistLikesLocked()
	count := 0
	for _, l := range likeCache {
		if strings.ToLower(l.Kind) == kind && l.Target == target {
			count++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"liked": !liked, "count": count})
}
