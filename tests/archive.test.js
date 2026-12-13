import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {
    activeBoard, addBoard, addCard, addList, archiveCard, archiveList, createWorkspace,
} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';

Adw.init();
function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}
function findAll(widget, predicate) {
    const result = predicate(widget) ? [widget] : [];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        result.push(...findAll(child, predicate));
    return result;
}
const find = (widget, predicate) => findAll(widget, predicate)[0] ?? null;
const button = (widget, tooltip) => find(widget, w =>
    w instanceof Gtk.Button && w.get_tooltip_text() === tooltip);
const link = (widget, tooltip) => find(widget, w =>
    w instanceof Gtk.Label && w.get_tooltip_text() === tooltip);
const rows = popup => findAll(popup, w => w.has_css_class('scrumboard-archive-item'));
const row = (popup, id) => rows(popup).find(item => item.archiveItemId === id);
const label = (widget, text) => find(widget, w => w instanceof Gtk.Label && w.get_label() === text);
const delay = () => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
async function waitFor(condition, message) {
    const deadline = GLib.get_monotonic_time() + 5000000;
    while (!condition()) {
        assert(GLib.get_monotonic_time() < deadline, message);
        await delay();
    }
}
function activateMenu(anchor, text) {
    anchor.emit('clicked');
    const menu = find(anchor, w => w instanceof Gtk.Popover && w.has_css_class('menu'));
    const item = find(menu, w => w instanceof Gtk.Button && label(w, text));
    assert(item, `Menu offers ${text}`);
    item.emit('clicked');
}

const root = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-archive-XXXXXX'));
const boardFile = root.get_child('board.json');
const store = new BoardStore(boardFile);
const workspace = createWorkspace('main', 'Main board');
const board = activeBoard(workspace);
addList(board, 'active-list', 'Active list');
addList(board, 'hidden-list', 'Hidden list');
addList(board, 'trash-list', 'Discarded list');
for (const [listId, id, title] of [
    ['active-list', 'rich', 'Case - integration'],
    ['active-list', 'delete-card', 'Delete this card'],
    ['active-list', 'active-card', 'Not archived'],
    ['hidden-list', 'blocked', 'Requires its original list'],
    ['hidden-list', 'nested-active', 'Active card in hidden list'],
    ['trash-list', 'nested-trash', 'Delete with its list'],
])
    addCard(board, listId, id, title);
const attachments = ['restore.txt', 'delete-card.txt', 'delete-list.txt'].map((name, index) => ({
    id: `00000000-0000-0000-0000-00000000000${index + 1}`,
    name, contentType: 'text/plain', addedAt: '2026-11-16T10:00:00.000Z',
}));
board.labels = [{id: 'green', title: 'Feature', color: 'green'}, {id: 'pink', title: 'Team', color: 'pink'}];
Object.assign(board.lists[0].cards[0], {
    completed: true, description: 'Preserved description', labelIds: ['green', 'pink'],
    dueDate: '2026-11-12', checklist: [{id: 'task', title: 'Task', completed: true}],
    comments: [{
        id: 'comment', author: 'tester', createdAt: '2026-11-16T10:00:00.000Z',
        text: 'Preserved comment', formats: [],
    }],
    attachments: [attachments[0]],
});
board.lists[0].cards[1].attachments = [attachments[1]];
board.lists[2].cards[0].attachments = [attachments[2]];
archiveCard(board, 'active-list', 'rich');
archiveCard(board, 'active-list', 'delete-card');
archiveCard(board, 'hidden-list', 'blocked');
archiveList(board, 'hidden-list');
archiveList(board, 'trash-list');
addBoard(workspace, 'other', 'Other board');
addList(activeBoard(workspace), 'other-list', 'Other list');
addCard(activeBoard(workspace), 'other-list', 'other-card', 'Other archived card');
archiveCard(activeBoard(workspace), 'other-list', 'other-card');
workspace.activeBoardId = 'main';
const originalRich = JSON.parse(JSON.stringify(board.lists[0].cards[0]));
delete originalRich.archived;
store.save(workspace);
for (const attachment of attachments) {
    const file = store.attachmentFile(attachment);
    file.get_parent().make_directory_with_parents(null);
    file.replace_contents('Keep this attachment', null, false, Gio.FileCreateFlags.PRIVATE, null);
}
const schemaDirectory = Gio.File.new_for_uri(import.meta.url)
    .get_parent().get_parent().get_child('schemas').get_path();
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    schemaDirectory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const window = createBoardWindow(null, settings, store);
const originalSave = store.save;
async function openArchive(anchor = button(window, 'Board menu')) {
    const owner = anchor.get_root();
    activateMenu(anchor, 'Restore archived items');
    await waitFor(() => find(owner, w => w.has_css_class('scrumboard-archive-popup') && w.get_mapped()),
        'Archive popup did not open');
    return find(owner, w => w.has_css_class('scrumboard-archive-popup') && w.get_visible());
}
async function closeArchive(popup) {
    button(popup, 'Close popup').emit('clicked');
    await waitFor(() => !popup.get_parent(), 'Archive popup did not close');
}
async function search(popup, text, count) {
    find(popup, w => w instanceof Gtk.SearchEntry).text = text;
    await waitFor(() => rows(popup).length === count, `Archive search "${text}" did not return ${count} rows`);
}
const confirmation = () => find(window, w =>
    w instanceof Gtk.Popover && w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
function assertOutlinedIcon(image, xFraction, yFraction) {
    const snapshot = new Gtk.Snapshot();
    Gtk.WidgetPaintable.new(image).snapshot(snapshot, image.get_width(), image.get_height());
    const texture = window.get_renderer().render_texture(snapshot.to_node(), null);
    const pixels = GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
    const data = pixels.get_pixels();
    const alpha = (x, y) => data[y * pixels.get_rowstride() + x * pixels.get_n_channels() + 3];
    let visible = false;
    for (let y = 0; y < pixels.get_height(); y++) {
        for (let x = 0; x < pixels.get_width(); x++)
            visible ||= alpha(x, y) > 50;
    }
    assert(visible && alpha(Math.floor(pixels.get_width() * xFraction),
        Math.floor(pixels.get_height() * yFraction)) < 10,
    'Symbolic icons retain visible outlines and transparent interiors after GTK recoloring');
}

try {
    window.present();
    let popup = await openArchive();
    assert(rows(popup).map(item => item.archiveItemId).join(',') === 'rich,delete-card,blocked' &&
        button(popup, 'Show archived lists'),
    'The window menu opens current-board archived cards by default, excluding cards hidden only by their list');
    const rich = row(popup, 'rich');
    for (const tooltip of ['Has description', 'Checklist progress', 'Attachments', 'Comments'])
        assert(find(rich, w => w.get_tooltip_text?.() === tooltip), `Archived preview includes ${tooltip}`);
    assert(label(rich, 'Nov 12, 2026') && label(rich, '1/1') &&
        findAll(rich, w => w.has_css_class('scrumboard-card-label')).length === 2 &&
        label(rich, 'Archived') && !find(rich, w => w.has_css_class('scrumboard-complete')) &&
        !find(rich, w => w.get_tooltip_text?.()?.startsWith('Original list:')),
    'Archived previews retain card dates, labels, and counts without the noninteractive circle or original-list suffix');
    const preview = find(rich, w => w.has_css_class('scrumboard-archive-preview'));
    const activeContent = button(window, 'Edit card').get_child();
    assert(preview instanceof Gtk.Frame &&
        ['margin_top', 'margin_bottom', 'margin_start', 'margin_end', 'spacing']
            .every(property => preview.get_child()[property] === activeContent[property]),
    'Archived cards use the same frame and content spacing as active cards');
    await waitFor(() => preview.get_height() > 0 && link(rich, 'Restore card').get_width() > 0,
        'Archive previews and links were not allocated');
    const manager = Adw.StyleManager.get_default();
    const originalScheme = manager.color_scheme;
    try {
        for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
            manager.color_scheme = scheme;
            await delay();
            const archiveIcon = find(preview, w => w instanceof Gtk.Image &&
                w.get_gicon() instanceof Gio.FileIcon && w.get_gicon().get_file().get_basename() === 'archive-symbolic.svg');
            const commentIcon = find(rich, w => w.get_tooltip_text?.() === 'Comments').get_first_child();
            assertOutlinedIcon(archiveIcon, 0.25, 0.75);
            assertOutlinedIcon(commentIcon, 0.5, 0.5);
        }
    } finally {
        manager.color_scheme = originalScheme;
    }
    const [, previewBounds] = preview.compute_bounds(rich);
    const [, restoreBounds] = link(rich, 'Restore card').compute_bounds(rich);
    const [, deleteBounds] = link(rich, 'Permanently delete card').compute_bounds(rich);
    assert(restoreBounds.get_y() >= previewBounds.get_y() + previewBounds.get_height() &&
        restoreBounds.get_x() < deleteBounds.get_x(), 'Restore and Delete links sit below each preview');
    const archiveLinkColors = [link(rich, 'Restore card'), link(rich, 'Permanently delete card')]
        .map(widget => widget.get_color().to_string());
    await search(popup, 'CASE', 1);
    assert(row(popup, 'rich'), 'Card search matches titles without case sensitivity');
    await search(popup, 'No such item', 0);
    assert(label(popup, 'No matching archived items.'), 'Unmatched search has an explicit empty state');
    await search(popup, '', 3);
    const beforeBlocked = JSON.stringify(store.load());
    link(row(popup, 'blocked'), 'Restore card').emit('activate-link', 'restore');
    assert(JSON.stringify(store.load()) === beforeBlocked &&
        button(confirmation(), 'Confirm restoration') &&
        !find(row(popup, 'blocked'), w => w instanceof Gtk.Label &&
            w.get_label().startsWith('Restore the original list')),
    'A card in an archived list opens a restoration confirmation instead of showing an inline prerequisite comment');
    button(confirmation(), 'Cancel restoration').emit('clicked');
    assert(JSON.stringify(store.load()) === beforeBlocked, 'Cancelling parent-list restoration preserves both items');
    link(row(popup, 'blocked'), 'Restore card').emit('activate-link', 'restore');
    store.save = () => { throw new Error('Simulated parent-list restoration save failure'); };
    button(confirmation(), 'Confirm restoration').emit('clicked');
    store.save = originalSave;
    assert(JSON.stringify(store.load()) === beforeBlocked && confirmation() && row(popup, 'blocked'),
        'Failed combined restoration preserves both the archived list and card for retry');
    button(confirmation(), 'Cancel restoration').emit('clicked');
    store.save = () => { throw new Error('Simulated archive restore save failure'); };
    link(row(popup, 'rich'), 'Restore card').emit('activate-link', 'restore');
    store.save = originalSave;
    assert(row(popup, 'rich') && JSON.stringify(store.load()) === beforeBlocked,
        'Failed restoration keeps the card saved and visible in the archive');
    link(row(popup, 'rich'), 'Restore card').emit('activate-link', 'restore');
    assert(!row(popup, 'rich') && popup.get_visible() &&
        JSON.stringify(activeBoard(store.load()).lists[0].cards[0]) === JSON.stringify(originalRich) &&
        store.attachmentFile(attachments[0]).query_exists(null),
    'Restoring one card preserves its original location, all details, and attachment file while keeping the archive open');
    await closeArchive(popup);
    assert(label(button(window, 'Edit card'), 'Case - integration'),
        'Closing the archive refreshes the active board with the restored card');
    button(window, 'Edit card').emit('clicked');
    const editor = find(window, w => w.has_css_class('scrumboard-card-editor') && w.get_visible());
    const commentLinkColor = link(editor, 'Delete comment').get_color().to_string();
    assert(archiveLinkColors.every(color => color === commentLinkColor),
        'Archive actions use the same muted grey as the actual comment Delete links');
    button(editor, 'Close card').emit('clicked');

    popup = await openArchive();
    button(popup, 'Show archived lists').emit('clicked');
    assert(rows(popup).map(item => item.archiveItemId).join(',') === 'hidden-list,trash-list',
        'Lists switches to archived lists from the same board');
    assert([link(row(popup, 'hidden-list'), 'Restore list'), link(row(popup, 'hidden-list'), 'Permanently delete list')]
        .every(widget => widget.get_color().to_string() === commentLinkColor),
    'Archived list actions share the same grey link color as archived cards and comments');
    await search(popup, 'HIDDEN', 1);
    link(row(popup, 'hidden-list'), 'Restore list').emit('activate-link', 'restore');
    assert(!activeBoard(store.load()).lists[1].archived &&
        activeBoard(store.load()).lists[1].cards[0].archived &&
        !activeBoard(store.load()).lists[1].cards[1].archived,
    'Restoring a list preserves original list order and individual card archive statuses');
    await search(popup, '', 1);
    button(popup, 'Show archived cards').emit('clicked');
    link(row(popup, 'blocked'), 'Restore card').emit('activate-link', 'restore');
    assert(!activeBoard(store.load()).lists[1].cards[0].archived,
        'A card can be restored to its original list after that list is restored');
    await closeArchive(popup);

    const otherRow = find(window, w => w instanceof Gtk.ListBoxRow && w.boardId === 'other');
    popup = await openArchive(button(otherRow, 'Board actions'));
    assert(rows(popup).map(item => item.archiveItemId).join(',') === 'other-card' &&
        store.load().activeBoardId === 'main', 'Every sidebar board menu opens that board without switching active boards');
    link(row(popup, 'other-card'), 'Restore card').emit('activate-link', 'restore');
    assert(!store.load().boards[1].lists[0].cards[0].archived &&
        store.load().activeBoardId === 'main', 'Restoration from another board menu mutates only that board');
    await closeArchive(popup);

    popup = await openArchive();
    link(row(popup, 'delete-card'), 'Permanently delete card').emit('activate-link', 'delete');
    assert(confirmation() && store.attachmentFile(attachments[1]).query_exists(null),
        'Permanent deletion asks for confirmation before removing anything');
    await search(popup, 'No such item', 0);
    assert(!confirmation() && store.attachmentFile(attachments[1]).query_exists(null),
        'Refreshing search closes row confirmations before removing their anchors');
    await search(popup, '', 1);
    link(row(popup, 'delete-card'), 'Permanently delete card').emit('activate-link', 'delete');
    button(confirmation(), 'Cancel deletion').emit('clicked');
    assert(row(popup, 'delete-card') && store.attachmentFile(attachments[1]).query_exists(null),
        'Cancelling permanent deletion preserves the archived card and file');
    link(row(popup, 'delete-card'), 'Permanently delete card').emit('activate-link', 'delete');
    store.save = () => { throw new Error('Simulated archive deletion save failure'); };
    button(confirmation(), 'Confirm deletion').emit('clicked');
    store.save = originalSave;
    assert(confirmation() && row(popup, 'delete-card') && store.attachmentFile(attachments[1]).query_exists(null),
        'Failed permanent deletion preserves the archive, confirmation, and attachment file for retry');
    button(confirmation(), 'Confirm deletion').emit('clicked');
    assert(!row(popup, 'delete-card') && !store.attachmentFile(attachments[1]).query_exists(null) &&
        !activeBoard(store.load()).lists[0].cards.some(card => card.id === 'delete-card'),
    'Confirmed permanent card deletion removes saved data and its managed attachment');
    button(popup, 'Show archived lists').emit('clicked');
    link(row(popup, 'trash-list'), 'Permanently delete list').emit('activate-link', 'delete');
    assert(find(confirmation(), w => w instanceof Gtk.Label && w.get_label().includes('all its 1 card(s)')),
        'List deletion explicitly warns that its cards will be deleted too');
    button(confirmation(), 'Confirm deletion').emit('clicked');
    assert(!row(popup, 'trash-list') && !store.attachmentFile(attachments[2]).query_exists(null) &&
        !activeBoard(store.load()).lists.some(list => list.id === 'trash-list'),
    'Confirmed permanent list deletion removes the list, contained cards, and managed attachments');
    button(popup, 'Back').emit('clicked');
    assert(button(popup, 'Show archived lists') && label(popup, 'No archived cards.'),
        'Back from Lists returns to the Cards view');
    await closeArchive(popup);
    popup = await openArchive();
    assert(button(popup, 'Show archived lists') && label(popup, 'No archived cards.') &&
        find(popup, w => w instanceof Gtk.SearchEntry).text === '',
    'Reopening defaults to Cards, clears search, and reflects persistent restores and deletions');
    await closeArchive(popup);

    const layoutData = createWorkspace('layout', 'Archive layout board');
    const layoutBoard = activeBoard(layoutData);
    addList(layoutBoard, 'visible', 'Visible list');
    for (const [id, title] of [
        ['one', 'Layout one'], ['two', 'Layout two'],
        ['three', 'Layout three with a longer title that wraps onto several lines at the popup width'],
        ['four', 'Extra fourth list'], ['five', 'Extra fifth list'],
    ]) {
        addList(layoutBoard, id, title);
        addCard(layoutBoard, id, `card-${id}`, 'Saved card');
        archiveList(layoutBoard, id);
    }
    for (const id of ['confirm-card', 'confirm-sibling']) {
        addCard(layoutBoard, 'one', id, id);
        archiveCard(layoutBoard, 'one', id);
    }
    store.save(layoutData);
    const layoutWindow = createBoardWindow(null, settings, store);
    try {
        layoutWindow.present();
        const layoutPopup = await openArchive(button(layoutWindow, 'Board menu'));
        button(layoutPopup, 'Show archived lists').emit('clicked');
        assert(!label(layoutPopup, layoutBoard.title), 'The archive popup does not repeat the board name');
        const first = row(layoutPopup, 'one');
        assert(find(first, w => w instanceof Gtk.ListBox && w.has_css_class('boxed-list')),
            'Archived lists use native Adwaita boxed-list rows');
        const count = label(first, '3 card(s)');
        const archived = label(first, 'Archived');
        assert(count.get_parent() === archived.get_parent() &&
            findAll(count.get_parent(), w => w instanceof Gtk.Image).length === 2,
        'The card count and archive status share one metadata line with both icons');
        const fontSize = widget => widget.get_pango_context().get_font_description().get_size();
        const baseline = find(layoutWindow, w => w.has_css_class('scrumboard-list-count'));
        for (const widget of [count, archived, link(first, 'Restore list'), link(first, 'Permanently delete list'),
            find(layoutPopup, w => w instanceof Gtk.SearchEntry), label(layoutPopup, 'Layout one'),
            find(layoutPopup, w => w.has_css_class('scrumboard-popup-title'))])
            assert(fontSize(widget) === fontSize(baseline), 'Archive list controls use the standard board font size');
        const scroller = find(layoutPopup, w => w instanceof Gtk.ScrolledWindow);
        const adjustment = scroller.get_vadjustment();
        const bounds = id => row(layoutPopup, id).compute_bounds(row(layoutPopup, id).get_parent())[1];
        await waitFor(() => {
            const third = bounds('three');
            return adjustment.page_size > 0 && third.get_height() > 0 &&
                third.get_y() + third.get_height() <= adjustment.page_size + 1 &&
                bounds('four').get_y() >= adjustment.page_size;
        }, 'The list viewport must fit three complete, variably sized items but not the fourth');
        const heightWithFive = layoutPopup.get_height();
        assert(adjustment.upper > adjustment.page_size, 'More than three archived lists are scrollable');
        adjustment.value = adjustment.upper - adjustment.page_size;
        await waitFor(() => {
            const last = bounds('five');
            return last.get_y() + last.get_height() - adjustment.value <= adjustment.page_size + 1;
        }, 'Scrolling must reveal the final archived list');
        await search(layoutPopup, 'Layout', 3);
        await waitFor(() => adjustment.upper <= adjustment.page_size + 1,
            'Filtering down to three lists removes the need to scroll');
        assert(layoutPopup.get_height() <= heightWithFive,
            'Additional archived lists never grow the popup beyond its three-item height');
        link(row(layoutPopup, 'one'), 'Permanently delete list').emit('activate-link', 'delete');
        const nestedConfirmation = find(layoutWindow, w => w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
        const nestedSizes = [
            fontSize(find(nestedConfirmation, w => w.has_css_class('scrumboard-popup-title'))),
            fontSize(find(nestedConfirmation, w => w instanceof Gtk.Label && w.get_wrap())),
            fontSize(button(nestedConfirmation, 'Cancel deletion')),
            fontSize(button(nestedConfirmation, 'Confirm deletion')),
        ];
        button(nestedConfirmation, 'Cancel deletion').emit('clicked');
        await closeArchive(layoutPopup);
        activateMenu(button(layoutWindow, 'List actions'), 'Delete list');
        const standardConfirmation = find(layoutWindow, w => w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
        const standardSizes = [
            fontSize(find(standardConfirmation, w => w.has_css_class('scrumboard-popup-title'))),
            fontSize(find(standardConfirmation, w => w instanceof Gtk.Label && w.get_wrap())),
            fontSize(button(standardConfirmation, 'Cancel deletion')),
            fontSize(button(standardConfirmation, 'Confirm deletion')),
        ];
        assert(JSON.stringify(nestedSizes) === JSON.stringify(standardSizes),
            'Archive confirmations match normal confirmation typography without compounded font scaling');
        const cancelDeletion = button(standardConfirmation, 'Cancel deletion');
        assert(standardConfirmation.default_widget === cancelDeletion &&
            layoutWindow.get_focus() === cancelDeletion,
        'Permanent deletion initially focuses Cancel and makes it the Enter default');
        const beforeDefaultCancel = JSON.stringify(store.load());
        standardConfirmation.emit('activate-default');
        await waitFor(() => !standardConfirmation.get_parent(),
            'The default deletion response dismisses the confirmation');
        assert(!standardConfirmation.get_parent() && JSON.stringify(store.load()) === beforeDefaultCancel,
            'The default deletion response cancels without changing saved data');
        const restorePopup = await openArchive(button(layoutWindow, 'Board menu'));
        link(row(restorePopup, 'confirm-card'), 'Restore card').emit('activate-link', 'restore');
        const parentConfirmation = find(layoutWindow, w => w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
        const restoreAction = button(parentConfirmation, 'Confirm restoration');
        assert(parentConfirmation.default_widget === restoreAction &&
            layoutWindow.get_focus() === restoreAction,
        'Restoration initially focuses the reversible action and makes it the Enter default');
        parentConfirmation.emit('activate-default');
        await waitFor(() => !parentConfirmation.get_parent(),
            'The default restoration response completes and dismisses the confirmation');
        const restoredList = activeBoard(store.load()).lists.find(list => list.id === 'one');
        assert(!restoredList.archived &&
            !restoredList.cards.find(card => card.id === 'confirm-card').archived &&
            restoredList.cards.find(card => card.id === 'confirm-sibling').archived &&
            !restoredList.cards.find(card => card.id === 'card-one').archived &&
            !row(restorePopup, 'confirm-card') && row(restorePopup, 'confirm-sibling'),
        'Confirmation restores the original list and selected card together while preserving sibling archive states');
        await closeArchive(restorePopup);
    } finally {
        layoutWindow.destroy();
    }
    console.log('Archive restoration and permanent deletion tests passed');
} finally {
    store.save = originalSave;
    window.destroy();
    for (const attachment of attachments) {
        const file = store.attachmentFile(attachment);
        for (const item of [file, file.get_parent()]) {
            if (item.query_exists(null))
                item.delete(null);
        }
    }
    const attachmentRoot = root.get_child('attachments');
    if (attachmentRoot.query_exists(null))
        attachmentRoot.delete(null);
    boardFile.delete(null);
    root.delete(null);
}
