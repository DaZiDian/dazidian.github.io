package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/bits"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"
)

// Lightweight proof-of-work gate for public write endpoints (guestbook, friend
// applications). The server hands out a signed challenge; the client must find a
// nonce whose sha256(challenge:nonce) has at least `difficulty` leading zero bits.

type powChallenge struct {
	Challenge  string `json:"challenge"`
	Difficulty int    `json:"difficulty"`
	ExpiresAt  int64  `json:"expires_at"`
	Sig        string `json:"sig"`
}

type powProof struct {
	Challenge  string `json:"challenge"`
	Nonce      string `json:"nonce"`
	Sig        string `json:"sig"`
	Difficulty int    `json:"difficulty"`
	ExpiresAt  int64  `json:"expires_at"`
}

var (
	powMu     sync.Mutex
	powUsed   = map[string]int64{}   // challenge -> expiry (single use)
	powRecent = map[string][]int64{} // ip hash -> recent solve timestamps
)

func powBaseDifficulty() int {
	if v, err := strconv.Atoi(os.Getenv("POW_DIFFICULTY")); err == nil && v >= 8 && v <= 28 {
		return v
	}
	return 14
}

func powSign(challenge string, difficulty int, expires int64) string {
	mac := hmac.New(sha256.New, secret())
	fmt.Fprintf(mac, "pow|%s|%d|%d", challenge, difficulty, expires)
	return hex.EncodeToString(mac.Sum(nil))
}

func powIPKey(r *http.Request) string {
	sum := sha256.Sum256([]byte(clientIP(r)))
	return hex.EncodeToString(sum[:8])
}

// powDifficultyFor raises difficulty for clients that solved a lot recently.
func powDifficultyFor(r *http.Request) int {
	base := powBaseDifficulty()
	key := powIPKey(r)
	now := time.Now().Unix()
	powMu.Lock()
	defer powMu.Unlock()
	list := powRecent[key]
	keep := list[:0]
	for _, ts := range list {
		if now-ts < 3600 {
			keep = append(keep, ts)
		}
	}
	powRecent[key] = keep
	bump := len(keep) / 5
	if bump > 6 {
		bump = 6
	}
	return base + bump
}

func powChallengeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method"})
		return
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "rand_failed"})
		return
	}
	challenge := hex.EncodeToString(buf)
	difficulty := powDifficultyFor(r)
	expires := time.Now().Add(10 * time.Minute).Unix()
	powMu.Lock()
	for c, exp := range powUsed {
		if exp < time.Now().Unix() {
			delete(powUsed, c)
		}
	}
	powMu.Unlock()
	writeJSON(w, http.StatusOK, powChallenge{
		Challenge:  challenge,
		Difficulty: difficulty,
		ExpiresAt:  expires,
		Sig:        powSign(challenge, difficulty, expires),
	})
}

func leadingZeroBits(sum []byte) int {
	n := 0
	for _, b := range sum {
		if b == 0 {
			n += 8
			continue
		}
		n += bits.LeadingZeros8(b)
		break
	}
	return n
}

// verifyPow returns "" when the proof is acceptable, otherwise an error code.
func verifyPow(r *http.Request, p *powProof) string {
	if p == nil || p.Challenge == "" || p.Nonce == "" {
		return "pow_required"
	}
	now := time.Now().Unix()
	if p.ExpiresAt < now {
		return "pow_expired"
	}
	if !hmac.Equal([]byte(powSign(p.Challenge, p.Difficulty, p.ExpiresAt)), []byte(p.Sig)) {
		return "pow_bad_sig"
	}
	if p.Difficulty < 8 || p.Difficulty > 28 {
		return "pow_bad_difficulty"
	}
	sum := sha256.Sum256([]byte(p.Challenge + ":" + p.Nonce))
	if leadingZeroBits(sum[:]) < p.Difficulty {
		return "pow_invalid"
	}
	powMu.Lock()
	if exp, seen := powUsed[p.Challenge]; seen && exp > now {
		powMu.Unlock()
		return "pow_replayed"
	}
	powUsed[p.Challenge] = p.ExpiresAt
	key := powIPKey(r)
	powRecent[key] = append(powRecent[key], now)
	powMu.Unlock()
	return ""
}

func readPow(raw json.RawMessage) *powProof {
	if len(raw) == 0 {
		return nil
	}
	var p powProof
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil
	}
	return &p
}

func powError(w http.ResponseWriter, code string) {
	status := http.StatusTooManyRequests
	if code == "pow_required" {
		status = http.StatusPreconditionRequired
	}
	writeJSON(w, status, map[string]string{"error": code, "pow": "required"})
}

