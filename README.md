# Boardwalk

Boardwalk is a GNOME Shell extension for managing project boards and notes in a
movable window. Open it from the top panel and keep it above other windows when
you need it.

- Organize boards into lists and cards; reorder, copy, move, archive, and restore them.
- Add labels, dates, checklists, comments, attachments, and image or color headers.
- Write formatted notes, optionally protecting their contents with a passphrase.
- Search across boards, lists, and cards. Open the in-app Help for details.

Boards, notes, and managed attachments are stored locally under
`~/.local/share/scrumboard/`. Protected note contents are encrypted; note titles
and descriptions are not. There is no passphrase recovery.
Protected notes can be locked from their menu and lock after 15 minutes without
activity in Boardwalk. Their text is not spell-checked. Header images are limited
to 10 MB and attachments to 25 MB. Boardwalk asks before opening potentially
active attachments such as scripts, HTML, and SVG files.

## Requirements

GNOME Shell 48–50, GJS, GTK 4.10 or newer, and libadwaita 1.5 or newer.
Spell checking requires `enchant-2`, `enchant-lsmod-2`, and an installed
dictionary. It uses US English when available, otherwise the system language
or another English dictionary. Spell checking runs locally.

## Install

From this directory:

```sh
gjs -m tests/packaging.test.js
glib-compile-schemas --strict schemas
gnome-extensions pack --force \
  --extra-source=main.js --extra-source=board.js --extra-source=boardWindow.js \
  --extra-source=store.js --extra-source=motion.js --extra-source=popups.js \
  --extra-source=attachments.js --extra-source=searchPopover.js --extra-source=archivePopover.js \
  --extra-source=cardEditor.js --extra-source=cardTransfer.js --extra-source=labelsPopover.js \
  --extra-source=noteProtection.js --extra-source=window.css \
  --extra-source=comments.js --extra-source=icons.js --extra-source=noteCrypto.js \
  --extra-source=helpContent.js --extra-source=helpView.js --extra-source=prefsView.js \
  --extra-source=icons --extra-source=spellCheck.js --extra-source=dateFormat.js \
  --extra-source=header-images --extra-source=vendor \
  --out-dir=/tmp .
gnome-extensions install --force /tmp/boardwalk@crk.shell-extension.zip
```

The packaging test rejects local workspace data and untracked bundled files.

Log out and back in after the first installation on Wayland, then enable it:

```sh
gnome-extensions enable boardwalk@crk
```

If you previously installed `scrumboard@crk`, disable it before enabling
`boardwalk@crk`. Existing boards, notes, and settings are retained.

After an update, close and reopen the board to load its new code. Changes to the
Shell extension itself may require logging out and back in on Wayland.

## Development

Run the model tests with `gjs -m tests/board.test.js`, check the documented
bundle with `gjs -m tests/packaging.test.js`, and run a graphical test, for
example, with `GSETTINGS_BACKEND=memory gjs -m tests/layout.test.js`.
GUI tests require a display and may briefly open windows. Some tests deliberately
log simulated failures. Run `gjs -m main.js` to preview using your normal saved
board; panel placement and pinning require the enabled Shell extension.
The extension launches `main.js` in a separate GJS process; it and its imported
modules are required by the board window, even though they are not loaded into
GNOME Shell.

## License and credits

Boardwalk is licensed under GPL-3.0-or-later; see [LICENSE](LICENSE).
Bundled third-party material retains its own license: Lucide icons
([license](icons/lucide/LICENSE), [current license](icons/lucide/LICENSE-current)),
noble cryptography modules
([details](vendor/README.md)), and CC0 header photos
([sources](header-images/sources.json)).
