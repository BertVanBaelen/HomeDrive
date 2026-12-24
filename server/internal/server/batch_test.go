package server

import (
	"slices"
	"strings"
	"testing"
	"time"
)

type batchResult struct {
	Done              []string
	Skipped           []struct{ ID, Code string }
	AffectedParentIDs []string
}

func batch(t *testing.T, c *client, body map[string]any) (response, batchResult) {
	t.Helper()
	r := c.json("POST", "/api/nodes/batch", body)
	var res batchResult
	if r.Code == 200 {
		r.decode(t, &res)
	}
	return r, res
}

func skippedCodes(res batchResult) string {
	var codes []string
	for _, s := range res.Skipped {
		codes = append(codes, s.Code)
	}
	return strings.Join(codes, ",")
}

func TestBatchRestoreAffectedParents(t *testing.T) {
	env := newTestEnv(t)
	owner := env.signIn(t, "owner@example.com", "Owner")
	guest := env.signIn(t, "guest@example.com", "Guest")
	root := rootOf(t, owner, "personal")
	visible := mkdir(t, owner, root, "View share")
	shared := mkdir(t, owner, visible.ID, "Edit share")
	old := mkdir(t, owner, shared.ID, "Old parent")
	guestID := userID(t, guest)
	shareWith(t, owner, visible.ID, guestID, "view")
	shareWith(t, owner, shared.ID, guestID, "edit")
	if got := detailsOf(t, guest, old.ID).Drive.RootID; got != visible.ID {
		t.Fatalf("guest's visible root = %q, want %q", got, visible.ID)
	}
	first := upload(t, owner, old.ID, "first.txt", []byte("first"), 10)
	second := upload(t, owner, old.ID, "second.txt", []byte("second"), 10)
	hidden := upload(t, owner, root, "private.txt", []byte("private"), 10)

	r, res := batch(t, guest, map[string]any{"op": "trash", "ids": []string{first.ID, second.ID}})
	expect(t, r, 200)
	if len(res.Done) != 2 || len(res.Skipped) != 0 || strings.Contains(r.Body.String(), "affectedParentIds") {
		t.Fatalf("trash: %+v", res)
	}
	expect(t, owner.json("DELETE", "/api/nodes/"+old.ID, nil), 204)
	expect(t, owner.json("DELETE", "/api/nodes/"+hidden.ID, nil), 204)

	r, res = batch(t, guest, map[string]any{"op": "restore", "ids": []string{first.ID, second.ID, hidden.ID}})
	expect(t, r, 200)
	if !slices.Equal(res.Done, []string{first.ID, second.ID}) || skippedCodes(res) != "not_found" ||
		!slices.Equal(res.AffectedParentIDs, []string{shared.ID}) {
		t.Fatalf("guest restore: %+v", res)
	}
	if body := r.Body.String(); strings.Contains(body, root) || strings.Contains(body, old.ID) || strings.Contains(body, visible.ID) {
		t.Fatal("restore response exposed a parent other than the visible destination")
	}

	r, res = batch(t, guest, map[string]any{"op": "restore", "ids": []string{hidden.ID}})
	expect(t, r, 200)
	if len(res.Done) != 0 || skippedCodes(res) != "not_found" || strings.Contains(r.Body.String(), "affectedParentIds") {
		t.Fatalf("guest restoring private item: %+v", res)
	}
	r, res = batch(t, owner, map[string]any{"op": "restore", "ids": []string{hidden.ID}})
	expect(t, r, 200)
	if !slices.Equal(res.Done, []string{hidden.ID}) || len(res.Skipped) != 0 || !slices.Equal(res.AffectedParentIDs, []string{root}) {
		t.Fatalf("owner restore: %+v", res)
	}
}

// TestBatchNodes checks that a selection request does no more than the
// single-item endpoints: every item is checked on its own, and what the
// user may not change is skipped with the same code.
func TestBatchNodes(t *testing.T) {
	env := newTestEnv(t)
	a := env.signIn(t, "a@example.com", "A")
	b := env.signIn(t, "b@example.com", "B")
	aRoot, bRoot := rootOf(t, a, "personal"), rootOf(t, b, "personal")
	aFile := upload(t, a, aRoot, "a.txt", []byte("a"), 10)
	aDir := mkdir(t, a, aRoot, "Dir")
	bFile := upload(t, b, bRoot, "b.txt", []byte("b"), 10)

	// Validation.
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "explode", "ids": []string{aFile.ID}}), 400, "bad_request")
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "trash", "ids": []string{}}), 400, "bad_request")
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "move", "ids": []string{aFile.ID}}), 400, "bad_request")
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "star", "ids": []string{aFile.ID}}), 400, "bad_request")
	many := make([]string, maxBatch+1)
	for i := range many {
		many[i] = aFile.ID
	}
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "trash", "ids": many}), 400, "bad_request")
	expect(t, env.client(t).json("POST", "/api/nodes/batch", map[string]any{"op": "trash", "ids": []string{aFile.ID}}), 401)

	// B can't touch A's items through a selection; their own still works.
	for _, body := range []map[string]any{
		{"op": "trash", "ids": []string{aFile.ID, bFile.ID}},
		{"op": "star", "ids": []string{aFile.ID}, "starred": true},
		{"op": "move", "ids": []string{aFile.ID}, "parentId": bRoot},
		{"op": "move", "ids": []string{bFile.ID}, "parentId": aDir.ID},
		{"op": "restore", "ids": []string{aFile.ID}},
	} {
		r, res := batch(t, b, body)
		expect(t, r, 200)
		for _, s := range res.Skipped {
			if s.Code != "not_found" {
				t.Errorf("%v: skipped %s with %s", body, s.ID, s.Code)
			}
		}
		for _, id := range res.Done {
			if id == aFile.ID {
				t.Errorf("%v: B changed A's file", body)
			}
		}
	}
	expect(t, a.get("/api/nodes/"+aFile.ID), 200)
	expect(t, b.json("POST", "/api/nodes/"+bFile.ID+"/restore", nil), 200)

	// A viewer of a shared drive is skipped as read only.
	r := a.json("POST", "/api/drives", map[string]string{"name": "Club"})
	expect(t, r, 201)
	var club driveInfo
	r.decode(t, &club)
	expect(t, a.json("PUT", "/api/drives/"+club.ID+"/members/"+userID(t, b), map[string]string{"role": "viewer"}), 204)
	clubFile := upload(t, a, club.RootID, "rules.txt", []byte("rules"), 10)
	_, res := batch(t, b, map[string]any{"op": "trash", "ids": []string{clubFile.ID}})
	if len(res.Done) != 0 || skippedCodes(res) != "read_only" {
		t.Fatalf("viewer trash: %+v", res)
	}
	// Starring is the viewer's own business.
	_, res = batch(t, b, map[string]any{"op": "star", "ids": []string{clubFile.ID}, "starred": true})
	if len(res.Done) != 1 {
		t.Fatalf("viewer star: %+v", res)
	}

	// The owner moves, trashes and restores several at once.
	other := upload(t, a, aRoot, "c.txt", []byte("c"), 10)
	_, res = batch(t, a, map[string]any{"op": "move", "ids": []string{aFile.ID, other.ID, aDir.ID}, "parentId": aDir.ID})
	if len(res.Done) != 2 || skippedCodes(res) != "invalid_move" {
		t.Fatalf("move: %+v", res)
	}
	_, res = batch(t, a, map[string]any{"op": "trash", "ids": []string{aFile.ID, other.ID}})
	if len(res.Done) != 2 {
		t.Fatalf("trash: %+v", res)
	}
	_, res = batch(t, a, map[string]any{"op": "restore", "ids": []string{aFile.ID}})
	if len(res.Done) != 1 {
		t.Fatalf("restore: %+v", res)
	}

	// Parents and children work the same in either order: descendants go
	// first into the trash, and parents first when restoring.
	branch := mkdir(t, a, aRoot, "Branch")
	leaf := upload(t, a, branch.ID, "leaf.txt", []byte("leaf"), 10)
	_, res = batch(t, a, map[string]any{"op": "trash", "ids": []string{branch.ID, leaf.ID, branch.ID}})
	if len(res.Done) != 2 || len(res.Skipped) != 0 {
		t.Fatalf("trash branch: %+v", res)
	}
	_, res = batch(t, a, map[string]any{"op": "restore", "ids": []string{leaf.ID, branch.ID}})
	if len(res.Done) != 2 || len(res.Skipped) != 0 {
		t.Fatalf("restore branch: %+v", res)
	}
	r = a.get("/api/nodes/" + leaf.ID)
	expect(t, r, 200)
	var restored struct {
		Node node `json:"node"`
	}
	r.decode(t, &restored)
	if restored.Node.ParentID != branch.ID {
		t.Fatalf("leaf parent after restore = %q, want %q", restored.Node.ParentID, branch.ID)
	}

	// Deleting for good needs the password again and is audited like the
	// single delete.
	env.expireRecentAuth(t)
	expectCode(t, a.json("POST", "/api/nodes/batch", map[string]any{"op": "deleteForever", "ids": []string{other.ID}}), 403, "reauth_required")
	expect(t, a.json("POST", "/api/auth/reauth", map[string]string{"password": testPassword}), 204)
	_, res = batch(t, a, map[string]any{"op": "deleteForever", "ids": []string{other.ID, aFile.ID}})
	if len(res.Done) != 1 || res.Done[0] != other.ID || skippedCodes(res) != "not_trashed" {
		t.Fatalf("delete forever: %+v", res)
	}
	if got := env.auditEvents(t, "deleted_forever"); len(got) != 1 || got[0] != "user "+other.ID {
		t.Fatalf("audit %v", got)
	}
}

// TestZipSelection checks archive names and contents, single-use addresses
// tied to the user and session, and authorization again at download.
func TestZipSelection(t *testing.T) {
	env := newTestEnv(t)
	a := env.signIn(t, "a@example.com", "A")
	b := env.signIn(t, "b@example.com", "B")
	aRoot := rootOf(t, a, "personal")
	album := mkdir(t, a, aRoot, "Album")
	upload(t, a, album.ID, "pic.jpg", []byte("JPEG"), 100)
	one := upload(t, a, aRoot, "note.txt", []byte("one"), 100)
	photos := mkdir(t, a, aRoot, "Photos")
	two := upload(t, a, photos.ID, "note.txt", []byte("two"), 100)

	create := func(t *testing.T, c *client, ids ...string) string {
		t.Helper()
		r := c.json("POST", "/api/zips", map[string]any{"ids": ids})
		expect(t, r, 201)
		var res struct{ URL string }
		r.decode(t, &res)
		if !strings.HasPrefix(res.URL, "/api/zips/") {
			t.Fatalf("url %q", res.URL)
		}
		return res.URL
	}
	download := func(t *testing.T, c *client, url, wantDisposition string) response {
		t.Helper()
		before := time.Now().UTC().Format(time.DateOnly)
		r := c.get(url)
		expect(t, r, 200)
		h := r.Header()
		if h.Get("Content-Type") != "application/zip" || h.Get("Cache-Control") != "no-store" {
			t.Errorf("headers %v", h)
		}
		got := h.Get("Content-Disposition")
		// An empty expectation means the dated fallback; allow a UTC midnight rollover.
		if wantDisposition == "" {
			const prefix, suffix = `attachment; filename="Homedrive `, `.zip"`
			if got == prefix+time.Now().UTC().Format(time.DateOnly)+suffix {
				return r
			}
			wantDisposition = prefix + before + suffix
		}
		if got != wantDisposition {
			t.Errorf("Content-Disposition = %q, want %q", got, wantDisposition)
		}
		return r
	}

	url := create(t, a, album.ID, one.ID, two.ID)
	expect(t, b.get(url), 404)
	// The address was spent by B's attempt.
	expect(t, a.get(url), 404)

	url = create(t, a, album.ID, one.ID, two.ID, one.ID)
	r := download(t, a, url, "")
	names, contents := zipNames(t, r)
	if strings.Join(names, "|") != "Album/|Album/pic.jpg|note.txt|note (2).txt" ||
		contents["note.txt"] != "one" || contents["note (2).txt"] != "two" {
		t.Fatalf("zip %v %v", names, contents)
	}
	expect(t, a.get(url), 404)

	t.Run("unnamed drive root", func(t *testing.T) {
		download(t, a, create(t, a, album.ID, one.ID), "")
	})
	t.Run("different parents with the same name", func(t *testing.T) {
		other := mkdir(t, a, album.ID, "Photos")
		third := mkdir(t, a, other.ID, "Empty")
		download(t, a, create(t, a, two.ID, third.ID), "")
	})
	t.Run("common parent visibility", func(t *testing.T) {
		third := mkdir(t, a, photos.ID, "Empty")
		bID := userID(t, b)
		shareWith(t, a, two.ID, bID, "view")
		shareWith(t, a, third.ID, bID, "view")
		expect(t, b.get("/api/nodes/"+photos.ID), 404)
		download(t, b, create(t, b, two.ID, third.ID), "")

		shareWith(t, a, photos.ID, bID, "view")
		download(t, b, create(t, b, two.ID, third.ID), `attachment; filename=Photos.zip`)
	})
	t.Run("encoded parent name", func(t *testing.T) {
		parent := mkdir(t, a, aRoot, "Zoë's album")
		x := mkdir(t, a, parent.ID, "First")
		y := mkdir(t, a, parent.ID, "Second")
		download(t, a, create(t, a, x.ID, y.ID), `attachment; filename*=utf-8''Zo%C3%AB%27s%20album.zip`)
	})

	// Another session of the same user can't use it.
	url = create(t, a, one.ID)
	other := env.client(t)
	var ch struct{ Challenge string }
	r = other.json("POST", "/api/auth/login", map[string]string{"email": "a@example.com", "password": testPassword})
	r.decode(t, &ch)
	expect(t, other.json("POST", "/api/auth/verify", map[string]string{"challenge": ch.Challenge, "code": env.mail.lastCode(t, "a@example.com")}), 200)
	expect(t, other.get(url), 404)

	// Access is checked when the address is made and again when it is used.
	expect(t, b.json("POST", "/api/zips", map[string]any{"ids": []string{one.ID}}), 404)
	url = create(t, a, one.ID)
	expect(t, a.json("DELETE", "/api/nodes/"+one.ID, nil), 204)
	expect(t, a.get(url), 404)

	// Bad requests and tokens.
	expectCode(t, a.json("POST", "/api/zips", map[string]any{"ids": []string{}}), 400, "bad_request")
	expect(t, a.get("/api/zips/not-a-token"), 404)
	expect(t, a.get("/api/zips/AAAAAAAAAAAAAAAAAAAAAA"), 404)

	// At most a few waiting addresses per user.
	for range zipTicketsPerUser {
		create(t, a, album.ID)
	}
	expect(t, a.json("POST", "/api/zips", map[string]any{"ids": []string{album.ID}}), 429)

	if got := logPath("/api/zips/AAAAAAAAAAAAAAAAAAAAAA"); got != "/api/zips/…" {
		t.Errorf("logPath = %q", got)
	}
}
