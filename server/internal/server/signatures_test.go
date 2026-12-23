package server

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"slices"
	"strings"
	"testing"
)

func pngOf(t *testing.T, w, h int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewNRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestSignatures(t *testing.T) {
	env := newTestEnv(t)
	anna, ben := env.signIn(t, "a@example.com", "Anna"), env.signIn(t, "b@example.com", "Ben")
	put := func(c *client, kind, ctype string, data []byte) response {
		return c.send("PUT", "/api/me/signatures/"+kind, ctype, data, nil)
	}
	list := func(c *client) (out []struct {
		Kind string
		PNG  []byte
	}) {
		t.Helper()
		r := c.get("/api/me/signatures")
		expect(t, r, 200)
		if got := r.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("Cache-Control %q", got)
		}
		r.decode(t, &out)
		return out
	}

	first, second := pngOf(t, 400, 120), pngOf(t, 1600, 600)
	expect(t, put(anna, "signature", "image/png", first), 204)
	expect(t, put(anna, "initials", "image/png", first), 204)
	expect(t, put(anna, "signature", "image/png", second), 204)
	got := list(anna)
	if len(got) != 2 || got[0].Kind != "signature" || !bytes.Equal(got[0].PNG, second) || !bytes.Equal(got[1].PNG, first) {
		t.Fatalf("saved signatures: %d", len(got))
	}
	if n := len(list(ben)); n != 0 {
		t.Fatalf("Ben sees %d signatures", n)
	}

	expectCode(t, put(anna, "signature", "image/png", pngOf(t, 1601, 10)), 400, "invalid_signature")
	expectCode(t, put(anna, "signature", "image/png", pngOf(t, 10, 601)), 400, "invalid_signature")
	expectCode(t, put(anna, "signature", "image/png", []byte("<svg onload=alert(1)>")), 400, "invalid_signature")
	expectCode(t, put(anna, "signature", "image/png", first[:len(first)-20]), 400, "invalid_signature")
	expectCode(t, put(anna, "signature", "image/png", append(slices.Clone(first), make([]byte, 256<<10)...)), 400, "invalid_signature")
	expectCode(t, put(anna, "signature", "image/svg+xml", first), 415, "unsupported_media_type")
	expectCode(t, put(anna, "stamp", "image/png", first), 404, "not_found")
	expect(t, put(env.client(t), "signature", "image/png", first), 401)
	expect(t, env.client(t).get("/api/me/signatures"), 401)

	// Deleting only reaches one's own.
	expect(t, ben.json("DELETE", "/api/me/signatures/signature", nil), 204)
	expect(t, anna.json("DELETE", "/api/me/signatures/initials", nil), 204)
	if got := list(anna); len(got) != 1 || got[0].Kind != "signature" {
		t.Fatalf("after deleting: %+v", got)
	}
	want := "signature.saved signature,signature.saved initials,signature.saved signature,signature.deleted initials"
	if got := strings.Join(auditEvents(t, env, "signature."), ","); got != want {
		t.Errorf("audit %q", got)
	}
}

// TestEditUpload is a filled-in PDF saved into its file: only with the
// file's lock, from its current version, and never as another file.
func TestEditUpload(t *testing.T) {
	e := newEditorEnv(t)
	empty, filled := []byte("%PDF-1.7 empty"), []byte("%PDF-1.7 filled in")
	reload := func(c *client, id string) (d struct{ Node editNode }) {
		t.Helper()
		r := c.get("/api/nodes/" + id)
		expect(t, r, 200)
		r.decode(t, &d)
		return d
	}
	newPDF := func(name string) editNode {
		t.Helper()
		return reload(e.owner, upload(t, e.owner, e.drive.RootID, name, empty, 1<<20).ID).Node
	}
	take := func(c *client, id string) string {
		t.Helper()
		r := c.json("POST", lockURL(id), nil)
		expect(t, r, 200)
		var out struct{ LockID string }
		r.decode(t, &out)
		return out.LockID
	}
	start := func(c *client, id, lock, version string) response {
		return c.send("POST", "/api/uploads", "application/json",
			fmt.Appendf(nil, `{"replaceId":%q,"ifVersion":%q,"size":%d}`, id, version, len(filled)), map[string]string{"X-Lock-Id": lock})
	}
	send := func(c *client, r response) string {
		t.Helper()
		expect(t, r, 201)
		var u struct{ ID, ParentID, Replaces string }
		r.decode(t, &u)
		if u.ParentID != "" {
			t.Errorf("the upload tells the folder")
		}
		expect(t, c.send("PUT", "/api/uploads/"+u.ID+"?offset=0", "application/octet-stream", filled, nil), 200)
		return "/api/uploads/" + u.ID + "/complete"
	}
	content := func(id string) string { return e.owner.get("/api/nodes/" + id + "/content").Body.String() }

	n := newPDF("form.pdf")
	if n.Editor != "pdf" {
		t.Fatalf("editor %q", n.Editor)
	}
	// A PDF isn't text, and the app can't make an empty one.
	lock := take(e.owner, n.ID)
	expectCode(t, saveText(e.owner, n.ID, lock, n.Version, "text"), 400, "not_editable")
	expectCode(t, e.owner.json("POST", "/api/files", map[string]string{"parentId": e.drive.RootID, "name": "new.pdf"}), 400, "not_editable")

	expectCode(t, start(e.owner, n.ID, "wrong", n.Version), 409, "lock_lost")
	expectCode(t, start(e.owner, n.ID, "", n.Version), 409, "lock_lost")
	expectCode(t, start(e.member, n.ID, lock, n.Version), 409, "lock_lost")
	expectCode(t, start(e.viewer, n.ID, lock, n.Version), 403, "read_only")
	expectCode(t, start(e.nobody, n.ID, lock, n.Version), 404, "not_found")
	expectCode(t, start(e.owner, n.ID, lock, "older"), 412, "edit_conflict")
	expectCode(t, start(e.owner, n.ID, lock, ""), 412, "edit_conflict")

	// Renaming it meanwhile doesn't matter: it is the same file.
	done := send(e.owner, start(e.owner, n.ID, lock, n.Version))
	expect(t, e.owner.json("PATCH", "/api/nodes/"+n.ID, map[string]string{"name": "signed.pdf"}), 200)
	r := e.owner.json("POST", done, nil)
	expect(t, r, 201)
	var saved editNode
	r.decode(t, &saved)
	if saved.ID != n.ID || saved.Name != "signed.pdf" || saved.Version == n.Version || content(n.ID) != string(filled) {
		t.Fatalf("saved %+v", saved)
	}
	var versions []struct{ ID string }
	r = e.owner.get("/api/nodes/" + n.ID + "/versions")
	r.decode(t, &versions)
	if len(versions) != 2 || versions[1].ID != n.Version {
		t.Fatalf("the empty form isn't kept: %+v", versions)
	}
	if got := auditEvents(t, e.env, "upload.replace"); len(got) != 1 || got[0] != "upload.replace "+n.ID {
		t.Errorf("audit %v", got)
	}

	// Someone who is only shared the file saves it too.
	shareWith(t, e.owner, n.ID, userID(t, e.nobody), "edit")
	expect(t, e.owner.send("DELETE", lockURL(n.ID), "", nil, map[string]string{"X-Lock-Id": lock}), 204)
	expect(t, e.nobody.json("POST", send(e.nobody, start(e.nobody, n.ID, take(e.nobody, n.ID), saved.Version)), nil), 201)

	// Checked again at the end: the lock went to someone else.
	n = newPDF("lost.pdf")
	lock = take(e.owner, n.ID)
	done = send(e.owner, start(e.owner, n.ID, lock, n.Version))
	expect(t, e.owner.send("DELETE", lockURL(n.ID), "", nil, map[string]string{"X-Lock-Id": lock}), 204)
	take(e.member, n.ID)
	expectCode(t, e.owner.json("POST", done, nil), 409, "lock_lost")

	// The file changed after the upload started.
	n = newPDF("changed.pdf")
	lock = take(e.owner, n.ID)
	late := send(e.owner, start(e.owner, n.ID, lock, n.Version))
	expect(t, e.owner.json("POST", send(e.owner, start(e.owner, n.ID, lock, n.Version)), nil), 201)
	expectCode(t, e.owner.json("POST", late, nil), 412, "edit_conflict")

	// The file went to the trash: nothing is saved next to it.
	n = newPDF("gone.pdf")
	done = send(e.owner, start(e.owner, n.ID, take(e.owner, n.ID), n.Version))
	expect(t, e.owner.json("DELETE", "/api/nodes/"+n.ID, nil), 204)
	expectCode(t, e.owner.json("POST", done, nil), 404, "not_found")
	r = e.owner.get("/api/nodes/" + e.drive.RootID + "/children")
	expect(t, r, 200)
	if strings.Contains(r.Body.String(), "gone.pdf") {
		t.Error("the upload became a new file")
	}
}
