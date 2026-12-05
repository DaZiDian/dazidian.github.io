package main

import (
	"path/filepath"
	"testing"
)

// TestOAuthBindingRules covers the owner's binding policy:
//   - one e-mail may carry several providers;
//   - one provider identity (provider+subject) belongs to exactly one e-mail;
//   - an e-mail cannot swap to a different identity of the same provider.
func TestOAuthBindingRules(t *testing.T) {
	t.Setenv("USERS_PATH", filepath.Join(t.TempDir(), "users.json"))
	db = nil
	usersCache = map[string]*user{
		"a@x.com": {ID: "1", Email: "a@x.com", Name: "A", Role: "user", OAuth: map[string]string{"github": "42"}},
		"b@x.com": {ID: "2", Email: "b@x.com", Name: "B", Role: "user"},
	}
	defer func() { usersCache = nil }()

	if _, err := findOrCreateOAuthUser("b@x.com", "B", "github", "42"); err != errIdentityBound {
		t.Fatalf("identity already bound to a@x.com: got %v, want errIdentityBound", err)
	}

	u, err := findOrCreateOAuthUser("a@x.com", "A", "microsoft", "ms-9")
	if err != nil {
		t.Fatalf("same e-mail should be allowed to add another provider: %v", err)
	}
	if u.OAuth["microsoft"] != "ms-9" || u.OAuth["github"] != "42" {
		t.Fatalf("bindings not merged: %#v", u.OAuth)
	}

	if _, err := findOrCreateOAuthUser("a@x.com", "A", "github", "43"); err != errProviderBound {
		t.Fatalf("github already bound to subject 42: got %v, want errProviderBound", err)
	}

	c, err := findOrCreateOAuthUser("c@x.com", "C", "google", "g-7")
	if err != nil {
		t.Fatalf("fresh e-mail should create an account: %v", err)
	}
	if c.OAuth["google"] != "g-7" {
		t.Fatalf("new account binding missing: %#v", c.OAuth)
	}
}
