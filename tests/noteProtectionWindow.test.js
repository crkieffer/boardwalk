import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {addBoard, addNote, createWorkspace, protectNote, setNoteContent} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {
    createNoteProtection, decryptNoteContent, deriveNoteProtectionKey, encryptNoteContent,
} from '../noteCrypto.js';
import {SpellChecker} from '../spellCheck.js';

Adw.init();
const checkedWords = [];
const checkWords = SpellChecker.prototype.checkWords;
SpellChecker.prototype.checkWords = async function (words) {
    checkedWords.push(...words);
    return checkWords.call(this, words);
};

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function findWidgets(widget, predicate) {
    const matches = predicate(widget) ? [widget] : [];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        matches.push(...findWidgets(child, predicate));
    return matches;
}

function findButton(widget, label) {
    return findWidgets(widget, child =>
        child instanceof Gtk.Button && child.get_label() === label)[0] ?? null;
}

function findNoteMenuItem(menu, label) {
    return findWidgets(menu, widget =>
        widget instanceof Gtk.Button && findWidgets(widget, child =>
            child instanceof Gtk.Label && child.get_label() === label).length)[0] ?? null;
}

function findNotesList(window) {
    return findWidgets(window, widget => widget instanceof Gtk.ListBox)
        .find(list => list.get_row_at_index(0)?.noteId);
}

function settle(milliseconds = 400) {
    const until = GLib.get_monotonic_time() + milliseconds * 1000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

const directoryPath = GLib.dir_make_tmp('scrumboard-note-protection-XXXXXX');
const directory = Gio.File.new_for_path(directoryPath);
const store = new BoardStore(directory.get_child('board.json'));
const schemaDirectory = Gio.File.new_for_uri(import.meta.url)
    .get_parent().get_parent().get_child('schemas').get_path();
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    schemaDirectory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const workspace = createWorkspace('Protection test');
addNote(workspace, 'note-1', 'Protected note', 'Visible description');
setNoteContent(workspace, 'note-1', 'Private text before protection');
addNote(workspace, 'note-2', 'Another note');
setNoteContent(workspace, 'note-2', 'Private text before protection');
store.save(workspace);

let window = createBoardWindow(null, settings, store);
window.present();
settle();
let notesList = findNotesList(window);
const noteRow = () => notesList.get_row_at_index(0);
const actionsButton = () => findWidgets(noteRow(), widget =>
    widget instanceof Gtk.Button && widget.get_tooltip_text() === 'Note actions')[0];
notesList.emit('row-activated', noteRow());
const initialTextView = findWidgets(window, widget => widget.has_css_class('scrumboard-note-text'))[0];
settle();
assert(initialTextView.get_pango_context().get_font_description().get_size() >
    window.get_pango_context().get_font_description().get_size() &&
    initialTextView.pixels_below_lines > 0 && initialTextView.pixels_inside_wrap > 0,
'Note text is larger and has extra spacing for both newlines and wrapped lines');
initialTextView.buffer.text = 'First line\nSecond line';
settle();
const firstLine = initialTextView.get_iter_location(initialTextView.buffer.get_iter_at_line(0)[1]);
const secondLine = initialTextView.get_iter_location(initialTextView.buffer.get_iter_at_line(1)[1]);
assert(secondLine.y - firstLine.y > firstLine.height,
    'The displayed lines have visible separation');
initialTextView.buffer.text = 'Private text before protection';
initialTextView.buffer.select_range(
    initialTextView.buffer.get_iter_at_offset(0), initialTextView.buffer.get_iter_at_offset(7));
const bold = findWidgets(window, widget =>
    widget instanceof Gtk.ToggleButton && widget.get_tooltip_text() === 'Bold')[0];
bold.active = true;
settle(1200);
assert(store.load().notes[0].formats.some(format =>
    format.style === 'bold' && format.start === 0 && format.end === 7),
'Formatting-only edits autosave in an unprotected note');
notesList.emit('row-activated', notesList.get_row_at_index(1));
assert(!initialTextView.buffer.get_iter_at_offset(1).has_tag(initialTextView.buffer.tag_table.lookup('bold')) &&
    !initialTextView.buffer.can_undo,
'Switching notes with identical text restores their own formatting and clears undo history');
initialTextView.buffer.text = '---';
initialTextView.buffer.place_cursor(initialTextView.buffer.get_end_iter());
initialTextView.buffer.insert_at_cursor('\n', -1);
assert(initialTextView.buffer.text === '\u2500'.repeat(20) + '\n',
    'Typing three hyphens alone converts the line to a divider');
initialTextView.buffer.text = 'List item';
initialTextView.buffer.place_cursor(initialTextView.buffer.get_end_iter());
findWidgets(window, widget =>
    widget instanceof Gtk.Button && widget.get_tooltip_text() === 'Bullet list')[0].emit('clicked');
findWidgets(window, widget =>
    widget instanceof Gtk.MenuButton && widget.get_tooltip_text() === 'Insert emoji')[0]
    .popover.emit('emoji-picked', '\u{1f600}');
assert(initialTextView.buffer.text === '\u2022 List item\u{1f600}',
    'Notes reuse the comment bullet-list and emoji controls');
notesList.emit('row-activated', noteRow());
assert(store.load().notes[1].content === '\u2022 List item\u{1f600}',
    'Note list and emoji edits are saved when switching notes');
assert(initialTextView.buffer.get_iter_at_offset(1).has_tag(initialTextView.buffer.tag_table.lookup('bold')),
    'Switching back restores the saved formatting');
initialTextView.buffer.select_range(
    initialTextView.buffer.get_iter_at_offset(0), initialTextView.buffer.get_iter_at_offset(7));
const link = findWidgets(window, widget =>
    widget instanceof Gtk.MenuButton && widget.get_tooltip_text() === 'Insert link')[0];
link.popup();
const linkEntry = findWidgets(link.popover, widget => widget instanceof Gtk.Entry)[0];
linkEntry.text = 'https://private.example/path';
findButton(link.popover, 'Add link').emit('clicked');
settle(1200);
assert(store.load().notes[0].formats.some(format =>
    format.style === 'link' && format.url === 'https://private.example/path'),
'Link formatting autosaves with the note');
function chooseColor(tooltip, color) {
    const button = findWidgets(window, widget =>
        widget instanceof Gtk.MenuButton && widget.get_tooltip_text() === tooltip)[0];
    button.popup();
    if (color) {
        const rgba = new Gdk.RGBA();
        assert(rgba.parse(color), 'Test color is valid');
        findWidgets(button.popover, widget => widget instanceof Gtk.ColorChooserWidget)[0].rgba = rgba;
    }
    findButton(button.popover, color ? 'Apply' : 'Default').emit('clicked');
}
initialTextView.buffer.select_range(
    initialTextView.buffer.get_iter_at_offset(0), initialTextView.buffer.get_iter_at_offset(7));
chooseColor('Font color', '#123456');
initialTextView.buffer.select_range(
    initialTextView.buffer.get_iter_at_offset(2), initialTextView.buffer.get_iter_at_offset(5));
chooseColor('Background color', '#abcdef');
settle(1200);
assert(store.load().notes[0].formats.some(format =>
    format.style === 'foreground' && format.color === '#123456' && format.start === 0 && format.end === 7) &&
    store.load().notes[0].formats.some(format =>
        format.style === 'background' && format.color === '#abcdef' && format.start === 2 && format.end === 5),
'Font and background colors autosave with their selected ranges');
notesList.emit('row-activated', notesList.get_row_at_index(1));
notesList.emit('row-activated', noteRow());
assert(initialTextView.buffer.get_iter_at_offset(3).get_tags()
    .some(tag => tag.background_set), 'Saved colors are restored after switching notes');
initialTextView.buffer.select_range(
    initialTextView.buffer.get_iter_at_offset(3), initialTextView.buffer.get_iter_at_offset(4));
chooseColor('Background color', null);
settle(1200);
assert(store.load().notes[0].formats.filter(format => format.style === 'background').length === 2,
    'Default removes only the selected portion of a color');
initialTextView.buffer.place_cursor(initialTextView.buffer.get_end_iter());
chooseColor('Font color', '#ff0000');
initialTextView.buffer.insert_at_cursor('!', -1);
settle(1200);
assert(store.load().notes[0].formats.some(format =>
    format.style === 'foreground' && format.color === '#ff0000' &&
    format.end === [...initialTextView.buffer.text].length),
'A color selected without a range applies to subsequently typed text');
initialTextView.buffer.delete(initialTextView.buffer.get_iter_at_offset([...initialTextView.buffer.text].length - 1),
    initialTextView.buffer.get_end_iter());
actionsButton().emit('clicked');
let menu = findWidgets(noteRow(), widget => widget instanceof Gtk.Popover)[0];
const protectItem = findNoteMenuItem(menu, 'Protect');
assert(findWidgets(protectItem, widget => widget instanceof Gtk.Image)
    .some(image => image.get_gicon()?.get_file()?.get_basename() === 'lock-symbolic.svg'),
'Protect uses a closed lock icon');
protectItem.emit('clicked');
let protectionPopup = findWidgets(actionsButton(), widget =>
    widget instanceof Gtk.Popover).find(popup => findButton(popup, 'Protect note'));
let passphrases = findWidgets(protectionPopup, widget => widget instanceof Gtk.PasswordEntry);
assert(passphrases.length === 2, 'Protecting a note requires passphrase confirmation');
assert(passphrases.every(entry => entry.get_show_peek_icon()),
    'Both passphrase fields offer the password visibility control');
assert(passphrases[0].placeholder_text === 'Master passphrase (12 characters minimum)' &&
    !findWidgets(protectionPopup, widget => widget instanceof Gtk.Label &&
        widget.get_label().includes('Titles and descriptions stay visible')).length,
    'The password popup omits the advice while retaining the passphrase length hint');
passphrases[0].text = 'scrumboard test passphrase';
passphrases[1].text = 'scrumboard test passphrase';
passphrases[1].emit('activate');

let savedNote = store.load().notes[0];
assert(savedNote.protected && !('content' in savedNote) &&
    !('formats' in savedNote) && savedNote.encryptedContent.version === 2 &&
    !JSON.stringify(savedNote).includes('Private text before protection') &&
    !JSON.stringify(store.load()).includes('https://private.example/path'),
'Protected note plaintext is not saved in the workspace');
const key = deriveNoteProtectionKey('scrumboard test passphrase', store.load().noteProtection);
const decrypted = JSON.parse(decryptNoteContent(savedNote.encryptedContent, savedNote.id, key));
key.fill(0);
assert(decrypted.formats.some(format => format.style === 'link' &&
    format.url === 'https://private.example/path'),
'Protected note links are encrypted with the text and formatting');
assert(decrypted.formats.some(format => format.style === 'foreground' && format.color === '#123456') &&
    !JSON.stringify(savedNote).includes('#123456'),
'Protected note colors are encrypted with the content');
assert(savedNote.title === 'Protected note' &&
    savedNote.description === 'Visible description',
'Protection leaves note titles and descriptions visible');
window.destroy();
settle();

window = createBoardWindow(null, settings, store);
window.present();
settle();
notesList = findNotesList(window);
notesList.emit('row-activated', noteRow());
const textView = findWidgets(window, widget => widget.has_css_class('scrumboard-note-text'))[0];
protectionPopup = findWidgets(window, widget => widget instanceof Gtk.Popover)
    .find(popup => findButton(popup, 'Unlock'));
settle();
assert(protectionPopup?.get_mapped() && !findWidgets(window, widget =>
    widget.has_css_class('scrumboard-note-lock') ||
    (widget instanceof Gtk.Button && widget.get_label() === 'Unlock note') ||
    (widget instanceof Gtk.Label &&
        widget.get_label() === 'Unlock protected notes with your master passphrase')).length,
'Opening a protected note shows only the password popup, not a separate lock screen');
findButton(protectionPopup, 'Cancel').emit('clicked');
assert(!textView.editable && textView.buffer.text === '',
    'Dismissing the popup leaves the note locked');
notesList.emit('row-activated', noteRow());
protectionPopup = findWidgets(window, widget => widget instanceof Gtk.Popover)
    .find(popup => findButton(popup, 'Unlock'));
settle();
assert(protectionPopup?.get_mapped(), 'Selecting the note again reopens the password popup');
passphrases = findWidgets(protectionPopup, widget => widget instanceof Gtk.PasswordEntry);
assert(passphrases.length === 1 && passphrases[0].get_show_peek_icon(),
    'The unlock passphrase field offers the password visibility control');
passphrases[0].text = 'incorrect passphrase';
findButton(protectionPopup, 'Unlock').emit('clicked');
assert(!textView.editable && textView.buffer.text === '',
'An incorrect passphrase leaves the protected note locked');
passphrases[0].text = 'scrumboard test passphrase';
findButton(protectionPopup, 'Unlock').emit('clicked');
assert(textView.editable &&
    textView.buffer.text === 'Private text before protection' &&
    textView.buffer.get_iter_at_offset(1).has_tag(textView.buffer.tag_table.lookup('bold')) &&
    textView.buffer.get_iter_at_offset(1).get_tags().some(tag => tag.foreground_set),
'The correct passphrase unlocks the note for the app run');

const originalCiphertext = store.load().notes[0].encryptedContent.ciphertext;
textView.buffer.text = 'Private text after editing';
textView.buffer.select_range(textView.buffer.get_iter_at_offset(0), textView.buffer.get_iter_at_offset(7));
findWidgets(window, widget =>
    widget instanceof Gtk.ToggleButton && widget.get_tooltip_text() === 'Italic')[0].active = true;
settle(1200);
savedNote = store.load().notes[0];
assert(savedNote.protected && savedNote.encryptedContent.ciphertext !== originalCiphertext &&
    !JSON.stringify(store.load()).includes('Private text after editing'),
'Edited protected text autosaves as fresh ciphertext');
const formattedCiphertext = savedNote.encryptedContent.ciphertext;
textView.buffer.select_range(textView.buffer.get_iter_at_offset(0), textView.buffer.get_iter_at_offset(7));
findWidgets(window, widget =>
    widget instanceof Gtk.ToggleButton && widget.get_tooltip_text() === 'Underline')[0].active = true;
settle(1200);
assert(store.load().notes[0].encryptedContent.ciphertext !== formattedCiphertext,
    'Formatting-only edits to protected notes are autosaved as ciphertext');

textView.buffer.insert(textView.buffer.get_end_iter(), ' confidentialuniqueword', -1);
settle(1200);
assert(!checkedWords.includes('confidentialuniqueword'),
    'Decrypted protected-note text is not sent to spell checking');
textView.buffer.delete(textView.buffer.get_iter_at_offset('Private text after editing'.length),
    textView.buffer.get_end_iter());
const reopenedActionsButton = findWidgets(noteRow(), widget =>
    widget instanceof Gtk.Button && widget.get_tooltip_text() === 'Note actions')[0];
reopenedActionsButton.emit('clicked');
menu = findWidgets(noteRow(), widget => widget instanceof Gtk.Popover)[0];
findNoteMenuItem(menu, 'Lock protected notes').emit('clicked');
assert(!textView.editable && textView.buffer.text === '',
    'Manual locking flushes edits and clears the protected note view');
notesList.emit('row-activated', noteRow());
protectionPopup = findWidgets(window, widget => widget instanceof Gtk.Popover)
    .find(popup => findButton(popup, 'Unlock'));
findWidgets(protectionPopup, widget => widget instanceof Gtk.PasswordEntry)[0].text = 'scrumboard test passphrase';
findButton(protectionPopup, 'Unlock').emit('clicked');
assert(textView.buffer.text === 'Private text after editing',
    'The latest protected text is saved before locking');
findWidgets(noteRow(), widget =>
    widget instanceof Gtk.Button && widget.get_tooltip_text() === 'Note actions')[0].emit('clicked');
menu = findWidgets(noteRow(), widget => widget instanceof Gtk.Popover)[0];
const unprotectItem = findNoteMenuItem(menu, 'Remove protection');
assert(findWidgets(unprotectItem, widget => widget instanceof Gtk.Image)
    .some(image => image.get_gicon()?.get_file()?.get_basename() === 'lock-open-symbolic.svg'),
'Remove protection uses an open lock icon');
unprotectItem.emit('clicked');
savedNote = store.load().notes[0];
assert(!savedNote.protected && savedNote.content === 'Private text after editing' &&
    savedNote.formats.some(format => format.style === 'italic' && format.start === 0 && format.end === 7) &&
    savedNote.formats.some(format => format.style === 'underline' && format.start === 0 && format.end === 7) &&
    !savedNote.encryptedContent && store.load().noteProtection === undefined,
'Removing protection restores plaintext and removes unused key metadata');
window.destroy();
settle();

const legacy = store.load();
const legacyProtection = createNoteProtection('legacy test passphrase');
legacy.noteProtection = legacyProtection.metadata;
protectNote(legacy, 'note-1',
    encryptNoteContent('{"text":"This is old plaintext"}', 'note-1', legacyProtection.key));
legacyProtection.key.fill(0);
store.save(legacy);
window = createBoardWindow(null, settings, store);
window.present();
settle();
notesList = findNotesList(window);
notesList.emit('row-activated', noteRow());
protectionPopup = findWidgets(window, widget => widget instanceof Gtk.Popover)
    .find(popup => findButton(popup, 'Unlock'));
findWidgets(protectionPopup, widget => widget instanceof Gtk.PasswordEntry)[0].text = 'legacy test passphrase';
findButton(protectionPopup, 'Unlock').emit('clicked');
const legacyView = findWidgets(window, widget => widget.has_css_class('scrumboard-note-text'))[0];
assert(legacyView.buffer.text === '{"text":"This is old plaintext"}',
    'Legacy encrypted notes retain their original plaintext, even when it resembles JSON');
window.destroy();
settle();

window = createBoardWindow(null, settings, store, {noteLockIdleSeconds: 1});
window.present();
settle();
notesList = findNotesList(window);
notesList.emit('row-activated', noteRow());
protectionPopup = findWidgets(window, widget => widget instanceof Gtk.Popover)
    .find(popup => findButton(popup, 'Unlock'));
findWidgets(protectionPopup, widget => widget instanceof Gtk.PasswordEntry)[0].text = 'legacy test passphrase';
findButton(protectionPopup, 'Unlock').emit('clicked');
const idleView = findWidgets(window, widget => widget.has_css_class('scrumboard-note-text'))[0];
idleView.buffer.text = 'Unsaved before idle lock';
settle(2500);
assert(!idleView.editable && idleView.buffer.text === '',
    'The idle timeout locks the note and removes decrypted text');
const idleKey = deriveNoteProtectionKey('legacy test passphrase', store.load().noteProtection);
const idleSaved = store.load().notes[0];
assert(JSON.parse(decryptNoteContent(idleSaved.encryptedContent, idleSaved.id, idleKey)).text ===
    'Unsaved before idle lock', 'Idle locking preserves the latest edits');
idleKey.fill(0);
window.destroy();
settle();

const sidebarWorkspace = store.load();
addBoard(sidebarWorkspace, 'board-2', 'Second board');
store.save(sidebarWorkspace);
window = createBoardWindow(null, settings, store);
window.present();
settle();
notesList = findNotesList(window);
const boardList = findWidgets(window, widget => widget instanceof Gtk.ListBox)
    .find(list => list.get_row_at_index(0)?.boardId);
const runMove = (list, index, tooltip, label) => {
    const row = list.get_row_at_index(index);
    findWidgets(row, widget => widget instanceof Gtk.Button && widget.tooltip_text === tooltip)[0].emit('clicked');
    const popup = findWidgets(row, widget => widget instanceof Gtk.Popover)[0];
    const item = findNoteMenuItem(popup, label);
    assert(item.sensitive, `${label} is available`);
    item.emit('clicked');
};
runMove(boardList, 1, 'Board actions', 'Move up');
assert(store.load().boards[0].id === 'board-2' && store.load().activeBoardId === 'board-2',
    'Board menu saves the order without changing the selected board');
runMove(boardList, 0, 'Board actions', 'Move down');
assert(store.load().boards[1].id === 'board-2', 'Board menu can move an item back down');
notesList.emit('row-activated', notesList.get_row_at_index(1));
const sidebarNoteView = findWidgets(window, widget => widget.has_css_class('scrumboard-note-text'))[0];
sidebarNoteView.buffer.text = 'Pending edit before moving';
runMove(notesList, 0, 'Note actions', 'Move down');
assert(store.load().notes.map(note => note.id).join(',') === 'note-2,note-1' &&
    store.load().notes[0].content === 'Pending edit before moving' &&
    sidebarNoteView.buffer.text === 'Pending edit before moving',
    'Moving a note saves pending edits and keeps the selected note open');
runMove(notesList, 1, 'Note actions', 'Move up');
assert(store.load().notes[0].id === 'note-1', 'Note menu can move an item back up');
const firstRow = notesList.get_row_at_index(0);
findWidgets(firstRow, widget => widget instanceof Gtk.Button && widget.tooltip_text === 'Note actions')[0]
    .emit('clicked');
const firstMenu = findWidgets(firstRow, widget => widget instanceof Gtk.Popover)[0];
assert(!findNoteMenuItem(firstMenu, 'Move up').sensitive, 'The first item cannot move farther up');
window.destroy();
settle();

directory.get_child('board.json').delete(null);
directory.delete(null);
console.log('Protected note window tests passed');
