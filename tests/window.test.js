import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import System from 'system';

import {activeBoard, addBoard, addCard, addList, createBoard, createWorkspace, setCardCompleted, setCardDescription, setCardDetails} from '../board.js';
import {BoardStore, createBoardWindow, createDragPreview, isCardOverdue} from '../boardWindow.js';
import {formatDisplayDate} from '../dateFormat.js';
import {appIcon} from '../icons.js';

Adw.init();
const at = (year, month, day, hour = 0, minute = 0, second = 0) =>
    GLib.DateTime.new_local(year, month, day, hour, minute, second);
assert(formatDisplayDate(at(2026, 11, 12)) === 'Nov 12, 2026' &&
    formatDisplayDate(at(2026, 1, 1)) === 'Jan 1, 2026' &&
    formatDisplayDate(at(2024, 2, 29)) === 'Feb 29, 2024',
'Displayed dates use English abbreviated months, unpadded days, and no ordinal suffixes');
assert(!isCardOverdue({dueDate: ''}, at(2024, 3, 2)), 'A card without a due date is not overdue');
assert(!isCardOverdue({dueDate: '2024-03-01'}, at(2024, 3, 1, 23, 59, 59)) &&
    isCardOverdue({dueDate: '2024-03-01'}, at(2024, 3, 2)),
'Date-only deadlines expire after the local day ends');
assert(!isCardOverdue({dueDate: '2024-03-01', dueTime: '14:45'}, at(2024, 3, 1, 14, 45)) &&
    isCardOverdue({dueDate: '2024-03-01', dueTime: '14:45'}, at(2024, 3, 1, 14, 45, 1)),
'Timed deadlines expire after the local due time');
const directory = GLib.dir_make_tmp('scrumboard-test-XXXXXX');
const file = Gio.File.new_for_path(`${directory}/board.json`);
const store = new BoardStore(file);
const schemaDirectory = Gio.File.new_for_uri(import.meta.url)
    .get_parent().get_parent().get_child('schemas').get_path();
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDirectory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function usesAppIcon(widget, name) {
    const image = widget instanceof Gtk.Image ? widget : widget?.get_child();
    return image instanceof Gtk.Image && image.get_gicon()?.equal(appIcon(name));
}

function assertRoundClose(button) {
    assert(button?.has_css_class('circular') &&
        button.has_css_class('scrumboard-add-small') &&
        !button.has_css_class('flat') && usesAppIcon(button, 'x'),
    'Popup close button uses the round plus and minus control style');
}

function findButton(widget, label) {
    if (widget instanceof Gtk.Button && widget.get_label() === label)
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = findButton(child, label);
        if (found)
            return found;
    }
    return null;
}

function findTooltipButton(widget, tooltip) {
    if (widget instanceof Gtk.Button && widget.get_tooltip_text() === tooltip)
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = findTooltipButton(child, tooltip);
        if (found)
            return found;
    }
    return null;
}

function findTextView(widget) {
    if (widget instanceof Gtk.TextView)
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = findTextView(child);
        if (found)
            return found;
    }
    return null;
}

function assertPopupActions(popup, secondaryTooltip, primaryTooltip, measured = false) {
    const secondary = findTooltipButton(popup, secondaryTooltip);
    const primary = findTooltipButton(popup, primaryTooltip);
    const row = primary.get_parent();
    assert(row instanceof Gtk.Box && row.orientation === Gtk.Orientation.HORIZONTAL &&
        row.halign === Gtk.Align.END && secondary.get_parent() === row &&
        secondary.get_next_sibling() === primary && !primary.hexpand && !secondary.hexpand,
    `${primaryTooltip} has compact, right-aligned actions with the primary action last`);
    if (measured) {
        const [hasSecondary, secondaryBounds] = secondary.compute_bounds(popup);
        const [hasPrimary, primaryBounds] = primary.compute_bounds(popup);
        assert(hasSecondary && hasPrimary &&
            Math.abs(secondaryBounds.get_y() - primaryBounds.get_y()) <= 1 &&
            secondaryBounds.get_x() + secondaryBounds.get_width() < primaryBounds.get_x() &&
            primaryBounds.get_width() < row.get_parent().get_width() / 2,
        `${primaryTooltip} visibly sits beside its secondary action without stretching`);
    }
}

function findWidgets(widget, predicate) {
    const matches = predicate(widget) ? [widget] : [];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        matches.push(...findWidgets(child, predicate));
    return matches;
}

function findController(widget, type) {
    const controllers = widget.observe_controllers();
    for (let i = 0; i < controllers.get_n_items(); i++) {
        const controller = controllers.get_item(i);
        if (controller instanceof type)
            return controller;
    }
    throw new Error('Expected GTK controller was not found');
}

function assertTextScale(widget, baseline) {
    const fontSize = item => item.get_pango_context().get_font_description().get_size();
    const ratio = fontSize(widget) / fontSize(baseline);
    assert(Math.abs(ratio - 0.8) < 0.002,
        `Text scales to 80% (${widget.constructor.name}: ${ratio})`);
}

function settleLayout() {
    const until = GLib.get_monotonic_time() + 700000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

function snapshotAlpha(window, widget) {
    const snapshot = Gtk.Snapshot.new();
    Gtk.WidgetPaintable.new(widget).snapshot(snapshot, widget.get_width(), widget.get_height());
    const node = snapshot.to_node();
    assert(node, 'Control has a rendered snapshot');
    const texture = window.get_renderer().render_texture(node, null);
    const stream = Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes());
    const pixbuf = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
    const pixels = pixbuf.get_pixels();
    return {
        width: pixbuf.get_width(),
        height: pixbuf.get_height(),
        at: (x, y) => pixels[y * pixbuf.get_rowstride() + x * pixbuf.get_n_channels() + 3],
        rgbAt: (x, y) => {
            const offset = y * pixbuf.get_rowstride() + x * pixbuf.get_n_channels();
            return [...pixels.slice(offset, offset + 3)];
        },
    };
}

function assertCircleShape(image, filled = false) {
    assert(image.width === 14 && image.height === 14, 'Completion circle keeps its 14px diameter');
    let opacity = 0;
    for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++)
            opacity = Math.max(opacity, image.at(x, y));
    }
    assert(opacity > 0, 'Completion circle is visible');
    for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
            let covered = 0;
            for (let sy = 0; sy < 32; sy++) {
                for (let sx = 0; sx < 32; sx++) {
                    const distance = Math.hypot(x + (sx + 0.5) / 32 - 7,
                        y + (sy + 0.5) / 32 - 7);
                    if (distance <= 7 && (filled || distance >= 6))
                        covered++;
                }
            }
            const expected = opacity * covered / (32 * 32);
            assert(Math.abs(image.at(x, y) - expected) <= opacity * 0.08,
                `Circle matches a smooth ${filled ? 'disk' : '1px ring'} at ${x},${y}: ` +
                `${image.at(x, y)} versus ${expected}`);
        }
    }
}

function visibleDialog(window) {
    return findWidgets(window, w => w instanceof Gtk.Popover && w.get_visible() &&
        (w.has_css_class('scrumboard-card-editor') || w.has_css_class('scrumboard-title-popup') ||
        w.has_css_class('scrumboard-confirm-popup'))).at(-1) ?? null;
}

function respond(window, title, response = 'save') {
    const dialog = visibleDialog(window);
    assert(dialog instanceof Gtk.Popover && dialog.get_has_arrow(), 'Expected anchored popup is open');
    if (dialog.has_css_class('scrumboard-card-editor')) {
        assert(title === null, 'Card editor title is edited through its fields');
        findTooltipButton(dialog, 'Close card').emit('clicked');
        return;
    }
    if (title !== null) {
        const entry = findWidgets(dialog, w => w instanceof Gtk.Entry)[0];
        const save = findTooltipButton(dialog, 'Save title');
        assert(!save.get_sensitive() || entry.text.trim().length > 0, 'Blank titles cannot be submitted');
        entry.text = title;
        assert(save.get_sensitive(), 'A title enables submission');
        save.emit('clicked');
    } else {
        findTooltipButton(dialog, response === 'delete' ? 'Confirm deletion' : 'Cancel deletion').emit('clicked');
    }
}

function editorContent(window) {
    return findWidgets(visibleDialog(window), w => w.has_css_class('scrumboard-editor-content'))[0];
}

const normalWindow = new Adw.ApplicationWindow();
const normalContent = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
normalWindow.set_content(normalContent);
const normalTitle = new Adw.WindowTitle({
    title: 'My Board',
});
normalContent.append(normalTitle);
normalContent.append(new Adw.StatusPage({title: 'Start Your Board'}));
const normalLabel = new Gtk.Label({label: 'Normal'});
const normalEntry = new Gtk.Entry();
const normalDescription = new Gtk.TextView();
normalContent.append(normalLabel);
normalContent.append(normalEntry);
normalContent.append(normalDescription);

try {
    assert(activeBoard(store.load()).lists.length === 0, 'Missing file starts an empty board');
    const undatedWorkspace = createWorkspace('undated');
    delete activeBoard(undatedWorkspace).createdAt;
    addList(activeBoard(undatedWorkspace), 'undated-list', 'List');
    activeBoard(undatedWorkspace).lists[0].cards = [
        {id: 'undated-card', title: 'Undated'},
        {id: 'dated-card', title: 'Dated', createdAt: '2025-01-01T00:00:00.000Z'},
    ];
    store.save(undatedWorkspace);
    const beforeBackfill = Date.now();
    const backfilled = activeBoard(store.load());
    const afterBackfill = Date.now();
    assert(Date.parse(backfilled.createdAt) >= beforeBackfill &&
        Date.parse(backfilled.createdAt) <= afterBackfill &&
        backfilled.lists[0].cards[0].createdAt === backfilled.createdAt &&
        backfilled.lists[0].cards[1].createdAt === '2025-01-01T00:00:00.000Z',
    'Existing boards and cards receive the current timestamp without changing recorded dates');
    const [, backfilledBytes] = file.load_contents(null);
    assert(activeBoard(JSON.parse(new TextDecoder().decode(backfilledBytes))).createdAt === backfilled.createdAt &&
        activeBoard(store.load()).lists[0].cards[0].createdAt === backfilled.createdAt,
    'Backfilled creation dates are saved immediately and remain unchanged on reload');
    const archiveWorkspace = createWorkspace('archive-board');
    const archiveBoard = activeBoard(archiveWorkspace);
    addList(archiveBoard, 'archive-list', 'Archive list');
    addCard(archiveBoard, 'archive-list', 'archive-card', 'Keep this card');
    setCardDescription(archiveBoard, 'archive-list', 'archive-card', 'Keep its description');
    setCardCompleted(archiveBoard, 'archive-list', 'archive-card', false);
    store.save(archiveWorkspace);
    const archiveWindow = createBoardWindow(null, settings, store);
    archiveWindow.present();
    settleLayout();
    const headerAction = label => {
        const frame = findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame);
        findController(frame, Gtk.GestureClick).emit('pressed', 1, 4, 4);
        const menu = findWidgets(frame, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        findWidgets(menu, w => w instanceof Gtk.Button &&
            findWidgets(w, child => child instanceof Gtk.Label && child.get_label() === label).length)[0]
            .emit('clicked');
    };
    const openHeaderPicker = (action = 'Add header') => {
        headerAction(action);
        return findTooltipButton(archiveWindow, 'Choose header image').get_ancestor(Gtk.Popover);
    };
    const initialCardHeight = findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame).get_height();
    const headerPicker = openHeaderPicker();
    assert(findWidgets(headerPicker, w => w instanceof Gtk.Button &&
        w.has_css_class('scrumboard-header-color')).length === 10 &&
        !findTooltipButton(headerPicker, 'Remove header'),
    'Add header offers exactly ten color swatches and hides removal on an undecorated card');
    settleLayout();
    const headerSectionY = text => {
        const widget = findWidgets(headerPicker, w => w instanceof Gtk.Label && w.get_text() === text)[0];
        const [, bounds] = widget.compute_bounds(headerPicker);
        return bounds.get_y();
    };
    const [, headerSwatchBounds] = findTooltipButton(headerPicker, 'Pink header').compute_bounds(headerPicker);
    const [, selectImageBounds] = findTooltipButton(headerPicker, 'Choose header image').compute_bounds(headerPicker);
    assert(headerSectionY('Choose a color') < headerSwatchBounds.get_y() &&
        headerSwatchBounds.get_y() < headerSectionY('Choose an image') &&
        headerSectionY('Choose an image') < selectImageBounds.get_y() &&
        selectImageBounds.get_y() < headerSectionY('Use these images') &&
        findTooltipButton(headerPicker, 'Choose header image').label === 'Select image',
    'The popup visibly separates color selection, local image selection, and the bundled image collection');
    assert(findWidgets(headerPicker, w => w.has_css_class('scrumboard-editor-section')).length === 3 &&
        !findWidgets(headerPicker, w => w instanceof Gtk.Separator).length,
    'All three header choices use the card editor section background with no divider lines');
    const galleryButtons = findWidgets(headerPicker, w => w instanceof Gtk.Button &&
        w.has_css_class('scrumboard-header-image'));
    assert(galleryButtons.length === 27 && galleryButtons.every(button => button.sensitive),
        'The header gallery offers the original photos and all nineteen newly bundled photos');
    const galleryBounds = galleryButtons.map(button => button.compute_bounds(headerPicker)[1]);
    assert(galleryBounds.every((bounds, index) => {
        const row = Math.floor(index / 4) * 4;
        const column = index % 4;
        return Math.abs(bounds.get_y() - galleryBounds[row].get_y()) <= 1 &&
            Math.abs(bounds.get_x() - galleryBounds[column].get_x()) <= 1 &&
            (column === 0 || bounds.get_x() > galleryBounds[index - 1].get_x());
    }) && galleryBounds[4].get_y() >= galleryBounds[0].get_y() + galleryBounds[0].get_height() &&
        headerPicker.get_width() <= 400,
    'The gallery keeps four thumbnails per row in the compact popup');
    const galleryScroller = galleryButtons[0].get_ancestor(Gtk.ScrolledWindow);
    const visibleGalleryBounds = galleryButtons.map(button => button.compute_bounds(galleryScroller)[1]);
    assert(visibleGalleryBounds.slice(0, 16).every(bounds => bounds.get_y() >= -1 &&
        bounds.get_y() + bounds.get_height() <= galleryScroller.get_height() + 1) &&
        visibleGalleryBounds[16].get_y() >= galleryScroller.get_height() &&
        galleryScroller.vadjustment.upper > galleryScroller.vadjustment.page_size,
    `Exactly four complete rows are visible (viewport: ${galleryScroller.get_height()}, ` +
        `requested: ${galleryScroller.min_content_height}, row height: ${visibleGalleryBounds[0].get_height()}, ` +
        `row 4: ${visibleGalleryBounds[12].get_y()}, row 5: ${visibleGalleryBounds[16].get_y()}, ` +
        `scroll range: ${galleryScroller.vadjustment.upper}/${galleryScroller.vadjustment.page_size})`);
    galleryScroller.vadjustment.value = galleryScroller.vadjustment.upper - galleryScroller.vadjustment.page_size;
    settleLayout();
    const [, finalGalleryBounds] = galleryButtons.at(-1).compute_bounds(galleryScroller);
    assert(finalGalleryBounds.get_y() >= -1 &&
        finalGalleryBounds.get_y() + finalGalleryBounds.get_height() <= galleryScroller.get_height() + 1 &&
        headerPicker.get_mapped(),
    'Scrolling reaches the final photo without closing or resizing the popup');
    findTooltipButton(headerPicker, 'Pink header').emit('clicked');
    settleLayout();
    assert(activeBoard(store.load()).lists[0].cards[0].headerColor === 'pink',
        'Selecting a header color saves immediately');
    const decoratedCard = findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame);
    const colorHeader = findWidgets(decoratedCard, w => w.has_css_class('scrumboard-card-header'))[0];
    const [, colorHeaderBounds] = colorHeader.compute_bounds(decoratedCard);
    assert(colorHeader.has_css_class('pink') && colorHeader.get_height() === 24 &&
        Math.abs(decoratedCard.get_height() - initialCardHeight - 24) <= 1 &&
        colorHeaderBounds.get_y() <= 2 &&
        Math.abs(colorHeader.get_width() - decoratedCard.get_width()) <= 4,
    'The header is a shallow 24px full-width strip at the top without changing card body padding');
    const headerPixels = snapshotAlpha(archiveWindow, colorHeader);
    assert(headerPixels.rgbAt(Math.floor(headerPixels.width / 2), Math.floor(headerPixels.height / 2))
        .every((channel, index) => Math.abs(channel - [165, 55, 117][index]) <= 1),
    'The selected pink header is visibly rendered in the requested color');
    findTooltipButton(archiveWindow, 'Mark complete').emit('clicked');
    settleLayout();
    const completedFrame = findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame);
    const headerTitle = findWidgets(completedFrame, w => w.has_css_class('scrumboard-card-title'))[0];
    const [, headerTitleBounds] = headerTitle.compute_bounds(completedFrame);
    const [, completionBounds] = findTooltipButton(archiveWindow, 'Mark incomplete').compute_bounds(completedFrame);
    assert(Math.abs(headerTitleBounds.get_y() - completionBounds.get_y()) <= 5,
        'Completion remains aligned with the title below the color header');
    findTooltipButton(archiveWindow, 'Mark incomplete').emit('clicked');
    const headerReopened = createBoardWindow(null, settings, store);
    assert(findWidgets(headerReopened, w => w.has_css_class('scrumboard-card-header') &&
        w.has_css_class('pink')).length === 1, 'Card headers survive reopening');
    headerReopened.destroy();
    const existingHeaderPicker = openHeaderPicker('Edit header');
    const removeHeaderButton = findTooltipButton(existingHeaderPicker, 'Remove header');
    settleLayout();
    const headerContent = existingHeaderPicker.get_child();
    const headerRow = headerContent.get_first_child();
    assert(headerRow instanceof Gtk.CenterBox && headerRow.get_center_widget() === removeHeaderButton &&
        headerRow.get_end_widget() === findTooltipButton(existingHeaderPicker, 'Close popup'),
    'Remove header shares the popup title row, with the title on the left and Close on the right');
    assertRoundClose(findTooltipButton(existingHeaderPicker, 'Close popup'));
    const [, removeHeaderBounds] = removeHeaderButton.compute_bounds(headerContent);
    const [, popupTitleBounds] = headerRow.get_start_widget().compute_bounds(headerContent);
    assert(Math.abs(removeHeaderBounds.get_x() + removeHeaderBounds.get_width() / 2 -
        headerContent.get_width() / 2) <= 1 &&
        Math.abs(removeHeaderBounds.get_y() + removeHeaderBounds.get_height() / 2 -
            popupTitleBounds.get_y() - popupTitleBounds.get_height() / 2) <= 1,
    'Remove header is visibly centered horizontally and vertically aligned with the popup title');
    const headerSave = store.save;
    store.save = () => { throw new Error('Simulated header save failure'); };
    try {
        removeHeaderButton.emit('clicked');
        assert(activeBoard(store.load()).lists[0].cards[0].headerColor === 'pink' &&
            findWidgets(archiveWindow, w => w.has_css_class('scrumboard-card-header') &&
                w.has_css_class('pink')).length === 1,
        'Failed header changes preserve both the saved color and visible strip');
    } finally {
        store.save = headerSave;
    }
    removeHeaderButton.emit('clicked');
    settleLayout();
    assert(!Object.hasOwn(activeBoard(store.load()).lists[0].cards[0], 'headerColor') &&
        !findWidgets(archiveWindow, w => w.has_css_class('scrumboard-card-header')).length &&
        findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame).get_height() === initialCardHeight,
    'Remove header saves immediately and restores the original card layout');
    const openArchive = () => {
        const frame = findTooltipButton(archiveWindow, 'Edit card').get_ancestor(Gtk.Frame);
        findController(frame, Gtk.GestureClick).emit('pressed', 1, 4, 4);
        const menu = findWidgets(frame, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const item = findWidgets(menu, w => w instanceof Gtk.Button &&
            findWidgets(w, label => label instanceof Gtk.Label && label.get_label() === 'Archive').length)[0];
        assert(item, 'The card right-click menu offers Archive');
        item.emit('clicked');
        return visibleDialog(archiveWindow);
    };
    const beforeArchive = JSON.stringify(store.load());
    const cancelArchive = openArchive();
    assert(JSON.stringify(store.load()) === beforeArchive &&
        findTooltipButton(cancelArchive, 'Confirm archiving').has_css_class('suggested-action') &&
        findTooltipButton(cancelArchive, 'Cancel archiving'),
    'Archive asks for non-destructive confirmation and offers Cancel');
    assertPopupActions(cancelArchive, 'Cancel archiving', 'Confirm archiving');
    assert(cancelArchive.default_widget === findTooltipButton(cancelArchive, 'Confirm archiving'),
        'Archive confirmation makes the reversible action the Enter default');
    assert(findController(cancelArchive, Gtk.EventControllerKey)
        .emit('key-pressed', Gdk.KEY_Escape, 0, 0),
    'Escape is handled by cancelling the confirmation');
    assert(JSON.stringify(store.load()) === beforeArchive && findTooltipButton(archiveWindow, 'Edit card'),
        'Cancelling archiving leaves the saved and visible card unchanged');
    const confirmArchive = openArchive();
    const saveBeforeArchive = store.save;
    try {
        store.save = () => { throw new Error('Simulated archive save failure'); };
        findTooltipButton(confirmArchive, 'Confirm archiving').emit('clicked');
        assert(JSON.stringify(store.load()) === beforeArchive &&
            findTooltipButton(archiveWindow, 'Edit card') && visibleDialog(archiveWindow) === confirmArchive,
        'A failed archive save preserves the card and keeps confirmation open for retry');
    } finally {
        store.save = saveBeforeArchive;
    }
    findTooltipButton(confirmArchive, 'Confirm archiving').emit('clicked');
    const savedArchive = activeBoard(store.load()).lists[0].cards[0];
    assert(JSON.stringify(savedArchive) === JSON.stringify({...archiveBoard.lists[0].cards[0], archived: true}) &&
        !findTooltipButton(archiveWindow, 'Edit card') &&
        findTooltipButton(archiveWindow, 'List actions').get_prev_sibling().get_label() === '0' &&
        findWidgets(archiveWindow, w => w instanceof Gtk.Label && w.get_label() === 'No cards yet').length === 1,
    'Confirmed archiving persists all details, hides the card, and updates the count and empty-list state');
    archiveWindow.destroy();
    const reopenedArchiveWindow = createBoardWindow(null, settings, store);
    assert(!findTooltipButton(reopenedArchiveWindow, 'Edit card') &&
        activeBoard(store.load()).lists[0].cards[0].archived,
    'Archived cards remain saved and hidden after reopening the board');
    reopenedArchiveWindow.destroy();
    store.save(archiveWorkspace);
    const archiveEditorWindow = createBoardWindow(null, settings, store);
    findTooltipButton(archiveEditorWindow, 'Edit card').emit('clicked');
    const archiveEditor = visibleDialog(archiveEditorWindow);
    const cardActions = findTooltipButton(archiveEditor, 'Card actions');
    assert(usesAppIcon(cardActions, 'dots-three'),
        'The card editor has a three-dot actions button');
    assert(!findTooltipButton(archiveEditor, 'Move or copy card'),
        'The card header does not duplicate transfer actions outside the three-dot menu');
    const editorAction = label => {
        cardActions.emit('clicked');
        const menu = findWidgets(cardActions, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const items = findWidgets(menu, w => w instanceof Gtk.Button);
        assert(items.map(item => findWidgets(item, w => w instanceof Gtk.Label)[0]?.get_label()).join(',') ===
            'Add header,Move card,Copy card,Archive,Delete',
        'The editor offers the same transfer, Archive, and Delete actions as right-click');
        items.find(item => findWidgets(item, w => w instanceof Gtk.Label && w.get_label() === label).length)
            .emit('clicked');
        return visibleDialog(archiveEditorWindow);
    };
    const editorDelete = editorAction('Delete');
    assert(findTooltipButton(editorDelete, 'Confirm deletion'), 'Editor Delete opens the standard confirmation');
    findTooltipButton(editorDelete, 'Cancel deletion').emit('clicked');
    assert(archiveEditor.get_visible() && !activeBoard(store.load()).lists[0].cards[0].archived,
        'Cancelling an editor action preserves the editor and card');
    const editorArchive = editorAction('Archive');
    editorArchive.default_widget.emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].archived &&
        !findTooltipButton(archiveEditorWindow, 'Edit card') && !archiveEditor.get_parent(),
    'Archiving from the editor persists the card and closes the editor');
    archiveEditorWindow.destroy();
    const listArchiveWorkspace = store.load();
    addCard(activeBoard(listArchiveWorkspace), 'archive-list', 'active-card', 'Also keep this card');
    addCard(activeBoard(listArchiveWorkspace), 'archive-list', 'another-card', 'Keep another card');
    store.save(listArchiveWorkspace);
    let listArchiveWindow = createBoardWindow(null, settings, store);
    const openListArchive = (label = 'Archive') => {
        const anchor = findTooltipButton(listArchiveWindow, 'List actions');
        anchor.emit('clicked');
        const menu = findWidgets(anchor, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const archive = findWidgets(menu, w => w instanceof Gtk.Button &&
            findWidgets(w, item => item instanceof Gtk.Label && item.get_label() === label).length)[0];
        assert(archive, `The list three-dot menu offers ${label}`);
        archive.emit('clicked');
        return visibleDialog(listArchiveWindow);
    };
    const beforeBulkArchive = JSON.stringify(store.load());
    const cancelBulkArchive = openListArchive('Archive all cards');
    assert(JSON.stringify(store.load()) === beforeBulkArchive, 'Bulk card archiving waits for confirmation');
    findTooltipButton(cancelBulkArchive, 'Cancel archiving').emit('clicked');
    assert(JSON.stringify(store.load()) === beforeBulkArchive &&
        findWidgets(listArchiveWindow, w => w.get_tooltip_text?.() === 'Edit card').length === 2,
    'Cancelling bulk card archiving preserves all visible cards');
    const confirmBulkArchive = openListArchive('Archive all cards');
    try {
        store.save = () => { throw new Error('Simulated bulk card archive save failure'); };
        findTooltipButton(confirmBulkArchive, 'Confirm archiving').emit('clicked');
        assert(JSON.stringify(store.load()) === beforeBulkArchive &&
            visibleDialog(listArchiveWindow) === confirmBulkArchive &&
            findWidgets(listArchiveWindow, w => w.get_tooltip_text?.() === 'Edit card').length === 2,
        'Failed bulk archiving changes no cards and keeps confirmation open for retry');
    } finally {
        store.save = saveBeforeArchive;
    }
    findTooltipButton(confirmBulkArchive, 'Confirm archiving').emit('clicked');
    const expectedBulkArchive = JSON.parse(beforeBulkArchive);
    for (const card of activeBoard(expectedBulkArchive).lists[0].cards)
        card.archived = true;
    assert(JSON.stringify(store.load()) === JSON.stringify(expectedBulkArchive) &&
        findTooltipButton(listArchiveWindow, 'List actions').get_prev_sibling().get_label() === '0' &&
        !findTooltipButton(listArchiveWindow, 'Edit card') &&
        findWidgets(listArchiveWindow, w => w instanceof Gtk.Label && w.get_label() === 'No cards yet').length === 1,
    'Bulk archiving preserves each card under its original board and list, leaving the active list empty');
    listArchiveWindow.destroy();
    listArchiveWindow = createBoardWindow(null, settings, store);
    assert(findTooltipButton(listArchiveWindow, 'List actions') &&
        !findTooltipButton(listArchiveWindow, 'Edit card'),
    'Individually archived cards remain hidden and their list remains active after reopening');
    const emptyBulkArchive = openListArchive('Archive all cards');
    findTooltipButton(emptyBulkArchive, 'Confirm archiving').emit('clicked');
    assert(JSON.stringify(store.load()) === JSON.stringify(expectedBulkArchive),
        'Archiving all cards in an already empty list preserves the existing archive');
    listArchiveWindow.destroy();
    store.save(listArchiveWorkspace);
    listArchiveWindow = createBoardWindow(null, settings, store);
    const beforeListArchive = JSON.stringify(store.load());
    const cancelListArchive = openListArchive();
    assert(findTooltipButton(cancelListArchive, 'Confirm archiving') &&
        JSON.stringify(store.load()) === beforeListArchive, 'List archiving waits for confirmation');
    findTooltipButton(cancelListArchive, 'Cancel archiving').emit('clicked');
    assert(JSON.stringify(store.load()) === beforeListArchive &&
        findTooltipButton(listArchiveWindow, 'List actions'), 'Cancelling preserves the list and its cards');
    const confirmListArchive = openListArchive();
    try {
        store.save = () => { throw new Error('Simulated list archive save failure'); };
        findTooltipButton(confirmListArchive, 'Confirm archiving').emit('clicked');
        assert(JSON.stringify(store.load()) === beforeListArchive &&
            visibleDialog(listArchiveWindow) === confirmListArchive &&
            findTooltipButton(listArchiveWindow, 'List actions'),
        'Failed list archiving preserves the saved and visible list and allows retry');
    } finally {
        store.save = saveBeforeArchive;
    }
    findTooltipButton(confirmListArchive, 'Confirm archiving').emit('clicked');
    assert(JSON.stringify(activeBoard(store.load()).lists[0]) ===
        JSON.stringify({...activeBoard(listArchiveWorkspace).lists[0], archived: true}) &&
        !findTooltipButton(listArchiveWindow, 'List actions') &&
        !findTooltipButton(listArchiveWindow, 'Edit card') &&
        findWidgets(listArchiveWindow, w => w instanceof Gtk.Stack && w.get_child_by_name('empty'))[0]
            .get_visible_child_name() === 'empty',
    'Archiving the last visible list preserves every card and displays the empty-board state');
    listArchiveWindow.destroy();
    const reopenedListArchiveWindow = createBoardWindow(null, settings, store);
    assert(!findTooltipButton(reopenedListArchiveWindow, 'List actions') &&
        activeBoard(store.load()).lists[0].archived, 'Archived lists remain saved and hidden after reopening');
    reopenedListArchiveWindow.destroy();
    const board = createBoard();
    addList(board, GLib.uuid_string_random(), 'To Do');
    addCard(board, board.lists[0].id, GLib.uuid_string_random(), 'First card');
    file.replace_contents(JSON.stringify(board), null, false, Gio.FileCreateFlags.PRIVATE, null);
    assert(activeBoard(store.load()).lists[0].cards[0].title === 'First card',
        'Version 1 data migrates into a board');
    const sidebarWorkspace = store.load();
    const originalBoardId = sidebarWorkspace.activeBoardId;
    addBoard(sidebarWorkspace, 'second-board', 'Sprint 2');
    sidebarWorkspace.activeBoardId = originalBoardId;
    store.save(sidebarWorkspace);
    const window = createBoardWindow(null, settings, store);
    assert(window instanceof Gtk.Window, 'Native GTK window created');
    assert(window.get_title() === 'Boardwalk', 'Board window built successfully');
    for (const text of ['My Board', 'Start Your Board']) {
        const actual = findWidgets(window,
            widget => widget instanceof Gtk.Label && widget.get_label() === text)[0];
        const baseline = findWidgets(normalWindow,
            widget => widget instanceof Gtk.Label && widget.get_label() === text)[0];
        assertTextScale(actual, baseline);
    }
    assertTextScale(findTooltipButton(window, 'Edit card').get_child().get_first_child(), normalLabel);
    assert(findTooltipButton(window, 'Edit card').get_child().get_last_child() instanceof Gtk.Label,
        'No badge row without description');
    assert(!findWidgets(window, widget => widget.get_tooltip_text?.() === 'Delete card').length,
        'Cards have no trash button');
    assertTextScale(findWidgets(window,
        widget => widget instanceof Gtk.Label && widget.get_label() === 'To Do')[0], normalLabel);
    const addListButton = findTooltipButton(window, 'Add list');
    assert(addListButton && addListButton.has_css_class('circular') &&
        usesAppIcon(addListButton, 'plus'), 'Board area has a circular Add list plus button');
    const boardMenuButton = findTooltipButton(window, 'Board menu');
    assert(boardMenuButton.get_prev_sibling() === addListButton,
        'The board menu sits beside Add list in the board area');
    addListButton.emit('clicked');
    respond(window, 'In Progress');
    assert(activeBoard(store.load()).lists[1].title === 'In Progress', 'Add List control persists a list');
    const openListActions = (label = 'Delete list') => {
        const more = findTooltipButton(window, 'List actions');
        assert(usesAppIcon(more, 'dots-three'), 'List uses a three-dot menu');
        more.emit('clicked');
        const popover = findWidgets(more, w => w instanceof Gtk.Popover)[0];
        findWidgets(popover, w => w instanceof Gtk.Button &&
            findWidgets(w, l => l instanceof Gtk.Label && l.get_label() === label).length)[0]
            .emit('clicked');
    };
    assert(!findTooltipButton(window, 'Rename list'), 'List has no edit icon');
    findController(findWidgets(window, w => w.has_css_class('scrumboard-list'))[0],
        Gtk.GestureClick).emit('released', 1, 4, 4);
    respond(window, 'Backlog');
    assert(activeBoard(store.load()).lists[0].title === 'Backlog', 'Clicking list background edits title');
    openListActions('Edit title');
    const titlePopup = visibleDialog(window);
    const titlePopupEntry = findWidgets(titlePopup, w => w instanceof Gtk.Entry)[0];
    const saveTitle = findTooltipButton(titlePopup, 'Save title');
    const cancelTitle = findTooltipButton(titlePopup, 'Cancel title');
    const titleActions = saveTitle.get_parent();
    assert(titleActions instanceof Gtk.Box && titleActions.orientation === Gtk.Orientation.HORIZONTAL &&
        cancelTitle.get_parent() === titleActions,
    'Rename popup places compact Cancel and Save actions side by side');
    titlePopupEntry.text = 'Backlog';
    titlePopupEntry.emit('activate');
    assert(activeBoard(store.load()).lists[0].title === 'Backlog', 'Enter saves the edited list title');
    const addCardButton = findTooltipButton(window, 'Add card');
    assert(usesAppIcon(addCardButton, 'plus') &&
        addCardButton.has_css_class('circular'), 'Add card is a circular plus button');
    addCardButton.emit('clicked');
    let addCardPopup = findWidgets(addCardButton, w => w instanceof Gtk.Popover)[0];
    if (Gtk.Settings.get_default().gtk_enable_animations && addCardPopup.get_mapped()) {
        assert(addCardPopup.get_child().has_css_class('scrumboard-popup-opening'),
            'Popup starts its fade when opened');
        settleLayout();
        assert(!addCardPopup.get_child().has_css_class('scrumboard-popup-opening'), 'Popup fade completes');
    }
    let newCardTitle = findWidgets(addCardPopup, w => w instanceof Gtk.Entry)[0];
    assert(addCardPopup.get_has_arrow() && addCardPopup.has_css_class('scrumboard-date-menu') &&
        newCardTitle.get_placeholder_text() === 'Add a title here...' && !newCardTitle.text,
    'Add card opens an anchored popup with an empty title placeholder');
    assert(!findTooltipButton(addCardPopup, 'Create card').get_sensitive(),
        'An empty card title cannot be added');
    newCardTitle.text = '  ';
    assert(!findTooltipButton(addCardPopup, 'Create card').get_sensitive(),
        'A whitespace-only card title cannot be added');
    findTooltipButton(addCardPopup, 'Cancel add card').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards.length === 1, 'Cancelling does not add a card');
    addCardButton.emit('clicked');
    addCardPopup = findWidgets(addCardButton, w => w instanceof Gtk.Popover).at(-1);
    newCardTitle = findWidgets(addCardPopup, w => w instanceof Gtk.Entry)[0];
    newCardTitle.text = '  Second card  ';
    assert(findTooltipButton(addCardPopup, 'Create card').get_sensitive(), 'A title enables adding a card');
    newCardTitle.emit('activate');
    assert(activeBoard(store.load()).lists[0].cards[1].title === 'Second card',
        'Enter adds a card with its trimmed title');
    const hoverFrames = findWidgets(window, w => w.has_css_class('scrumboard-card'));
    if (Gtk.Settings.get_default().gtk_enable_animations && hoverFrames[1].get_mapped()) {
        assert(hoverFrames[1].opacity === 0, 'New card starts with a fade and slide');
        settleLayout();
        assert(hoverFrames[1].opacity === 1 && hoverFrames[1].margin_top === 0,
            'New card finishes fully visible in its normal position');
    }
    const hoverList = findWidgets(window, w => w.has_css_class('scrumboard-list'))[0];
    const firstHover = findController(hoverFrames[0], Gtk.EventControllerMotion);
    const secondHover = findController(hoverFrames[1], Gtk.EventControllerMotion);
    firstHover.emit('enter', 1, 1);
    assert(hoverList.has_css_class('card-hover'), 'Hovering a card suppresses the list hover');
    secondHover.emit('enter', 1, 1);
    firstHover.emit('leave');
    assert(hoverList.has_css_class('card-hover'), 'List hover stays suppressed over another card');
    secondHover.emit('leave');
    assert(!hoverList.has_css_class('card-hover'), 'List hover resumes after leaving cards');
    findTooltipButton(window, 'Edit card').emit('clicked');
    const editorPopup = visibleDialog(window);
    assert(editorPopup instanceof Gtk.Popover && editorPopup.get_parent() === findTooltipButton(window, 'Edit card'),
        'Card editor is anchored to its card');
    let editor = findTextView(editorContent(window));
    assert(editor.buffer.text === '', 'New card starts with an empty description');
    const descriptionHint = () => findWidgets(editorContent(window), w => w instanceof Gtk.Label &&
        w.get_label() === 'Add a detailed description here...')[0];
    assert(descriptionHint().get_visible() && !descriptionHint().get_can_target(),
        'Empty description shows a non-interactive placeholder');
    descriptionHint().add_css_class('heading');
    assert(descriptionHint().get_pango_context().get_font_description().get_weight() === Pango.Weight.NORMAL,
        'Description placeholder stays non-bold even when a bold style applies');
    descriptionHint().remove_css_class('heading');
    let titleEntry = findWidgets(editorContent(window),
        widget => widget instanceof Gtk.Entry && widget.get_placeholder_text() === 'Card title')[0];
    assertTextScale(editor, normalDescription);
    assertTextScale(titleEntry, normalEntry);
    assert(titleEntry.get_parent() instanceof Gtk.Frame &&
        titleEntry.get_pango_context().get_font_description().get_weight() === Pango.Weight.BOLD &&
        titleEntry.get_pango_context().get_font_description().get_size() ===
            editor.get_pango_context().get_font_description().get_size(),
    'The title uses a Description-style frame and the same text size, in bold');
    const titlePadding = titleEntry.get_style_context().get_padding();
    const titleDescriptionScroll = editor.get_parent();
    assert(titlePadding.left === editor.left_margin && titlePadding.right === editor.right_margin &&
        titlePadding.top === titleDescriptionScroll.margin_top &&
        titlePadding.bottom === titleDescriptionScroll.margin_bottom,
    'The title matches Description inner margins');
    assertTextScale(findWidgets(editorContent(window),
        widget => widget instanceof Gtk.Label && widget.get_label() === 'Title')[0], normalLabel);
    assert(titleEntry.text === 'First card', 'Title field loads the card title');
    titleEntry.text = '   ';
    assert(titleEntry.has_css_class('error'),
        'Blank title is highlighted');
    titleEntry.text = '  Renamed card  ';
    editor.buffer.text = 'Details\nAnother line';
    assert(!descriptionHint().get_visible(), 'Entering a description hides its placeholder');
    respond(window, null);
    assert(activeBoard(store.load()).lists[0].cards[0].title === 'Renamed card',
        'Card dialog saves and trims the title');
    const editedCard = findTooltipButton(window, 'Edit card').get_child();
    assert(editedCard.get_first_child().get_label() === 'Renamed card',
        'Card label updates after saving');
    const badge = editedCard.get_last_child().get_first_child();
    assert(editedCard.get_last_child().has_css_class('scrumboard-badges') &&
        badge instanceof Gtk.Image && badge.get_gicon()?.equal(appIcon('text-align-left')),
        'Description icon appears below the title when description has content');
    assert(activeBoard(store.load()).lists[0].cards[0].description === 'Details\nAnother line',
        'Description dialog saves multiline text');
    findTooltipButton(window, 'Edit card').emit('clicked');
    editor = findTextView(editorContent(window));
    assert(editor.buffer.text === 'Details\nAnother line', 'Reopening loads saved description');
    assert(!descriptionHint().get_visible(), 'Saved descriptions do not show the placeholder');
    titleEntry = findWidgets(editorContent(window),
        widget => widget instanceof Gtk.Entry && widget.get_placeholder_text() === 'Card title')[0];
    assert(titleEntry.text === 'Renamed card', 'Reopening loads saved title');
    titleEntry.text = 'Discard title';
    editor.buffer.text = 'Discard this';
    respond(window, null, 'cancel');
    assert(activeBoard(store.load()).lists[0].cards[0].description === 'Discard this',
        'Closing saves the description');
    assert(activeBoard(store.load()).lists[0].cards[0].title === 'Discard title', 'Closing saves the title');
    findTooltipButton(window, 'Edit card').emit('clicked');
    findTextView(editorContent(window)).buffer.text = '';
    assert(descriptionHint().get_visible(), 'Clearing the description restores the placeholder');
    respond(window, null);
    assert(activeBoard(store.load()).lists[0].cards[0].description === '', 'Description can be cleared in UI');
    assert(findTooltipButton(window, 'Edit card').get_child().get_last_child() instanceof Gtk.Label,
        'Description icon disappears when description is cleared');

    const dialogContent = () => editorContent(window);
    const entryWithPlaceholder = placeholder => findWidgets(dialogContent(),
        w => w instanceof Gtk.Entry && w.get_placeholder_text() === placeholder)[0];
    let labelsPopup;
    const openLabels = () => {
        const shortcut = findTooltipButton(dialogContent(), 'Label');
        const button = shortcut.get_visible() ? shortcut : findTooltipButton(dialogContent(), 'Add label');
        button.emit('clicked');
        labelsPopup = findWidgets(button, w => w instanceof Gtk.Popover &&
            w.has_css_class('scrumboard-label-menu')).at(-1);
        assert(labelsPopup?.get_has_arrow(), 'Labels popup opens with an anchor arrow');
    };
    const closeLabels = () => findTooltipButton(labelsPopup, 'Close labels').emit('clicked');
    const createLabel = (title, color = 0) => {
        findButton(labelsPopup, 'Add label').emit('clicked');
        const name = findWidgets(labelsPopup,
            w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Label name')[0];
        name.text = title;
        findWidgets(labelsPopup, w => w instanceof Gtk.DropDown && w.get_tooltip_text() === 'Label color')[0]
            .selected = color;
        assertPopupActions(labelsPopup, 'Delete label', 'Create label');
        name.emit('activate');
    };
    const selectLabel = title => findWidgets(labelsPopup,
        w => w instanceof Gtk.CheckButton && w.get_tooltip_text() === `Select ${title}`)[0];
    const deleteLabel = title => {
        findTooltipButton(labelsPopup, `Edit ${title}`).emit('clicked');
        const remove = findTooltipButton(labelsPopup, 'Delete label');
        assert(!remove.has_css_class('destructive-action') && !remove.has_css_class('error'),
            'Delete label option uses normal menu styling');
        remove.emit('clicked');
        findTooltipButton(labelsPopup, 'Confirm label deletion').emit('clicked');
    };
    const datesButton = () => findWidgets(dialogContent(),
        w => w instanceof Gtk.MenuButton && w.get_tooltip_text() === 'Dates')[0];
    const datesPopup = () => datesButton().get_popover();
    const openDates = () => datesButton().popup();
    const startCheck = () => findWidgets(datesPopup(),
        w => w instanceof Gtk.CheckButton && w.get_label() === 'Start date')[0];
    const dueCheck = () => findWidgets(datesPopup(),
        w => w instanceof Gtk.CheckButton && w.get_label() === 'Due date')[0];
    const timeCheck = () => findWidgets(datesPopup(),
        w => w instanceof Gtk.CheckButton && w.get_label() === 'Time (24-hour)')[0];
    const datePicker = caption => findWidgets(datesPopup(),
        w => w instanceof Gtk.ToggleButton && w.get_tooltip_text() === `Choose ${caption}`)[0];
    const pickDate = (caption, year, month, day) => {
        const check = caption === 'start date' ? startCheck() : dueCheck();
        check.set_active(true);
        datePicker(caption).set_active(true);
        const calendar = findWidgets(datesPopup(), w => w instanceof Gtk.Calendar)[0];
        calendar.select_day(GLib.DateTime.new_local(year, month, day, 12, 0, 0));
    };
    const saveDates = () => findTooltipButton(datesPopup(), 'Done editing dates');
    findTooltipButton(window, 'Edit card').emit('clicked');
    assert(findTooltipButton(dialogContent(), 'Label').get_visible() &&
        findTooltipButton(dialogContent(), 'Checklist').get_visible() &&
        findTooltipButton(dialogContent(), 'Attachment').get_visible(),
    'Empty sections offer their shortcuts');
    openLabels();
    assertRoundClose(findTooltipButton(labelsPopup, 'Close labels'));
    findButton(labelsPopup, 'Add label').emit('clicked');
    assert(!findTooltipButton(labelsPopup, 'Create label').get_sensitive(),
        'Empty label names cannot be saved');
    findTooltipButton(labelsPopup, 'Back to labels').emit('clicked');
    createLabel('Bug');
    assert(selectLabel('Bug').get_active() && selectLabel('Bug').has_css_class('scrumboard-soft-check'),
        'A created label is selected with the lighter checkbox style');
    createLabel('Feature', 6);
    assert(findWidgets(labelsPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Feature' && w.has_css_class('pink') &&
        w.get_parent() instanceof Gtk.Button).length === 1,
    'New labels show their chosen color');
    assert(activeBoard(store.load()).labels.length === 2, 'New labels are saved immediately');
    const searchLabels = findWidgets(labelsPopup, w => w instanceof Gtk.SearchEntry)[0];
    searchLabels.text = 'fEa';
    assert(selectLabel('Feature') && !selectLabel('Bug'), 'Label search filters case-insensitively');
    searchLabels.text = 'not found';
    assert(findWidgets(labelsPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'No matching labels').length === 1, 'Label search reports no matches');
    searchLabels.text = '';
    findTooltipButton(labelsPopup, 'Edit Feature').emit('clicked');
    findTooltipButton(labelsPopup, 'Delete label').emit('clicked');
    assert(findWidgets(labelsPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Remove this label from every card on the board?')[0].get_parent().visible,
    'Deleting a board label asks for confirmation');
    findTooltipButton(labelsPopup, 'Back to labels').emit('clicked');
    assert(selectLabel('Feature'), 'Returning without confirmation preserves the label');
    deleteLabel('Feature');
    selectLabel('Bug').set_active(false);
    assert(selectLabel('Bug').has_css_class('scrumboard-soft-check'),
        'Unselected labels retain the lighter checkbox style');
    assert(!findWidgets(dialogContent(), w => w.has_css_class('scrumboard-label') &&
        w.get_label() === 'Bug' && w.get_parent() instanceof Gtk.FlowBoxChild).length,
    'Unselected labels disappear from the card draft');
    selectLabel('Bug').set_active(true);
    closeLabels();
    assert(!findTooltipButton(dialogContent(), 'Label').get_visible() &&
        findTooltipButton(dialogContent(), 'Add label').get_parent().get_parent().get_visible(),
    'Selected labels replace the shortcut with the Labels section');
    openDates();
    settleLayout();
    const cardCalendar = findWidgets(datesPopup(), w => w instanceof Gtk.Calendar)[0];
    assert(cardCalendar.halign === Gtk.Align.END,
        'Dates calendar requests right alignment within the popup content');
    assert(cardCalendar.get_next_sibling() instanceof Gtk.Separator &&
        cardCalendar.get_next_sibling().orientation === Gtk.Orientation.HORIZONTAL,
    'A horizontal divider sits directly below the calendar');
    assert(cardCalendar.has_css_class('scrumboard-card-calendar'),
        'Dates calendar uses its dedicated background style');
    const closeDatesButton = findTooltipButton(datesPopup(), 'Close dates');
    assertRoundClose(closeDatesButton);
    assert(!startCheck().get_active() && !datePicker('start date').get_sensitive(),
        'Optional start date is initially disabled');
    pickDate('start date', 2024, 2, 29);
    assert(datePicker('start date').get_sensitive(), 'Checking start date enables its calendar');
    pickDate('due date', 2024, 2, 28);
    assert(!saveDates().get_sensitive(), 'Reversed dates disable date Save');
    startCheck().set_active(false);
    assert(saveDates().get_sensitive(), 'Disabling the start date removes the conflict');
    startCheck().set_active(true);
    assert(!saveDates().get_sensitive(), 'Re-enabling preserves the selected start date');
    pickDate('due date', 2024, 3, 1);
    timeCheck().set_active(true);
    findWidgets(datesPopup(), w => w instanceof Gtk.SpinButton && w.get_tooltip_text() === 'Due hour')[0].value = 14;
    findWidgets(datesPopup(), w => w instanceof Gtk.SpinButton && w.get_tooltip_text() === 'Due minute')[0].value = 45;
    saveDates().emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].dueDate === '2024-03-01',
        'Date changes save without closing the card');
    assert(datesButton().get_child() instanceof Gtk.Image &&
        usesAppIcon(datesButton().get_child(), 'pencil-simple'),
        'Dates replace the shortcut with an editable section');
    const checklistDueButtons = () => findWidgets(dialogContent(),
        w => w instanceof Gtk.MenuButton && w.get_tooltip_text() === 'Checklist item due date');
    const setChecklistDate = (button, year, month, day) => {
        button.popup();
        const popup = button.get_popover();
        findWidgets(popup, w => w instanceof Gtk.Calendar)[0]
            .select_day(GLib.DateTime.new_local(year, month, day, 12, 0, 0));
        findTooltipButton(popup, 'Done editing checklist due date').emit('clicked');
    };
    const checklistProgress = () => findWidgets(dialogContent(), w => w instanceof Gtk.ProgressBar)[0];
    assert(checklistProgress().fraction === 0, 'An empty checklist has zero progress');
    findTooltipButton(dialogContent(), 'Checklist').emit('clicked');
    setChecklistDate(checklistDueButtons().at(-1), 2024, 3, 5);
    assert(findWidgets(dialogContent(), w => w instanceof Gtk.Label &&
        w.get_label() === 'Add or clear the new item before closing.' && w.get_visible()).length === 1,
    'A due date for an unadded item is identified as pending');
    findTooltipButton(dialogContent(), 'Clear new checklist item').emit('clicked');
    assert(checklistDueButtons().at(-1).get_label() === 'Due date',
        'Clearing the new item also clears its pending due date');
    findTooltipButton(dialogContent(), 'Checklist').emit('clicked');
    setChecklistDate(checklistDueButtons().at(-1), 2024, 3, 5);
    entryWithPlaceholder('New checklist item').text = 'Test the fix';
    assert(findWidgets(dialogContent(), w => w instanceof Gtk.Label &&
        w.get_label() === 'Add or clear the new item before closing.' && w.get_visible()).length === 1,
    'Pending checklist item must be added or cleared');
    findTooltipButton(dialogContent(), 'Add checklist item').emit('clicked');
    assert(!findTooltipButton(dialogContent(), 'Checklist').get_visible(),
        'A checklist item hides the Checklist shortcut');
    assert(checklistDueButtons()[0].get_label() === 'Mar 5, 2024',
        'The item due date appears next to its title');
    entryWithPlaceholder('New checklist item').text = 'Another task';
    findTooltipButton(dialogContent(), 'Add checklist item').emit('clicked');
    findWidgets(dialogContent(), w => w instanceof Gtk.CheckButton &&
        w.get_tooltip_text() === 'Complete checklist item')[0].set_active(true);
    assert(checklistProgress().fraction === 0.5 &&
        findWidgets(dialogContent(), w => w instanceof Gtk.Label && w.get_label() === '50%').length === 1,
    'Checklist progress updates when one of two items is completed');
    const removeChecklistItem = findWidgets(dialogContent(), w => w instanceof Gtk.Button &&
        w.get_tooltip_text() === 'Remove checklist item')[1];
    const progressBeforeDeletion = checklistProgress();
    removeChecklistItem.emit('clicked');
    const checklistConfirmation = () => findWidgets(window,
        w => w instanceof Gtk.Popover && w.has_css_class('scrumboard-confirm-popup') &&
            w.get_visible())[0];
    assert(checklistConfirmation() && progressBeforeDeletion.fraction === 0.5 &&
        findWidgets(checklistConfirmation(), w => w instanceof Gtk.Label &&
            w.get_label() === 'Delete "Another task"?').length === 1,
    'Checklist deletion identifies the item and waits for confirmation');
    findTooltipButton(checklistConfirmation(), 'Cancel deletion').emit('clicked');
    assert(!checklistConfirmation() && checklistDueButtons().length === 3 &&
        checklistProgress().fraction === 0.5,
    'Cancelling checklist deletion preserves the item and progress');
    removeChecklistItem.emit('clicked');
    findTooltipButton(checklistConfirmation(), 'Confirm deletion').emit('clicked');
    assert(checklistProgress().fraction === 1, 'Removing an item recalculates checklist progress');
    respond(window, null);
    let detailBoard = activeBoard(store.load());
    assert(detailBoard.labels[0].title === 'Bug' &&
        detailBoard.lists[0].cards[0].labelIds[0] === detailBoard.labels[0].id &&
        detailBoard.lists[0].cards[0].dueDate === '2024-03-01' &&
        detailBoard.lists[0].cards[0].dueTime === '14:45' &&
        detailBoard.lists[0].cards[0].checklist[0].completed &&
        detailBoard.lists[0].cards[0].checklist[0].dueDate === '2024-03-05',
    'Labels, dates, and checklist persist together');
    const formatDate = (year, month, day) => formatDisplayDate(at(year, month, day));
    assert(findWidgets(window, w => w.has_css_class('scrumboard-card-label') &&
        w.get_tooltip_text() === 'Bug').length === 1 &&
        findWidgets(window, w => w.get_tooltip_text?.() === 'Checklist progress')[0].get_last_child().get_label() === '1/1' &&
        findWidgets(window, w => w.get_tooltip_text?.() === `${formatDate(2024, 2, 29)} - ${formatDate(2024, 3, 1)}, 14:45`).length === 1,
    'Card shows its label, dates, and checklist progress');
    findWidgets(window, w => w instanceof Gtk.Button && w.get_tooltip_text() === 'Edit card')[1].emit('clicked');
    openLabels();
    selectLabel('Bug').set_active(true);
    closeLabels();
    respond(window, null);
    detailBoard = activeBoard(store.load());
    assert(detailBoard.lists[0].cards[1].labelIds[0] === detailBoard.labels[0].id,
        'Labels are reusable on another card');
    findTooltipButton(window, 'Edit card').emit('clicked');
        assert(entryWithPlaceholder('Checklist item').text === 'Test the fix', 'Checklist reopens');
    const savedChecklistDate = checklistDueButtons()[0];
    assert(savedChecklistDate.get_label() === 'Mar 5, 2024',
        'Checklist due date reopens');
    savedChecklistDate.popup();
    findWidgets(savedChecklistDate.get_popover(), w => w instanceof Gtk.Calendar)[0]
        .select_day(GLib.DateTime.new_local(2024, 3, 6, 12, 0, 0));
    savedChecklistDate.popdown();
    assert(savedChecklistDate.get_label() === 'Mar 6, 2024',
        'Checklist date changes save immediately');
    openDates();
    assert(startCheck().get_active() &&
        datePicker('start date').get_label() === 'Feb 29, 2024',
    'Card dates reopen');
    assert(timeCheck().get_active() &&
        findWidgets(datesPopup(), w => w instanceof Gtk.SpinButton && w.get_tooltip_text() === 'Due hour')[0].value === 14 &&
        findWidgets(datesPopup(), w => w instanceof Gtk.SpinButton && w.get_tooltip_text() === 'Due minute')[0].value === 45,
    'Due time is restored in the popup');
    pickDate('due date', 2024, 3, 2);
    findTooltipButton(datesPopup(), 'Close dates').emit('clicked');
    openDates();
    assert(datePicker('due date').get_label() === 'Mar 2, 2024',
        'Closing the date popup preserves autosaved changes');
    findTooltipButton(datesPopup(), 'Close dates').emit('clicked');
    respond(window, null, 'cancel');
    assert(activeBoard(store.load()).labels.length === 1 &&
        activeBoard(store.load()).lists[0].cards[0].dueDate === '2024-03-02' &&
        activeBoard(store.load()).lists[0].cards[0].checklist[0].dueDate === '2024-03-06',
    'Closing preserves autosaved card detail edits');
    findTooltipButton(window, 'Edit card').emit('clicked');
    setChecklistDate(checklistDueButtons()[0], 2024, 3, 7);
    respond(window, null);
    assert(activeBoard(store.load()).lists[0].cards[0].checklist[0].dueDate === '2024-03-07',
        'Editing an existing item due date persists with the card');
    findTooltipButton(window, 'Edit card').emit('clicked');
    openLabels();
    findTooltipButton(labelsPopup, 'Edit Bug').emit('clicked');
    findWidgets(labelsPopup, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Label name')[0]
        .text = 'Urgent';
    const color = findWidgets(labelsPopup, w => w instanceof Gtk.DropDown &&
        w.get_tooltip_text() === 'Label color')[0];
    color.selected = 4;
    findTooltipButton(labelsPopup, 'Done editing label').emit('clicked');
    closeLabels();
    respond(window, null);
    detailBoard = activeBoard(store.load());
    assert(detailBoard.labels[0].title === 'Urgent' && detailBoard.labels[0].color === 'purple' &&
        findWidgets(window, w => w.has_css_class('scrumboard-card-label') &&
            w.has_css_class('purple') && w.get_tooltip_text() === 'Urgent').length === 2,
    'Editing a board label updates every card using it');
    findTooltipButton(window, 'Edit card').emit('clicked');
    openLabels();
    deleteLabel('Urgent');
    closeLabels();
    findTooltipButton(dialogContent(), 'Remove checklist item').emit('clicked');
    findTooltipButton(checklistConfirmation(), 'Confirm deletion').emit('clicked');
    openDates();
    findTooltipButton(datesPopup(), 'Remove dates').emit('clicked');
    assert(findTooltipButton(dialogContent(), 'Checklist').get_visible() &&
        findTooltipButton(dialogContent(), 'Label').get_visible() &&
        datesButton().get_child() instanceof Gtk.Box,
    'Removing the last items restores their shortcuts');
    respond(window, null);
    detailBoard = activeBoard(store.load());
    assert(!detailBoard.labels.length && !detailBoard.lists[0].cards[1].labelIds.length &&
        !detailBoard.lists[0].cards[0].checklist.length && !detailBoard.lists[0].cards[0].dueDate &&
        !detailBoard.lists[0].cards[0].startDate && !detailBoard.lists[0].cards[0].dueTime,
    'Removing a shared label, checklist item, and both dates persists');
    findTooltipButton(window, 'Edit card').emit('clicked');
    openDates();
    assert(!startCheck().get_active() && !datePicker('start date').get_sensitive(),
        'A removed start date stays unchecked on reopening');
    pickDate('due date', 2025, 1, 2);
    saveDates().emit('clicked');
    respond(window, null);
    assert(activeBoard(store.load()).lists[0].cards[0].dueDate === '2025-01-02' &&
        !activeBoard(store.load()).lists[0].cards[0].startDate &&
        !activeBoard(store.load()).lists[0].cards[0].dueTime,
    'A due date can be set without a start date');

    const completeButton = () =>
        findWidgets(window, w => w.has_css_class('scrumboard-complete'))[0];
    assert(!completeButton().get_parent().get_reveal_child() &&
        completeButton().get_child() instanceof Gtk.DrawingArea,
        'Incomplete card shows an empty circle on hover');
    completeButton().emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].completed === true, 'Clicking marks the card complete');
    assert(completeButton().has_css_class('completed') &&
        completeButton().get_parent().get_reveal_child() &&
        findWidgets(completeButton(), w => w instanceof Gtk.Image &&
            w.get_gicon()?.equal(appIcon('check'))).length === 1 &&
        completeButton().get_tooltip_text() === 'Mark incomplete', 'Completed check stays visible');
    completeButton().emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].completed === false, 'Clicking again reopens the card');
    assert(!completeButton().get_parent().get_reveal_child(), 'Reopened check hides again');
    assert(!findTooltipButton(window, 'Edit'), 'Cards have no separate edit icon');
    findTooltipButton(window, 'Edit card').emit('clicked');
    assert(findWidgets(visibleDialog(window), w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'Card title')[0].text === 'Discard title', 'Clicking the card opens the editor');
    respond(window, null, 'cancel');
    const scrollbar = findWidgets(window, w => w.has_css_class('scrumboard-scrollbar'))[0];
    assert(usesAppIcon(scrollbar.get_first_child(), 'caret-up') &&
        scrollbar.get_first_child().get_next_sibling() instanceof Gtk.Scrollbar &&
        usesAppIcon(scrollbar.get_last_child(), 'caret-down'),
        'List scrollbar has up and down buttons');
    const adjustment = scrollbar.get_first_child().get_next_sibling().get_adjustment();
    adjustment.configure(0, 0, 100, 10, 100, 100);
    assert(!scrollbar.visible, 'List scrollbar and its arrow buttons hide when all cards fit');
    adjustment.configure(0, 0, 500, 10, 100, 100);
    assert(scrollbar.visible, 'List scrollbar and its arrow buttons appear when cards overflow');
    scrollbar.get_last_child().emit('clicked');
    assert(adjustment.get_value() === 48, 'Down button scrolls the list');
    scrollbar.get_first_child().emit('clicked');
    assert(adjustment.get_value() === 0, 'Up button scrolls the list');
    adjustment.configure(0, 0, 80, 10, 80, 80);
    assert(!scrollbar.visible, 'List scrollbar hides again when content no longer overflows');
    const countLabel = findTooltipButton(window, 'List actions').get_prev_sibling();
    assert(countLabel.get_label() === String(activeBoard(store.load()).lists[0].cards.length),
        'List header shows the card count');
    const openActions = () => {
        const frame = findTooltipButton(window, 'Edit card').get_ancestor(Gtk.Frame);
        findController(frame, Gtk.GestureClick).emit('pressed', 1, 4, 4);
        const popover = findWidgets(frame, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const deleteItem = popover && findWidgets(popover, w => w instanceof Gtk.Button &&
            findWidgets(w, l => l instanceof Gtk.Label && l.get_label() === 'Delete').length)[0];
        assert(deleteItem, 'Right-click shows a Delete action');
        const removeIcon = findWidgets(deleteItem, w => w instanceof Gtk.Image)[0];
        assert(removeIcon.get_gicon() instanceof Gio.FileIcon &&
            removeIcon.get_gicon().get_file().get_basename() === 'trash-symbolic.svg',
        'Delete menu uses the bundled outline trash icon');
        assert(!deleteItem.has_css_class('error') && !deleteItem.has_css_class('destructive-action'),
            'Delete menu entries use the same neutral styling as other options');
        deleteItem.emit('clicked');
    };
    openActions();
    assert(activeBoard(store.load()).lists[0].cards.length === 2, 'Delete action waits for confirmation');
    assert(findTooltipButton(visibleDialog(window), 'Cancel deletion'),
        'Card deletion offers Cancel');
    respond(window, null, 'cancel');
    assert(activeBoard(store.load()).lists[0].cards.length === 2, 'Cancel preserves the card');
    openActions();
    respond(window, null, 'delete');
    assert(activeBoard(store.load()).lists[0].cards.length === 1, 'Delete Card control removes a card');

    const listFrames = findWidgets(window, widget => widget.has_css_class('scrumboard-list'));
    const cardButton = findTooltipButton(window, 'Edit card');
    const dragSource = findController(cardButton, Gtk.DragSource);
    const target = findController(listFrames[1], Gtk.DropTarget);
    assert(!target.emit('drop', 'external-card', 0, 0), 'Foreign drops are rejected');
    const content = dragSource.emit('prepare', 0, 0);
    assert(content instanceof Gdk.ContentProvider, 'Card provides native drag content');
    const sameListTarget = findController(listFrames[0], Gtk.DropTarget);
    const movedId = activeBoard(store.load()).lists[0].cards[0].id;
    assert(sameListTarget.emit('drop', movedId, 0, 0), 'Same-list drops are accepted');
    assert(target.emit('enter', 0, 0) === Gdk.DragAction.MOVE &&
        listFrames[1].has_css_class('drop-active'), 'Destination highlights during drag');
    assert(findWidgets(listFrames[1], w => w.has_css_class('scrumboard-placeholder')).length === 1,
        'Drop placeholder appears in destination');
    const crossingPlaceholder = findWidgets(listFrames[1],
        w => w.has_css_class('scrumboard-placeholder'))[0];
    assert(!crossingPlaceholder.get_can_target(), 'Card placeholders cannot become pointer crossing targets');
    target.emit('leave');
    assert(crossingPlaceholder.get_parent(),
        'Leaving a card drop target does not unparent its placeholder during GTK crossing dispatch');
    while (GLib.MainContext.default().iteration(false));
    assert(!listFrames[1].has_css_class('drop-active'), 'Highlight clears when leaving');
    assert(!findWidgets(listFrames[1], w => w.has_css_class('scrumboard-placeholder')).length,
        'Drop placeholder clears when leaving');
    assert(target.emit('drop', movedId, 0, 0), 'Dropping a card moves it');
    assert(activeBoard(store.load()).lists[0].cards[0].id === movedId,
        'Board is not rebuilt while the drag is still running');
    dragSource.emit('drag-cancel', null, Gdk.DragCancelReason.USER_CANCELLED);
    while (GLib.MainContext.default().iteration(false));
    assert(activeBoard(store.load()).lists[0].cards.length === 0 &&
        activeBoard(store.load()).lists[1].cards[0].id === movedId, 'Drop persists card in destination');
    findTooltipButton(window, 'Edit card').emit('clicked');
    assert(findWidgets(visibleDialog(window), w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'Card title')[0].text === 'Second card',
        'Moved card remains clickable');
    respond(window, null, 'cancel');
    openListActions();
    assert(findTooltipButton(visibleDialog(window), 'Cancel deletion'),
        'List deletion offers Cancel');
    respond(window, null, 'cancel');
    assert(activeBoard(store.load()).lists.length === 2, 'Cancel preserves the list');
    openListActions();
    respond(window, null, 'delete');
    assert(activeBoard(store.load()).lists.length === 1 &&
        activeBoard(store.load()).lists[0].title === 'In Progress', 'Confirmed deletion removes only its list');
    openListActions();
    assert(findWidgets(visibleDialog(window), w => w instanceof Gtk.Label &&
        w.get_label().includes('1 card(s)')).length,
        'List confirmation warns about its cards');
    respond(window, null, 'delete');
    assert(activeBoard(store.load()).lists.length === 0, 'Deleting a populated list removes its cards');
    const pin = findTooltipButton(window, 'Keep above other windows');
    pin.set_active(true);
    assert(settings.get_boolean('pinned'), 'Pin control updates settings');
    assert(pin.get_tooltip_text() === 'Pinned above other windows', 'Pinned state is shown');
    settings.set_boolean('pinned', false);
    assert(!pin.get_active(), 'Pin control follows settings');
    assert(pin.get_tooltip_text() === 'Keep above other windows', 'Unpinned state is shown');
    assert(findWidgets(window, w => w.has_css_class('scrumboard-list'))
        .every(frame => !frame.compute_expand(Gtk.Orientation.HORIZONTAL)),
        'Lists keep their width when the window grows');
    const sidebarToggle = findTooltipButton(window, 'Hide boards');
    assert(sidebarToggle?.get_active(), 'Visible sidebar offers Hide boards');
    sidebarToggle.set_active(false);
    assert(sidebarToggle.get_tooltip_text() === 'Show boards', 'Hidden sidebar offers Show boards');
    sidebarToggle.set_active(true);
    assert(findWidgets(window, w => w.has_css_class('scrumboard-resize-grip')).length === 1,
        'Window has a resize grip');
    const sidebarList = findWidgets(window, w => w instanceof Gtk.ListBox)[0];
    const beforeNewBoard = JSON.stringify(store.load());
    const newBoard = findTooltipButton(window, 'New board');
    newBoard.emit('clicked');
    const newBoardMenu = findWidgets(newBoard, w => w instanceof Gtk.Popover)[0];
    assert(newBoardMenu?.get_has_arrow() && newBoardMenu.get_parent() === newBoard &&
        !findWidgets(newBoardMenu, w => w instanceof Gtk.Entry).length,
    'New board opens an anchored options menu rather than the old title form');
    const boardOptions = findWidgets(newBoardMenu, w => w instanceof Gtk.Button && w.get_label());
    assert(boardOptions.map(button => button.get_label()).join(',') ===
        'Empty board,Clone existing board,Use a template' && boardOptions.every(button => button.sensitive),
    'New board offers empty boards, cloning, and templates');
    assert(JSON.stringify(store.load()) === beforeNewBoard,
        'Opening board creation options does not create or modify any boards');
    findTooltipButton(newBoardMenu, 'Close popup').emit('clicked');
    assert(!newBoardMenu.get_parent(), 'The board options menu closes cleanly');
    sidebarList.emit('row-activated', sidebarList.get_row_at_index(1));
    let saved = store.load();
    assert(saved.boards.length === 2 && activeBoard(saved).title === 'Sprint 2' &&
        !activeBoard(saved).lists.length, 'An existing board can still be opened');
    assert(findWidgets(window, w => w instanceof Gtk.Label && w.get_text() === 'Sprint 2').length >= 2,
        'Sidebar and header show the new board');
    sidebarList.emit('row-activated', sidebarList.get_row_at_index(0));
    assert(store.load().activeBoardId === saved.boards[0].id, 'Sidebar switches boards');
    const editBoardDescription = index => {
        const row = sidebarList.get_row_at_index(index);
        findTooltipButton(row, 'Board actions').emit('clicked');
        const menu = findWidgets(row, w => w instanceof Gtk.Popover)[0];
        const menuItems = findWidgets(menu, w => w instanceof Gtk.Button)
            .filter(w => findWidgets(w, item => item instanceof Gtk.Label).length);
        const captions = menuItems.map(w => findWidgets(w, item => item instanceof Gtk.Label)[0].get_label());
        assert(captions.indexOf('Edit description') === captions.indexOf('Rename board') + 1,
            'Edit description appears directly below Rename board');
        menuItems[captions.indexOf('Edit description')].emit('clicked');
        const popup = visibleDialog(window);
        return {popup, entry: findWidgets(popup, w => w instanceof Gtk.Entry)[0],
            save: findTooltipButton(popup, 'Save description')};
    };
    const beforeDescription = JSON.stringify(store.load());
    let descriptionControls = editBoardDescription(1);
    descriptionControls.entry.text = 'Cancelled description';
    findTooltipButton(descriptionControls.popup, 'Cancel description').emit('clicked');
    assert(JSON.stringify(store.load()) === beforeDescription, 'Cancelling description editing preserves the board');
    descriptionControls = editBoardDescription(1);
    descriptionControls.entry.text = '  Next sprint  ';
    const saveBeforeDescription = store.save;
    try {
        store.save = () => { throw new Error('Simulated description save failure'); };
        descriptionControls.save.emit('clicked');
        assert(JSON.stringify(store.load()) === beforeDescription && descriptionControls.popup.get_parent(),
            'Failed description saving preserves existing data and keeps the popup open for retry');
    } finally {
        store.save = saveBeforeDescription;
    }
    descriptionControls.save.emit('clicked');
    assert(store.load().boards[1].description === 'Next sprint' &&
        store.load().activeBoardId === saved.boards[0].id &&
        findWidgets(sidebarList.get_row_at_index(1), w => w instanceof Gtk.Label &&
            w.get_label() === 'Next sprint').length === 1,
    'Editing another board saves and displays its description without switching active boards');
    descriptionControls = editBoardDescription(0);
    descriptionControls.entry.text = 'Active <description> & notes';
    descriptionControls.save.emit('clicked');
    const activeWindowTitle = findWidgets(window, w => w.has_css_class('scrumboard-window-title'))[0];
    assert(activeWindowTitle.get_text() === `${store.load().boards[0].title} \u00b7 Active <description> & notes`,
        'Editing the active description updates the header and displays markup characters literally');
    const titleBytes = new TextEncoder().encode(store.load().boards[0].title).length;
    const titleWeights = [];
    const descriptionWeights = [];
    const titleLayout = activeWindowTitle.get_layout().copy();
    titleLayout.set_width(-1);
    const titleRuns = titleLayout.get_iter();
    do {
        const run = titleRuns.get_run_readonly();
        if (run) {
            const weights = run.item.offset < titleBytes ? titleWeights : descriptionWeights;
            weights.push(run.item.analysis.font.describe().get_weight());
        }
    } while (titleRuns.next_run());
    assert(titleWeights.length && descriptionWeights.length &&
        titleWeights.every(weight => weight >= Pango.Weight.BOLD) &&
        descriptionWeights.every(weight => weight === Pango.Weight.NORMAL),
    `The window header renders the title bold (${titleWeights}) and description normal (${descriptionWeights})`);
    descriptionControls = editBoardDescription(0);
    assert(descriptionControls.entry.text === 'Active <description> & notes', 'Description editing opens with the saved text');
    descriptionControls.entry.text = '   ';
    assert(descriptionControls.save.sensitive, 'Empty descriptions are valid');
    descriptionControls.save.emit('clicked');
    assert(store.load().boards[0].description === '' &&
        findWidgets(window, w => w.has_css_class('scrumboard-window-title') &&
            w.get_text() === store.load().boards[0].title).length === 1 &&
        !findWidgets(sidebarList.get_row_at_index(0), w => w instanceof Gtk.Label && w.has_css_class('caption')).length,
    'Clearing the description removes both the sidebar subtitle and header separator');
    const newNoteButton = findTooltipButton(window, 'New note');
    newNoteButton.emit('clicked');
    const newNotePopup = findWidgets(newNoteButton, w => w instanceof Gtk.Popover)[0];
    const noteFields = findWidgets(newNotePopup, w => w instanceof Gtk.Entry);
    assert(noteFields.length === 2 &&
        noteFields[0].get_placeholder_text() === 'Note name' &&
        noteFields[1].get_placeholder_text() === 'Description (optional)',
    'New note asks for a name and description');
    noteFields[0].text = 'Sprint notes';
    noteFields[1].text = 'Decisions and follow-ups';
    findButton(newNotePopup, 'Create').emit('clicked');
    assert(store.load().notes.length === 1 &&
        store.load().notes[0].title === 'Sprint notes' &&
        store.load().notes[0].description === 'Decisions and follow-ups',
    'Creating a note saves its name and description in the workspace');
    const notesList = findWidgets(window, w => w instanceof Gtk.ListBox)
        .find(list => list.get_row_at_index(0)?.noteId);
    const noteRow = () => notesList.get_row_at_index(0);
    assert(findWidgets(noteRow(), w => w instanceof Gtk.Label)
        .some(label => label.get_label() === 'Sprint notes') &&
        findWidgets(noteRow(), w => w instanceof Gtk.Label)
            .some(label => label.get_label() === 'Decisions and follow-ups'),
    'The Notes sidebar shows note names and descriptions');
    notesList.emit('row-activated', noteRow());
    const contentStack = findWidgets(window, w => w instanceof Gtk.Stack && w.get_child_by_name('note'))[0];
    const noteTextView = findWidgets(window, w => w.has_css_class('scrumboard-note-text'))[0];
    assert(contentStack.get_visible_child_name() === 'note' && noteTextView instanceof Gtk.TextView &&
        noteTextView.hexpand && noteTextView.vexpand,
    'Selecting a note opens a resizable text editor in the content area');
    noteTextView.buffer.text = 'Autosaved line\nPasted second line';
    settleLayout();
    settleLayout();
    settleLayout();
    assert(store.load().notes[0].content === 'Autosaved line\nPasted second line',
        'Note content autosaves into the workspace after typing pauses');
    noteTextView.buffer.text = 'First line\nPasted second line';
    const saveNote = store.save;
    try {
        store.save = () => { throw new Error('Simulated note save failure'); };
        sidebarList.emit('row-activated', sidebarList.get_row_at_index(0));
        assert(contentStack.get_visible_child_name() === 'note' &&
            store.load().notes[0].content === 'Autosaved line\nPasted second line' &&
            noteTextView.buffer.text === 'First line\nPasted second line',
        'A failed note save keeps the note open with the unsaved text available for retry');
    } finally {
        store.save = saveNote;
    }
    sidebarList.emit('row-activated', sidebarList.get_row_at_index(0));
    assert(store.load().notes[0].content === 'First line\nPasted second line',
        'Leaving a note saves its multiline content to the workspace');
    notesList.emit('row-activated', noteRow());
    assert(noteTextView.buffer.text === 'First line\nPasted second line',
        'Reopening a note restores its saved content');
    const noteMenuButton = () => findTooltipButton(noteRow(), 'Note actions');
    const noteMenuItem = (menu, label) => findWidgets(menu, widget =>
        widget instanceof Gtk.Button && findWidgets(widget, child =>
            child instanceof Gtk.Label && child.get_label() === label).length)[0];
    noteMenuButton().emit('clicked');
    let noteMenu = findWidgets(noteRow(), w => w instanceof Gtk.Popover)[0];
    assert(['Protect', 'Rename note', 'Edit description', 'Delete note'].every(label =>
        noteMenuItem(noteMenu, label)), 'Note actions include protection, editing, and deletion');
    noteMenuButton().emit('clicked');
    noteMenu = findWidgets(noteRow(), w => w instanceof Gtk.Popover)[0];
    noteMenuItem(noteMenu, 'Rename note').emit('clicked');
    let noteDialog = visibleDialog(window);
    findWidgets(noteDialog, w => w instanceof Gtk.Entry)[0].text = 'Retrospective';
    findTooltipButton(noteDialog, 'Save title').emit('clicked');
    assert(store.load().notes[0].title === 'Retrospective', 'A note can be renamed');
    noteMenuButton().emit('clicked');
    noteMenu = findWidgets(noteRow(), w => w instanceof Gtk.Popover)[0];
    noteMenuItem(noteMenu, 'Edit description').emit('clicked');
    noteDialog = visibleDialog(window);
    findWidgets(noteDialog, w => w instanceof Gtk.Entry)[0].text = 'Action items';
    findTooltipButton(noteDialog, 'Save description').emit('clicked');
    assert(store.load().notes[0].description === 'Action items', 'A note description can be edited');
    noteMenuButton().emit('clicked');
    noteMenu = findWidgets(noteRow(), w => w instanceof Gtk.Popover)[0];
    noteMenuItem(noteMenu, 'Delete note').emit('clicked');
    respond(window, null, 'delete');
    assert(store.load().notes.length === 0 && contentStack.get_visible_child_name() !== 'note',
        'Deleting a note confirms and returns to the board content');
    findTooltipButton(sidebarList.get_row_at_index(1), 'Board actions').emit('clicked');
    const boardMenu = findWidgets(sidebarList.get_row_at_index(1), w => w instanceof Gtk.Popover)[0];
    findWidgets(boardMenu, w => w instanceof Gtk.Button &&
        findWidgets(w, l => l instanceof Gtk.Label && l.get_label() === 'Delete board').length)[0]
        .emit('clicked');
    respond(window, null, 'delete');
    saved = store.load();
    assert(saved.boards.length === 1 && saved.activeBoardId === saved.boards[0].id,
        'Board deletion is confirmed and keeps one board');
    window.destroy();

    const reorderWorkspace = createWorkspace('reorder-board');
    const reorderBoard = activeBoard(reorderWorkspace);
    addList(reorderBoard, 'reorder-list', 'Reordering');
    for (const id of ['a', 'b', 'c', 'd'])
        addCard(reorderBoard, 'reorder-list', id, id);
    store.save(reorderWorkspace);
    const reorderWindow = createBoardWindow(null, settings, store);
    reorderWindow.present();
    settleLayout();
    const reorderCards = () => findWidgets(reorderWindow,
        w => w instanceof Gtk.Button && w.get_tooltip_text() === 'Edit card');
    const storedOrder = () => activeBoard(store.load()).lists[0].cards.map(card => card.id).join(',');
    const hoverCard = reorderCards()[0].get_ancestor(Gtk.Frame);
    const hoverContent = hoverCard.get_child();
    hoverCard.unset_state_flags(Gtk.StateFlags.PRELIGHT);
    settleLayout();
    const [, beforeHover] = hoverContent.compute_bounds(reorderWindow);
    hoverCard.set_state_flags(Gtk.StateFlags.PRELIGHT, false);
    settleLayout();
    const [, afterHover] = hoverContent.compute_bounds(reorderWindow);
    assert(Math.abs(beforeHover.get_y() - afterHover.get_y()) <= 0.1,
        'A hovered card keeps its content in place');
    hoverCard.unset_state_flags(Gtk.StateFlags.PRELIGHT);
    settleLayout();
    const motionLayer = findWidgets(reorderWindow, w => w.has_css_class('scrumboard-motion-layer'))[0];
    const observeMotion = (layer, axis) => {
        const result = {seen: false, drawable: false, moved: false};
        const children = layer.observe_children();
        const signal = children.connect('items-changed', () => {
            const ghost = layer.get_first_child();
            if (result.seen || !(ghost instanceof Gtk.Picture))
                return;
            result.seen = true;
            const image = ghost.get_paintable();
            const snapshot = Gtk.Snapshot.new();
            image.snapshot(snapshot, image.get_intrinsic_width(), image.get_intrinsic_height());
            result.drawable = !!snapshot.to_node();
            const start = layer.get_child_position(ghost)[axis];
            ghost.add_tick_callback(() => {
                if (!ghost.get_parent())
                    return false;
                result.moved ||= Math.abs(layer.get_child_position(ghost)[axis] - start) > 1;
                return !result.moved;
            });
        });
        return {result, disconnect: () => children.disconnect(signal)};
    };
    findTooltipButton(reorderCards()[0].get_ancestor(Gtk.Frame), 'Mark complete').emit('clicked');
    let completed = findTooltipButton(reorderCards()[0].get_ancestor(Gtk.Frame), 'Mark incomplete');
    let checkmark = findWidgets(completed, widget => widget instanceof Gtk.Image)[0];
    if (Gtk.Settings.get_default().gtk_enable_animations)
        assert(checkmark.pixel_size === 5, 'The completion checkmark starts small');
    settleLayout();
    assert(checkmark.pixel_size === 10, 'The completion checkmark reaches its normal size');
    completed.emit('clicked');
    settleLayout();
    const gtkSettings = Gtk.Settings.get_default();
    const animationsEnabled = gtkSettings.gtk_enable_animations;
    try {
        gtkSettings.gtk_enable_animations = false;
        findTooltipButton(reorderCards()[0].get_ancestor(Gtk.Frame), 'Mark complete').emit('clicked');
        completed = findTooltipButton(reorderCards()[0].get_ancestor(Gtk.Frame), 'Mark incomplete');
        checkmark = findWidgets(completed, widget => widget instanceof Gtk.Image)[0];
        assert(checkmark.pixel_size === 10, 'Reduced motion shows the full-size checkmark immediately');
        completed.emit('clicked');
    } finally {
        gtkSettings.gtk_enable_animations = animationsEnabled;
    }
    settleLayout();
    const dragWithinList = (sourceIndex, beforeIndex, expected) => {
        const frames = reorderCards().map(button => button.get_ancestor(Gtk.Frame));
        const frame = findWidgets(reorderWindow, w => w.has_css_class('scrumboard-list'))[0];
        const target = findController(frame, Gtk.DropTarget);
        const sourceButton = reorderCards()[sourceIndex];
        const source = findController(sourceButton, Gtk.DragSource);
        const grabY = sourceIndex === 0 ? 0 : sourceButton.get_height() - 1;
        const [, buttonBounds] = sourceButton.compute_bounds(frames[sourceIndex]);
        const previewOffsetY = frames[sourceIndex].get_height() / 2 - grabY - buttonBounds.get_y();
        const [, bounds] = frames[beforeIndex ?? frames.length - 1].compute_bounds(frame);
        const gapY = beforeIndex === null
            ? bounds.get_y() + bounds.get_height() + 4 : bounds.get_y() - 4;
        const movingDown = beforeIndex === null || sourceIndex < beforeIndex;
        const y = gapY + (movingDown ? -1 : 1) * frames[sourceIndex].get_height() / 4 - previewOffsetY;
        const before = storedOrder();
        source.emit('prepare', 0, grabY);
        assert(target.emit('enter', 0, y) === Gdk.DragAction.MOVE,
            'The source list accepts its own dragged card');
        target.emit('motion', 0, y);
        settleLayout();
        const slot = findWidgets(frame, w => w.has_css_class('scrumboard-placeholder'))[0];
        assert(slot && (beforeIndex === null ? slot.get_prev_sibling() === frames.at(-1) :
            slot.get_next_sibling() === frames[beforeIndex]),
        'The card insertion placeholder appears as its preview approaches the gap from either direction');
        const [, slotBounds] = slot.compute_bounds(frame);
        const slotY = slotBounds.get_y() + slotBounds.get_height() / 2 - previewOffsetY;
        for (let i = 0; i < 3; i++) {
            target.emit('motion', 0, slotY);
            settleLayout();
            const [, currentBounds] = slot.compute_bounds(frame);
            assert(currentBounds.get_y() === slotBounds.get_y(),
                'Moving within a card insertion slot does not make the destination jump');
        }
        assert(target.emit('drop', activeBoard(store.load()).lists[0].cards[sourceIndex].id, 0, y) &&
            storedOrder() === before, 'Reordering waits until drag cleanup before rebuilding widgets');
        const observed = observeMotion(motionLayer, 1);
        source.emit('drag-end', null, true);
        while (GLib.MainContext.default().iteration(false));
        assert(storedOrder() === expected &&
            !findWidgets(reorderWindow, w => w.has_css_class('scrumboard-placeholder')).length,
        'The requested order is saved and the insertion placeholder is cleared');
        settleLayout();
        observed.disconnect();
        if (Gtk.Settings.get_default().gtk_enable_animations)
            assert(observed.result.seen && observed.result.drawable && observed.result.moved,
                `Reordered cards visibly move using drawable snapshots: ${JSON.stringify(observed.result)}`);
        assert(!motionLayer.get_first_child(), 'Reorder snapshots are removed after the animation');
    };
    dragWithinList(3, 1, 'a,d,b,c');
    dragWithinList(0, null, 'd,b,c,a');
    dragWithinList(2, 0, 'c,d,b,a');
    const cancelFrame = findWidgets(reorderWindow, w => w.has_css_class('scrumboard-list'))[0];
    const cancelTarget = findController(cancelFrame, Gtk.DropTarget);
    const cancelSource = findController(reorderCards()[0], Gtk.DragSource);
    cancelSource.emit('prepare', 0, 0);
    cancelTarget.emit('enter', 0, 0);
    cancelSource.emit('drag-cancel', null, Gdk.DragCancelReason.USER_CANCELLED);
    while (GLib.MainContext.default().iteration(false));
    assert(storedOrder() === 'c,d,b,a' &&
        !findWidgets(reorderWindow, w => w.has_css_class('scrumboard-placeholder')).length,
    'Cancelling a drag clears its placeholder without changing the saved order');
    const deletedFrame = reorderCards()[0].get_ancestor(Gtk.Frame);
    findController(deletedFrame, Gtk.GestureClick).emit('pressed', 1, 4, 4);
    const cardMenu = findWidgets(deletedFrame, w => w instanceof Gtk.Popover)[0];
    settleLayout();
    findWidgets(cardMenu, w => w instanceof Gtk.Button &&
        findWidgets(w, child => child instanceof Gtk.Label && child.label === 'Delete').length)[0].emit('clicked');
    settleLayout();
    const deletionMotion = observeMotion(motionLayer, 1);
    findTooltipButton(visibleDialog(reorderWindow), 'Confirm deletion').emit('clicked');
    assert(storedOrder() === 'd,b,a', 'Deletion is saved before the visual transition');
    settleLayout();
    deletionMotion.disconnect();
    if (Gtk.Settings.get_default().gtk_enable_animations)
        assert(deletionMotion.result.seen && deletionMotion.result.drawable,
            `Deleted card fades out as a snapshot: ${JSON.stringify(deletionMotion.result)}`);
    assert(!motionLayer.get_first_child(), 'Deleted card snapshot is removed after fading');
    reorderWindow.destroy();
    const reorderedWindow = createBoardWindow(null, settings, store);
    assert(findWidgets(reorderedWindow, w => w.has_css_class('scrumboard-card-title'))
        .map(label => label.get_text()).join(',') === 'd,b,a',
    'Manual card order survives reopening the board');
    reorderedWindow.destroy();

    const listMoveWorkspace = createWorkspace('list-move-board');
    const listMoveBoard = activeBoard(listMoveWorkspace);
    for (const id of ['a', 'b', 'c'])
        addList(listMoveBoard, id, id);
    addCard(listMoveBoard, 'a', 'list-a-card', 'Keep this card');
    setCardDescription(listMoveBoard, 'a', 'list-a-card', 'Keep these details');
    addCard(listMoveBoard, 'c', 'list-c-card', 'Keep this too');
    const originalLists = new Map(listMoveBoard.lists.map(list => [list.id, JSON.stringify(list)]));
    store.save(listMoveWorkspace);
    const listMoveWindow = createBoardWindow(null, settings, store);
    listMoveWindow.present();
    settleLayout();
    const movableLists = () => findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-list'));
    const savedListOrder = () => activeBoard(store.load()).lists.map(list => list.id).join(',');
    const retainedPreviews = [
        movableLists()[0],
        findTooltipButton(listMoveWindow, 'Edit card').get_ancestor(Gtk.Frame),
    ].map(widget => ({
        paintable: createDragPreview(widget), width: widget.get_width(), height: widget.get_height(),
    }));
    const moveListByDrag = (sourceIndex, beforeIndex, expected, failSave = false) => {
        const frames = movableLists();
        const container = frames[0].get_parent();
        const target = findController(container, Gtk.DropTarget);
        const sourceHeader = frames[sourceIndex].get_child().get_first_child();
        const source = findController(sourceHeader, Gtk.DragSource);
        const grabX = sourceIndex === 0 ? 0 : sourceHeader.get_width() - 1;
        const [, headerBounds] = sourceHeader.compute_bounds(frames[sourceIndex]);
        const pointerOffsetX = grabX + headerBounds.get_x();
        const previewOffsetX = frames[sourceIndex].get_width() / 2 - pointerOffsetX;
        const [, bounds] = frames[beforeIndex ?? frames.length - 1].compute_bounds(container);
        const movingRight = beforeIndex === null || sourceIndex < beforeIndex;
        const gapX = beforeIndex === null
            ? bounds.get_x() + bounds.get_width() + 8 : bounds.get_x() - 8;
        const x = gapX + (movingRight ? -32 : 32) - previewOffsetX;
        const previousOrder = savedListOrder();
        const id = activeBoard(store.load()).lists[sourceIndex].id;
        assert(!target.emit('drop', 'foreign-list', 0, 0), 'External list drops are rejected');
        assert(source.emit('prepare', grabX, 0) instanceof Gdk.ContentProvider,
            'List header provides native drag content');
        const cardTarget = findController(frames[0], Gtk.DropTarget);
        assert(cardTarget.emit('enter', 0, 0) === 0 && !cardTarget.emit('drop', id, 0, 0),
            'A list drag cannot be mistaken for a card drop');
        assert(target.emit('enter', x, 0) === Gdk.DragAction.MOVE,
            'Board columns accept an internal list drag');
        target.emit('motion', x, 0);
        settleLayout();
        const slot = findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-list-placeholder'))[0];
        assert(slot && (beforeIndex === null ? slot.get_prev_sibling() === frames.at(-1) :
            slot.get_next_sibling() === frames[beforeIndex]),
        'The list placeholder appears as the preview approaches the gap from either direction');
        const [, slotBounds] = slot.compute_bounds(container);
        const slotX = slotBounds.get_x() + slotBounds.get_width() / 2 - previewOffsetX;
        for (let i = 0; i < 3; i++) {
            target.emit('motion', slotX, 0);
            settleLayout();
            const [, currentBounds] = slot.compute_bounds(container);
            assert(currentBounds.get_x() === slotBounds.get_x(),
                'Moving within a list insertion slot does not make the destination jump');
        }
        assert(target.emit('drop', id, x, 0) && savedListOrder() === previousOrder &&
            frames[sourceIndex].get_parent() === container,
        'List drops wait until the drag ends before saving and rebuilding the source');
        const originalSave = store.save;
        if (failSave)
            store.save = () => { throw new Error('Simulated list move save failure'); };
        const layer = findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-motion-layer'))[0];
        const observed = observeMotion(layer, 0);
        source.emit('drag-end', null, true);
        while (GLib.MainContext.default().iteration(false));
        store.save = originalSave;
        assert(savedListOrder() === expected &&
            !container.has_css_class('list-dragging') &&
            !findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-list-placeholder')).length &&
            activeBoard(store.load()).lists.every(list => JSON.stringify(list) === originalLists.get(list.id)),
        'List reordering persists without changing any cards or leaving a placeholder');
        settleLayout();
        observed.disconnect();
        if (!failSave && Gtk.Settings.get_default().gtk_enable_animations)
            assert(observed.result.seen && observed.result.drawable && observed.result.moved,
                'Reordered lists visibly settle using snapshots');
        if (failSave)
            assert(!observed.result.seen, 'A failed reorder does not start a motion animation');
        assert(!layer.get_first_child(), 'List reorder snapshots are removed after the animation');
    };
    moveListByDrag(2, 1, 'a,c,b');
    System.gc();
    for (const {paintable, width, height} of retainedPreviews) {
        const snapshot = new Gtk.Snapshot();
        paintable.snapshot(snapshot, paintable.get_intrinsic_width(), paintable.get_intrinsic_height());
        const node = snapshot.to_node();
        assert(node, 'Card and list drag images remain renderable after source teardown and garbage collection');
        const texture = listMoveWindow.get_renderer().render_texture(node, null);
        assert(texture.get_width() >= width && texture.get_height() >= height,
            'Immutable drag previews retain the complete card or column with its raised outline');
    }
    moveListByDrag(0, null, 'c,b,a');
    moveListByDrag(1, 0, 'b,c,a');
    moveListByDrag(0, null, 'b,c,a', true);
    const listFrame = movableLists()[0];
    const listContainer = listFrame.get_parent();
    const cancelListTarget = findController(listContainer, Gtk.DropTarget);
    const cancelListSource = findController(listFrame.get_child().get_first_child(), Gtk.DragSource);
    cancelListSource.emit('prepare', 0, 0);
    cancelListTarget.emit('enter', 0, 0);
    const crossingListPlaceholder = findWidgets(listMoveWindow,
        w => w.has_css_class('scrumboard-list-placeholder'))[0];
    assert(!crossingListPlaceholder.get_can_target(),
        'List placeholders cannot become pointer crossing targets');
    cancelListTarget.emit('leave');
    assert(crossingListPlaceholder.get_parent(),
        'Leaving a list drop target does not unparent its placeholder during GTK crossing dispatch');
    while (GLib.MainContext.default().iteration(false));
    assert(!findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-list-placeholder')).length,
        'Leaving the board clears the list insertion placeholder');
    cancelListTarget.emit('enter', 0, 0);
    cancelListSource.emit('drag-cancel', null, Gdk.DragCancelReason.USER_CANCELLED);
    while (GLib.MainContext.default().iteration(false));
    assert(savedListOrder() === 'b,c,a' &&
        !listContainer.has_css_class('list-dragging') &&
        !findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-list-placeholder')).length,
    'Cancelling a list drag leaves the saved order unchanged and clears the placeholder');
    const cardDrag = findController(findTooltipButton(listMoveWindow, 'Edit card'), Gtk.DragSource);
    cardDrag.emit('prepare', 0, 0);
    assert(!cancelListTarget.emit('drop', 'list-c-card', 0, 0),
        'Card drags cannot be mistaken for list reordering');
    cardDrag.emit('drag-cancel', null, Gdk.DragCancelReason.USER_CANCELLED);
    while (GLib.MainContext.default().iteration(false));
    const listMenuItem = (index, label) => {
        const anchor = findTooltipButton(movableLists()[index], 'List actions');
        anchor.emit('clicked');
        const menu = findWidgets(anchor, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        return findWidgets(menu, w => w instanceof Gtk.Button &&
            findWidgets(w, child => child instanceof Gtk.Label && child.get_label() === label).length)[0];
    };
    const beforePinFrame = movableLists()[1];
    const beforePinMenu = findTooltipButton(beforePinFrame, 'List actions');
    const [, beforePinMenuBounds] = findWidgets(beforePinMenu, w => w instanceof Gtk.Image)[0]
        .compute_bounds(beforePinFrame);
    listMenuItem(1, 'Pin list').emit('clicked');
    settleLayout();
    assert(activeBoard(store.load()).lists[1].pinned, 'Pin list persists its state');
    const pinnedHeader = movableLists()[1].get_child().get_first_child();
    const listPin = findTooltipButton(pinnedHeader, 'Unpin list');
    const pinnedListMenu = findTooltipButton(pinnedHeader, 'List actions');
    assert(usesAppIcon(listPin, 'push-pin') &&
        listPin.get_next_sibling() === pinnedListMenu &&
        pinnedListMenu.get_next_sibling() === null,
    'Pinned lists keep the three-dot menu rightmost with a clickable pin immediately to its left');
    const listMenuImage = findWidgets(pinnedListMenu, w => w instanceof Gtk.Image)[0];
    const listPinImage = findWidgets(listPin, w => w instanceof Gtk.Image)[0];
    const [hasListMenuIcon, listMenuIconBounds] = listMenuImage.compute_bounds(pinnedHeader);
    const [hasListPinIcon, listPinIconBounds] = listPinImage.compute_bounds(pinnedHeader);
    const [, pinnedMenuInFrame] = listMenuImage.compute_bounds(movableLists()[1]);
    assert(Math.abs(pinnedMenuInFrame.get_x() - beforePinMenuBounds.get_x()) <= 1,
        'Pinning preserves the visible three-dot icon position');
    const listPinGap = listMenuIconBounds.get_x() - listPinIconBounds.get_x() - listPinIconBounds.get_width();
    assert(hasListMenuIcon && hasListPinIcon && listPinGap >= 0 && listPinGap <= 10,
        `The list pin sits within 10px to the left of its three-dot icon (gap: ${listPinGap})`);
    assert(findController(pinnedHeader, Gtk.DragSource).emit('prepare', 0, 0) === null,
        'Pinned list headers cannot start a drag');
    const deletePinned = listMenuItem(1, 'Delete list');
    assert(!deletePinned.sensitive, 'Pinned list menus disable deletion');
    deletePinned.emit('clicked');
    assert(!findWidgets(listMoveWindow, w => w.has_css_class('scrumboard-confirm-popup')).length,
        'Disabled pinned-list deletion does not open a confirmation');
    deletePinned.get_ancestor(Gtk.Popover).popdown();
    const rangeFrames = movableLists();
    const rangeContainer = rangeFrames[0].get_parent();
    const rangeSource = findController(rangeFrames[0].get_child().get_first_child(), Gtk.DragSource);
    const rangeTarget = findController(rangeContainer, Gtk.DropTarget);
    const [, pinnedRangeEnd] = rangeFrames[2].compute_bounds(rangeContainer);
    const blockedX = pinnedRangeEnd.get_x() + pinnedRangeEnd.get_width() + rangeFrames[0].get_width();
    rangeSource.emit('prepare', 0, 0);
    assert(rangeTarget.emit('enter', blockedX, 0) === 0 &&
        !rangeTarget.emit('drop', 'b', blockedX, 0),
    'List drop targets reject crossing a pinned column');
    rangeSource.emit('drag-cancel', null, Gdk.DragCancelReason.USER_CANCELLED);
    while (GLib.MainContext.default().iteration(false));
    const pinReopened = createBoardWindow(null, settings, store);
    assert(findTooltipButton(pinReopened, 'Unpin list'), 'List pin state survives reopening');
    pinReopened.destroy();
    listMenuItem(1, 'Unpin list').emit('clicked');
    assert(!activeBoard(store.load()).lists[1].pinned &&
        !findTooltipButton(listMoveWindow, 'Unpin list'), 'Menu unpin removes the pin icon');
    listMenuItem(1, 'Pin list').emit('clicked');
    findTooltipButton(listMoveWindow, 'Unpin list').emit('clicked');
    assert(!activeBoard(store.load()).lists[1].pinned &&
        !findTooltipButton(listMoveWindow, 'Unpin list'), 'Clicking the header pin also unpins the list');
    const restoredDelete = listMenuItem(1, 'Delete list');
    assert(restoredDelete.sensitive, 'Unpinning enables list deletion again');
    restoredDelete.get_ancestor(Gtk.Popover).popdown();
    listMoveWindow.destroy();
    const reopenedLists = createBoardWindow(null, settings, store);
    assert(findWidgets(reopenedLists, w => w.has_css_class('scrumboard-list'))
        .map(frame => frame.get_child().get_first_child().get_first_child().get_text()).join(',') === 'b,c,a',
    'List order survives reopening the board');
    reopenedLists.destroy();

    const cloneWorkspace = createWorkspace('clone-source', 'Source project');
    const cloneSource = activeBoard(cloneWorkspace);
    addList(cloneSource, 'clone-todo', 'To Do');
    addList(cloneSource, 'clone-done', 'Done');
    addList(cloneSource, 'clone-archived', 'Archived list');
    cloneSource.lists[2].archived = true;
    addCard(cloneSource, 'clone-todo', 'clone-card', 'Do not copy this card');
    setCardDescription(cloneSource, 'clone-todo', 'clone-card', 'Source description');
    setCardCompleted(cloneSource, 'clone-todo', 'clone-card', true);
    addBoard(cloneWorkspace, 'clone-empty', 'Empty project');
    store.save(cloneWorkspace);
    const cloneWindow = createBoardWindow(null, settings, store);
    const openClone = () => {
        const anchor = findTooltipButton(cloneWindow, 'New board');
        anchor.emit('clicked');
        const options = findWidgets(anchor, w => w instanceof Gtk.Popover)[0];
        findButton(options, 'Clone existing board').emit('clicked');
        const popup = findWidgets(anchor, w => w instanceof Gtk.Popover)[0];
        const dropdown = findWidgets(popup, w => w instanceof Gtk.DropDown)[0];
        return {popup, dropdown, create: findTooltipButton(popup, 'Create cloned board')};
    };
    let cloneControls = openClone();
    assertPopupActions(cloneControls.popup, 'Cancel clone', 'Create cloned board');
    assert(cloneControls.popup.get_has_arrow() &&
        cloneControls.dropdown.get_model().get_string(0) === 'Source project' &&
        cloneControls.dropdown.get_model().get_string(1) === 'Empty project' &&
        cloneControls.dropdown.selected === 1,
    'Clone popup offers board names in a dropdown with the active board selected');
    findTooltipButton(cloneControls.popup, 'Cancel clone').emit('clicked');
    assert(store.load().boards.length === 2, 'Cancelling cloning creates nothing');
    cloneControls = openClone();
    cloneControls.dropdown.selected = 0;
    const saveBeforeClone = store.save;
    store.save = () => { throw new Error('Simulated clone save failure'); };
    cloneControls.create.emit('clicked');
    store.save = saveBeforeClone;
    assert(store.load().boards.length === 2 && cloneControls.popup.get_parent(),
        'Failed cloning leaves the source untouched and the popup open for retry');
    const beforeClone = Date.now();
    findWidgets(cloneControls.popup, w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'Brief description (optional)')[0].text = 'Cloned workflow';
    cloneControls.create.emit('clicked');
    const clonedWorkspace = store.load();
    const clonedBoard = activeBoard(clonedWorkspace);
    assert(clonedBoard.description === 'Cloned workflow', 'Cloning saves the entered board description');
    assert(clonedWorkspace.boards.length === 3 && clonedBoard.title === 'Source project (copy)' &&
        clonedBoard.id !== cloneSource.id && Date.parse(clonedBoard.createdAt) >= beforeClone &&
        clonedBoard.lists.map(list => list.title).join(',') === 'To Do,Done' &&
        clonedBoard.lists.every(list => list.cards.length === 0 &&
            !cloneSource.lists.some(source => source.id === list.id)) &&
        JSON.stringify(clonedWorkspace.boards[0]) === JSON.stringify(cloneSource),
    'Cloning saves a fresh board with only new empty lists in source order and never changes the source');
    assert(!cloneControls.popup.get_parent() &&
        findWidgets(cloneWindow, w => w.has_css_class('scrumboard-list')).length === 2,
    'Successful cloning closes the popup and immediately opens the new board');
    cloneControls = openClone();
    cloneControls.dropdown.selected = 1;
    cloneControls.create.emit('clicked');
    assert(activeBoard(store.load()).title === 'Empty project (copy)' &&
        activeBoard(store.load()).lists.length === 0,
    'A board with no lists can also be cloned');
    cloneWindow.destroy();

    const beforeTemplate = store.load();
    const templateWindow = createBoardWindow(null, settings, store);
    const openTemplate = () => {
        const anchor = findTooltipButton(templateWindow, 'New board');
        anchor.emit('clicked');
        const options = findWidgets(anchor, w => w instanceof Gtk.Popover)[0];
        findButton(options, 'Use a template').emit('clicked');
        const popup = findWidgets(anchor, w => w instanceof Gtk.Popover)[0];
        return {popup, dropdown: findWidgets(popup, w => w instanceof Gtk.DropDown)[0],
            name: findWidgets(popup, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Board name')[0],
            create: findTooltipButton(popup, 'Create template board')};
    };
    let templateControls = openTemplate();
    assert(templateControls.popup.get_has_arrow() &&
        templateControls.dropdown.get_model().get_string(0) === 'Very simple board' &&
        templateControls.dropdown.selected === 0,
    'Use a template offers Very simple board as the first selected dropdown option');
    findTooltipButton(templateControls.popup, 'Cancel template').emit('clicked');
    assert(JSON.stringify(store.load()) === JSON.stringify(beforeTemplate),
        'Cancelling template selection creates nothing');
    templateControls = openTemplate();
    assert(!templateControls.create.sensitive, 'Template creation requires a board name');
    templateControls.name.text = '   ';
    assert(!templateControls.create.sensitive, 'Whitespace-only board names cannot be created');
    templateControls.name.text = '  My sprint  ';
    findWidgets(templateControls.popup, w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'Brief description (optional)')[0].text = '  Sprint workflow  ';
    assert(templateControls.create.sensitive, 'A board name enables template creation');
    store.save = () => { throw new Error('Simulated template save failure'); };
    templateControls.create.emit('clicked');
    store.save = saveBeforeClone;
    assert(JSON.stringify(store.load()) === JSON.stringify(beforeTemplate) &&
        templateControls.popup.get_parent(),
    'Template save failure preserves existing boards and keeps the popup open for retry');
    templateControls.create.emit('clicked');
    const templatedWorkspace = store.load();
    const templatedBoard = activeBoard(templatedWorkspace);
    assert(templatedBoard.description === 'Sprint workflow', 'Templates save the trimmed board description');
    assert(templatedWorkspace.boards.length === beforeTemplate.boards.length + 1 &&
        templatedBoard.title === 'My sprint' &&
        templatedBoard.lists.map(list => list.title).join(',') === 'To do,Doing,Done' &&
        templatedBoard.lists.every(list => list.cards.length === 0) &&
        JSON.stringify(templatedWorkspace.boards.slice(0, -1)) === JSON.stringify(beforeTemplate.boards),
    'Template creates and saves exactly To do, Doing, Done in order with no cards, without changing existing boards');
    assert(!templateControls.popup.get_parent() &&
        findWidgets(templateWindow, w => w.has_css_class('scrumboard-list')).length === 3,
    'The created template board immediately opens with its three lists');
    templateControls = openTemplate();
    templateControls.name.text = 'Another sprint';
    templateControls.create.emit('clicked');
    const secondTemplate = activeBoard(store.load());
    assert(secondTemplate.id !== templatedBoard.id &&
        secondTemplate.lists.every(list => !templatedBoard.lists.some(first => first.id === list.id)),
    'Repeated template use creates independent boards and lists with fresh IDs');
    templateControls = openTemplate();
    assert(templateControls.dropdown.get_model().get_string(1) === 'Basic SCRUM board',
        'Basic SCRUM board is available after Very simple board');
    templateControls.dropdown.selected = 1;
    templateControls.name.text = 'SCRUM project';
    templateControls.create.emit('clicked');
    const scrumBoard = activeBoard(store.load());
    const scrumColumns = ['Backlog', 'Next sprint', 'Sprint backlog', 'In development',
        'Code review', 'Testing', 'Done <Sprint date>'];
    assert(scrumBoard.title === 'SCRUM project' &&
        JSON.stringify(scrumBoard.lists.map(list => list.title)) === JSON.stringify(scrumColumns) &&
        scrumBoard.lists.every(list => list.cards.length === 0) &&
        JSON.stringify(findWidgets(templateWindow, w => w.has_css_class('scrumboard-list'))
            .map(frame => frame.get_child().get_first_child().get_first_child().get_text())) ===
            JSON.stringify(scrumColumns),
    'SCRUM template saves and displays all seven empty columns in order, preserving the literal sprint placeholder');
    templateControls = openTemplate();
    assert(templateControls.dropdown.get_model().get_string(2) === 'Basic KANBAN board',
        'Basic KANBAN board is available in the template dropdown');
    templateControls.dropdown.selected = 2;
    templateControls.name.text = 'KANBAN project';
    templateControls.create.emit('clicked');
    const kanbanBoard = activeBoard(store.load());
    const kanbanColumns = ['Backlog', 'To do', 'In progress', 'Review', 'Done'];
    assert(kanbanBoard.title === 'KANBAN project' &&
        JSON.stringify(kanbanBoard.lists.map(list => list.title)) === JSON.stringify(kanbanColumns) &&
        kanbanBoard.lists.every(list => list.cards.length === 0) &&
        JSON.stringify(findWidgets(templateWindow, w => w.has_css_class('scrumboard-list'))
            .map(frame => frame.get_child().get_first_child().get_first_child().get_text())) ===
            JSON.stringify(kanbanColumns),
    'KANBAN template saves and displays exactly the five requested empty columns in order');
    templateWindow.destroy();

    const emptyWindow = createBoardWindow(null, settings, store);
    const openEmpty = () => {
        const anchor = findTooltipButton(emptyWindow, 'New board');
        anchor.emit('clicked');
        findButton(findWidgets(anchor, w => w instanceof Gtk.Popover)[0], 'Empty board').emit('clicked');
        const popup = findWidgets(anchor, w => w instanceof Gtk.Popover)[0];
        return {
            popup,
            name: findWidgets(popup, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Board name')[0],
            description: findWidgets(popup, w => w instanceof Gtk.Entry &&
                w.get_placeholder_text() === 'Brief description (optional)')[0],
            create: findTooltipButton(popup, 'Create empty board'),
        };
    };
    const beforeEmpty = JSON.stringify(store.load());
    let emptyControls = openEmpty();
    assert(!emptyControls.create.sensitive, 'Empty board creation requires a title');
    findTooltipButton(emptyControls.popup, 'Cancel empty').emit('clicked');
    assert(JSON.stringify(store.load()) === beforeEmpty, 'Cancelling empty board creation changes nothing');
    emptyControls = openEmpty();
    emptyControls.name.text = '  Clean board  ';
    emptyControls.description.text = '  A fresh start  ';
    const saveBeforeEmpty = store.save;
    try {
        store.save = () => { throw new Error('Simulated empty board save failure'); };
        emptyControls.create.emit('clicked');
        assert(JSON.stringify(store.load()) === beforeEmpty && emptyControls.popup.get_parent(),
            'Failed empty board creation keeps the form and existing boards intact');
    } finally {
        store.save = saveBeforeEmpty;
    }
    emptyControls.create.emit('clicked');
    const savedEmpty = activeBoard(store.load());
    assert(savedEmpty.title === 'Clean board' && savedEmpty.description === 'A fresh start' &&
        savedEmpty.lists.length === 0 && !savedEmpty.labels &&
        !findTooltipButton(emptyWindow, 'Edit card'),
    'Empty board saves the requested title/description and starts without lists, cards, or labels');
    const sidebarTitle = findWidgets(emptyWindow, w => w instanceof Gtk.ListBoxRow &&
        w.boardId === savedEmpty.id)[0];
    assert(findWidgets(sidebarTitle, w => w instanceof Gtk.Label && w.get_label() === 'A fresh start' &&
        w.has_css_class('caption')).length === 1 &&
        findWidgets(emptyWindow, w => w.has_css_class('scrumboard-window-title') &&
            w.get_text() === 'Clean board \u00b7 A fresh start').length === 1,
    'Board descriptions appear as sidebar subtitles and after a dot in the active header');
    emptyWindow.destroy();
    const reopenedEmpty = createBoardWindow(null, settings, store);
    assert(findWidgets(reopenedEmpty, w => w.has_css_class('scrumboard-window-title') &&
        w.get_text() === 'Clean board \u00b7 A fresh start').length === 1,
    'Board descriptions survive reopening');
    reopenedEmpty.destroy();

    const orderWorkspace = createWorkspace('order-board');
    addList(activeBoard(orderWorkspace), 'order-list', 'Ordering');
    activeBoard(orderWorkspace).lists[0].cards = [
        {id: 'z', title: 'Zulu', createdAt: '2026-01-01T10:00:00.000Z'},
        {id: 'a', title: 'Alpha', dueDate: '2026-12-01', createdAt: '2026-01-03T10:00:00.000Z'},
        {id: 'b', title: 'Bravo', dueDate: '2026-01-01', createdAt: '2026-01-02T10:00:00.000Z'},
    ];
    store.save(orderWorkspace);
    const orderWindow = createBoardWindow(null, settings, store);
    for (const [option, expected] of [
        ['by Card title', 'Alpha,Bravo,Zulu'],
        ['by Due date', 'Bravo,Alpha,Zulu'],
        ['by Creation date', 'Zulu,Bravo,Alpha'],
    ]) {
        const more = findTooltipButton(orderWindow, 'List actions');
        more.emit('clicked');
        const listMenu = findWidgets(more, w => w instanceof Gtk.Popover)[0];
        findWidgets(listMenu, w => w instanceof Gtk.Button &&
            findWidgets(w, child => child instanceof Gtk.Label && child.get_label() === 'Order list').length)[0]
            .emit('clicked');
        const orderPopup = findWidgets(more, w => w instanceof Gtk.Popover)[0];
        assert(orderPopup.get_has_arrow() && orderPopup.has_css_class('scrumboard-date-menu') &&
            findButton(orderPopup, 'by Card title') && findButton(orderPopup, 'by Due date') &&
            findButton(orderPopup, 'by Creation date'),
        'Order list opens an anchored popup with all ordering choices');
        findButton(orderPopup, option).emit('clicked');
        assert(activeBoard(store.load()).lists[0].cards.map(card => card.title).join(',') === expected &&
            findWidgets(orderWindow, w => w.has_css_class('scrumboard-card-title'))
                .map(label => label.get_label()).join(',') === expected && !orderPopup.get_parent(),
        `${option} saves and displays the selected order and closes the popup`);
    }
    orderWindow.destroy();

    const displayWorkspace = createWorkspace('display-board');
    const displayBoard = activeBoard(displayWorkspace);
    addList(displayBoard, 'display-list', 'Display');
    const displayLabels = Array.from({length: 7}, (_, index) => ({
        id: `display-label-${index}`, title: `Display label ${index}`, color: 'blue',
    }));
    for (const [id, startDate, dueDate, dueTime] of [
        ['start', '2024-02-29', '', ''],
        ['past', '', '2000-03-01', '10:30'],
        ['future', '', '2999-03-01', '09:30'],
        ['range-past', '2000-02-28', '2000-03-01', '14:45'],
        ['range-future', '2999-02-28', '2999-03-01', ''],
        ['past-complete', '', '2000-03-01', ''],
        ['range-complete', '2000-02-28', '2000-03-01', '14:45'],
    ]) {
        addCard(displayBoard, 'display-list', id, id);
        setCardDetails(displayBoard, 'display-list', id, displayLabels, {
            labelIds: id === 'start' ? displayLabels.map(label => label.id) : [],
            startDate, dueDate, dueTime,
            checklist: ['start', 'range-past'].includes(id)
                ? [{id: `${id}-item`, title: 'Task', completed: false, dueDate: ''}] : [],
        });
        if (['start', 'range-past'].includes(id))
            setCardDescription(displayBoard, 'display-list', id, 'Description');
    }
    for (const id of ['past-complete', 'range-complete'])
        setCardCompleted(displayBoard, 'display-list', id, true);
    addList(displayBoard, 'display-list-2', 'Second list');
    addList(displayBoard, 'display-list-3', 'Third list');
    store.save(displayWorkspace);
    const displayWindow = createBoardWindow(null, settings, store);
    displayWindow.present();
    settleLayout();
    const displayedLists = findWidgets(displayWindow, w => w.has_css_class('scrumboard-list'));
    const boardScroller = displayedLists[0].get_ancestor(Gtk.ScrolledWindow);
    const viewport = displayedLists[0].get_parent().get_parent();
    const [hasThirdBounds, thirdBounds] = displayedLists[2].compute_bounds(viewport);
    const displayWidth = displayWindow.get_display().get_monitor_at_surface(
        displayWindow.get_surface()).get_geometry().width;
    if (displayWidth >= 1132) {
        assert(findTooltipButton(displayWindow, 'Hide boards').get_active() &&
            hasThirdBounds && thirdBounds.get_x() + thirdBounds.get_width() <= viewport.get_width() &&
            boardScroller.get_hadjustment().get_value() === 0,
        'Initial width shows the sidebar and three complete lists without scrolling');
    }
    const displayCards = findWidgets(displayWindow,
        w => w instanceof Gtk.Button && w.get_tooltip_text() === 'Edit card');
    const dateOf = index => findWidgets(displayCards[index],
        w => w.has_css_class('scrumboard-card-date'))[0];
    const dateIcon = index => findWidgets(displayCards[index],
        w => w instanceof Gtk.Image && w.get_gicon()?.equal(appIcon('clock')));
    assert(dateOf(0).get_label() === `Started: ${formatDate(2024, 2, 29)}` &&
        dateIcon(0).length === 1 && !dateOf(0).has_css_class('overdue'), 'Start-only date has a clock');
    assert(dateOf(1).get_label() === `${formatDate(2000, 3, 1)}, 10:30` &&
        dateIcon(1).length === 1 && dateOf(1).has_css_class('overdue'), 'Past due-only date is red');
    assert(dateOf(2).get_label() === `${formatDate(2999, 3, 1)}, 09:30` &&
        dateIcon(2).length === 1 && !dateOf(2).has_css_class('overdue'),
    'Future due-only date includes its optional time');
    assert(dateOf(3).get_label() === `${formatDate(2000, 2, 28)} - ${formatDate(2000, 3, 1)}, 14:45` &&
        dateIcon(3).length === 1 && dateOf(3).has_css_class('overdue'), 'Past date range has a clock and red due date');
    assert(dateOf(4).get_label() === `${formatDate(2999, 2, 28)} - ${formatDate(2999, 3, 1)}` &&
        dateIcon(4).length === 1 && !dateOf(4).has_css_class('overdue'), 'Future date range has a clock');
    assert(!dateOf(5).has_css_class('overdue') && !dateOf(5).get_attributes() &&
        !dateOf(6).has_css_class('overdue') && !dateOf(6).get_attributes(),
    'Completed cards do not highlight past due dates');
    const colorRange = label => {
        const iterator = label.get_attributes().get_iterator();
        do {
            const foreground = iterator.get(Pango.AttrType.FOREGROUND);
            if (foreground) {
                const [found, color] = label.get_style_context().lookup_color('error_color');
                const expected = value => Math.round(Math.max(0, Math.min(1, value)) * 65535);
                const actual = foreground.as_color().color;
                assert(found && actual.red === expected(color.red) && actual.green === expected(color.green) &&
                    actual.blue === expected(color.blue), 'Overdue date uses the theme error color');
                return iterator.range();
            }
        } while (iterator.next());
        throw new Error('Expected overdue date foreground color');
    };
    const encoder = new TextEncoder();
    const rangeStart = encoder.encode(`${formatDate(2000, 2, 28)} - `).length;
    const rangeEnd = rangeStart + encoder.encode(formatDate(2000, 3, 1)).length;
    assert(colorRange(dateOf(3))[0] === rangeStart && colorRange(dateOf(3))[1] === rangeEnd,
        'Only the due date is colored, not the start date or time');
    assert(colorRange(dateOf(1))[0] === 0 &&
        colorRange(dateOf(1))[1] === encoder.encode(formatDate(2000, 3, 1)).length,
    'Only the due date is colored when no start date is present');
    for (const index of [0, 1, 2, 3, 4, 5, 6])
        assert(dateOf(index).get_pango_context().get_font_description().get_weight() === Pango.Weight.NORMAL,
            'Card date text is not bold');
    const displayTitle = findWidgets(displayCards[0], w => w.has_css_class('scrumboard-card-title'))[0];
    const bars = findWidgets(displayCards[0], w => w.has_css_class('scrumboard-card-label'));
    assert(bars.length === 7 && bars[0].get_tooltip_text() === 'Display label 0' &&
        bars[0].has_css_class('blue'), 'Colored label lines expose their names on hover');
    const barRects = bars.map(bar => {
        const [measured, rect] = bar.compute_bounds(displayCards[0]);
        assert(measured, 'Card label line can be measured');
        return rect;
    });
    assert(barRects.slice(0, 6).every(rect => rect.get_y() === barRects[0].get_y()) &&
        barRects[6].get_y() > barRects[0].get_y() &&
        barRects.slice(1, 6).every((rect, i) =>
            rect.get_x() - barRects[i].get_x() - barRects[i].get_width() === 4) &&
        barRects[5].get_x() + barRects[5].get_width() <= displayCards[0].get_width(),
    `Six non-overlapping label bars fit in the first row, and the seventh wraps ` +
        `(${barRects.map(rect => `${rect.get_x()},${rect.get_y()},${rect.get_width()}`).join('; ')})`);
    assert(displayTitle.get_pango_context().get_font_description().get_weight() === Pango.Weight.NORMAL,
        'Card title is not bold');
    const dateFontRatio = dateOf(3).get_pango_context().get_font_description().get_size() /
        displayTitle.get_pango_context().get_font_description().get_size();
    assert(Math.abs(dateFontRatio - 0.85) < 0.002, 'Card dates are one step larger but still smaller than titles');
    const [barMeasured, barBounds] = bars[0].compute_bounds(displayWindow);
    const [titleMeasured, cardTitleBounds] = displayTitle.compute_bounds(displayWindow);
    assert(barMeasured && titleMeasured && barBounds.get_y() + barBounds.get_height() < cardTitleBounds.get_y() &&
        barBounds.get_width() > barBounds.get_height() * 2,
    'Label lines are thin and appear above the title');
    const displayFrame = displayCards[0].get_ancestor(Gtk.Frame);
    const reveals = findWidgets(displayFrame, w => w instanceof Gtk.Revealer);
    const positionInFrame = widget => {
        const [measured, bounds] = widget.compute_bounds(widget.get_ancestor(Gtk.Frame));
        assert(measured, 'Card content can be measured');
        return bounds.get_x();
    };
    const detailPositions = button => [
        findWidgets(button, w => w instanceof Gtk.Image &&
            w.get_gicon()?.equal(appIcon('clock')))[0],
        findWidgets(button, w => w.has_css_class('scrumboard-card-date'))[0],
        findWidgets(button, w => w.get_tooltip_text?.() === 'Has description')[0],
        findWidgets(button, w => w.get_tooltip_text?.() === 'Checklist progress')[0],
    ].map(positionInFrame);
    const initialDetailPositions = detailPositions(displayCards[0]);
    const initialTitleX = positionInFrame(displayTitle);
    for (const reveal of reveals)
        reveal.reveal_child = true;
    settleLayout();
    assert(detailPositions(displayCards[0]).every((x, i) => x === initialDetailPositions[i]) &&
        positionInFrame(displayTitle) > initialTitleX,
    'Showing the completion control shifts only the title, not the date or badges');
    const [barVisible, visibleBarBounds] = bars[0].compute_bounds(displayWindow);
    const barPick = displayWindow.pick(visibleBarBounds.get_x() + 2,
        visibleBarBounds.get_y() + visibleBarBounds.get_height() / 2, Gtk.PickFlags.DEFAULT);
    assert(barVisible && (barPick === displayCards[0] || barPick?.is_ancestor(displayCards[0])),
        'Label area remains clickable when the completion control is visible');
    const [hasTitle, titleRect] = displayTitle.compute_bounds(displayWindow);
    for (const tooltip of ['Mark complete']) {
        const control = findTooltipButton(displayFrame, tooltip);
        const [measured, rect] = control.compute_bounds(displayWindow);
        assert(control.get_child() instanceof Gtk.DrawingArea &&
            control.get_width() === control.get_height(),
            'The revealed incomplete completion control is an empty circle');
        assertCircleShape(snapshotAlpha(displayWindow, control));
        control.set_state_flags(Gtk.StateFlags.PRELIGHT, false);
        settleLayout();
        const circle = snapshotAlpha(displayWindow, control);
        assertCircleShape(circle);
        assert(circle.width === circle.height &&
            circle.at(Math.floor(circle.width / 2), Math.floor(circle.height / 2)) === 0,
        'Hovered incomplete control renders an empty circle');
        for (let y = 0; y < circle.height; y++) {
            for (let x = 0; x < circle.width; x++)
                assert(Math.abs(circle.at(x, y) - circle.at(x, circle.height - 1 - y)) <= 4 &&
                    Math.abs(circle.at(x, y) - circle.at(circle.width - 1 - x, y)) <= 4 &&
                    Math.abs(circle.at(x, y) - circle.at(y, circle.width - 1 - x)) <= 4,
                'Hovered circle has a continuous, rotationally symmetric outline');
        }
        control.unset_state_flags(Gtk.StateFlags.PRELIGHT);
        assert(hasTitle && measured && Math.abs(
            rect.get_y() + rect.get_height() / 2 - titleRect.get_y() - titleRect.get_height() / 2) <= 6,
        `${tooltip} remains aligned with the card title`);
        const picked = displayWindow.pick(rect.get_x() + rect.get_width() / 2,
            rect.get_y() + rect.get_height() / 2, Gtk.PickFlags.DEFAULT);
        assert(picked === control || picked?.is_ancestor(control), 'Completion control remains clickable');
    }
    const overdueFrame = displayCards[3].get_ancestor(Gtk.Frame);
    const completeReveal = findTooltipButton(overdueFrame, 'Mark complete').get_parent();
    completeReveal.reveal_child = false;
    settleLayout();
    const cardWidth = overdueFrame.get_width();
    const hiddenWidth = displayCards[3].get_width();
    assert(!findTooltipButton(overdueFrame, 'Edit'), 'The card has no edit icon taking space');
    const naturalHiddenDate = dateOf(3).get_layout().copy();
    naturalHiddenDate.set_width(-1);
    assert(dateOf(3).get_layout().get_line_count() === 1 && !dateOf(3).get_layout().is_ellipsized(),
        `Date range and time fit on one line when the edit icon is hidden (${dateOf(3).get_width()}/${naturalHiddenDate.get_pixel_size()[0]})`);
    completeReveal.reveal_child = true;
    settleLayout();
    assert(overdueFrame.get_width() === cardWidth && displayCards[3].get_width() === hiddenWidth,
        'Showing the complete toggle preserves the card content width');
    const naturalDate = dateOf(3).get_layout().copy();
    naturalDate.set_width(-1);
    assert(dateOf(3).get_layout().get_line_count() === 1 && !dateOf(3).get_layout().is_ellipsized(),
        `Date range and time fit on one line when the complete toggle is visible (${dateOf(3).get_width()}/${naturalDate.get_pixel_size()[0]})`);
    const rangeDetailPositions = detailPositions(displayCards[3]);
    findTooltipButton(overdueFrame, 'Mark complete').emit('clicked');
    const updatedCards = () => findWidgets(displayWindow,
        w => w instanceof Gtk.Button && w.get_tooltip_text() === 'Edit card');
    settleLayout();
    const completedControl = findTooltipButton(updatedCards()[3].get_ancestor(Gtk.Frame), 'Mark incomplete');
    const completedCircle = snapshotAlpha(displayWindow, completedControl);
    const completedOutline = findWidgets(completedControl,
        w => w.has_css_class('scrumboard-complete-circle'))[0];
    assertCircleShape(snapshotAlpha(displayWindow, completedOutline), true);
    assert(completedCircle.at(Math.floor(completedCircle.width / 2), Math.floor(completedCircle.height / 2)) > 0,
        'Completed control retains its filled check');
    for (let x = 0; x < completedCircle.width; x++) {
        assert(Math.abs(completedCircle.at(x, 0) - completedCircle.at(0, x)) <= 4 &&
            Math.abs(completedCircle.at(x, completedCircle.height - 1) -
                completedCircle.at(completedCircle.width - 1, x)) <= 4,
        'Completed circle has no top or bottom seams');
    }
    const updatedRange = () => findWidgets(updatedCards()[3], w => w.has_css_class('scrumboard-card-date'))[0];
    assert(!updatedRange().has_css_class('overdue') && !updatedRange().get_attributes(),
        'Completing an overdue card immediately clears the red date');
    settleLayout();
    assert(detailPositions(updatedCards()[3]).every((x, i) => x === rangeDetailPositions[i]),
    'Completing a card does not move its date or badges');
    findTooltipButton(updatedCards()[3].get_ancestor(Gtk.Frame), 'Mark incomplete').emit('clicked');
    assert(updatedRange().has_css_class('overdue'), 'Reopening an overdue card restores the red date');
    displayWindow.destroy();

    for (const [hasDates, hasChecklist, hasAttachments] of [
        [true, true, true], [true, true, false], [true, false, true], [false, true, true],
    ]) {
        const sectionWorkspace = createWorkspace('section-board');
        const sectionBoard = activeBoard(sectionWorkspace);
        addList(sectionBoard, 'section-list', 'List');
        addCard(sectionBoard, 'section-list', 'section-card', 'Card');
        setCardDetails(sectionBoard, 'section-list', 'section-card',
            [{id: 'section-label', title: 'Feature', color: 'green'}], {
                labelIds: ['section-label'],
                startDate: hasDates ? '2026-11-17' : '', dueDate: '',
                checklist: hasChecklist ? [{id: 'task', title: 'Checklist task', completed: false}] : [],
                attachments: hasAttachments ? [{
                    id: '00000000-0000-0000-0000-000000000001', name: 'notes.txt',
                    contentType: 'text/plain', addedAt: '2026-11-17T06:00:00.000Z',
                }] : [],
            });
        store.save(sectionWorkspace);
        const sectionWindow = createBoardWindow(null, settings, store);
        try {
            sectionWindow.present();
            settleLayout();
            findTooltipButton(sectionWindow, 'Edit card').emit('clicked');
            settleLayout();
            const popup = visibleDialog(sectionWindow);
            const toolbar = findWidgets(popup, w => w instanceof Adw.ToolbarView)[0];
            assert(toolbar.get_width() <= toolbar.width_request,
                `Checklist and attachments must fit the existing popup width (${toolbar.get_width()}/${toolbar.width_request})`);
            const heading = text => findWidgets(popup,
                w => w instanceof Gtk.Label && w.get_label() === text && w.has_css_class('heading'))[0];
            const labels = heading('Labels').get_parent().get_parent();
            const checklist = heading('Checklist').get_parent().get_parent();
            const container = checklist.get_parent();
            const attachments = container.get_last_child();
            const dates = labels.get_parent().get_first_child();
            assert(checklist.visible === hasChecklist && attachments.visible === hasAttachments &&
                dates.visible === hasDates,
                'Checklist and Attachments share a row showing only populated sections');
            const [, containerBounds] = container.compute_bounds(popup);
            const [, leftBounds] = (hasChecklist ? checklist : attachments).compute_bounds(popup);
            assert(Math.abs(leftBounds.get_x() - containerBounds.get_x()) <= 1,
                'The sole populated section starts at the left, in the Checklist position');
            if (hasChecklist && hasAttachments) {
                const [, attachmentBounds] = attachments.compute_bounds(popup);
                assert(attachmentBounds.get_x() >= leftBounds.get_x() + leftBounds.get_width() &&
                    Math.abs(attachmentBounds.get_y() - leftBounds.get_y()) <= 1,
                'When both exist, Attachments sits to the right of Checklist on the same row');
            }
            if (hasChecklist) {
                const progress = findWidgets(checklist, w => w instanceof Gtk.ProgressBar)[0];
                const due = findWidgets(checklist,
                    w => w instanceof Gtk.MenuButton && w.get_tooltip_text() === 'Checklist item due date')[0];
                const [, progressBounds] = progress.compute_bounds(popup);
                const [, dueBounds] = due.compute_bounds(popup);
                assert(Math.abs(progressBounds.get_x() + progressBounds.get_width() -
                    dueBounds.get_x() - dueBounds.get_width()) <= 1,
                'Checklist progress ends at the right edge of the date dropdown');
            }
            if (hasDates) {
                const [, dateBounds] = dates.compute_bounds(popup);
                const [, labelBounds] = labels.compute_bounds(popup);
                assert(Math.abs(dateBounds.get_x() - containerBounds.get_x()) <= 1 &&
                    dateBounds.get_y() + dateBounds.get_height() <= containerBounds.get_y() &&
                    labelBounds.get_x() >= dateBounds.get_x() + dateBounds.get_width() &&
                    Math.abs(labelBounds.get_y() - dateBounds.get_y()) <= 1,
                'Dates and Labels retain their previous shared row above Checklist and Attachments');
            }
        } finally {
            sectionWindow.destroy();
        }
    }

    const layoutWorkspace = createWorkspace('layout-board');
    addList(activeBoard(layoutWorkspace), 'layout-list', 'List');
    addCard(activeBoard(layoutWorkspace), 'layout-list', 'layout-card', 'Card');
    const layoutLabels = Array.from({length: 16}, (_, index) => ({
        id: `label-${index}`, title: index === 1 ? 'A considerably longer label' : `Label ${index}`, color: 'green',
    }));
    setCardDetails(activeBoard(layoutWorkspace), 'layout-list', 'layout-card', layoutLabels, {
        labelIds: layoutLabels.map(label => label.id), startDate: '', dueDate: '', checklist: [],
    });
    store.save(layoutWorkspace);
    const layoutWindow = createBoardWindow(null, settings, store);
    layoutWindow.present();
    settleLayout();
    const boardPlus = findTooltipButton(layoutWindow, 'New board');
    const cardPlus = findTooltipButton(layoutWindow, 'Add card');
    const [boardPlusMeasured, boardPlusBounds] = boardPlus.compute_bounds(layoutWindow);
    const [cardPlusMeasured, addCardBounds] = cardPlus.compute_bounds(layoutWindow);
    assert(boardPlusMeasured && cardPlusMeasured && boardPlus.has_css_class('circular') &&
        !boardPlus.has_css_class('flat') && usesAppIcon(boardPlus, 'plus') &&
        boardPlusBounds.get_width() === addCardBounds.get_width() &&
        boardPlusBounds.get_height() === addCardBounds.get_height(),
    'Boards plus matches the round add-card control');
    const compactMenu = findTooltipButton(layoutWindow, 'Board menu');
    const menuImage = findWidgets(compactMenu, w => w instanceof Gtk.Image)[0];
    const [hasMenuIcon, menuIconBounds] = menuImage.compute_bounds(layoutWindow);
    const firstLayoutList = findTooltipButton(layoutWindow, 'List actions').get_ancestor(Gtk.Frame);
    const [hasListFrame, listFrameBounds] = firstLayoutList.compute_bounds(layoutWindow);
    assert(hasMenuIcon && hasListFrame && menuIconBounds.get_y() < listFrameBounds.get_y(),
        'The board menu is above the first list');
    const styleManager = Adw.StyleManager.get_default();
    const originalScheme = styleManager.color_scheme;
    for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
        styleManager.color_scheme = scheme;
        settleLayout();
        const canvas = findWidgets(layoutWindow, w => w.has_css_class('scrumboard-board-background'))[0];
        const header = findWidgets(layoutWindow, w => w instanceof Adw.HeaderBar &&
            findTooltipButton(w, 'About Boardwalk'))[0];
        const snapshot = new Gtk.Snapshot();
        Gtk.WidgetPaintable.new(layoutWindow).snapshot(snapshot, layoutWindow.get_width(), layoutWindow.get_height());
        const viewport = new Graphene.Rect();
        viewport.init(0, 0, layoutWindow.get_width(), layoutWindow.get_height());
        const texture = layoutWindow.get_renderer().render_texture(snapshot.to_node(), viewport);
        const stream = Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes());
        const pixbuf = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
        const pixels = pixbuf.get_pixels();
        const brightness = widget => {
            const [, bounds] = widget.compute_bounds(layoutWindow);
            const offset = Math.floor(bounds.get_y() + 5) * pixbuf.get_rowstride() +
                Math.floor(bounds.get_x() + 5) * pixbuf.get_n_channels();
            return (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / (3 * 255);
        };
        const difference = brightness(header) - brightness(canvas);
        assert(difference > 0.01 && difference < 0.15,
            `Board background is visibly darker than the Adwaita header in scheme ${scheme}: ${difference}`);
        const anchor = findTooltipButton(layoutWindow, 'List actions');
        anchor.emit('clicked');
        settleLayout();
        const menu = findWidgets(anchor, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const archive = findWidgets(menu, w => w instanceof Gtk.Button &&
            findWidgets(w, label => label instanceof Gtk.Label && label.get_label() === 'Archive').length)[0];
        const image = findWidgets(archive, w => w instanceof Gtk.Image)[0];
        const renderedIcon = snapshotAlpha(layoutWindow, image);
        assert(usesAppIcon(image, 'archive'),
            'List archive actions use the bundled outline icon');
        let visiblePixel = null;
        for (let y = 0; y < renderedIcon.height; y++) {
            for (let x = 0; x < renderedIcon.width; x++) {
                if (renderedIcon.at(x, y) > 120)
                    visiblePixel = renderedIcon.rgbAt(x, y);
            }
        }
        assert(visiblePixel, `Archive drawer has visible rendered strokes in scheme ${scheme}`);
        const foreground = image.get_color();
        assert(visiblePixel.every((value, index) =>
            Math.abs(value - [foreground.red, foreground.green, foreground.blue][index] * 255) < 10),
        `Archive drawer follows the menu foreground color in scheme ${scheme}`);
        menu.popdown();
        settleLayout();
        const cardFrame = findTooltipButton(layoutWindow, 'Edit card').get_ancestor(Gtk.Frame);
        findController(cardFrame, Gtk.GestureClick).emit('pressed', 1, 4, 4);
        settleLayout();
        const cardMenu = findWidgets(cardFrame, w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
        const cardMenuIcons = findWidgets(cardMenu.get_child(), w => w instanceof Gtk.Image);
        const expectedIcons = ['image', 'arrow-bend-up-right', 'copy', 'archive', 'trash'];
        assert(cardMenuIcons.length === expectedIcons.length,
            `The card menu retains all five actions (${cardMenuIcons.map(icon =>
                icon.get_gicon()?.to_string() ?? icon.get_icon_name()).join(', ')})`);
        for (const [index, icon] of cardMenuIcons.entries()) {
            const iconFile = icon.get_gicon();
            assert(iconFile instanceof Gio.FileIcon && iconFile.equal(appIcon(expectedIcons[index])) &&
                iconFile.get_file().query_exists(null),
            'Each card action uses its bundled outline SVG');
            const rendered = snapshotAlpha(layoutWindow, icon);
            assert(icon.get_width() === 16 && icon.get_height() === 16,
                'Card menu icons retain their compact 16px size');
            let solid = null;
            for (let y = 0; y < rendered.height; y++) {
                for (let x = 0; x < rendered.width; x++) {
                    if (rendered.at(x, y) > 120)
                        solid = rendered.rgbAt(x, y);
                }
            }
            assert(solid, `Card icon ${expectedIcons[index]} has visible strokes`);
            const color = icon.get_color();
            assert(solid.every((value, channel) =>
                Math.abs(value - [color.red, color.green, color.blue][channel] * 255) < 10),
            `Card icon ${expectedIcons[index]} follows the foreground color in scheme ${scheme}`);
        }
        cardMenu.popdown();
        settleLayout();
    }
    styleManager.color_scheme = originalScheme;
    settleLayout();
    const confirmationAnchor = findTooltipButton(layoutWindow, 'List actions');
    confirmationAnchor.emit('clicked');
    const confirmationMenu = findWidgets(confirmationAnchor,
        w => w instanceof Gtk.Popover && w.has_css_class('menu'))[0];
    findWidgets(confirmationMenu, w => w instanceof Gtk.Button &&
        findWidgets(w, label => label instanceof Gtk.Label && label.get_label() === 'Delete list').length)[0]
        .emit('clicked');
    settleLayout();
    const deletionPopup = visibleDialog(layoutWindow);
    const cancelDeletion = findTooltipButton(deletionPopup, 'Cancel deletion');
    assertPopupActions(deletionPopup, 'Cancel deletion', 'Confirm deletion', true);
    assert(deletionPopup.default_widget === cancelDeletion && layoutWindow.get_focus() === cancelDeletion,
        'A visible deletion confirmation focuses Cancel as its keyboard default');
    const beforeKeyboardCancel = JSON.stringify(store.load());
    deletionPopup.emit('activate-default');
    settleLayout();
    assert(!deletionPopup.get_parent() && JSON.stringify(store.load()) === beforeKeyboardCancel,
        'Activating the deletion default dismisses the popup without deleting data');
    const layoutListActions = findTooltipButton(layoutWindow, 'List actions');
    layoutListActions.emit('clicked');
    const layoutListMenu = findWidgets(layoutListActions, w => w instanceof Gtk.Popover)[0];
    findWidgets(layoutListMenu, w => w instanceof Gtk.Button &&
        findWidgets(w, l => l instanceof Gtk.Label && l.get_label() === 'Edit title').length)[0]
        .emit('clicked');
    settleLayout();
    const renamePopup = visibleDialog(layoutWindow);
    const renameHeading = findWidgets(renamePopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Rename List')[0];
    assert(renamePopup.get_parent() === layoutListActions && renamePopup.get_has_arrow() &&
        renamePopup.has_css_class('scrumboard-date-menu') &&
        renameHeading.get_xalign() === 0 && renameHeading.has_css_class('scrumboard-popup-title'),
    'Rename List uses the anchored Dates popup style');
    findWidgets(renamePopup, w => w instanceof Gtk.Entry)[0].text = 'Discarded rename';
    findTooltipButton(renamePopup, 'Cancel title').emit('clicked');
    assert(!renamePopup.get_parent() && activeBoard(store.load()).lists[0].title === 'List',
        'Cancelling Rename List dismisses it without changing the title');
    settleLayout();
    const mappedAdd = findTooltipButton(layoutWindow, 'Add card');
    mappedAdd.emit('clicked');
    const mappedAddPopup = findWidgets(mappedAdd, w => w instanceof Gtk.Popover)[0];
    if (Gtk.Settings.get_default().gtk_enable_animations)
        assert(mappedAddPopup.get_child().has_css_class('scrumboard-popup-opening'),
            'Anchored popup starts with the opening transition');
    settleLayout();
    assert(!mappedAddPopup.get_child().has_css_class('scrumboard-popup-opening'),
        'Anchored popup completes its opening transition');
    const mappedAddTitle = findWidgets(mappedAddPopup, w => w instanceof Gtk.Entry)[0];
    const addHeading = findWidgets(mappedAddPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Add Card')[0];
    assert(mappedAddPopup.get_visible() && mappedAddPopup.get_has_arrow() &&
        addHeading.get_xalign() === 0 && addHeading.has_css_class('scrumboard-popup-title'),
    'Add-card popup is shown at its button with the Dates popup heading style');
    assertRoundClose(findTooltipButton(mappedAddPopup, 'Close add card'));
    assertPopupActions(mappedAddPopup, 'Cancel add card', 'Create card', true);
    mappedAddTitle.text = 'Added with button';
    findTooltipButton(mappedAddPopup, 'Create card').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[1].title === 'Added with button',
        'The Add button persists a card');
    const addedFrame = findWidgets(layoutWindow, widget => widget.has_css_class('scrumboard-card'))[1];
    if (Gtk.Settings.get_default().gtk_enable_animations)
        assert(addedFrame.opacity === 0 && addedFrame.margin_top === 4,
            'New cards start slightly lowered and transparent');
    settleLayout();
    assert(addedFrame.opacity === 1 && addedFrame.margin_top === 0,
        'New cards settle fully visible at their normal position');
    const refreshedAdd = findTooltipButton(layoutWindow, 'Add card');
    refreshedAdd.emit('clicked');
    const openAddPopup = findWidgets(refreshedAdd, w => w instanceof Gtk.Popover)[0];
    findTooltipButton(layoutWindow, 'Mark complete').emit('clicked');
    assert(!openAddPopup.get_parent(), 'Rebuilding the board releases an open add-card popup');
    findTooltipButton(layoutWindow, 'Mark incomplete').emit('clicked');
    settleLayout();
    findTooltipButton(layoutWindow, 'Edit card').emit('clicked');
    settleLayout();
    const layoutDialog = visibleDialog(layoutWindow);
    const layoutRoot = layoutDialog;
    const [hasMenuBounds, menuBounds] = findTooltipButton(layoutDialog, 'Card actions').compute_bounds(layoutRoot);
    const editorClose = findTooltipButton(layoutDialog, 'Close card');
    assertRoundClose(editorClose);
    const [hasCloseBounds, editorCloseBounds] = editorClose.compute_bounds(layoutRoot);
    assert(hasMenuBounds && hasCloseBounds &&
        menuBounds.get_x() >= layoutRoot.get_width() / 2 &&
        menuBounds.get_x() + menuBounds.get_width() <= editorCloseBounds.get_x() &&
        !findButton(layoutDialog, 'Close'),
    'The round close icon is to the right of Card actions and replaces the text button');
    const layoutScroll = editorContent(layoutWindow);
    const layoutTitle = findWidgets(layoutScroll,
        w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Card title')[0];
    const [hasTitleBounds, titleBounds] = layoutTitle.compute_bounds(layoutRoot);
    assert(hasTitleBounds && titleBounds.get_x() >= 20 &&
        layoutRoot.get_width() - titleBounds.get_x() - titleBounds.get_width() >= 20,
    'Editor fields have visible margins on both sides');
    const layoutDescription = findTextView(layoutScroll);
    assert(layoutDescription.get_pango_context().get_font_description().get_weight() === Pango.Weight.NORMAL,
        'Description text uses normal font weight rather than inheriting bold');
    const layoutDescriptionHint = findWidgets(layoutScroll, w => w instanceof Gtk.Label &&
        w.get_label() === 'Add a detailed description here...')[0];
    const [hasHintBounds, hintBounds] = layoutDescriptionHint.compute_bounds(layoutRoot);
    const [hasDescriptionBounds, descriptionBounds] = layoutDescription.compute_bounds(layoutRoot);
    assert(hasHintBounds && hasDescriptionBounds && layoutDescriptionHint.get_visible() &&
        hintBounds.get_x() >= descriptionBounds.get_x() &&
        hintBounds.get_y() >= descriptionBounds.get_y() &&
        hintBounds.get_x() + hintBounds.get_width() <= descriptionBounds.get_x() + descriptionBounds.get_width(),
    'Description placeholder is visibly inside the multiline field');
    const descriptionScroll = layoutDescription.get_parent();
    const [, twoLineHeight] = layoutDescription.create_pango_layout('Ag\nAg').get_pixel_size();
    const descriptionHeight = descriptionScroll.get_height();
    assert(Math.abs(descriptionHeight - twoLineHeight) <= 1,
        `Description viewport displays two text lines: height=${descriptionHeight}, text=${twoLineHeight}`);
    const longDescription = Array.from({length: 8}, (_, i) => `Description line ${i + 1}`).join('\n');
    layoutDescription.buffer.text = longDescription;
    settleLayout();
    const descriptionAdjustment = descriptionScroll.get_vadjustment();
    assert(descriptionScroll.get_height() === descriptionHeight &&
        descriptionAdjustment.get_upper() > descriptionAdjustment.get_page_size() &&
        !descriptionScroll.get_vscrollbar().get_mapped(),
    'Long descriptions keep the two-line field height without showing a scrollbar');
    const thirdLine = layoutDescription.buffer.get_start_iter();
    thirdLine.forward_lines(2);
    const visibleDescription = layoutDescription.get_visible_rect();
    assert(layoutDescription.get_iter_location(thirdLine).y >=
        visibleDescription.y + visibleDescription.height,
    'The third description line is outside the visible viewport until scrolling');
    descriptionAdjustment.set_value(descriptionAdjustment.get_upper() - descriptionAdjustment.get_page_size());
    settleLayout();
    assert(descriptionAdjustment.get_value() > 0 && layoutDescription.buffer.text === longDescription,
        'The remaining description text can be scrolled to without losing content');
    const descriptionGrip = findWidgets(layoutScroll,
        w => w.get_tooltip_text?.() === 'Drag to resize description')[0];
    const descriptionOverlay = descriptionGrip.get_parent();
    const [, gripBounds] = descriptionGrip.compute_bounds(descriptionOverlay);
    assert(descriptionOverlay.get_width() - gripBounds.get_x() - gripBounds.get_width() <= 2 &&
        descriptionOverlay.get_height() - gripBounds.get_y() - gripBounds.get_height() <= 2,
    'The description resize grip is positioned in its bottom-right corner');
    const descriptionResize = findController(descriptionOverlay, Gtk.GestureDrag);
    const beginDescriptionResize = () => {
        const [, bounds] = descriptionGrip.compute_bounds(descriptionOverlay);
        descriptionResize.emit('drag-begin',
            bounds.get_x() + bounds.get_width() / 2, bounds.get_y() + bounds.get_height() / 2);
    };
    const descriptionWidth = descriptionScroll.get_width();
    beginDescriptionResize();
    descriptionResize.emit('drag-update', 0, 96);
    settleLayout();
    assert(descriptionScroll.get_height() === descriptionHeight + 96 &&
        descriptionScroll.get_width() === descriptionWidth && layoutDescription.buffer.text === longDescription,
    'Dragging the description corner expands its height without changing width or losing text');
    descriptionResize.emit('drag-update', 0, -10000);
    descriptionResize.emit('drag-end', 0, -10000);
    settleLayout();
    assert(descriptionScroll.get_height() === descriptionHeight,
        'Dragging upward collapses the description but never below two lines');
    descriptionResize.emit('drag-begin', 1, 1);
    descriptionResize.emit('drag-update', 0, 96);
    descriptionResize.emit('drag-end', 0, 96);
    settleLayout();
    assert(descriptionScroll.get_height() === descriptionHeight,
        'Dragging outside the corner does not resize the description or steal normal text selection');
    layoutDescription.buffer.text = '';
    settleLayout();
    const sectionY = caption => {
        const label = findWidgets(layoutScroll,
            w => w instanceof Gtk.Label && w.get_label() === caption && w.has_css_class('heading'))[0];
        const [success, bounds] = label.compute_bounds(layoutRoot);
        assert(success, `Can measure ${caption} section`);
        return bounds.get_y();
    };
    for (const caption of ['Title', 'Description', 'Dates', 'Checklist', 'Labels', 'Attachments']) {
        const heading = findWidgets(layoutScroll,
            w => w instanceof Gtk.Label && w.get_label() === caption && w.has_css_class('heading') &&
                !w.has_css_class('scrumboard-popup-title'))[0];
        assert(heading?.get_prev_sibling() instanceof Gtk.Image &&
            heading.get_prev_sibling().get_pixel_size() === 16,
        `${caption} section title has a leading symbolic icon`);
    }
    const checklistShortcut = findTooltipButton(layoutScroll, 'Checklist');
    assert(checklistShortcut?.get_visible(), 'Empty checklist offers its shortcut');
    checklistShortcut.emit('clicked');
    settleLayout();
    assert(sectionY('Title') < sectionY('Description') &&
        sectionY('Description') < sectionY('Labels') &&
        sectionY('Labels') < sectionY('Checklist'), 'Card fields put the Dates/Labels row before Checklist/Attachments');
    const layoutDatesButton = findWidgets(layoutScroll,
        w => w instanceof Gtk.MenuButton && w.get_tooltip_text() === 'Dates')[0];
    const [hasActionBounds, actionBounds] = layoutDatesButton.compute_bounds(layoutRoot);
    assert(hasActionBounds && actionBounds.get_y() < sectionY('Title'), 'Date shortcut is above the editor fields');
    assert(checklistShortcut.get_visible(), 'Checklist shortcut remains until an item is added');
    const focused = layoutWindow.get_focus();
    const checklistEntry = findWidgets(layoutScroll, w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'New checklist item')[0];
    assert(focused === checklistEntry || focused?.is_ancestor(checklistEntry),
    'Checklist shortcut focuses the new item field');
    const labelShortcut = findTooltipButton(layoutScroll, 'Label');
    assert(!labelShortcut.get_visible() && labelShortcut.get_sensitive() &&
        findWidgets(labelShortcut, w => w instanceof Gtk.Image).length === 1,
    'Selected labels hide the shortcut while keeping the section available');
    const labelPlus = findTooltipButton(layoutScroll, 'Add label');
    const labelChip = findWidgets(layoutScroll, w => w instanceof Gtk.Label &&
        w.get_label() === 'Label 0' && w.has_css_class('scrumboard-selected-label'))[0];
    const [hasChipBounds, chipBounds] = labelChip.compute_bounds(layoutRoot);
    const [hasPlusBounds, plusBounds] = labelPlus.compute_bounds(layoutRoot);
    const chips = findWidgets(layoutScroll, w => w instanceof Gtk.Label &&
        w.has_css_class('scrumboard-selected-label'));
    const chipRects = chips.map(chip => {
        const [measured, rect] = chip.compute_bounds(layoutRoot);
        assert(measured, 'Selected label can be measured');
        return rect;
    });
    const lastChipBounds = chipRects.at(-1);
    const tightLabels = !!Adw.WrapBox && labelChip.get_parent() instanceof Adw.WrapBox;
    assert(hasChipBounds && hasPlusBounds && chipRects.length === 16 &&
        chipRects.slice(0, 6).every(rect => rect.get_y() === chipRects[0].get_y()) &&
        chipRects[6].get_y() === chipRects[0].get_y() &&
        lastChipBounds.get_y() > chipRects[0].get_y() &&
        (plusBounds.get_y() === lastChipBounds.get_y()
            ? plusBounds.get_x() >= lastChipBounds.get_x() + lastChipBounds.get_width()
            : !tightLabels && plusBounds.get_y() > lastChipBounds.get_y()) &&
        plusBounds.get_x() + plusBounds.get_width() <= layoutRoot.get_width(),
    `Selected labels fill available rows, with the plus after the last ` +
        `(${chipRects.map(rect => `${rect.get_x()},${rect.get_y()}`).join('; ')}; ` +
        `plus ${plusBounds.get_x()},${plusBounds.get_y()})`);
    const addCardPlus = findTooltipButton(layoutWindow, 'Add card');
    const [hasCardPlusBounds, cardPlusBounds] = addCardPlus.compute_bounds(layoutWindow);
    const [hasLabelIconBounds, labelIconBounds] = labelPlus.get_child().compute_bounds(layoutRoot);
    const [hasCardIconBounds, cardIconBounds] = addCardPlus.get_child().compute_bounds(layoutWindow);
    assert(hasCardPlusBounds && hasLabelIconBounds && hasCardIconBounds &&
        plusBounds.get_width() === cardPlusBounds.get_width() &&
        plusBounds.get_height() === cardPlusBounds.get_height() &&
        labelIconBounds.get_width() === cardIconBounds.get_width() &&
        labelIconBounds.get_height() === cardIconBounds.get_height(),
    'Add card and label plus controls have the same compact size');
    assert(plusBounds.get_width() <= 26 && labelIconBounds.get_height() <= 14,
        'Plus buttons and their visible icons are compact');
    assert(Math.abs(chipBounds.get_height() - plusBounds.get_height()) <= 1,
        `Selected label height matches the plus button (${chipBounds.get_height()}/${plusBounds.get_height()})`);
    labelPlus.emit('clicked');
    const layoutLabelsPopup = findWidgets(labelPlus, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-label-menu'))[0];
    assert(layoutLabelsPopup?.get_visible() && layoutLabelsPopup.get_has_arrow() &&
        findWidgets(layoutLabelsPopup, w => w instanceof Gtk.SearchEntry &&
            w.get_placeholder_text() === 'Search labels...').length === 1,
    `The plus button opens the searchable labels popup (${!!layoutLabelsPopup}/${layoutLabelsPopup?.get_visible()}/${labelPlus.get_mapped()})`);
    assert(!findWidgets(layoutLabelsPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Changes are saved with the card.').length,
    'Labels popup omits the save reminder');
    const headings = findWidgets(layoutLabelsPopup, w => w instanceof Gtk.Label &&
        w.get_label() === 'Labels' && w.has_css_class('heading'));
    assert(headings.length === 1, 'Labels popup has only one Labels title');
    const labelsHeading = headings[0];
    const search = findWidgets(layoutLabelsPopup, w => w instanceof Gtk.SearchEntry)[0];
    const spacer = search.get_next_sibling();
    assert(spacer instanceof Gtk.Label && spacer.get_label() === '' &&
        spacer.get_accessible_role() === Gtk.AccessibleRole.PRESENTATION &&
        spacer.measure(Gtk.Orientation.VERTICAL, -1)[1] === labelsHeading.measure(Gtk.Orientation.VERTICAL, -1)[1],
    'Removing the duplicate title preserves its original vertical space');
    const labelHeadingFont = labelsHeading.get_pango_context().get_font_description();
    assert(labelsHeading.get_xalign() === 0, 'Label popup title is left-aligned');
    findTooltipButton(layoutLabelsPopup, 'Close labels').emit('clicked');
    settleLayout();
    layoutDatesButton.popup();
    assert(layoutDatesButton.get_popover().get_visible() &&
        findWidgets(layoutDatesButton.get_popover(), w => w instanceof Gtk.Calendar).length === 1,
    'Dates shortcut opens the popup with a GTK calendar');
    const dateChecks = findWidgets(layoutDatesButton.get_popover(), w => w instanceof Gtk.CheckButton);
    assert(dateChecks.length === 3 && dateChecks.every(check => check.has_css_class('scrumboard-soft-check')),
        'Date options use the lighter checkbox style');
    assert(!findWidgets(layoutDatesButton.get_popover(), w => w instanceof Gtk.Label &&
        w.get_label() === 'Dates are saved when you save the card.').length,
    'Dates popup omits the save reminder');
    settleLayout();
    const layoutCloseDates = findTooltipButton(layoutDatesButton.get_popover(), 'Close dates');
    const [closePositioned, closeBounds] = layoutCloseDates.compute_bounds(layoutDatesButton.get_popover());
    assert(closePositioned && closeBounds.get_width() === 24 && closeBounds.get_height() === 24,
        'Dates close button has 24px round control bounds');
    assertPopupActions(layoutDatesButton.get_popover(), 'Remove dates', 'Done editing dates', true);
    for (const check of dateChecks) {
        const indicator = check.get_first_child();
        const label = indicator.get_next_sibling();
        const [ok1, a] = indicator.compute_bounds(layoutDatesButton.get_popover());
        const [ok2, b] = label.compute_bounds(layoutDatesButton.get_popover());
        assert(ok1 && a.get_width() === 24 && a.get_height() === 24,
            `${check.get_label()} uses a 24px circular indicator`);
        assert(ok1 && ok2 && b.get_x() - a.get_x() - a.get_width() >= 8,
            `${check.get_label()} has at least an 8px gap between its checkbox and label`);
    }
    const datesHeading = findWidgets(layoutDatesButton.get_popover(), w => w instanceof Gtk.Label &&
        w.get_label() === 'Dates' && w.has_css_class('heading'))[0];
    const datesSaveText = findWidgets(findTooltipButton(layoutDatesButton.get_popover(), 'Done editing dates'),
        w => w instanceof Gtk.Label)[0];
    const datesHeadingFont = datesHeading.get_pango_context().get_font_description();
    const dateCalendar = findWidgets(layoutDatesButton.get_popover(), w => w instanceof Gtk.Calendar)[0];
    const [hasCalendarBounds, calendarBounds] = dateCalendar.compute_bounds(dateCalendar.get_parent());
    assert(hasCalendarBounds &&
        Math.abs(calendarBounds.get_x() + calendarBounds.get_width() -
            dateCalendar.get_parent().get_width()) <= 1,
    'Dates calendar is right-aligned within the popup content');
    assert(datesHeading.get_xalign() === 0 &&
        datesHeadingFont.get_weight() === labelHeadingFont.get_weight() &&
        Math.abs(datesHeadingFont.get_size() - labelHeadingFont.get_size()) <= 2,
    'Dates and Labels popup titles have matching left-aligned heading styles');
    const datesSaveFont = datesSaveText.get_pango_context().get_font_description();
    assert(datesSaveFont.get_weight() === Pango.Weight.NORMAL && datesSaveFont.get_size() <
        layoutTitle.get_pango_context().get_font_description().get_size(),
    'Date popup body text remains smaller and not bold');
    const dateScroll = layoutDatesButton.get_popover().get_child();
    const dateAdjustment = dateScroll.get_vadjustment();
    const displayHeight = layoutWindow.get_display().get_monitor_at_surface(
        layoutWindow.get_surface()).get_geometry().height;
    if (dateAdjustment.upper + 160 < displayHeight)
        assert(dateAdjustment.upper <= dateAdjustment.page_size + 1,
            'Date popup shows all content when the screen allows it');
    const shortcutParent = layoutDatesButton.get_parent();
    dateChecks[0].set_active(true);
    findTooltipButton(layoutDatesButton.get_popover(), 'Done editing dates').emit('clicked');
    settleLayout();
    assert(layoutDatesButton.get_parent() !== shortcutParent &&
        layoutDatesButton.get_child() instanceof Gtk.Image &&
        usesAppIcon(layoutDatesButton.get_child(), 'pencil-simple'),
    'Saving a date replaces the shortcut with an editable Dates section');
    const dateSummary = layoutDatesButton.get_prev_sibling();
    const [hasSummaryBounds, summaryBounds] = dateSummary.compute_bounds(layoutRoot);
    const [hasDateButtonBounds, dateButtonBounds] = layoutDatesButton.compute_bounds(layoutRoot);
    const [hasDateIconBounds, dateIconBounds] = layoutDatesButton.get_child().compute_bounds(layoutRoot);
    assert(hasSummaryBounds && hasDateButtonBounds && hasDateIconBounds &&
        dateButtonBounds.get_x() >= summaryBounds.get_x() + summaryBounds.get_width() &&
        Math.abs(summaryBounds.get_y() + summaryBounds.get_height() / 2 -
            dateIconBounds.get_y() - dateIconBounds.get_height() / 2) <= 1,
    'Date edit icon sits to the right of and vertically centered on the date line');
    assert(layoutDatesButton.has_css_class('scrumboard-date-edit') &&
        dateButtonBounds.get_width() === plusBounds.get_width() &&
        dateButtonBounds.get_height() === plusBounds.get_height() &&
        dateIconBounds.get_width() === labelIconBounds.get_width() &&
        dateIconBounds.get_height() === labelIconBounds.get_height(),
    `Date edit control matches the compact circular label control ` +
        `(${dateButtonBounds.get_width()}x${dateButtonBounds.get_height()} vs ` +
        `${plusBounds.get_width()}x${plusBounds.get_height()}, ` +
        `icons ${dateIconBounds.get_width()}x${dateIconBounds.get_height()} vs ` +
        `${labelIconBounds.get_width()}x${labelIconBounds.get_height()})`);
    layoutDatesButton.popup();
    assert(layoutDatesButton.get_popover().get_visible(), 'Dates remain editable from their section');
    findTooltipButton(layoutDatesButton.get_popover(), 'Remove dates').emit('clicked');
    settleLayout();
    assert(layoutDatesButton.get_parent() === shortcutParent && !layoutDatesButton.has_css_class('scrumboard-date-edit'),
        'Removing dates restores the shortcut');
    const monitor = layoutWindow.get_display().get_monitor_at_surface(layoutWindow.get_surface());
    const maxHeight = monitor.get_geometry().height - 80;
    const assertFitsWhenPossible = () => {
        const [, naturalHeight] = layoutDialog.measure(Gtk.Orientation.VERTICAL, layoutRoot.get_width());
        const adjustment = layoutScroll.get_vadjustment();
        if (naturalHeight <= maxHeight)
            assert(adjustment.upper <= adjustment.page_size + 1,
                `Editor shows all content when it fits (${naturalHeight}, ${layoutRoot.get_height()}, ${adjustment.upper}/${adjustment.page_size})`);
    };
    assertFitsWhenPossible();
    const initialHeight = layoutRoot.get_height();
    const newItemEntry = findWidgets(layoutScroll,
        w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'New checklist item')[0];
    const addItemButton = findTooltipButton(layoutScroll, 'Add checklist item');
    for (let i = 0; i < 3; i++) {
        newItemEntry.text = `Item ${i}`;
        addItemButton.emit('clicked');
    }
    settleLayout();
    assert(!checklistShortcut.get_visible(), 'Adding a checklist item hides its shortcut');
    const itemEntries = findWidgets(layoutScroll,
        w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Checklist item');
    const itemChecks = findWidgets(layoutScroll,
        w => w instanceof Gtk.CheckButton && w.get_tooltip_text() === 'Complete checklist item');
    const itemRemove = findWidgets(layoutScroll,
        w => w instanceof Gtk.Button && w.get_tooltip_text() === 'Remove checklist item');
    const itemDates = findWidgets(layoutScroll,
        w => w instanceof Gtk.MenuButton && w.get_tooltip_text() === 'Checklist item due date');
    const firstItemDate = itemDates[0];
    const itemDateMenu = firstItemDate.get_popover();
    assertPopupActions(itemDateMenu, 'Remove checklist due date', 'Done editing checklist due date');
    firstItemDate.popup();
    findWidgets(itemDateMenu, w => w instanceof Gtk.Calendar)[0]
        .select_day(GLib.DateTime.new_local(2024, 3, 5, 12, 0, 0));
    findTooltipButton(itemDateMenu, 'Done editing checklist due date').emit('clicked');
    settleLayout();
    const visibleWidth = widget => {
        const [measured, bounds] = widget.compute_bounds(layoutRoot);
        assert(measured, 'Checklist field can be measured');
        return bounds.get_width();
    };
    const fieldWidth = visibleWidth(newItemEntry);
    const [hasFieldBounds, itemFieldBounds] = newItemEntry.compute_bounds(layoutRoot);
    const [hasAddBounds, addBounds] = addItemButton.compute_bounds(layoutRoot);
    assert(hasFieldBounds && hasAddBounds && Math.abs(itemFieldBounds.get_x() - addBounds.get_x()) <= 1,
        'Add and Cancel actions start at the checklist input');
    assert(itemChecks.every(check => check.has_css_class('scrumboard-soft-check')),
        'Checklist items use the lighter checkbox style');
    assert(itemChecks.every(check => {
        const [measured, bounds] = check.get_first_child().compute_bounds(layoutRoot);
        return measured && bounds.get_width() === plusBounds.get_width() &&
            bounds.get_height() === plusBounds.get_height();
    }), 'Checklist checkboxes match the 24px plus/minus controls');
    assert(itemRemove.every(button => {
        const [hasButtonBounds, buttonBounds] = button.compute_bounds(layoutRoot);
        const [hasIconBounds, iconBounds] = button.get_child().compute_bounds(layoutRoot);
        return usesAppIcon(button, 'minus') &&
            button.get_css_classes().sort().join(' ') === labelPlus.get_css_classes().sort().join(' ') &&
            hasButtonBounds && hasIconBounds &&
            buttonBounds.get_width() === plusBounds.get_width() &&
            buttonBounds.get_height() === plusBounds.get_height() &&
            iconBounds.get_width() === labelIconBounds.get_width() &&
            iconBounds.get_height() === labelIconBounds.get_height();
    }), 'Checklist minus controls match the circular plus control');
    assert(itemEntries.every(item => Math.abs(visibleWidth(item) - fieldWidth) <= 1) &&
        itemDates.every(item => Math.abs(visibleWidth(item) - visibleWidth(itemDates[0])) <= 1),
    'Checklist inputs and date controls align across rows with or without a selected date');
    const progressControl = findWidgets(layoutScroll, w => w instanceof Gtk.ProgressBar)[0];
    const [, progressControlBounds] = progressControl.compute_bounds(layoutRoot);
    const [, firstDueBounds] = firstItemDate.compute_bounds(layoutRoot);
    assert(Math.abs(progressControlBounds.get_x() + progressControlBounds.get_width() -
        firstDueBounds.get_x() - firstDueBounds.get_width()) <= 1,
    'Checklist progress stays aligned with dated dropdowns after adding items');
    assert(firstItemDate.get_label() !== itemDates[1].get_label(),
        'Width check covers both a selected date and an empty date');
    assert(layoutRoot.get_height() >= initialHeight, 'Editor grows when checklist items are added');
    assertFitsWhenPossible();
    for (let i = 0; i < 50; i++) {
        newItemEntry.text = `Extra item ${i}`;
        addItemButton.emit('clicked');
    }
    settleLayout();
    assert(layoutRoot.get_height() <= maxHeight + 1, 'Editor stays within the monitor height');
    const [, fullHeight] = layoutDialog.measure(Gtk.Orientation.VERTICAL, layoutRoot.get_width());
    if (fullHeight > maxHeight) {
        const adjustment = layoutScroll.get_vadjustment();
        if (adjustment.upper <= adjustment.page_size)
            settleLayout();
        assert(adjustment.upper > adjustment.page_size,
            `Oversized content remains scrollable (${fullHeight}, ${layoutRoot.get_height()}, ${adjustment.upper}/${adjustment.page_size})`);
    }
    labelPlus.emit('clicked');
    const closingLabelPopup = findWidgets(labelPlus, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-label-menu')).at(-1);
    beginDescriptionResize();
    descriptionResize.emit('drag-update', 0, 64);
    descriptionResize.emit('drag-end', 0, 64);
    layoutDialog.popdown();
    assert(!closingLabelPopup.get_parent(), 'Closing the editor releases open label popups');
    settleLayout();
    const closingCardButton = findTooltipButton(layoutWindow, 'Edit card');
    closingCardButton.emit('clicked');
    settleLayout();
    const closingEditor = visibleDialog(layoutWindow);
    assert(findTextView(closingEditor).get_parent().get_height() === descriptionHeight,
        'Reopening the card resets the description to its normal two-line height');
    findTooltipButton(closingEditor, 'Add label').emit('clicked');
    const closingNested = findWidgets(closingEditor, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-label-menu'))[0];
    settleLayout();
    layoutWindow.destroy();
    assert(!closingEditor.get_parent() && !closingNested.get_parent(),
        'Closing the window releases the editor and its nested popup');

    const failingStore = {
        load: () => store.load(),
        save: () => { throw new Error('Simulated save failure'); },
    };
    const failingWindow = createBoardWindow(null, settings, failingStore);
    findTooltipButton(failingWindow, 'Edit card').emit('clicked');
    const failingDialog = visibleDialog(failingWindow);
    findWidgets(failingDialog, w => w instanceof Gtk.Entry &&
        w.get_placeholder_text() === 'Card title')[0].text = 'Unsaved title';
    findTooltipButton(failingDialog, 'Close card').emit('clicked');
    assert(failingDialog.get_visible() &&
        findWidgets(failingDialog, w => w instanceof Gtk.Label &&
            w.get_visible() && w.get_label().includes('Simulated save failure')).length === 1,
    'Save failures remain visible in the open editor');
    failingDialog.popdown();
    failingWindow.destroy();

    file.replace_contents('{broken', null, false, Gio.FileCreateFlags.PRIVATE, null);
    let rejected = false;
    try {
        store.load();
    } catch {
        rejected = true;
    }
    assert(rejected, 'Corrupt data is not silently reset');
    const errorWindow = createBoardWindow(null, settings, store);
    const [, contents] = file.load_contents(null);
    assert(new TextDecoder().decode(contents) === '{broken', 'Corrupt data preserved');
    errorWindow.destroy();
    print('Window and storage tests passed');
} finally {
    normalWindow.destroy();
    if (file.query_exists(null))
        file.delete(null);
    Gio.File.new_for_path(directory).delete(null);
}
