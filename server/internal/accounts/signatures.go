package accounts

import (
	"bytes"
	"context"
	"errors"
	"image/png"
	"time"

	"github.com/BertVanBaelen/HomeDrive/server/internal/db"
)

// A user's signature and initials, drawn or typed once and offered again
// whenever they sign a PDF. Only the user themself ever gets them.

var (
	ErrInvalidSignature = errors.New("not a PNG picture of a signature")
	ErrNoSignatureKind  = errors.New("no such kind of signature")
)

const (
	// MaxSignatureBytes, with the largest width and height below, is far
	// more than the app makes.
	MaxSignatureBytes  = 256 << 10
	maxSignatureWidth  = 1600
	maxSignatureHeight = 600
)

// Signature is a picture with a transparent background. JSON carries the
// PNG as base64.
type Signature struct {
	Kind      string    `json:"kind"` // signature | initials
	PNG       []byte    `json:"png"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func validSignatureKind(kind string) bool { return kind == "signature" || kind == "initials" }

// Signatures lists what the user saved: none, one or both.
func (s *Service) Signatures(ctx context.Context, userID string) ([]Signature, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT kind, png, updated_at FROM signatures WHERE user_id = ? ORDER BY kind DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Signature{}
	for rows.Next() {
		var g Signature
		var updated string
		if err := rows.Scan(&g.Kind, &g.PNG, &updated); err != nil {
			return nil, err
		}
		g.UpdatedAt, _ = db.ParseTime(updated)
		out = append(out, g)
	}
	return out, rows.Err()
}

// SaveSignature keeps a picture as the user's signature or initials,
// instead of the one there was.
func (s *Service) SaveSignature(ctx context.Context, userID, kind string, data []byte) error {
	if !validSignatureKind(kind) {
		return ErrNoSignatureKind
	}
	if len(data) > MaxSignatureBytes {
		return ErrInvalidSignature
	}
	// The size first: decoding a small file can take a lot of memory.
	c, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || c.Width > maxSignatureWidth || c.Height > maxSignatureHeight {
		return ErrInvalidSignature
	}
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		return ErrInvalidSignature
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO signatures (user_id, kind, png, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (user_id, kind) DO UPDATE SET png = excluded.png, updated_at = excluded.updated_at`,
		userID, kind, data, db.FormatTime(s.now()))
	return err
}

// DeleteSignature forgets the user's signature or initials. It reports
// whether there was one.
func (s *Service) DeleteSignature(ctx context.Context, userID, kind string) (bool, error) {
	if !validSignatureKind(kind) {
		return false, ErrNoSignatureKind
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM signatures WHERE user_id = ? AND kind = ?`, userID, kind)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}
