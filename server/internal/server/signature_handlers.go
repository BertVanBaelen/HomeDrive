package server

import (
	"errors"
	"io"
	"mime"
	"net/http"

	"github.com/BertVanBaelen/HomeDrive/server/internal/accounts"
)

func (s *Server) handleSignatures(w http.ResponseWriter, r *http.Request) {
	list, err := s.accounts.Signatures(r.Context(), currentUser(r.Context()).ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, list)
}

// handleSaveSignature stores the PNG in the body.
func (s *Server) handleSaveSignature(w http.ResponseWriter, r *http.Request) {
	if mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mt != "image/png" {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type")
		return
	}
	if !s.editAllowed(w, r) {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, accounts.MaxSignatureBytes))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		err = accounts.ErrInvalidSignature
	}
	if err == nil {
		err = s.accounts.SaveSignature(r.Context(), currentUser(r.Context()).ID, r.PathValue("kind"), data)
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.audit(r, "signature.saved", r.PathValue("kind"))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteSignature(w http.ResponseWriter, r *http.Request) {
	deleted, err := s.accounts.DeleteSignature(r.Context(), currentUser(r.Context()).ID, r.PathValue("kind"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if deleted {
		s.audit(r, "signature.deleted", r.PathValue("kind"))
	}
	w.WriteHeader(http.StatusNoContent)
}
