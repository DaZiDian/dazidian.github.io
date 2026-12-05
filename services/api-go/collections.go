package main

// Collection (收藏集) store. Categories hold photo entries; every write requires
// an owner token. The file lives next to content.json so the same JSON can be
// committed, seeded into Postgres later, or edited by scripts/import-collection.mjs.
//
//   GET    /api/go/collections                      public
//   POST   /api/go/collections/categories           owner  { name, en }
//   PATCH  /api/go/collections/categories/{id}      owner  { name?, en? }
//   DELETE /api/go/collections/categories/{id}      owner
//   POST   /api/go/collections/photos               owner  { categoryId, photo }
//   PATCH  /api/go/collections/photos/{id}          owner  { ...photo fields }
//   DELETE /api/go/collections/photos/{id}          owner

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type photoMeta struct {
	Aperture string `json:"aperture,omitempty"`
	Shutter  string `json:"shutter,omitempty"`
	ISO      string `json:"iso,omitempty"`
	Focal    string `json:"focal,omitempty"`
	Camera   string `json:"camera,omitempty"`
	Lens     string `json:"lens,omitempty"`
	Location string `json:"location,omitempty"`
	TakenAt  string `json:"takenAt,omitempty"`
}

type photo struct {
	ID       string    `json:"id"`
	Src      string    `json:"src"`
	Title    string    `json:"title"`
	Date     string    `json:"date"`
	Category string    `json:"category"`
	Pattern  string    `json:"pattern,omitempty"`
	Label    string    `json:"label,omitempty"`
	Note     string    `json:"note,omitempty"`
	Meta     photoMeta `json:"meta"`
}

type category struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	En     string  `json:"en"`
	Photos []photo `json:"photos"`
}

type collectionDoc struct {
	Categories []category `json:"categories"`
}

var collectionsMu sync.Mutex

func collectionsPath() string {
	if p := os.Getenv("COLLECTIONS_PATH"); p != "" {
		return p
	}
	return filepath.Join(filepath.Dir(contentPath()), "collections.json")
}

func loadCollections() (collectionDoc, error) {
	var doc collectionDoc
	raw, err := os.ReadFile(collectionsPath())
	if err != nil {
		if os.IsNotExist(err) {
			return collectionDoc{Categories: []category{}}, nil
		}
		return doc, err
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return doc, err
	}
	if doc.Categories == nil {
		doc.Categories = []category{}
	}
	return doc, nil
}

func saveCollections(doc collectionDoc) error {
	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	path := collectionsPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func slugify(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			lastDash = false
		case r == '-' || r == '_':
			if !lastDash {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		out = "category"
	}
	return out
}

func collectionsHandler(w http.ResponseWriter, r *http.Request) {
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func createCategoryHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var body struct {
		Name string `json:"name"`
		En   string `json:"en"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name_required"})
		return
	}
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	id := slugify(body.En)
	if id == "category" {
		id = slugify(body.Name)
	}
	for _, c := range doc.Categories {
		if c.ID == id {
			id = id + "-2"
			break
		}
	}
	cat := category{ID: id, Name: strings.TrimSpace(body.Name), En: strings.ToUpper(strings.TrimSpace(body.En)), Photos: []photo{}}
	doc.Categories = append(doc.Categories, cat)
	if err := saveCollections(doc); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
		return
	}
	writeJSON(w, http.StatusCreated, cat)
}

func patchCategoryHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	var body struct {
		Name string `json:"name"`
		En   string `json:"en"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	for i := range doc.Categories {
		if doc.Categories[i].ID != id {
			continue
		}
		if n := strings.TrimSpace(body.Name); n != "" {
			doc.Categories[i].Name = n
		}
		if e := strings.TrimSpace(body.En); e != "" {
			doc.Categories[i].En = strings.ToUpper(e)
		}
		if err := saveCollections(doc); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
			return
		}
		writeJSON(w, http.StatusOK, doc.Categories[i])
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "category_not_found"})
}

func deleteCategoryHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	out := doc.Categories[:0]
	found := false
	for _, c := range doc.Categories {
		if c.ID == id {
			found = true
			continue
		}
		out = append(out, c)
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "category_not_found"})
		return
	}
	doc.Categories = out
	if err := saveCollections(doc); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func createPhotoHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	var body struct {
		CategoryID string `json:"categoryId"`
		Photo      photo  `json:"photo"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil || body.CategoryID == "" || body.Photo.Src == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "category_and_src_required"})
		return
	}
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	for i := range doc.Categories {
		if doc.Categories[i].ID != body.CategoryID {
			continue
		}
		p := body.Photo
		p.Category = body.CategoryID
		if p.ID == "" {
			p.ID = newID()
		}
		doc.Categories[i].Photos = append(doc.Categories[i].Photos, p)
		if err := saveCollections(doc); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
			return
		}
		writeJSON(w, http.StatusCreated, p)
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "category_not_found"})
}

func patchPhotoHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	var body struct {
		Title    *string    `json:"title"`
		Date     *string    `json:"date"`
		Note     *string    `json:"note"`
		Label    *string    `json:"label"`
		Src      *string    `json:"src"`
		Category *string    `json:"category"`
		Meta     *photoMeta `json:"meta"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	foundCat, foundIdx := -1, -1
	for ci := range doc.Categories {
		for pi := range doc.Categories[ci].Photos {
			if doc.Categories[ci].Photos[pi].ID == id {
				foundCat, foundIdx = ci, pi
			}
		}
	}
	if foundCat < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "photo_not_found"})
		return
	}
	p := doc.Categories[foundCat].Photos[foundIdx]
	if body.Title != nil {
		p.Title = *body.Title
	}
	if body.Date != nil {
		p.Date = *body.Date
	}
	if body.Note != nil {
		p.Note = *body.Note
	}
	if body.Label != nil {
		p.Label = *body.Label
	}
	if body.Src != nil && *body.Src != "" {
		p.Src = *body.Src
	}
	if body.Meta != nil {
		p.Meta = *body.Meta
	}
	if body.Category != nil && *body.Category != "" && *body.Category != p.Category {
		target := *body.Category
		at := -1
		for ci := range doc.Categories {
			if doc.Categories[ci].ID == target {
				at = ci
			}
		}
		if at < 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "category_not_found"})
			return
		}
		p.Category = target
		photos := doc.Categories[foundCat].Photos
		doc.Categories[foundCat].Photos = append(photos[:foundIdx], photos[foundIdx+1:]...)
		doc.Categories[at].Photos = append(doc.Categories[at].Photos, p)
	} else {
		doc.Categories[foundCat].Photos[foundIdx] = p
	}
	if err := saveCollections(doc); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func deletePhotoHandler(w http.ResponseWriter, r *http.Request) {
	if !requireOwner(w, r) {
		return
	}
	id := r.PathValue("id")
	collectionsMu.Lock()
	defer collectionsMu.Unlock()
	doc, err := loadCollections()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "load_failed"})
		return
	}
	for ci := range doc.Categories {
		photos := doc.Categories[ci].Photos
		for pi := range photos {
			if photos[pi].ID != id {
				continue
			}
			doc.Categories[ci].Photos = append(photos[:pi], photos[pi+1:]...)
			if err := saveCollections(doc); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "save_failed"})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
			return
		}
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "photo_not_found"})
}
