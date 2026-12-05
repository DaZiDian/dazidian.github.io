package main

import (
	"context"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

// Friend link health monitor.
//
// Every FRIENDS_HEALTH_INTERVAL (default 5m) each approved friend link is
// probed with a real HTTP GET. The result (status code + round-trip latency) is
// kept in memory and exposed through /api/go/site/friends/health so the friends
// page can render a Minecraft-style ping indicator.
//
// When a link flips from healthy to broken (or back), the site owner gets one
// notification email. Alerts are throttled per URL to avoid mail floods.

type friendHealth struct {
	URL       string `json:"url"`
	Status    int    `json:"status"`
	LatencyMS int    `json:"latency_ms"`
	OK        bool   `json:"ok"`
	Error     string `json:"error,omitempty"`
	CheckedAt string `json:"checked_at"`
}

var (
	healthMu      sync.RWMutex
	healthItems   = map[string]friendHealth{}
	healthChecked time.Time
	healthRunning bool

	alertMu     sync.Mutex
	alertSeen   = map[string]bool{}
	alertLastAt = loadAlertTimes()
)

func loadAlertTimes() map[string]time.Time {
	out := map[string]time.Time{}
	raw := readJSON[map[string]string](sitePath("friend_alerts.json"), map[string]string{})
	for k, v := range raw {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			out[k] = t
		}
	}
	return out
}

func saveAlertTimes() {
	raw := map[string]string{}
	for k, v := range alertLastAt {
		raw[k] = v.Format(time.RFC3339)
	}
	_ = writeJSONFile(sitePath("friend_alerts.json"), raw)
}

func healthInterval() time.Duration {
	if v := strings.TrimSpace(os.Getenv("FRIENDS_HEALTH_INTERVAL")); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d >= 30*time.Second {
			return d
		}
	}
	return 5 * time.Minute
}

func healthTimeout() time.Duration {
	if v := strings.TrimSpace(os.Getenv("FRIENDS_HEALTH_TIMEOUT")); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d >= time.Second {
			return d
		}
	}
	return 6 * time.Second
}

func healthAlertsEnabled() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("FRIENDS_ALERT")))
	return v != "0" && v != "false" && v != "off"
}

func probeFriend(raw string) friendHealth {
	item := friendHealth{URL: raw, CheckedAt: time.Now().UTC().Format(time.RFC3339)}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		item.Error = "invalid url"
		return item
	}

	ctx, cancel := context.WithTimeout(context.Background(), healthTimeout())
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		item.Error = err.Error()
		return item
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; DaZiDianBlogFriendCheck/1.0)")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")

	client := &http.Client{
		Timeout: healthTimeout(),
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			if len(via) >= 4 {
				return http.ErrUseLastResponse
			}
			return nil
		},
	}

	start := time.Now()
	resp, err := client.Do(req)
	item.LatencyMS = int(time.Since(start).Milliseconds())
	if err != nil {
		item.Error = err.Error()
		return item
	}
	defer resp.Body.Close()
	item.Status = resp.StatusCode
	// 4xx/5xx 视为失效（用户明确要求 400 也要显示异常）
	item.OK = resp.StatusCode < 400
	if !item.OK {
		item.Error = resp.Status
	}
	return item
}

func friendOwnerEmail(raw string) string {
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	for _, f := range friendCache {
		if strings.EqualFold(strings.TrimSpace(f.URL), strings.TrimSpace(raw)) {
			return strings.TrimSpace(f.OwnerEmail)
		}
	}
	return ""
}

func friendURLs() []string {
	loadSite()
	siteMu.Lock()
	defer siteMu.Unlock()
	seen := map[string]bool{}
	out := make([]string, 0, len(friendCache))
	for _, f := range friendCache {
		u := strings.TrimSpace(f.URL)
		if u == "" || seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, u)
	}
	return out
}

func runFriendHealthCheck() {
	urls := friendURLs()
	if len(urls) == 0 {
		healthMu.Lock()
		healthChecked = time.Now().UTC()
		healthMu.Unlock()
		return
	}

	healthMu.Lock()
	healthRunning = true
	healthMu.Unlock()

	type result struct {
		url  string
		item friendHealth
	}
	sem := make(chan struct{}, 4)
	out := make(chan result, len(urls))
	var wg sync.WaitGroup
	for _, u := range urls {
		wg.Add(1)
		go func(u string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			out <- result{url: u, item: probeFriend(u)}
		}(u)
	}
	wg.Wait()
	close(out)

	healthMu.Lock()
	for r := range out {
		healthItems[r.url] = r.item
	}
	healthChecked = time.Now().UTC()
	healthRunning = false
	healthMu.Unlock()

	maybeNotifyFriendAlerts(urls)
}

func maybeNotifyFriendAlerts(urls []string) {
	if !healthAlertsEnabled() {
		return
	}
	to := strings.TrimSpace(os.Getenv("SITE_EMAIL"))
	if to == "" {
		to = strings.TrimSpace(strings.Split(envOr("AUTH_OWNER_EMAILS", ""), ",")[0])
	}
	if to == "" {
		return
	}
	m := mailerFromEnv()
	if !m.configured() {
		return
	}

	healthMu.RLock()
	snapshot := make(map[string]friendHealth, len(urls))
	for _, u := range urls {
		if h, ok := healthItems[u]; ok {
			snapshot[u] = h
		}
	}
	healthMu.RUnlock()

	alertMu.Lock()
	defer alertMu.Unlock()
	for u, h := range snapshot {
		prev, seen := alertSeen[u]
		alertSeen[u] = h.OK
		if !seen {
			// 首次观测就不可达：直接告警（健康的不打扰）
			if h.OK {
				continue
			}
			prev = true
		}
		if prev == h.OK {
			continue
		}
		if last, ok := alertLastAt[u]; ok && time.Since(last) < 6*time.Hour {
			continue
		}
		alertLastAt[u] = time.Now()
		saveAlertTimes()

		subject := "友链访问异常：" + u
		body := "检测到友链状态变化。\n\n地址：" + u + "\n状态码：" + itoa(h.Status) +
			"\n耗时：" + itoa(h.LatencyMS) + " ms\n错误：" + h.Error + "\n时间：" + h.CheckedAt
		if h.OK {
			subject = "友链已恢复：" + u
			body = "友链恢复可访问。\n\n地址：" + u + "\n状态码：" + itoa(h.Status) +
				"\n耗时：" + itoa(h.LatencyMS) + " ms\n时间：" + h.CheckedAt
		}
		if err := m.send(to, subject, notifyEmail(subject, body)); err != nil {
			log.Printf("friend alert: send to %s failed: %v", to, err)
		}
		if owner := friendOwnerEmail(u); owner != "" && !strings.EqualFold(owner, to) {
			ownerSubject := "你的友链在本站检测异常：" + u
			ownerBody := "本站定期检测友链可访问性，刚刚发现你的站点异常。\n\n地址：" + u +
				"\n状态码：" + itoa(h.Status) + "\n耗时：" + itoa(h.LatencyMS) + " ms\n时间：" + h.CheckedAt
			if h.OK {
				ownerSubject = "你的友链已恢复：" + u
				ownerBody = "你的站点已恢复可访问。\n\n地址：" + u + "\n状态码：" + itoa(h.Status) + "\n时间：" + h.CheckedAt
			}
			if err := m.send(owner, ownerSubject, notifyEmail(ownerSubject, ownerBody)); err != nil {
				log.Printf("friend alert: send to owner %s failed: %v", owner, err)
			}
		}
	}
}

func startFriendHealthLoop() {
	go func() {
		runFriendHealthCheck()
		ticker := time.NewTicker(healthInterval())
		defer ticker.Stop()
		for range ticker.C {
			runFriendHealthCheck()
		}
	}()
}

func friendsHealthHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		if !requireOwner(w, r) {
			return
		}
		runFriendHealthCheck()
	}
	healthMu.RLock()
	items := make([]friendHealth, 0, len(healthItems))
	for _, h := range healthItems {
		if h.URL == "" {
			continue
		}
		items = append(items, h)
	}
	checked := healthChecked
	running := healthRunning
	healthMu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"items":            items,
		"checked_at":       checked.Format(time.RFC3339),
		"interval_seconds": int(healthInterval().Seconds()),
		"running":          running,
	})
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
