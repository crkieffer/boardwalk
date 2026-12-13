import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import {chooseDictionary, parseSpelling, spellingWords, SpellChecker} from '../spellCheck.js';
import {createCommentsSection} from '../comments.js';
import {activeBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';

Adw.init();
function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}
async function waitFor(condition, message) {
    const deadline = GLib.get_monotonic_time() + 5000000;
    while (!condition()) {
        assert(GLib.get_monotonic_time() < deadline, message);
        await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        }));
    }
}
function find(widget, predicate) {
    if (predicate(widget))
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = find(child, predicate);
        if (found)
            return found;
    }
    return null;
}
function contextClick(widget, x, y) {
    const controllers = widget.observe_controllers();
    for (let i = 0; i < controllers.get_n_items(); i++) {
        const controller = controllers.get_item(i);
        if (controller instanceof Gtk.GestureClick && controller.get_button() === Gdk.BUTTON_SECONDARY)
            controller.emit('pressed', 1, x, y);
    }
}
const words = spellingWords('🙂 café mispeling https://mispeling.invalid hello’s');
assert(chooseDictionary(['fr_FR', 'en_US', 'en_GB'], ['fr_FR.UTF-8']) === 'en_US',
    'US English remains the preferred dictionary');
assert(chooseDictionary(['fr_FR', 'en_GB'], ['fr_FR.UTF-8']) === 'fr_FR',
    'The system locale is used when US English is missing');
assert(chooseDictionary(['en_GB'], ['de_DE.UTF-8']) === 'en_GB' &&
    chooseDictionary(['fr_FR'], ['de_DE.UTF-8']) === null,
    'Another English dictionary is the last fallback, and a missing match is reported');
assert(words.map(item => item.word).join(',') === 'café,mispeling,hello’s' &&
    words[1].start === 7 && words[1].byteStart === 11,
'Spell checking skips URLs and preserves Unicode character and UTF-8 byte positions');
for (const output of ['invalid', '@(#) Enchant\n*\n\n']) {
    let failed = false;
    try {
        parseSpelling(['hello', 'mispeling'], output);
    } catch (error) {
        failed = error.message.includes('response');
    }
    assert(failed, 'Malformed and incomplete native spell-check responses are rejected');
}
const errors = [];
const checker = new SpellChecker(error => errors.push(error));
const cacheChecker = new SpellChecker(error => errors.push(error));
const failureErrors = [];
const failingChecker = new SpellChecker(error => failureErrors.push(error));
const window = new Adw.Window({default_width: 500, default_height: 300});
try {
    const checked = await checker.checkWords(['hello', 'mispeling', 'colour', 'color']);
    assert(checked.get('hello') === null && checked.get('color') === null &&
        checked.get('mispeling').includes('misspelling') && Array.isArray(checked.get('colour')),
    'The real installed US English dictionary accepts correct words and supplies native suggestions');
    const entry = new Gtk.Entry({text: '🙂 mispeling hello'});
    const label = new Gtk.Label({label: entry.text});
    const originalAttributes = new Pango.AttrList();
    originalAttributes.insert(Pango.attr_weight_new(Pango.Weight.BOLD));
    label.set_attributes(originalAttributes);
    const view = new Gtk.TextView();
    view.buffer.text = entry.text;
    const bold = new Gtk.TextTag({weight: Pango.Weight.BOLD});
    view.buffer.tag_table.add(bold);
    view.buffer.apply_tag(bold, view.buffer.get_iter_at_offset(2), view.buffer.get_iter_at_offset(11));
    checker.attach(entry);
    checker.attach(view);
    checker.attachLabel(label);
    const failingEntry = new Gtk.Entry({text: 'mispeling'});
    const cacheEntry = new Gtk.Entry();
    const wordFor = index => {
        let word = '';
        do {
            word = String.fromCharCode(97 + index % 26) + word;
            index = Math.floor(index / 26);
        } while (index);
        return `word${word}`;
    };
    const cacheWords = Array.from({length: 5100}, (_value, index) => wordFor(index));
    cacheEntry.text = cacheWords.join(' ');
    cacheChecker.checkWords = async requested => new Map(requested.map((word, index) =>
        [word, index === 0 ? ['replacement'] : null]));
    cacheChecker.attach(cacheEntry);
    failingChecker.checkWords = async () => { throw new Error('Simulated system spell-check failure'); };
    failingChecker.attach(failingEntry);
    let savedComment = null;
    const comments = createCommentsSection([], comment => {
        savedComment = comment;
        return true;
    }, error => errors.push(error), null, checker);
    const commentView = find(comments, widget => widget instanceof Gtk.TextView);
    commentView.buffer.text = 'mispeling';
    commentView.buffer.apply_tag(commentView.buffer.tag_table.lookup('bold'),
        commentView.buffer.get_start_iter(), commentView.buffer.get_end_iter());
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12});
    for (const widget of [entry, label, view, failingEntry, comments, cacheEntry])
        box.append(widget);
    window.content = box;
    window.present();
    const marked = offset => view.buffer.get_iter_at_offset(offset).get_tags()
        .some(tag => tag.underline === Pango.Underline.DOUBLE);
    await waitFor(() => {
        if (errors.length)
            throw errors[0];
        return marked(2) && entry.get_attributes()?.to_string().includes('underline double') &&
            label.get_attributes()?.to_string().includes('underline double');
    },
        'Both single-line and multiline fields receive more prominent native double underlines');
    assert(!marked(12) && entry.get_attributes().to_string().includes('5 14'),
        'Only the incorrect word is marked, with UTF-8-correct single-line attribute positions');
    await waitFor(() => cacheChecker.cache.size === 5000 && !cacheChecker.running,
        'The spelling cache did not enforce its size limit');
    cacheEntry.set_position(1);
    assert(cacheEntry.get_extra_menu().get_n_items() > 0,
        'Suggestions for visible text remain available after cache eviction');
    assert(label.get_attributes().to_string().includes('5 14') &&
        label.get_attributes().to_string().includes('weight bold'),
    'Read-only labels underline the incorrect UTF-8 range while retaining their original attributes');
    label.label = 'hello';
    await waitFor(() => !label.get_attributes()?.to_string().includes('underline double'),
        'Changing a label clears obsolete spelling markers');
    entry.set_position(5);
    view.buffer.place_cursor(view.buffer.get_iter_at_offset(5));
    assert(entry.get_extra_menu().get_n_items() && view.get_extra_menu().get_n_items(),
        'The native context menus contain spelling suggestions at an incorrect word');
    entry.set_position(15);
    view.buffer.place_cursor(view.buffer.get_iter_at_offset(15));
    const [cursorRect] = entry.get_delegate().compute_cursor_extents(5);
    const [, point] = entry.get_delegate().compute_point(entry, new Graphene.Point({
        x: cursorRect.get_x(), y: cursorRect.get_y() + cursorRect.get_height() / 2,
    }));
    contextClick(entry, point.x, point.y);
    const textRect = view.get_iter_location(view.buffer.get_iter_at_offset(5));
    const [textX, textY] = view.buffer_to_window_coords(Gtk.TextWindowType.WIDGET,
        textRect.x, textRect.y + Math.floor(textRect.height / 2));
    contextClick(view, textX, textY);
    assert(entry.get_extra_menu().get_n_items() && view.get_extra_menu().get_n_items(),
        'Right-clicking checks the clicked word even when the insertion cursor is elsewhere');
    assert(entry.activate_action('spelling.correct', new GLib.Variant('s', 'misspelling')) &&
        view.activate_action('spelling.correct', new GLib.Variant('s', 'misspelling')),
    'Spelling corrections are available through the native widget action system');
    assert(entry.text === '🙂 misspelling hello' && view.buffer.text === entry.text &&
        view.buffer.get_iter_at_offset(3).has_tag(bold),
    'Corrections preserve surrounding Unicode text and rich-text formatting');
    entry.text = 'mispeling';
    entry.text = 'hello';
    await waitFor(() => !entry.get_attributes()?.to_string().includes('underline double') &&
        !entry.get_extra_menu().get_n_items(), 'Editing clears obsolete spelling markers and suggestions');
    assert(entry.text === 'hello', 'Asynchronous checking never changes the text automatically');
    await waitFor(() => failureErrors.length === 1, 'System spell-check failures are explicitly reported');
    assert(failingEntry.text === 'mispeling' && failureErrors[0].message.includes('Simulated'),
        'A system spell-check failure preserves the original text');
    await waitFor(() => commentView.buffer.get_start_iter().get_tags()
        .some(tag => tag.underline === Pango.Underline.DOUBLE),
    'The real comment composer receives spell checking');
    find(comments, widget => widget.get_tooltip_text?.() === 'Post comment').emit('clicked');
    assert(savedComment?.text === 'mispeling' && savedComment.formats.length === 1 &&
        savedComment.formats[0].style === 'bold',
    'Saving a comment retains formatting without persisting spelling markers');
    assert(!errors.length, `Native spelling checks and corrections succeed: ${errors.map(error => error.message)}`);
} finally {
    checker.close();
    cacheChecker.close();
    failingChecker.close();
    window.destroy();
}
const boardDirectory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-spelling-board-XXXXXX'));
const boardStore = new BoardStore(boardDirectory.get_child('board.json'));
const workspace = createWorkspace('board');
addList(activeBoard(workspace), 'list', 'List');
addCard(activeBoard(workspace), 'list', 'card', '🙂 mispeling hello');
boardStore.save(workspace);
const schemaDirectory = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('schemas');
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(schemaDirectory.get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const boardWindow = createBoardWindow(null, settings, boardStore);
try {
    boardWindow.present();
    const title = () => find(boardWindow, widget => widget.has_css_class('scrumboard-card-title'));
    await waitFor(() => title()?.get_mapped() &&
        title().get_attributes()?.to_string().includes('underline double'),
    'Visible card titles receive spelling markers without opening the editor');
    assert(title().get_text() === '🙂 mispeling hello' &&
        title().get_attributes().to_string().includes('5 14'),
    'The card displays its unchanged title and marks only the misspelled word');
    const cardButton = title().get_ancestor(Gtk.Button);
    const cardFrame = cardButton.get_ancestor(Gtk.Frame);
    contextClick(cardFrame, 4, 4);
    const cardMenu = find(cardFrame, widget => widget instanceof Gtk.Popover &&
        widget.has_css_class('menu'));
    assert(cardMenu?.get_visible() && find(cardMenu, widget => widget instanceof Gtk.Label &&
        widget.get_label() === 'Archive'), 'Spelling marks leave the card right-click menu intact');
    cardMenu.popdown();
    cardButton.emit('clicked');
    const editor = find(boardWindow, widget => widget instanceof Gtk.Popover &&
        widget.has_css_class('scrumboard-card-editor') && widget.get_visible());
    const titleEntry = find(editor, widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'Card title');
    titleEntry.text = 'hello';
    find(editor, widget => widget.get_tooltip_text?.() === 'Close card').emit('clicked');
    await waitFor(() => title()?.get_text() === 'hello' && title().get_mapped() &&
        !title().get_attributes()?.to_string().includes('underline double'),
    'Saving a corrected title updates the card and removes the marker');
    assert(activeBoard(boardStore.load()).lists[0].cards[0].title === 'hello',
        'Card title corrections persist normally');
} finally {
    boardWindow.destroy();
}
console.log('System English spell-check tests passed');
