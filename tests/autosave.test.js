import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createApplication, createBoardWindow} from '../boardWindow.js';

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
const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
async function waitFor(predicate, message) {
    for (let i = 0; i < 150; i++) {
        if (predicate())
            return;
        await delay(20);
    }
    throw new Error(message);
}
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-autosave-XXXXXX'));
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
const attachment = directory.get_child('example.txt');
attachment.replace_contents('test', null, false, Gio.FileCreateFlags.NONE, null);
const window = createBoardWindow(null, settings, store, {
    chooseAttachmentFiles: async () => [attachment],
});
const card = () => activeBoard(store.load()).lists[0].cards[0];
const button = (root, tooltip) => find(root, widget => widget.get_tooltip_text?.() === tooltip);
const editor = () => find(window, widget => widget instanceof Gtk.Popover &&
    widget.has_css_class('scrumboard-card-editor') && widget.get_visible());
const confirmation = () => find(window, widget => widget instanceof Gtk.Popover &&
    widget.has_css_class('scrumboard-confirm-popup') && widget.get_visible());

try {
    window.present();
    await delay(200);
    button(window, 'Edit card').emit('clicked');
    await delay(200);
    const title = find(editor(), widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'Card title');
    const description = find(editor(), widget => widget instanceof Gtk.TextView &&
        widget.has_css_class('scrumboard-description-text'));
    const scroll = find(editor(), widget => widget.has_css_class('scrumboard-editor-content'));
    const section = widget => {
        while (!widget.has_css_class('scrumboard-editor-section'))
            widget = widget.get_parent();
        return widget;
    };
    const [hasTitleBounds, titleBounds] = section(title).compute_bounds(scroll);
    const [hasDescriptionBounds, descriptionBounds] = section(description).compute_bounds(scroll);
    assert(hasTitleBounds && hasDescriptionBounds &&
        Math.abs(descriptionBounds.get_y() - titleBounds.get_y() - titleBounds.get_height() - 7) <= 1,
    'Title and Description are separated by a compact 7px gap');
    const bottomGap = scroll.get_height() - descriptionBounds.get_y() - descriptionBounds.get_height();
    assert(Math.abs(bottomGap - 7) <= 1, 'The editor fits the last section with a compact bottom gap');
    title.text = 'Updated card';
    description.grab_focus();
    await waitFor(() => card().title === 'Updated card', 'Title did not save on focus loss');
    description.buffer.text = 'Description autosaved';
    await waitFor(() => card().description === 'Description autosaved',
        'Description did not save after a pause');
    title.text = '';
    description.buffer.text = 'Independent description';
    await waitFor(() => card().description === 'Independent description',
        'Invalid title blocked the description');
    assert(card().title === 'Updated card', 'An empty title does not overwrite the saved title');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation(), 'Closing an invalid draft asks before discarding it');
    button(confirmation(), 'Cancel discard').emit('clicked');
    assert(window.emit('close-request') && editor() && confirmation(),
        'Closing the window is blocked while an invalid title is unsaved');
    button(confirmation(), 'Cancel discard').emit('clicked');
    title.text = 'Corrected card';
    description.grab_focus();
    await waitFor(() => card().title === 'Corrected card', 'Corrected title did not save');

    button(editor(), 'Label').emit('clicked');
    let labels = find(editor(), widget => widget.has_css_class('scrumboard-label-menu'));
    find(labels, widget => widget instanceof Gtk.Button && widget.get_label() === 'Add label')
        .emit('clicked');
    find(labels, widget => widget instanceof Gtk.Entry && widget.get_placeholder_text() === 'Label name')
        .text = 'Feature';
    button(labels, 'Close labels').emit('clicked');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation(), 'An unfinished new label prevents silent closure');
    button(confirmation(), 'Cancel discard').emit('clicked');
    button(editor(), 'Label').emit('clicked');
    labels = find(editor(), widget => widget.has_css_class('scrumboard-label-menu'));
    find(labels, widget => widget instanceof Gtk.Button && widget.get_label() === 'Add label')
        .emit('clicked');
    assert(find(labels, widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'Label name').text === 'Feature',
    'Reopening label creation restores its unfinished draft');
    button(labels, 'Create label').emit('clicked');
    assert(card().labelIds?.length === 1 && activeBoard(store.load()).labels[0].title === 'Feature',
        'Creating and selecting a label saves immediately');
    button(labels, 'Edit Feature').emit('clicked');
    const labelName = find(labels, widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'Label name');
    labelName.text = 'Improved feature';
    const color = button(labels, 'Label color');
    color.selected = 4;
    await waitFor(() => activeBoard(store.load()).labels[0].title === 'Improved feature' &&
        activeBoard(store.load()).labels[0].color === 'purple',
    'Label name and color did not autosave');
    button(labels, 'Done editing label').emit('clicked');
    button(labels, 'Close labels').emit('clicked');

    const dates = button(editor(), 'Dates');
    dates.popup();
    const datesPopup = dates.get_popover();
    const due = find(datesPopup, widget => widget instanceof Gtk.CheckButton && widget.get_label() === 'Due date');
    due.active = true;
    const calendar = find(datesPopup, widget => widget instanceof Gtk.Calendar);
    calendar.select_day(GLib.DateTime.new_local(2026, 12, 12, 12, 0, 0));
    assert(card().dueDate === '2026-12-12' && datesPopup.get_visible(),
        'Choosing a date saves without closing the date popup');
    const start = find(datesPopup, widget => widget instanceof Gtk.CheckButton && widget.get_label() === 'Start date');
    start.active = true;
    calendar.select_day(GLib.DateTime.new_local(2027, 1, 1, 12, 0, 0));
    assert(card().startDate !== '2027-01-01' &&
        find(datesPopup, widget => widget instanceof Gtk.Label && widget.get_visible() &&
            widget.get_label().includes('Due date must not be earlier')),
    'Invalid dates are not persisted');
    button(datesPopup, 'Close dates').emit('clicked');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation(), 'Invalid dates prevent silent closure');
    button(confirmation(), 'Cancel discard').emit('clicked');
    dates.popup();
    calendar.select_day(GLib.DateTime.new_local(2026, 12, 2, 12, 0, 0));
    assert(card().startDate === '2026-12-02', 'Correcting a date saves the retained selection');
    button(datesPopup, 'Done editing dates').emit('clicked');

    button(editor(), 'Checklist').emit('clicked');
    const newItem = find(editor(), widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'New checklist item');
    newItem.text = 'First task';
    button(editor(), 'Add checklist item').emit('clicked');
    assert(card().checklist?.[0].title === 'First task', 'Adding a checklist item saves immediately');
    const check = button(editor(), 'Complete checklist item');
    check.active = true;
    assert(card().checklist[0].completed, 'Completing a checklist item saves immediately');
    const itemName = find(editor(), widget => widget instanceof Gtk.Entry &&
        widget.get_placeholder_text() === 'Checklist item');
    itemName.text = 'Updated task';
    title.grab_focus();
    await waitFor(() => card().checklist[0].title === 'Updated task', 'Checklist title did not save');
    itemName.text = '';
    check.active = false;
    assert(card().checklist[0].title === 'Updated task' && !card().checklist[0].completed,
        'An invalid checklist name does not prevent independent completion changes');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation(), 'An invalid checklist name prevents silent closure');
    button(confirmation(), 'Cancel discard').emit('clicked');
    itemName.text = 'Updated task';
    title.grab_focus();
    const itemDate = button(editor(), 'Checklist item due date');
    itemDate.popup();
    const itemCalendar = find(itemDate.get_popover(), widget => widget instanceof Gtk.Calendar);
    itemCalendar.select_day(GLib.DateTime.new_local(2026, 11, 30, 12, 0, 0));
    assert(card().checklist[0].dueDate === '2026-11-30', 'Checklist dates save on selection');
    button(itemDate.get_popover(), 'Done editing checklist due date').emit('clicked');
    itemName.text = '';
    button(editor(), 'Remove checklist item').emit('clicked');
    const saveBeforeDelete = store.save;
    store.save = () => { throw new Error('Simulated checklist deletion failure'); };
    button(confirmation(), 'Confirm deletion').emit('clicked');
    assert(card().checklist.length === 1 && itemName.text === '' && confirmation() &&
        button(editor(), 'Remove checklist item'),
    'Failed checklist deletion keeps the item, invalid name, and confirmation for retry');
    store.save = saveBeforeDelete;
    button(confirmation(), 'Confirm deletion').emit('clicked');
    assert(card().checklist.length === 0, 'Confirmed deletion succeeds despite an invalid pending name');

    button(editor(), 'Attachment').emit('clicked');
    await waitFor(() => card().attachments?.length === 1, 'Attachment did not save');
    assert(store.attachmentFile(card().attachments[0]).query_exists(null), 'Attachment file was copied');
    const more = button(editor(), 'Attachment actions: example.txt');
    more.emit('clicked');
    let attachmentMenu = find(more, widget => widget instanceof Gtk.Popover);
    const saveBeforeRemoval = store.save;
    store.save = () => { throw new Error('Simulated attachment removal failure'); };
    find(attachmentMenu, widget => widget instanceof Gtk.Label && widget.get_label() === 'Remove attachment')
        .get_ancestor(Gtk.Button).emit('clicked');
    assert(card().attachments.length === 1 &&
        store.attachmentFile(card().attachments[0]).query_exists(null),
    'Failed attachment removal preserves its record and file');
    store.save = saveBeforeRemoval;
    more.emit('clicked');
    attachmentMenu = find(more, widget => widget instanceof Gtk.Popover && widget.get_visible());
    find(attachmentMenu, widget => widget instanceof Gtk.Label && widget.get_label() === 'Remove attachment')
        .get_ancestor(Gtk.Button).emit('clicked');
    assert(card().attachments.length === 0, 'Removing an attachment saves immediately');
    const originalCopy = store.copyAttachments;
    store.copyAttachments = async () => { throw new Error('Simulated attachment copy failure'); };
    button(editor(), 'Attachment').emit('clicked');
    await waitFor(() => button(editor(), 'Retry attachments')?.get_visible(),
        'Failed attachment was not retained for retry');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation(), 'Unsaved attachments prevent silent closure');
    button(confirmation(), 'Cancel discard').emit('clicked');
    store.copyAttachments = originalCopy;
    button(editor(), 'Retry attachments').emit('clicked');
    await waitFor(() => card().attachments?.length === 1, 'Attachment retry did not persist the file');

    const originalSave = store.save;
    store.save = () => { throw new Error('Simulated autosave failure'); };
    title.text = 'Retry title';
    description.grab_focus();
    await waitFor(() => find(editor(), widget => widget instanceof Gtk.Label &&
        widget.get_visible() && widget.get_label().includes('Simulated autosave failure')),
    'Autosave failure was not displayed');
    button(editor(), 'Close card').emit('clicked');
    assert(editor() && confirmation() && card().title === 'Corrected card',
        'A failed autosave keeps the draft open and the saved value intact');
    button(confirmation(), 'Cancel discard').emit('clicked');
    store.save = originalSave;
    button(editor(), 'Close card').emit('clicked');
    await waitFor(() => !editor() && card().title === 'Retry title',
        'Retrying on close did not save the pending title');
} finally {
    window.destroy();
}
const application = createApplication(settings, store);
application.flags = Gio.ApplicationFlags.NON_UNIQUE;
assert(application.register(null), 'The test application registers');
application.activate();
const applicationWindow = application.get_active_window();
await delay(200);
button(applicationWindow, 'Edit card').emit('clicked');
await delay(200);
const applicationEditor = () => find(applicationWindow, widget => widget instanceof Gtk.Popover &&
    widget.has_css_class('scrumboard-card-editor') && widget.get_visible());
const applicationTitle = find(applicationEditor(), widget => widget instanceof Gtk.Entry &&
    widget.get_placeholder_text() === 'Card title');
applicationTitle.text = '';
application.activate_action('quit', null);
const quitConfirmation = find(applicationWindow, widget => widget instanceof Gtk.Popover &&
    widget.has_css_class('scrumboard-confirm-popup') && widget.get_visible());
assert(application.get_active_window() && quitConfirmation,
    'Application quit preserves invalid drafts and asks before discarding them');
button(quitConfirmation, 'Cancel discard').emit('clicked');
applicationTitle.text = 'Saved on application quit';
application.activate_action('quit', null);
assert(!application.get_active_window() && card().title === 'Saved on application quit',
    'Application quit closes the window normally and flushes pending card edits');
console.log('Card autosave tests passed');
