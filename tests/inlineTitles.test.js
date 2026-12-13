import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';

Adw.init();
function assert(value, message) {
    if (!value)
        throw new Error(message);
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
function controller(widget, predicate) {
    const controllers = widget.observe_controllers();
    for (let index = 0; index < controllers.get_n_items(); index++) {
        const item = controllers.get_item(index);
        if (predicate(item))
            return item;
    }
    throw new Error('Expected controller was not found');
}
const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-inline-title-XXXXXX'));
const store = new BoardStore(directory.get_child('board.json'));
const workspace = createWorkspace('board');
addList(activeBoard(workspace), 'list', 'List');
addCard(activeBoard(workspace), 'list', 'card', 'Card');
store.save(workspace);
const schemaDirectory = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('schemas');
const source = Gio.SettingsSchemaSource.new_from_directory(schemaDirectory.get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const window = createBoardWindow(null, settings, store);
const list = () => activeBoard(store.load()).lists[0];
const inlineEntry = () => find(window, widget =>
    widget instanceof Gtk.Entry && widget.has_css_class('scrumboard-inline-title'));
const cardTitle = () => find(window, widget =>
    widget instanceof Gtk.Label && widget.has_css_class('scrumboard-card-title'));
const listTitle = () => find(window, widget => widget instanceof Gtk.Label && widget.label === list().title);
const cardButton = () => find(window, widget => widget instanceof Gtk.Button && widget.tooltip_text === 'Edit card');
const listFrame = () => find(window, widget => widget.has_css_class('scrumboard-list'));
function doubleClick(label, target) {
    const [found, bounds] = label.compute_bounds(target);
    assert(found, 'Title is allocated inside its click target');
    const gesture = controller(target, item => item instanceof Gtk.GestureClick &&
        item.get_propagation_phase() === Gtk.PropagationPhase.CAPTURE);
    gesture.emit('released', 2, bounds.get_x() + 1, bounds.get_y() + 1);
}

try {
    window.present();
    await delay(200);
    doubleClick(cardTitle(), cardButton());
    assert(inlineEntry()?.text === 'Card' && !inlineEntry().has_frame &&
        inlineEntry().has_css_class('flat'),
    'Double-clicking a card title opens a borderless inline entry');
    inlineEntry().text = '  ';
    inlineEntry().emit('activate');
    assert(inlineEntry()?.has_css_class('error') && list().cards[0].title === 'Card',
        'An empty title remains editable and is not saved');
    inlineEntry().text = ' Renamed card ';
    const save = store.save;
    store.save = () => { throw new Error('Simulated inline title save failure'); };
    inlineEntry().emit('activate');
    assert(inlineEntry()?.text === ' Renamed card ' && list().cards[0].title === 'Card',
        'A failed save retains the inline draft');
    store.save = save;
    inlineEntry().emit('activate');
    assert(!inlineEntry() && list().cards[0].title === 'Renamed card',
        'Enter retries and saves a trimmed card title');
    await delay(100);

    doubleClick(cardTitle(), cardButton());
    inlineEntry().text = 'Discarded card title';
    const keys = controller(inlineEntry(), item => item instanceof Gtk.EventControllerKey &&
        item.get_propagation_phase() === Gtk.PropagationPhase.CAPTURE);
    keys.emit('key-pressed', Gdk.KEY_Escape, 0, 0);
    assert(!inlineEntry() && list().cards[0].title === 'Renamed card',
        'Escape discards the inline edit');

    doubleClick(listTitle(), listFrame());
    assert(inlineEntry()?.text === 'List', 'Double-clicking a list title opens its inline entry');
    inlineEntry().text = 'Renamed list';
    cardButton().grab_focus();
    await delay(100);
    assert(!inlineEntry() && list().title === 'Renamed list', 'Losing focus saves the list title');
} finally {
    window.destroy();
}
console.log('Inline title tests passed');
