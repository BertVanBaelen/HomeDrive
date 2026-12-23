# v3 usability handoff — 2026-12-23

WP1–WP8 are on `v3/usability-wp1-wp9`, which has `main` at `b578793` merged in. **WP9 (PDF fill and sign) is on `v3/wp9-fill-sign-pdf`**, which starts from that branch. The add-on remains at 2.9.0; no version bump, release or deployment was made. See the [work plan](v3-ux-plan.md) and [architecture](architecture.md).

The security-summary commit `37deb04` remains on `v3/development`; it is not in this worktree's base. Carry it forward when integrating the branches rather than replacing `v3/development` with this worktree's history.

## What changed

- Markdown uses a safe token-based preview. The editor explains why unsupported documents stay in source mode; covered round trips preserve meaning, intentional empty paragraphs and final newlines without saving on load.
- Installed launches, including shares and public links, go back through guarded Home. Back closes the topmost layer first. The phone tab bar explains why Add is unavailable; Trash is in Account. The folder picker can create a folder, and saving a share returns Home with an Open action.
- Selection combines check circles, long-press, click modifiers and scoped keyboard shortcuts, capped at 500 items. Batch operations recheck access per item and report skipped items; the Trash toast can undo a successful move to Trash. Context menus use the same actions and permission boundaries as the rest of the app. The unused UI kit was removed.
- Selection ZIPs stream through a short-lived, single-use link bound to the issuing session. The archive uses a shared parent name only when the requester can see it; otherwise it uses `Homedrive YYYY-MM-DD.zip` with the UTC date. Access is rechecked before streaming.
- The viewer has auto-hiding phone zoom controls, a PDF page indicator and text-size controls. Direction-aware Back animations respect reduced motion. The last ten folder/sort views are cached per session, and stale denied views are evicted without letting an old response sign out a newer session.

- *Fill & Sign* in the PDF viewer (WP9, `web/src/pdf/`): form fields are filled in over the page; text, a date, ✓, ✗, a signature and initials can be placed anywhere. Everything is written into the page on saving, as the file's next version, or as a copy in My Files for people who can only view it. Signatures are drawn or typed and kept with the account (migration `0012_signatures.sql`). PDFs with a password, a digital signature or an XFA form are read-only there.

## WP9 verification — 2026-12-23

| Check | Result |
|---|---|
| `npm run typecheck`, `npm test`, `npm run build` | Passed; 228 tests, 0 failures. |
| `go vet ./...`, `go test ./...` | Passed, all packages. |
| `staticcheck`, `gosec`, `npm audit` | Clean, with the exclusions CI uses for `gosec`; `npm audit` for the packages that ship. |
| Browser, on a local instance (Chromium, 375 and 1280 px wide) | Filled in a form with every field type and placed a date, text and a drawn signature; saved, reopened, and the empty form was in the list of versions. A user with view access saved a signed copy, in Dutch, with the keyboard and a typed signature. A password, a digital signature and a file changed meanwhile gave their notes. |

Not checked: XFA forms, forms from a real government or bank, and any phone. See below.

## Task 12 verification (WP1–WP8)

| Check | Result |
|---|---|
| `npm run typecheck`, `npm test`, `npm run build` | Passed; 203 tests, 0 failures; production UI and service worker built. |
| `go vet ./...`, `go test -count=1 ./...` | Passed with cached Go 1.27.4. |
| Go formatting and add-on release-notes script | Passed; no unformatted Go files and notes found for the existing 2.9.0 version. |
| Local production startup | The healthcheck, HTML, service-worker script and manifest responded; headless Chrome rendered Sign in. No authenticated browser workflows were exercised in this smoke test. |

The suites cover nested folder paths and file operations, resumable uploads and ordinary upload replacement; sharing and public-link permissions; and edit locks, save conflicts, version history and restore. This is automated evidence, not an end-to-end browser sign-off.

## Still open before release

- Run the full CI/security checks on the final candidate. Race checks need a C compiler not available on this Windows host. The dependency advisory checks and multi-architecture image build were not run locally.
- On real Android Chrome and iPhone Safari, test both an installed app and a browser tab. Check Home Back/Stay/Close, share-sheet or Shortcut entry and Save/Open, Add and Trash, selection long-press, pinch and PDF controls. Verify ordinary desktop flows in Chrome, Firefox and Safari, including Back with reduced motion, keyboard/menu focus and complete upload/share/edit workflows.
- *Fill & Sign* on a real phone: the on-screen keyboard over a field low on the page, iPhone Safari zooming in on small fields, drawing a signature with a finger, and the signature drawn on the phone offered on the computer. Try a real government form, and open the results in Adobe Acrobat and Apple Preview.
- Verify the Home Assistant add-on on a real installation, including startup and login; check the [v3 security checklist](security.md#v3-usability-release-checks). Automated Home Assistant coverage does not replace a real install.
- The ZIP naming tests cover a visible parent and the dated fallback. An extra fixture with different local and UTC calendar dates remains deferred to final review.

## Running locally

Run `npm run typecheck`, `npm test` and `npm run build` in `web`, then `go vet ./...` and `go test ./...` in `server`. To launch the built app and get the first setup link and sign-in codes in the local log, see the [README's local-run instructions](../README.md#development).
