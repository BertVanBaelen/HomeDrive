# Changelog

From v2 on, the first number is the roadmap version (v2, v3, …), the second goes up with each feature and the third with each set of fixes. Home Assistant offers an update as soon as a new version is released.

## 3.0.0

Homedrive is easier to use, on phones and on computers, and you can fill in and sign PDFs. Early parts of some of these features were already in 2.9.0; they are finished and described here for the first time.

**Fill in and sign PDFs**

- Open a PDF and press *Fill & Sign*. Fill in its form fields on the page, and place text, a date, ✓, ✗, a signature or initials anywhere.
- Draw or type your signature. It is kept with your account for all your devices, only you can see and use it, and you manage it in *Account Settings*. It is a picture on the page, not a digital signature with eID or itsme.
- The filled-in PDF becomes the file, and the empty one stays in *Versions*. If you can only view the file, you get a filled-in copy in My Files.
- PDFs with a password, a digital signature or an XFA form, and those over 50 MB or 500 pages, can't be filled in and say why.

**Select several items**

- Click the check circle, Ctrl- or Shift-click, or press and hold on a phone. Then download as one `.zip`, move, star or delete them together, up to 500 at a time. *Undo* brings back what you deleted.

**Phones**

- The + is now in the middle of the tab bar, where it no longer covers a file's ⓘ. *Trash* moved to the account menu.
- Back closes what is open first and then goes back through the folders you visited. In the installed app it ends on Home and asks before closing Homedrive.
- *Save to Homedrive* can make a new folder while you choose where to save, and then goes to Home with a button to open what you saved.

**Viewer**

- Only the photo, PDF or text zooms, not the whole page: pinch, double-tap, Ctrl + wheel or the zoom bar. PDFs stay sharp and show the page number. On phones, swipe to the next file.
- Markdown files open as a formatted page, with a *Page | .md* switch. When a file can only be edited as source, the editor says which part the page editor can't keep.

**Computers**

- Right-click a file, a selection or the empty space in a folder for a menu. Shortcuts: Enter opens, F2 renames, Delete moves to the trash, Alt+Enter shows the details and Ctrl+A selects all.

**Also**

- Going back shrinks a folder or file into its card. This follows your device's *reduce motion* setting.
- Fixed: the edit buttons of a folder could stay visible for a while after your access was reduced to viewing. The server already refused the changes.
- Updated Alpine, the Go toolchain and other dependencies.

The database gets a new table; going back to 2.9.0 means restoring the backup made before the update.

## 2.9.0

**Upload folders**

- *Add → Upload Folder* and dragging folders onto the page upload a folder with all its subfolders. A folder that already exists in the target is joined, and files whose name is taken ask *Replace*, *Keep both* or *Skip* as before. Empty folders are not made. One upload holds at most 10,000 files and 32 levels of folders; add more in parts. Where a browser can't choose folders (some phone browsers), *Upload Folder* works like *Upload Files*.
- While many files arrive, the folder list refreshes at most once a second, and the upload panel shows the first few and counts the rest.
- Fixed: *Add → Folder* closed the dialog before a name could be typed (since v3).

## 2.8.2

**Fix**

- The add-on starts again. 2.8.1 ran as a non-root user, which can't read Home Assistant's root-only `/data/options.json` and stopped with `permission denied`. The add-on runs as root inside its confined container again, as before 2.8.1. Plain Docker is unchanged: it still runs as UID/GID 1000 through `user: "1000:1000"` in the compose example.

## 2.8.1

**Security fixes**

- Passwords are now checked against a common-password and keyboard-pattern list together with password-strength estimation, rejecting weak passwords even when they exceed the minimum length.
- Homedrive runs as a dedicated non-root account in the Docker and Home Assistant image. Docker mounts and `/data` volumes should use UID/GID 1000.
- Updated the Go toolchain and web build dependencies to security-patched releases.
- Added pinned `staticcheck` and `gosec` checks to CI, plus integer-boundary guards around disk-space, archive and password-hashing calculations.

## 2.8.0

**Home Assistant users** (add-on only, with `homeassistant_login` on)

- *Manage Users* → *Add Home Assistant User* adds someone with their name, email address and Home Assistant username instead of an invitation. No email is sent and they need no Homedrive password: they log in on the *Log In with Home Assistant* page, and the code still goes to their email address.
- Home Assistant users are members. Actions that ask for your password again ask them for their Home Assistant password, checked for their own linked user. They can't be unlinked or made administrator until they have a Homedrive password.
- They can choose a Homedrive password later with *Account Settings → Password → Email Me a Link*, or the administrator's *Send Password Link*. Home Assistant login keeps working afterwards.
- Turning `homeassistant_login` off again locks Home Assistant users out until an administrator sends them a password link.
- The database gets a new column; going back to 2.7.0 means restoring the backup made before the update.

## 2.7.0

**Editors, versions and edit locks**

- Open a file and press *Edit*. Markdown files have a page editor with a source view, `.txt` and code files a plain text editor, and `.xlsx` files a spreadsheet grid. Changes are saved as you type. *+ New* can start a Markdown, text or spreadsheet file.
- One person edits a file at a time. Others see who is editing and can't press *Edit* until they stop (or their lock runs out after 2 minutes without activity). If a file changed meanwhile, you can *Reload* or *Save as a copy*.
- Spreadsheets handle one sheet of up to 1,000 rows and 52 columns, with arithmetic, `SUM`, `AVERAGE`, `MIN`, `MAX` and `COUNT`. Styles, column widths and number formats stay. Anything more complex opens read-only, with its values and a *Download* button.
- The info panel of a file lists its *Versions* for people who can edit it. Open or download an old version and *Restore* it. Old versions are kept for `backup_retention_days` (30 by default).
- Uploading a file with the name of an existing one asks *Replace*, *Keep both* or *Skip*, with *Do this for all*. *Replace* adds a new version and keeps the file's shares, link and stars.
- The security review of v2 is in `docs/security-review-v2.md`.

## 2.6.0

**Log in with Home Assistant** (add-on only, off by default)

- Turn on `homeassistant_login` in the add-on options. People whose Homedrive account is linked to a Home Assistant user can then log in with that username and password, followed by the usual email code.
- Admins link usernames on *Manage Users*; people can link their own in *Account Settings*. Email and Homedrive password keep working.
- The add-on now asks for Home Assistant's `auth_api` permission for this.

## 2.5.0

**Thumbnails**

- Files show their contents instead of an icon: photos, video posters with their length, audio covers, the first page of PDFs, the start of text and code files, spreadsheet tables, the contents of `.zip` files, and folders as their first four items.
- iPhone photos (HEIC) and TIFF images now open in the viewer.
- Saved links' video pictures are resized like other thumbnails.
- The image now includes libvips, ffmpeg and poppler (about 150 MB larger).

## 2.4.0

**Descriptions and saved links**

- Files and folders can have a description, written in the info panel by anyone who can edit them. Search finds words in descriptions too, and `homedrive export` puts each description next to its item as a `.description.txt` file.
- Text shared together with files from the Android share menu becomes their description instead of being dropped. The iPhone Shortcut can send a description too.
- Links shared to Homedrive are saved as `.url` files and shown as cards. YouTube and TikTok links get their picture, title and channel; other sites show their name. Tapping the card opens the video in its app or the site in the browser.
- Homedrive asks only YouTube's and TikTok's own preview services, never the linked site, and your browser never loads anything from them.
- The iPhone Shortcut instructions now also cover links. Existing Shortcuts keep working for files.

## 2.3.0

**Storage page**

- A new Storage page shows what My Files takes, split by type, and your largest files, which you can open or move to the trash right there.
- *Free up space*: empty the trash, or delete old versions of files on the drives you can edit. Both ask for your password.
- A meter at the bottom of the sidebar shows how much you use and opens the page. On a phone, Storage is in the account menu.
- Admins also see the data disk (used, free, and how much of it is Homedrive), the usage of every person and shared drive (sizes only, no file names) and the backup. The Backup page moved here; old links to it open Storage.

## 2.2.0

**Sharing and public links**

- Share files and folders with people in the household as *Can view* or *Can edit*. Only people who can edit an item can share it. Shared items appear under *Shared with me*, and in search, Recent and Starred.
- One view-only public link per file or folder, expiring never, after 7 days or after 1 day, with an optional password. Visitors browse shared folders, open files in the viewer and download them one by one or all together as a `.zip`.
- Download any folder you can open as a `.zip` from its info panel.
- Items that are shared or have a link show a people icon.
- Dropdowns are now the same on every device: a menu on computers, a sheet on phones.

## 2.1.0

**Shared drives**

- Anyone can create a shared drive and becomes its manager. Managers add people as viewer, editor or manager, rename the drive, and delete it once it is empty.
- The sidebar has a *Shared drives* group and *Shared with me*. On phones the tabs are Files, Shared, Recent, Starred and Trash.
- Inviting someone, you pick the drives they join. Admins manage the members of every drive from the Users page, without seeing its files.
- Updating from 0.1.0: Family becomes a normal shared drive. Admins become its managers and everyone else stays an editor. If the first admin uses Dutch, it is renamed Familie. New users no longer join it automatically, but the invite form ticks it.

## 0.1.0

The v1 pre-release.

- My Files for everyone and a shared Family drive: browse in a grid or a list, folders, upload (resumable, drag and drop on computers), download, rename, move, trash, search, starred and recent.
- Viewers for images, video, audio, PDF, and text and code.
- Phone app (PWA): share files into Homedrive from any app on Android, and through an Apple Shortcut on iPhone.
- Sign in with a password and a code by email. Admins invite people, manage users and see their devices; no public sign-up.
- Nightly backup to a second location, restorable without Homedrive with `homedrive export`.
- English and Dutch.
