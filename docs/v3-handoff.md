# v3 usability handoff — 2026-12-15

WP1–WP8 are implemented in the usability worktree on `v3/usability-wp1-wp9`, based on `f2892c9`. The branch name reflects the original scope; **WP9 (PDF fill and sign) is deferred and unimplemented**. The add-on remains at 2.9.0; no version bump, release or deployment was made. See the [work plan](v3-ux-plan.md) and [architecture](architecture.md).

The security-summary commit `37deb04` remains on `v3/development`; it is not in this worktree's base. Carry it forward when integrating the branches rather than replacing `v3/development` with this worktree's history.

## What changed

- Markdown uses a safe token-based preview. The editor explains why unsupported documents stay in source mode; covered round trips preserve meaning, intentional empty paragraphs and final newlines without saving on load.
- Installed launches, including shares and public links, go back through guarded Home. Back closes the topmost layer first. The phone tab bar explains why Add is unavailable; Trash is in Account. The folder picker can create a folder, and saving a share returns Home with an Open action.
- Selection combines check circles, long-press, click modifiers and scoped keyboard shortcuts, capped at 500 items. Batch operations recheck access per item and report skipped items; the Trash toast can undo a successful move to Trash. Context menus use the same actions and permission boundaries as the rest of the app. The unused UI kit was removed.
- Selection ZIPs stream through a short-lived, single-use link bound to the issuing session. The archive uses a shared parent name only when the requester can see it; otherwise it uses `Homedrive YYYY-MM-DD.zip` with the UTC date. Access is rechecked before streaming.
- The viewer has auto-hiding phone zoom controls, a PDF page indicator and text-size controls. Direction-aware Back animations respect reduced motion. The last ten folder/sort views are cached per session, and stale denied views are evicted without letting an old response sign out a newer session.

## Task 12 verification

| Check | Result |
|---|---|
| `npm run typecheck`, `npm test`, `npm run build` | Passed; 203 tests, 0 failures; production UI and service worker built. |
| `go vet ./...`, `go test -count=1 ./...` | Passed with cached Go 1.27.4. |
| Go formatting and add-on release-notes script | Passed; no unformatted Go files and notes found for the existing 2.9.0 version. |
| Local production startup | The healthcheck, HTML, service-worker script and manifest responded; headless Chrome rendered Sign in. No authenticated browser workflows were exercised in this smoke test. |

The suites cover nested folder paths and file operations, resumable uploads and ordinary upload replacement; sharing and public-link permissions; and edit locks, save conflicts, version history and restore. This is automated evidence, not an end-to-end browser sign-off.

## Still open before release

- Run the full CI/security checks on the final candidate. Local `staticcheck` and `gosec` could not resolve module metadata offline; race checks need a C compiler not available on this Windows host. The dependency advisory checks and multi-architecture image build were not run locally.
- On real Android Chrome and iPhone Safari, test both an installed app and a browser tab. Check Home Back/Stay/Close, share-sheet or Shortcut entry and Save/Open, Add and Trash, selection long-press, pinch and PDF controls. Verify ordinary desktop flows in Chrome, Firefox and Safari, including Back with reduced motion, keyboard/menu focus and complete upload/share/edit workflows.
- Verify the Home Assistant add-on on a real installation, including startup and login; check the [v3 security checklist](security.md#v3-usability-release-checks). Automated Home Assistant coverage does not replace a real install.
- The ZIP naming tests cover a visible parent and the dated fallback. An extra fixture with different local and UTC calendar dates remains deferred to final review.

## Running locally

Run `npm run typecheck`, `npm test` and `npm run build` in `web`, then `go vet ./...` and `go test ./...` in `server`. To launch the built app and get the first setup link and sign-in codes in the local log, see the [README's local-run instructions](../README.md#development).
