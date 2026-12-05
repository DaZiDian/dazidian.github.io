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

// 播放列表：每个登录用户一份，存在 data/playlists.json。
// 只允许本人读写自己的歌单；曲目 id 引用 music.json 里的 song.id。

type playlist struct {
	ID        string   `json:"id"`
	Email     string   `json:"email"`
	Name      string   `json:"name"`
	Songs     []string `json:"songs"`
	CreatedAt string   `json:"created_at"`
}

type playlistDoc struct {
	Playlists []playlist `json:"playlists"`
}

var (
	playlistMu    sync.Mutex
	playlistCache *[]playlist
)

func playlistPath() string { return sitePath("playlists.json") }

func loadPlaylists() []playlist {
	playlistMu.Lock()
	defer playlistMu.Unlock()
	return loadPlaylistsLocked()
}

func loadPlaylistsLocked() []playlist {
	if playlistCache != nil {
		return append([]playlist(nil), (*playlistCache)...)
	}
	var doc playlistDoc
	if raw, err := os.ReadFile(playlistPath()); err == nil {
		_ = json.Unmarshal(raw, &doc)
	}
	if doc.Playlists == nil {
		doc.Playlists = []playlist{}
	}
	cp := append([]playlist(nil), doc.Playlists...)
	playlistCache = &cp
	return append([]playlist(nil), cp...)
}

func persistPlaylistsLocked(list []playlist) error {
	cp := append([]playlist(nil), list...)
	playlistCache = &cp
	return writeJSONFile(playlistPath(), playlistDoc{Playlists: list})
}

func nextPlaylistID(list []playlist) string {
	base := "pl-" + time.Now().Format("20060102150405")
	id := base
	for n := 2; ; n++ {
		taken := false
		for _, p := range list {
			if p.ID == id {
				taken = true
				break
			}
		}
		if !taken {
			return id
		}
		id = base + "-" + string(rune('0'+n))
	}
}

// requireUser resolves the session and writes 401/403 when missing.
func requireUser(w http.ResponseWriter, r *http.Request) (*user, bool) {
	u, ok := sessionUser(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return nil, false
	}
	return u, true
}

func findPlaylist(list []playlist, id, email string) int {
	for i := range list {
		if list[i].ID == id && strings.EqualFold(list[i].Email, email) {
			return i
		}
	}
	return -1
}

type playlistView struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Songs     int    `json:"songs"`
	CreatedAt string `json:"created_at"`
}

func myPlaylistsHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	list := loadPlaylists()
	out := []playlistView{}
	for _, p := range list {
		if strings.EqualFold(p.Email, u.Email) {
			out = append(out, playlistView{ID: p.ID, Name: p.Name, Songs: len(p.Songs), CreatedAt: p.CreatedAt})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	writeJSON(w, http.StatusOK, map[string]any{"playlists": out})
}

func playlistDetailHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	list := loadPlaylists()
	idx := findPlaylist(list, id, u.Email)
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "playlist_not_found"})
		return
	}
	all := loadSongs()
	byID := map[string]song{}
	for _, s := range all {
		byID[s.ID] = s
	}
	songs := []song{}
	for _, sid := range list[idx].Songs {
		if s, exists := byID[sid]; exists {
			songs = append(songs, s)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":    list[idx].ID,
		"name":  list[idx].Name,
		"songs": songs,
	})
}

type playlistInput struct {
	Name string `json:"name"`
}

func createPlaylistHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	var in playlistInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "我的歌单"
	}
	if len([]rune(name)) > 24 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name_too_long"})
		return
	}
	playlistMu.Lock()
	defer playlistMu.Unlock()
	list := loadPlaylistsLocked()
	p := playlist{ID: nextPlaylistID(list), Email: u.Email, Name: name, Songs: []string{}, CreatedAt: time.Now().Format(time.RFC3339)}
	list = append(list, p)
	if err := persistPlaylistsLocked(list); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed", "message": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func renamePlaylistHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	var in playlistInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name_required"})
		return
	}
	playlistMu.Lock()
	defer playlistMu.Unlock()
	list := loadPlaylistsLocked()
	idx := findPlaylist(list, r.PathValue("id"), u.Email)
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "playlist_not_found"})
		return
	}
	list[idx].Name = name
	if err := persistPlaylistsLocked(list); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, list[idx])
}

func deletePlaylistHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	playlistMu.Lock()
	defer playlistMu.Unlock()
	list := loadPlaylistsLocked()
	idx := findPlaylist(list, r.PathValue("id"), u.Email)
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "playlist_not_found"})
		return
	}
	list = append(list[:idx], list[idx+1:]...)
	if err := persistPlaylistsLocked(list); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func addPlaylistSongHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	var in struct {
		SongID string `json:"song_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.SongID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "song_id_required"})
		return
	}
	known := false
	for _, s := range loadSongs() {
		if s.ID == in.SongID {
			known = true
			break
		}
	}
	if !known {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "song_not_found"})
		return
	}
	playlistMu.Lock()
	defer playlistMu.Unlock()
	list := loadPlaylistsLocked()
	idx := findPlaylist(list, r.PathValue("id"), u.Email)
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "playlist_not_found"})
		return
	}
	for _, sid := range list[idx].Songs {
		if sid == in.SongID {
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "songs": len(list[idx].Songs), "duplicated": true})
			return
		}
	}
	list[idx].Songs = append(list[idx].Songs, in.SongID)
	if err := persistPlaylistsLocked(list); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "songs": len(list[idx].Songs)})
}

func removePlaylistSongHandler(w http.ResponseWriter, r *http.Request) {
	u, ok := requireUser(w, r)
	if !ok {
		return
	}
	songID := r.PathValue("songId")
	playlistMu.Lock()
	defer playlistMu.Unlock()
	list := loadPlaylistsLocked()
	idx := findPlaylist(list, r.PathValue("id"), u.Email)
	if idx < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "playlist_not_found"})
		return
	}
	out := list[idx].Songs[:0]
	for _, sid := range list[idx].Songs {
		if sid != songID {
			out = append(out, sid)
		}
	}
	list[idx].Songs = out
	if err := persistPlaylistsLocked(list); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "songs": len(list[idx].Songs)})
}
