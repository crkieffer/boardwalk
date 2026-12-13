import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';

import {protectNote, unprotectNote, validateRichText} from './board.js';
import {createNoteProtection, decryptNoteContent, deriveNoteProtectionKey, encryptNoteContent}
    from './noteCrypto.js';

export function createNoteProtectionController({getWorkspace, getSelectedNoteId, noteTextView,
    popupContent, popupActions, dismissAnchored, presentAnchored, reportError, commitWorkspace, render,
    onKeyUnlocked}) {
    let noteProtectionKey = null;
    function showNotePassphrase(anchor, title, confirmPassphrase, onAccept) {
        const dialog = new Gtk.Popover({
            css_classes: ['scrumboard-date-menu', 'scrumboard-title-popup'],
        });
        if (anchor === noteTextView) {
            dialog.set_pointing_to(new Gdk.Rectangle({
                x: Math.floor(noteTextView.get_width() / 2),
                y: Math.floor(noteTextView.get_height() / 2),
                width: 1,
                height: 1,
            }));
        }
        const content = popupContent(dialog, title);
        const passphrase = new Gtk.PasswordEntry({
            placeholder_text: confirmPassphrase ? 'Master passphrase (12 characters minimum)' : 'Master passphrase',
            hexpand: true,
            show_peek_icon: true,
        });
        passphrase.update_property([Gtk.AccessibleProperty.LABEL], ['Master passphrase']);
        content.append(passphrase);
        let confirmation = null;
        if (confirmPassphrase) {
            confirmation = new Gtk.PasswordEntry({
                placeholder_text: 'Confirm passphrase',
                hexpand: true,
                show_peek_icon: true,
            });
            confirmation.update_property([Gtk.AccessibleProperty.LABEL], ['Confirm master passphrase']);
            content.append(confirmation);
        }
        const accept = new Gtk.Button({
            label: confirmPassphrase ? 'Protect note' : 'Unlock',
            css_classes: ['suggested-action'],
        });
        const cancel = new Gtk.Button({label: 'Cancel'});
        const updateAccept = () => {
            accept.sensitive = confirmPassphrase
                ? passphrase.text.length >= 12 && passphrase.text === confirmation.text
                : !!passphrase.text;
        };
        passphrase.connect('changed', updateAccept);
        confirmation?.connect('changed', updateAccept);
        content.append(popupActions(cancel, accept));
        const close = () => {
            passphrase.text = '';
            if (confirmation)
                confirmation.text = '';
            dialog.popdown();
            dismissAnchored(dialog);
        };
        const submit = () => {
            if (!accept.sensitive)
                return;
            try {
                if (onAccept(passphrase.text))
                    close();
            } catch (error) {
                reportError(error);
            }
        };
        accept.connect('clicked', submit);
        passphrase.connect('activate', submit);
        confirmation?.connect('activate', submit);
        cancel.connect('clicked', close);
        presentAnchored(anchor, dialog);
        passphrase.grab_focus();
    }

    function clearNoteProtectionKey() {
        noteProtectionKey?.fill(0);
        noteProtectionKey = null;
    }

    function decryptNoteDocument(note, key) {
        const plaintext = decryptNoteContent(note.encryptedContent, note.id, key);
        const document = note.encryptedContent.version === 1
            ? {text: plaintext, formats: []}
            : JSON.parse(plaintext);
        validateRichText(document?.text, document?.formats);
        return document;
    }

    function requestNoteProtectionKey(anchor, noteId, onUnlocked) {
        if (noteProtectionKey) {
            try {
                onUnlocked(noteProtectionKey);
            } catch (error) {
                reportError(error);
            }
            return;
        }
        showNotePassphrase(anchor, 'Unlock protected notes', false, passphrase => {
            const note = getWorkspace().notes?.find(item => item.id === noteId && item.protected);
            if (!note || !getWorkspace().noteProtection)
                throw new Error('This protected note no longer exists.');
            const key = deriveNoteProtectionKey(passphrase, getWorkspace().noteProtection);
            try {
                decryptNoteDocument(note, key);
            } catch {
                key.fill(0);
                throw new Error('Incorrect passphrase or protected note data is damaged.');
            }
            noteProtectionKey = key;
            onKeyUnlocked();
            onUnlocked(key);
            return true;
        });
    }

    function protectNoteWithKey(noteId, key, metadata = null) {
        const note = getWorkspace().notes?.find(item => item.id === noteId);
        if (!note || note.protected) {
            reportError(new Error('This note can no longer be protected.'));
            return false;
        }
        let encryptedContent;
        try {
            encryptedContent = encryptNoteContent(JSON.stringify({
                text: note.content, formats: note.formats ?? [],
            }), note.id, key, 2);
        } catch (error) {
            reportError(error);
            return false;
        }
        const previousKey = noteProtectionKey;
        if (metadata) {
            noteProtectionKey = key;
            onKeyUnlocked();
        }
        const saved = commitWorkspace(next => {
            if (metadata)
                next.noteProtection = metadata;
            protectNote(next, note.id, encryptedContent);
        }, null, false);
        if (!saved) {
            if (metadata) {
                noteProtectionKey = previousKey;
                key.fill(0);
            }
            return false;
        }
        render();
        return true;
    }

    function changeNoteProtection(anchor, note) {
        if (note.protected) {
            requestNoteProtectionKey(anchor, note.id, key => {
                const current = getWorkspace().notes?.find(item => item.id === note.id);
                if (!current?.protected)
                    throw new Error('This protected note no longer exists.');
                let content;
                try {
                    content = decryptNoteDocument(current, key);
                } catch {
                    reportError(new Error('Could not decrypt this protected note.'));
                    return;
                }
                if (commitWorkspace(next => unprotectNote(next, current.id, content.text, content.formats)) &&
                    !getWorkspace().noteProtection)
                    clearNoteProtectionKey();
            });
            return;
        }
        if (noteProtectionKey) {
            protectNoteWithKey(note.id, noteProtectionKey);
            return;
        }
        if (getWorkspace().noteProtection) {
            const protectedNote = getWorkspace().notes.find(item => item.protected);
            requestNoteProtectionKey(anchor, protectedNote.id, key =>
                protectNoteWithKey(note.id, key));
            return;
        }
        showNotePassphrase(anchor, 'Set master passphrase', true, passphrase => {
            const protection = createNoteProtection(passphrase);
            try {
                const protectedNote = protectNoteWithKey(note.id, protection.key, protection.metadata);
                if (!protectedNote && noteProtectionKey !== protection.key)
                    protection.key.fill(0);
                return protectedNote;
            } catch (error) {
                if (noteProtectionKey !== protection.key)
                    protection.key.fill(0);
                throw error;
            }
        });
    }

    function unlockSelectedNote() {
        const note = getWorkspace().notes?.find(item => item.id === getSelectedNoteId() && item.protected);
        if (note && !noteProtectionKey) {
            requestNoteProtectionKey(noteTextView, note.id, () => {
                render();
                noteTextView.grab_focus();
            });
        }
    }

    return {
        getNoteProtectionKey: () => noteProtectionKey,
        clearNoteProtectionKey, decryptNoteDocument, changeNoteProtection, unlockSelectedNote,
    };
}
