package main

import (
	"encoding/json"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

// 音乐盒曲库：data/music.json，站长可增删改，访客只读。
// src/cover 都是站内绝对路径（/assets/music/...），歌词是 LRC 文本。

type song struct {
	ID        string  `json:"id"`
	Title     string  `json:"title"`
	Artist    string  `json:"artist"`
	Album     string  `json:"album,omitempty"`
	Src       string  `json:"src"`
	Cover     string  `json:"cover,omitempty"`
	Lyrics    string  `json:"lyrics,omitempty"`
	Duration  float64 `json:"duration,omitempty"`
	Order     int     `json:"order"`
	CreatedAt string  `json:"created_at,omitempty"`
}

type musicDoc struct {
	Songs []song `json:"songs"`
}

var (
	musicMu    sync.Mutex
	musicCache *[]song
)

func musicPath() string { return sitePath("music.json") }

func loadSongs() []song {
	musicMu.Lock()
	defer musicMu.Unlock()
	return loadSongsLocked()
}

// loadSongsLocked reads the cache/file; caller must already hold musicMu.
func loadSongsLocked() []song {
	if musicCache != nil {
		return append([]song(nil), (*musicCache)...)
	}
	var songs []song
	raw, err := os.ReadFile(musicPath())
	if err == nil {
		var doc musicDoc
		if json.Unmarshal(raw, &doc) == nil {
			songs = doc.Songs
		}
	}
	if songs == nil {
		songs = []song{}
	}
	sort.SliceStable(songs, func(i, j int) bool {
		if songs[i].Order != songs[j].Order {
			return songs[i].Order < songs[j].Order
		}
		return songs[i].CreatedAt < songs[j].CreatedAt
	})
	musicCache = &songs
	return append([]song(nil), songs...)
}

func persistSongsLocked(songs []song) error {
	sort.SliceStable(songs, func(i, j int) bool {
		if songs[i].Order != songs[j].Order {
			return songs[i].Order < songs[j].Order
		}
		return songs[i].CreatedAt < songs[j].CreatedAt
	})
	cp := append([]song(nil), songs...)
	musicCache = &cp
	return writeJSONFile(musicPath(), musicDoc{Songs: songs})
}

func nextSongID(songs []song) string {
	base := time.Now().Format("20060102150405")
	id := "s-" + base
	for _, s := range songs {
		if s.ID == id {
			return id + "-2"
		}
	}
	return id
}

func musicHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, musicDoc{Songs: loadSongs()})
}

type songInput struct {
	Title    string  `json:"title"`
	Artist   string  `json:"artist"`
	Album    string  `json:"album"`
	Src      string  `json:"src"`
	Cover    string  `json:"cover"`
	Lyrics   string  `json:"lyrics"`
	Duration float64 `json:"duration"`
	Order    *int    `json:"order"`
}

func (in songInput) validate() string {
	if strings.TrimSpace(in.Title) == "" {
		return "title_required"
	}
	if strings.TrimSpace(in.Src) == "" {
		return "src_required"
	}
	if !strings.HasPrefix(in.Src, "/") && !strings.HasPrefix(in.Src, "http") {
		return "src_must_be_url"
	}
	return ""
}

func adminCreateSong(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var in songInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	if msg := in.validate(); msg != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
		return
	}
	musicMu.Lock()
	defer musicMu.Unlock()
	songs := loadSongsLocked()
	order := len(songs)
	if in.Order != nil {
		order = *in.Order
	}
	s := song{
		ID:        nextSongID(songs),
		Title:     strings.TrimSpace(in.Title),
		Artist:    strings.TrimSpace(in.Artist),
		Album:     strings.TrimSpace(in.Album),
		Src:       in.Src,
		Cover:     in.Cover,
		Lyrics:    in.Lyrics,
		Duration:  in.Duration,
		Order:     order,
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	songs = append(songs, s)
	if err := persistSongsLocked(songs); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed", "message": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, s)
}

func adminUpdateSong(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	var in songInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	musicMu.Lock()
	defer musicMu.Unlock()
	songs := loadSongsLocked()
	idx := -1
	for i := range songs {
		if songs[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "song_not_found"})
		return
	}
	if in.Title != "" {
		songs[idx].Title = strings.TrimSpace(in.Title)
	}
	if in.Artist != "" {
		songs[idx].Artist = strings.TrimSpace(in.Artist)
	}
	if in.Album != "" {
		songs[idx].Album = strings.TrimSpace(in.Album)
	}
	if in.Src != "" {
		songs[idx].Src = in.Src
	}
	if in.Cover != "" {
		songs[idx].Cover = in.Cover
	}
	if in.Lyrics != "" {
		songs[idx].Lyrics = in.Lyrics
	}
	if in.Duration > 0 {
		songs[idx].Duration = in.Duration
	}
	if in.Order != nil {
		songs[idx].Order = *in.Order
	}
	if err := persistSongsLocked(songs); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, songs[idx])
}

func adminDeleteSong(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	musicMu.Lock()
	defer musicMu.Unlock()
	songs := loadSongsLocked()
	out := songs[:0]
	found := false
	for _, s := range songs {
		if s.ID == id {
			found = true
			continue
		}
		out = append(out, s)
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "song_not_found"})
		return
	}
	for i := range out {
		out[i].Order = i
	}
	if err := persistSongsLocked(out); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": id, "count": len(out)})
}

// oauthProvidersHandler 告诉前端哪些第三方登录已经配好，用来禁用未配置的按钮。
func oauthProvidersHandler(w http.ResponseWriter, r *http.Request) {
	out := map[string]bool{}
	for _, p := range []string{"github", "microsoft", "google"} {
		_, _, ok := oauthClient(p)
		out[p] = ok
	}
	writeJSON(w, http.StatusOK, out)
}

