import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addBoard, addCard, addList, archiveList, cardFiles, createWorkspace} from '../board.js';
import {
    BoardStore, chooseAttachmentDestination, chooseAttachmentFiles, chooseHeaderImage,
    createBoardWindow, prepareHeaderImage,
} from '../boardWindow.js';
import {appIcon} from '../icons.js';

Adw.init();

function assert(condition, message) {
    if (!condition)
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

const button = (widget, tooltip) => find(widget, w =>
    w instanceof Gtk.Button && w.get_tooltip_text() === tooltip);

function delay(milliseconds) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

async function waitFor(predicate, message) {
    for (let i = 0; i < 250; i++) {
        if (predicate())
            return;
        await delay(20);
    }
    throw new Error(message);
}

const directory = GLib.dir_make_tmp('scrumboard-attachments-XXXXXX');
const root = Gio.File.new_for_path(directory);
const boardFile = root.get_child('board.json');
const imageFile = root.get_child('image.png');
const largeImage = root.get_child('large.png');
const largeAttachment = root.get_child('large.txt');
const scriptAttachment = root.get_child('script.sh');
const textName = `${'long-attachment-name-'.repeat(5)}notes.txt`;
const textFile = root.get_child(textName);
const attachmentRoot = root.get_child('attachments');
const downloadFile = root.get_child('downloaded.png');
const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 2, 2);
pixbuf.fill(0xff0000ff);
pixbuf.savev(imageFile.get_path(), 'png', [], []);
textFile.replace_contents('notes', null, false, Gio.FileCreateFlags.PRIVATE, null);
const store = new BoardStore(boardFile);
const workspace = createWorkspace('board');
addList(activeBoard(workspace), 'list', 'List');
addCard(activeBoard(workspace), 'list', 'card', 'Card');
store.save(workspace);
const schemaDirectory = Gio.File.new_for_uri(import.meta.url)
    .get_parent().get_parent().get_child('schemas').get_path();
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDirectory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});
let nativePicker = false;
let nativePickerFinished = false;
let selectedFile = imageFile;
let chooserCalls = 0;
let downloadDestination = null;
let downloadError = null;
let downloadCalls = 0;
const window = createBoardWindow(null, settings, store, {
    chooseAttachmentDestination: async (parent, name) => {
        downloadCalls++;
        assert(parent === window && name === 'image.png',
            'Download suggests the original filename and uses the board window');
        if (downloadError)
            throw downloadError;
        return downloadDestination;
    },
    chooseAttachmentFiles: async (parent, cancellable) => {
        chooserCalls++;
        if (nativePicker) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                cancellable.cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                return await chooseAttachmentFiles(parent, cancellable);
            } finally {
                nativePickerFinished = true;
            }
        }
        await delay(50);
        return [selectedFile];
    },
});

async function checkCardTransfers() {
    const data = createWorkspace('transfer-source', 'Source board');
    const sourceBoard = activeBoard(data);
    addList(sourceBoard, 'source-list', 'Source list');
    addCard(sourceBoard, 'source-list', 'source-card', 'Transfer this card');
    sourceBoard.labels = [{id: 'source-label', title: 'Source label', color: 'blue'}];
    const attachment = {
        id: GLib.uuid_string_random(), name: 'image.png', contentType: 'image/png',
        addedAt: '2026-01-01T10:00:00.000Z',
    };
    const preparedHeader = await prepareHeaderImage(imageFile);
    Object.assign(sourceBoard.lists[0].cards[0], {
        description: 'Keep these details', completed: true, labelIds: ['source-label'],
        checklist: [{id: 'task', title: 'Check this', completed: true}],
        comments: [{
            id: 'comment', author: 'tester', createdAt: '2026-01-01T10:00:00.000Z',
            text: 'Keep this comment', formats: [],
        }],
        attachments: [attachment],
        headerImage: preparedHeader.image,
    });
    addBoard(data, 'empty-board', 'Empty board');
    addBoard(data, 'target-board', 'Target board');
    addList(activeBoard(data), 'hidden-list', 'Hidden list');
    archiveList(activeBoard(data), 'hidden-list');
    addList(activeBoard(data), 'target-list', 'Target list');
    addCard(activeBoard(data), 'target-list', 'target-card', 'Already here');
    data.activeBoardId = 'transfer-source';
    await store.copyAttachments([{...attachment, source: imageFile}], null);
    await store.copyAttachments([{...preparedHeader.image, bytes: preparedHeader.bytes}], null);
    store.save(data);
    const transferWindow = createBoardWindow(null, settings, store);
    const destinationField = (popup, tooltip) => find(popup,
        w => w instanceof Gtk.DropDown && w.tooltip_text === tooltip);
    const openTransfer = async action => {
        await waitFor(() => button(transferWindow, 'Edit card')?.get_mapped(),
            'The source card was not mapped after updating the board');
        const frame = button(transferWindow, 'Edit card').get_ancestor(Gtk.Frame);
        const controllers = frame.observe_controllers();
        for (let i = 0; i < controllers.get_n_items(); i++) {
            const controller = controllers.get_item(i);
            if (controller instanceof Gtk.GestureClick)
                controller.emit('pressed', 1, 4, 4);
        }
        const menu = find(frame, w => w instanceof Gtk.Popover && w.has_css_class('menu'));
        const item = find(menu, w => w instanceof Gtk.Button &&
            find(w, child => child instanceof Gtk.Label && child.label === action));
        assert(item, `The right-click menu offers ${action}`);
        item.emit('clicked');
        const popup = find(transferWindow, w => w instanceof Gtk.Popover &&
            w.has_css_class('scrumboard-transfer-popup') && w.visible);
        await waitFor(() => popup.get_mapped(), 'The card transfer popup was not mapped');
        return popup;
    };
    const chooseTarget = (popup, index = 2) => {
        destinationField(popup, 'Destination board').selected = index + 1;
        const lists = destinationField(popup, 'Destination list');
        if (lists.sensitive)
            lists.selected = 1;
    };
    try {
        transferWindow.present();
        await delay(150);
        let popup = await openTransfer('Copy card');
        const boards = destinationField(popup, 'Destination board');
        const lists = destinationField(popup, 'Destination list');
        const positions = destinationField(popup, 'Position in list');
        assert(boards.selected === 0 && !lists.sensitive &&
            !positions.sensitive && !button(popup, 'Copy card').sensitive,
        'Destination lists and positions are disabled until a board and list are selected');
        boards.selected = 2;
        assert(!lists.sensitive && !button(popup, 'Copy card').sensitive,
            'A board with no active lists cannot receive a card');
        chooseTarget(popup);
        assert(lists.model.get_n_items() === 2 && lists.model.get_string(1) === 'Target list' &&
            positions.model.get_n_items() === 2 && positions.selected === 1,
        'Board selection refreshes lists, excludes archived lists, and offers every insertion position');
        boards.selected = 1;
        assert(lists.model.get_string(1) === 'Source list' && !positions.sensitive,
            'Changing boards clears the previous list and position choices');
        const beforeCancel = JSON.stringify(store.load());
        button(popup, 'Cancel copy card').emit('clicked');
        assert(JSON.stringify(store.load()) === beforeCancel, 'Cancel copy changes no data');

        popup = await openTransfer('Copy card');
        chooseTarget(popup, 0);
        destinationField(popup, 'Position in list').selected = 0;
        button(popup, 'Copy card').emit('clicked');
        await waitFor(() => activeBoard(store.load()).lists[0].cards.length === 2 && !popup.get_parent(),
            'A same-list card copy did not finish');
        const sameListCopy = activeBoard(store.load()).lists[0].cards[0];
        const copiedAttachment = sameListCopy.attachments[0];
        assert(sameListCopy.id !== 'source-card' && sameListCopy.labelIds[0] === 'source-label' &&
            sameListCopy.description === 'Keep these details' && sameListCopy.completed &&
            sameListCopy.checklist[0].id !== 'task' && sameListCopy.comments[0].id !== 'comment' &&
            copiedAttachment.id !== attachment.id &&
            sameListCopy.headerImage.id !== preparedHeader.image.id &&
            store.attachmentFile(sameListCopy.headerImage).query_exists(null) &&
            store.attachmentFile(copiedAttachment).query_exists(null) &&
            store.attachmentFile(attachment).query_exists(null),
        'Copies retain full details and same-board labels but own their nested IDs and attachment files');

        popup = await openTransfer('Copy card');
        chooseTarget(popup);
        await delay(200);
        const originalSave = store.save;
        const originalCopyAttachments = store.copyAttachments;
        let failedCopies = [];
        store.copyAttachments = async (items, cancellable) => {
            failedCopies = items;
            await originalCopyAttachments.call(store, items, cancellable);
        };
        store.save = () => { throw new Error('Simulated card copy save failure'); };
        try {
            button(popup, 'Copy card').emit('clicked');
            await waitFor(() => failedCopies.length > 0 && button(popup, 'Copy card').sensitive,
                'Failed copy did not finish cleanup');
            assert(store.load().boards[2].lists[1].cards.length === 1 && popup.get_parent() &&
                failedCopies.every(item => !store.attachmentFile(item).query_exists(null)),
            'Failed saving leaves the popup open and removes newly copied attachment files');
        } finally {
            store.save = originalSave;
            store.copyAttachments = originalCopyAttachments;
        }
        destinationField(popup, 'Position in list').selected = 0;
        button(popup, 'Copy card').emit('clicked');
        await waitFor(() => store.load().boards[2].lists[1].cards.length === 2 && !popup.get_parent(),
            'Cross-board copy retry did not finish');
        const crossCopy = store.load().boards[2].lists[1].cards[0];
        assert(!crossCopy.labelIds && crossCopy.comments[0].text === 'Keep this comment' &&
            crossCopy.attachments[0].id !== copiedAttachment.id,
        'Cross-board copies occupy the selected position, remove labels, and retain independent details');
        store.removeAttachments(cardFiles(crossCopy));
        assert(store.attachmentFile(copiedAttachment).query_exists(null) &&
            store.attachmentFile(sameListCopy.headerImage).query_exists(null),
        'Removing one copy does not remove another copy attachment or image header');

        popup = await openTransfer('Move card');
        chooseTarget(popup);
        button(popup, 'Move card').emit('clicked');
        await waitFor(() => activeBoard(store.load()).lists[0].cards.length === 1 && !popup.get_parent(),
            'Cross-board move did not finish');
        const moved = store.load().boards[2].lists[1].cards.at(-1);
        assert(moved.id === sameListCopy.id && !moved.labelIds &&
            moved.attachments[0].id === copiedAttachment.id &&
            moved.headerImage.id === sameListCopy.headerImage.id &&
            store.attachmentFile(moved.headerImage).query_exists(null) &&
            store.attachmentFile(moved.attachments[0]).query_exists(null) &&
            store.load().activeBoardId === 'transfer-source',
        'Moving retains card and attachment identities, removes cross-board labels, and keeps the current board');
    } finally {
        transferWindow.destroy();
        store.removeAttachments(store.load().boards.flatMap(board =>
            board.lists.flatMap(list => list.cards.flatMap(cardFiles))));
    }
}

async function checkImageHeaders() {
    const sourceFile = root.get_child('header-source.png');
    const sourceImage = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 1200, 600);
    sourceImage.fill(0xff0000ff);
    sourceImage.new_subpixbuf(300, 0, 600, 600).fill(0x0000ffff);
    sourceImage.savev(sourceFile.get_path(), 'png', [], []);
    let responsive = false;
    const heartbeat = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        responsive = true;
        return GLib.SOURCE_REMOVE;
    });
    try {
        await prepareHeaderImage(sourceFile);
        assert(responsive, 'The main loop remains responsive while preparing an image header');
    } finally {
        if (!responsive)
            GLib.source_remove(heartbeat);
    }
    const cancelled = new Gio.Cancellable();
    cancelled.cancel();
    let cancelledError = null;
    try {
        await prepareHeaderImage(sourceFile, cancelled);
    } catch (error) {
        cancelledError = error;
    }
    assert(cancelledError?.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED),
        'Cancelling image preparation stops the asynchronous load');
    const data = createWorkspace('image-headers');
    addList(activeBoard(data), 'header-list', 'Image headers');
    addCard(activeBoard(data), 'header-list', 'header-card', 'Image header card');
    store.save(data);
    let selected = sourceFile;
    let native = false;
    let pickerFinished = false;
    let headerChooserCalls = 0;
    const headerWindow = createBoardWindow(null, settings, store, {
        chooseHeaderImage: async (parent, cancellable) => {
            headerChooserCalls++;
            assert(parent === headerWindow, 'Header image chooser is parented to the board window');
            if (!native) {
                const chooserWindow = new Gtk.Window({transient_for: parent, modal: true});
                chooserWindow.present();
                await delay(50);
                chooserWindow.destroy();
                return selected;
            }
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                cancellable.cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                return await chooseHeaderImage(parent, cancellable);
            } finally {
                pickerFinished = true;
            }
        },
    });
    const card = () => activeBoard(store.load()).lists[0].cards[0];
    const action = label => {
        const frame = button(headerWindow, 'Edit card').get_ancestor(Gtk.Frame);
        const controllers = frame.observe_controllers();
        for (let i = 0; i < controllers.get_n_items(); i++) {
            const controller = controllers.get_item(i);
            if (controller instanceof Gtk.GestureClick)
                controller.emit('pressed', 1, 4, 4);
        }
        const menu = find(frame, w => w instanceof Gtk.Popover && w.has_css_class('menu'));
        const item = find(menu, w => w instanceof Gtk.Button &&
            find(w, child => child instanceof Gtk.Label && child.label === label));
        assert(item, `Image header card menu offers ${label}`);
        item.emit('clicked');
    };
    const picker = async () => {
        await delay(100);
        action('Add header');
        const popup = button(headerWindow, 'Choose header image').get_ancestor(Gtk.Popover);
        await waitFor(() => popup.get_mapped(), 'Image header picker did not map');
        return popup;
    };
    try {
        headerWindow.present();
        let popup = await picker();
        const originalFrame = button(headerWindow, 'Edit card').get_ancestor(Gtk.Frame);
        const originalWidth = originalFrame.get_width();
        const originalHeight = originalFrame.get_height();
        assert(!button(popup, 'Apply header image') &&
            !find(button(popup, 'Choose header image').get_parent(), w => w instanceof Gtk.DrawingArea) &&
            popup.default_widget === button(popup, 'Choose header image') && popup.get_width() <= 400 &&
            button(popup, 'Choose header image').get_parent().get_last_child() === button(popup, 'Choose header image'),
        'The image section contains only its heading and selection button, with no preview, comments, or apply step');
        selected = textFile;
        button(popup, 'Choose header image').emit('clicked');
        await waitFor(() => button(popup, 'Choose header image').sensitive,
            'Invalid header image did not finish loading');
        assert(!card().headerImage && popup.get_mapped(),
            'Invalid images leave saved data unchanged and keep the picker open');
        selected = sourceFile;
        const save = store.save;
        const copy = store.copyAttachments;
        let pending = [];
        store.copyAttachments = async (items, cancellable) => {
            pending = items;
            await copy.call(store, items, cancellable);
        };
        store.save = () => { throw new Error('Simulated header image save failure'); };
        try {
            button(popup, 'Choose header image').emit('clicked');
            await delay(20);
            assert(popup.get_parent() && popup.get_mapped() &&
                !button(popup, 'Choose header image').sensitive,
            'The header picker stays mapped while a modal file chooser is open');
            await waitFor(() => button(popup, 'Choose header image').sensitive,
                'Failed image save did not finish');
            assert(!card().headerImage && pending.length === 1 &&
                !store.attachmentFile(pending[0]).query_exists(null) && popup.get_mapped(),
            'A failed image save keeps the picker open and removes the unreferenced image file');
        } finally {
            store.save = save;
            store.copyAttachments = copy;
        }
        button(popup, 'Choose header image').emit('clicked');
        await waitFor(() => !!card().headerImage && !popup.get_parent(),
            'Selecting an image did not automatically save the header and close the popup');
        await delay(200);
        const image = card().headerImage;
        const file = store.attachmentFile(image);
        const [, storedWidth, storedHeight] = GdkPixbuf.Pixbuf.get_file_info(file.get_path());
        assert(storedWidth === 280 && storedHeight === 140 &&
            file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size() === image.size &&
            image.sourceSize === sourceFile.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size(),
        'The managed file is proportionally scaled and its reported byte size is exact');
        const frame = button(headerWindow, 'Edit card').get_ancestor(Gtk.Frame);
        const header = find(frame, w => w.has_css_class('scrumboard-card-image-header'));
        const [, bounds] = header.compute_bounds(frame);
        assert(header.get_height() === 140 && bounds.get_y() <= 2 &&
            Math.abs(header.get_width() - frame.get_width()) <= 4 &&
            frame.get_width() === originalWidth && frame.get_height() === originalHeight + 140 &&
            !find(frame, w => w.get_tooltip_text?.() === 'Attachments'),
        'Image headers fill the card width at the top without moving controls or adding an attachment badge');
        const snapshot = Gtk.Snapshot.new();
        Gtk.WidgetPaintable.new(header).snapshot(snapshot, header.get_width(), header.get_height());
        const node = snapshot.to_node();
        assert(node, 'Image header has a rendered snapshot');
        const texture = headerWindow.get_renderer().render_texture(node, null);
        const stream = Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes());
        const rendered = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
        stream.close(null);
        const pixels = rendered.get_pixels();
        const center = Math.floor(rendered.get_height() / 2) * rendered.get_rowstride() +
            Math.floor(rendered.get_width() / 2) * rendered.get_n_channels();
        const topCenter = 2 * rendered.get_rowstride() +
            Math.floor(rendered.get_width() / 2) * rendered.get_n_channels();
        assert(pixels[center] === 0 && pixels[center + 1] === 0 && pixels[center + 2] === 255,
            'The selected image is visibly painted, centered on its blue middle');
        assert(pixels[topCenter + 2] === 255 && pixels[topCenter + 3] === 255 && pixels[3] === 0,
            'The image fills the full header height by cropping, with rounded top corners');
        button(headerWindow, 'Mark complete').emit('clicked');
        await delay(150);
        const completedFrame = button(headerWindow, 'Edit card').get_ancestor(Gtk.Frame);
        const title = find(completedFrame, w => w.has_css_class('scrumboard-card-title'));
        const [, titleBounds] = title.compute_bounds(completedFrame);
        const [, controlBounds] = button(headerWindow, 'Mark incomplete').compute_bounds(completedFrame);
        assert(Math.abs(titleBounds.get_y() - controlBounds.get_y()) <= 5,
            'Completion stays aligned with the title below an image header');
        const reopened = createBoardWindow(null, settings, store);
        assert(find(reopened, w => w.has_css_class('scrumboard-card-image-header')),
            'Image headers survive reopening the board');
        reopened.destroy();
        action('Edit header');
        const galleryPopup = button(headerWindow, 'Choose header image').get_ancestor(Gtk.Popover);
        const beforeGalleryChoice = headerChooserCalls;
        const metal = button(galleryPopup, 'Metal');
        assert(metal?.sensitive, 'The newly added Metal gallery image is available offline');
        const galleryScroller = metal.get_ancestor(Gtk.ScrolledWindow);
        await waitFor(() => galleryScroller.vadjustment.page_size > 0 &&
            galleryScroller.vadjustment.upper > galleryScroller.vadjustment.page_size,
        'The expanded gallery did not become scrollable');
        galleryScroller.vadjustment.value = galleryScroller.vadjustment.upper - galleryScroller.vadjustment.page_size;
        await delay(100);
        metal.emit('clicked');
        await waitFor(() => card().headerImage.id !== image.id && !galleryPopup.get_parent(),
            'Choosing a bundled image did not save automatically and close the popup');
        const galleryFile = store.attachmentFile(card().headerImage);
        const bundledFile = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent()
            .get_child('header-images').get_child('metal.jpg');
        assert(headerChooserCalls === beforeGalleryChoice && !file.query_exists(null) &&
            galleryFile.query_exists(null) && !galleryFile.equal(bundledFile) &&
            bundledFile.query_exists(null) && card().headerImage.width === 280 && card().headerImage.height === 140,
        'Gallery selection skips the file chooser, replaces the old image, and stores an independent managed copy');
        action('Edit header');
        button(headerWindow, 'Remove header').emit('clicked');
        assert(!card().headerImage && !galleryFile.query_exists(null) &&
            bundledFile.query_exists(null) && sourceFile.query_exists(null),
        'Remove header deletes only the managed image, preserving bundled photos and the original source');
        popup = await picker();
        native = true;
        button(popup, 'Choose header image').emit('clicked');
        await waitFor(() => pickerFinished && button(popup, 'Choose header image').sensitive,
            'Native image picker did not finish cancelling');
        assert(popup.get_parent() && !card().headerImage,
            'Cancelling native image selection keeps the header popup open and changes no data');
        popup.popdown();
        native = false;
        popup = await picker();
        button(popup, 'Choose header image').emit('clicked');
        await waitFor(() => !!card().headerImage && !popup.get_parent(), 'Second header image did not save');
        await delay(100);
        const archivedImageFile = store.attachmentFile(card().headerImage);
        action('Archive');
        button(headerWindow, 'Confirm archiving').emit('clicked');
        assert(card().archived && archivedImageFile.query_exists(null),
            'Archiving a card keeps its image header file');
        const boardMenu = button(headerWindow, 'Board menu');
        boardMenu.emit('clicked');
        const menu = find(boardMenu, w => w instanceof Gtk.Popover);
        find(menu, w => w instanceof Gtk.Button && find(w, child =>
            child instanceof Gtk.Label && child.label === 'Restore archived items')).emit('clicked');
        const archive = find(headerWindow, w => w instanceof Gtk.Popover &&
            w.has_css_class('scrumboard-archive-popup'));
        await delay(150);
        const archivedHeader = find(archive, w => w.has_css_class('scrumboard-card-image-header'));
        assert(archivedHeader && archivedHeader.get_height() === 140,
            `Archived card previews include the image header (height: ${archivedHeader?.get_height()})`);
        archive.popdown();
        const listMenuButton = button(headerWindow, 'List actions');
        listMenuButton.emit('clicked');
        const listMenu = find(listMenuButton, w => w instanceof Gtk.Popover);
        find(listMenu, w => w instanceof Gtk.Button && find(w, child =>
            child instanceof Gtk.Label && child.label === 'Delete list')).emit('clicked');
        button(headerWindow, 'Confirm deletion').emit('clicked');
        assert(!activeBoard(store.load()).lists.length && !archivedImageFile.query_exists(null) &&
            sourceFile.query_exists(null), 'Deleting a list cleans up archived header images but not the source');
    } finally {
        headerWindow.destroy();
        store.removeAttachments(activeBoard(store.load()).lists.flatMap(list => list.cards.flatMap(cardFiles)));
        sourceFile.delete(null);
    }
}

async function run() {
    const imageBytes = imageFile.load_contents(null)[1];
    const imageAtLimit = new Uint8Array(10_000_000);
    imageAtLimit.set(imageBytes);
    largeImage.replace_contents(imageAtLimit, null, false, Gio.FileCreateFlags.PRIVATE, null);
    assert((await prepareHeaderImage(largeImage)).image.sourceSize === 10_000_000,
        'A valid header image at the 10 MB limit is accepted');
    largeImage.replace_contents(new Uint8Array(10_000_001), null, false,
        Gio.FileCreateFlags.PRIVATE, null);
    let sizeError = null;
    try {
        await prepareHeaderImage(largeImage);
    } catch (error) {
        sizeError = error;
    }
    assert(sizeError?.message.includes('10 MB'),
        'A header image above 10 MB is rejected before decoding');
    largeAttachment.replace_contents(new Uint8Array(25_000_001), null, false,
        Gio.FileCreateFlags.PRIVATE, null);
    window.present();
    await delay(300);
    const initialControllers = window.observe_controllers().get_n_items();
    const cardBadge = () => find(button(window, 'Edit card'), w => w.get_tooltip_text?.() === 'Attachments');
    const badgeCount = () => cardBadge()?.get_last_child().get_label();
    assert(!cardBadge(), 'Cards without attachments have no attachment badge');
    const openEditor = async () => {
        button(window, 'Edit card').emit('clicked');
        await waitFor(() => find(window, w => w instanceof Gtk.Popover &&
            w.has_css_class('scrumboard-card-editor') && w.get_visible()), 'Editor did not open');
        return find(window, w => w instanceof Gtk.Popover && w.has_css_class('scrumboard-card-editor'));
    };
    const addFile = async editor => {
        const shortcut = button(editor, 'Attachment');
        assert(shortcut?.get_visible(), 'Empty attachments show the shortcut');
        shortcut.emit('clicked');
        assert(!find(shortcut, w => w instanceof Gtk.Popover),
            'Attachment opens file selection directly without an intermediate menu');
        assert(editor.get_visible(), 'The editor stays open while files are selected');
        await waitFor(() => activeBoard(store.load()).lists[0].cards[0].attachments?.some(
            item => item.name === 'image.png'), 'Attachment was not automatically saved');
        await waitFor(() => button(editor, 'Attachment actions: image.png'),
            'Attachment editor did not finish saving');
        assert(!shortcut.get_visible() && button(editor, 'Add attachment').get_visible(),
            'An attachment replaces its shortcut with the attachment section');
        const heading = find(editor, w => w instanceof Gtk.Label && w.get_label() === 'Attachments');
        assert(heading?.get_prev_sibling() instanceof Gtk.Image &&
            heading.get_prev_sibling().get_gicon()?.equal(appIcon('paperclip')),
            'Attachment section title follows its section icon');
        assert(find(editor, w => w instanceof Gtk.Label && w.get_label() === 'image.png') &&
            find(editor, w => w instanceof Gtk.Label && w.get_label().startsWith('Added ')),
        'Attachment displays its name and added date');
        await waitFor(() => find(editor, w => w instanceof Gtk.Image &&
            w.has_css_class('scrumboard-attachment-preview') &&
            w.get_storage_type() === Gtk.ImageType.PAINTABLE), 'Image thumbnail did not load');
        const preview = find(editor, w => w instanceof Gtk.Image &&
            w.has_css_class('scrumboard-attachment-preview') &&
            w.get_storage_type() === Gtk.ImageType.PAINTABLE);
        const thumbnail = preview.get_paintable();
        assert(thumbnail.get_intrinsic_width() === 32 && thumbnail.get_intrinsic_height() === 32,
            'Square image fills the 32px height limit while retaining its proportions');
        assert(preview.get_pixel_size() === Math.max(
            thumbnail.get_intrinsic_width(), thumbnail.get_intrinsic_height()),
        'Thumbnail displays at its generated size rather than the default icon size');
    };
    const assertAttachmentLayout = async (editor, name) => {
        await delay(150);
        const more = button(editor, `Attachment actions: ${name}`);
        const actions = more.get_parent();
        const row = actions.get_parent();
        const preview = row.get_start_widget().get_first_child();
        const details = preview.get_next_sibling();
        if (name === textName) {
            assert(preview.get_gicon()?.equal(Gio.content_type_get_icon('text/plain')),
                'Non-image attachment previews retain their themed file-type icon');
        }
        const bounds = widget => {
            const [measured, rect] = widget.compute_bounds(row);
            assert(measured, `Can measure ${name} attachment layout`);
            return rect;
        };
        const middleY = widget => {
            const rect = bounds(widget);
            return rect.get_y() + rect.get_height() / 2;
        };
        const previewY = middleY(preview);
        for (const widget of [details, button(editor, `Open ${name}`).get_child(), more.get_child()])
            assert(Math.abs(middleY(widget) - previewY) <= 1, `${name} elements are vertically aligned`);
        const actionBounds = bounds(actions);
        assert(actionBounds.get_x() >= 0 &&
            actionBounds.get_x() + actionBounds.get_width() <= row.get_width(),
        `${name} actions fit within the compact attachment section`);
        const detailsBounds = bounds(details);
        assert(detailsBounds.get_x() + detailsBounds.get_width() <= actionBounds.get_x(),
            `${name} details do not overlap the actions`);
    };
    const removeAttachment = (editor, name) => {
        const more = button(editor, `Attachment actions: ${name}`);
        more.emit('clicked');
        const menu = find(more, w => w instanceof Gtk.Popover);
        find(menu, w => w instanceof Gtk.Button &&
            find(w, child => child instanceof Gtk.Label && child.get_label() === 'Remove attachment')).emit('clicked');
    };

    let editor = await openEditor();
    const labelsShortcut = button(editor, 'Label');
    assert(labelsShortcut.get_visible(), 'Empty labels show the shortcut');
    labelsShortcut.emit('clicked');
    await delay(100);
    let labelsPopup = find(labelsShortcut, w => w instanceof Gtk.Popover);
    find(labelsPopup, w => w instanceof Gtk.Button && w.get_label() === 'Add label').emit('clicked');
    find(labelsPopup, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Label name').text = 'Test';
    button(labelsPopup, 'Create label').emit('clicked');
    button(labelsPopup, 'Close labels').emit('clicked');
    await delay(100);
    const labelPlus = button(editor, 'Add label');
    assert(!labelsShortcut.get_visible() && labelPlus.get_mapped(),
        'Selecting a label replaces the shortcut with its section');
    labelPlus.emit('clicked');
    await delay(100);
    labelsPopup = find(labelPlus, w => w instanceof Gtk.Popover);
    find(labelsPopup, w => w instanceof Gtk.CheckButton && w.get_tooltip_text() === 'Select Test').set_active(false);
    button(labelsPopup, 'Close labels').emit('clicked');
    assert(labelsShortcut.get_visible(), 'Removing the last label restores its shortcut');

    selectedFile = largeAttachment;
    button(editor, 'Attachment').emit('clicked');
    await waitFor(() => find(editor, w => w instanceof Gtk.Label && w.get_visible() &&
        w.get_label().includes('25 MB')), 'Oversized attachment error was not shown');
    assert(!activeBoard(store.load()).lists[0].cards[0].attachments?.length,
        'An attachment above 25 MB is not saved');
    largeAttachment.replace_contents(new Uint8Array(25_000_000), null, false,
        Gio.FileCreateFlags.PRIVATE, null);
    button(editor, 'Attachment').emit('clicked');
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].attachments?.length === 1,
        'An attachment at the 25 MB limit was not saved');
    removeAttachment(editor, 'large.txt');
    assert(!activeBoard(store.load()).lists[0].cards[0].attachments.length,
        'Removing the limit-sized attachment succeeds');
    scriptAttachment.replace_contents('#!/bin/sh\n', null, false, Gio.FileCreateFlags.PRIVATE, null);
    selectedFile = scriptAttachment;
    button(editor, 'Attachment').emit('clicked');
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].attachments?.length === 1,
        'Script attachment was not saved');
    button(editor, 'Open script.sh').emit('clicked');
    const warning = find(editor, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
    assert(warning && find(warning, w => w instanceof Gtk.Label &&
        w.get_label().includes('may run code')),
    'Opening a script requires confirmation');
    button(warning, 'Cancel open').emit('clicked');
    removeAttachment(editor, 'script.sh');
    selectedFile = imageFile;
    nativePicker = true;
    const shortcut = button(editor, 'Attachment');
    shortcut.emit('clicked');
    await waitFor(() => nativePickerFinished, 'Native file chooser did not cancel');
    assert(editor.get_visible() && shortcut.get_visible(),
        'Cancelling the native file chooser keeps the editor and shortcut open');
    nativePicker = false;
    const title = find(editor, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'Card title');
    title.text = 'Updated card';
    await addFile(editor);
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].title === 'Updated card',
        'Title did not autosave');
    assert(editor.get_visible(), 'Adding an attachment keeps the editor open');
    const saved = activeBoard(store.load()).lists[0].cards[0].attachments[0];
    const copy = store.attachmentFile(saved);
    assert(copy.query_exists(null) && saved.name === 'image.png' && saved.contentType === 'image/png',
        'Automatic save copies the attachment and persists metadata');
    assert(copy.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
        .get_attribute_uint32('unix::mode') % 0o1000 === 0o600, 'Copied file is private');
    const [, originalBytes] = imageFile.load_contents(null);
    const [, copiedBytes] = copy.load_contents(null);
    assert(GLib.Bytes.new(originalBytes).equal(GLib.Bytes.new(copiedBytes)), 'The stored copy matches the source');
    const downloadAttachment = async () => {
        const more = button(editor, 'Attachment actions: image.png');
        more.emit('clicked');
        const menu = find(more, w => w instanceof Gtk.Popover && w.get_visible());
        find(menu, w => w instanceof Gtk.Button &&
            find(w, child => child instanceof Gtk.Label && child.get_label() === 'Download')).emit('clicked');
        await waitFor(() => more.get_sensitive(), 'Download action did not finish');
    };
    const beforeDownload = JSON.stringify(store.load());
    await downloadAttachment();
    assert(downloadCalls === 1 && !downloadFile.query_exists(null) && editor.get_visible(),
        'Cancelling download creates no file and keeps the editor open');
    const downloadCancellable = new Gio.Cancellable();
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
        downloadCancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });
    assert(await chooseAttachmentDestination(window, saved.name, downloadCancellable) === null,
        'The native Save dialog supports cancellation');
    downloadDestination = downloadFile;
    await downloadAttachment();
    assert(GLib.Bytes.new(downloadFile.load_contents(null)[1]).equal(GLib.Bytes.new(originalBytes)),
        'Download writes an exact copy of the stored attachment');
    downloadFile.replace_contents('replace this', null, false, Gio.FileCreateFlags.PRIVATE, null);
    await downloadAttachment();
    assert(GLib.Bytes.new(downloadFile.load_contents(null)[1]).equal(GLib.Bytes.new(originalBytes)),
        'Download replaces a destination selected through the Save dialog');
    downloadError = new Error('Simulated download chooser failure');
    await downloadAttachment();
    await waitFor(() => find(window, w => w instanceof Gtk.Label &&
        w.get_label().includes('Simulated download chooser failure')), 'Download failure was not shown');
    downloadError = null;
    downloadDestination = root.get_child('missing-download-folder').get_child('download.png');
    await downloadAttachment();
    await waitFor(() => find(window, w => w instanceof Gtk.Label &&
        w.get_label().includes('missing-download-folder')), 'Download copy failure was not shown');
    downloadDestination = downloadFile;
    await downloadAttachment();
    assert(JSON.stringify(store.load()) === beforeDownload && copy.query_exists(null) &&
        GLib.Bytes.new(copy.load_contents(null)[1]).equal(GLib.Bytes.new(originalBytes)),
        'Downloading, cancellation, and failure leave card data and the managed attachment unchanged');
    assert(!find(editor, w => w instanceof Gtk.Label && w.get_label() === 'Files'),
        'Attachment section has no Files heading');
    await assertAttachmentLayout(editor, 'image.png');
    button(editor, 'Checklist').emit('clicked');
    find(editor, w => w instanceof Gtk.Entry && w.get_placeholder_text() === 'New checklist item').text = 'Task';
    button(editor, 'Add checklist item').emit('clicked');
    find(editor, w => w instanceof Gtk.TextView).get_buffer().text = 'Description';
    selectedFile = textFile;
    button(editor, 'Add attachment').emit('clicked');
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].attachments.length === 2,
        'Second attachment was not automatically saved');
    await waitFor(() => button(editor, `Attachment actions: ${textName}`),
        'Second attachment editor did not finish saving');
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].description === 'Description',
        'Description did not autosave');
    const savedCard = activeBoard(store.load()).lists[0].cards[0];
    assert(savedCard.checklist.length === 1 && savedCard.description === 'Description' && editor.get_visible(),
        'Checklist and description edits save independently without closing the editor');
    await assertAttachmentLayout(editor, textName);
    const addAttachment = button(editor, 'Add attachment');
    const lastMore = button(editor, `Attachment actions: ${textName}`);
    const lastRow = lastMore.get_parent().get_parent();
    const firstMore = button(editor, 'Attachment actions: image.png');
    const firstRow = firstMore.get_parent().get_parent();
    const [hasFirstRowBounds, firstRowBounds] = firstRow.compute_bounds(firstRow.get_parent());
    const [hasLastRowBounds, lastRowBounds] = lastRow.compute_bounds(firstRow.get_parent());
    assert(!firstMore.get_next_sibling().get_first_child() &&
        !lastMore.get_next_sibling().get_first_child() && hasFirstRowBounds && hasLastRowBounds &&
        firstRowBounds.get_height() <= 48 &&
        lastRowBounds.get_y() - firstRowBounds.get_y() - firstRowBounds.get_height() === 0,
    'Attachment rows remain compact without an inline plus');
    const attachmentHeading = find(editor, w => w instanceof Gtk.Label && w.get_label() === 'Attachments')
        .get_parent();
    const [hasHeadingBounds, headingBounds] = attachmentHeading.compute_bounds(editor);
    const [hasAddBounds, addBounds] = addAttachment.compute_bounds(editor);
    const [hasIconBounds, iconBounds] = addAttachment.get_child().compute_bounds(editor);
    const open = button(editor, `Open ${textName}`).get_child();
    const [hasFirstOpenBounds, firstOpenBounds] = button(editor, 'Open image.png').get_child().compute_bounds(editor);
    const [hasFirstMoreBounds, firstMoreBounds] = firstMore.get_child().compute_bounds(editor);
    const [hasLastOpenBounds, lastOpenBounds] = open.compute_bounds(editor);
    const [hasLastMoreBounds, lastMoreBounds] = lastMore.get_child().compute_bounds(editor);
    const centerX = bounds => bounds.get_x() + bounds.get_width() / 2;
    assert(addAttachment.get_parent() === attachmentHeading && attachmentHeading.get_last_child() === addAttachment &&
        addAttachment.get_child().get_gicon()?.equal(appIcon('plus')) &&
        addAttachment.get_css_classes().sort().join(' ') === labelPlus.get_css_classes().sort().join(' ') &&
        hasHeadingBounds && hasAddBounds && hasIconBounds &&
        hasFirstOpenBounds && hasFirstMoreBounds && hasLastOpenBounds && hasLastMoreBounds &&
        addBounds.get_width() === 24 && addBounds.get_height() === 24 &&
        Math.abs(addBounds.get_x() + addBounds.get_width() -
            headingBounds.get_x() - headingBounds.get_width()) <= 1 &&
        Math.abs(addBounds.get_y() - headingBounds.get_y()) <= 1 &&
        Math.abs(centerX(iconBounds) - centerX(addBounds)) <= 1 &&
        Math.abs(centerX(firstOpenBounds) - centerX(lastOpenBounds)) <= 1 &&
        Math.abs(centerX(firstMoreBounds) - centerX(lastMoreBounds)) <= 1,
    'The compact plus sits at the section heading top-right while row actions stay aligned');
    removeAttachment(editor, textName);
    assert(addAttachment.get_parent() === attachmentHeading &&
        !button(editor, 'Attachment actions: image.png').get_next_sibling().get_first_child(),
    'Removing an attachment leaves the plus in the section heading');
    selectedFile = imageFile;
    assert(activeBoard(store.load()).lists[0].cards[0].attachments.length === 1,
        'Removing an attachment saves immediately');
    button(editor, 'Close card').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].attachments.length === 1 && badgeCount() === '1',
        'Closing preserves the saved attachment removal');
    assert(window.observe_controllers().get_n_items() === initialControllers,
        'Closing the editor removes its outside-click controller');

    await delay(100);
    const badge = cardBadge();
    const badgeIcon = badge.get_first_child();
    const badgeText = badge.get_last_child();
    const checklist = find(button(window, 'Edit card'), w => w.get_tooltip_text?.() === 'Checklist progress');
    const descriptionIcon = find(button(window, 'Edit card'), w => w.get_tooltip_text?.() === 'Has description');
    const [hasBadgeIconBounds, badgeIconBounds] = badgeIcon.compute_bounds(badge);
    const [hasBadgeTextBounds, badgeTextBounds] = badgeText.compute_bounds(badge);
    const [hasChecklistIconBounds, checklistIconBounds] = checklist.get_first_child().compute_bounds(badge.get_parent());
    const [hasDescriptionBounds, descriptionBounds] = descriptionIcon.compute_bounds(badge.get_parent());
    const [hasAttachmentBounds, attachmentBounds] = badgeIcon.compute_bounds(badge.get_parent());
    assert(badgeIcon instanceof Gtk.Image && badgeIcon.get_gicon()?.equal(appIcon('paperclip')) &&
        checklist.get_next_sibling() === badge &&
        badgeText.get_pango_context().get_font_description().get_size() ===
            checklist.get_last_child().get_pango_context().get_font_description().get_size() &&
        hasBadgeIconBounds && hasBadgeTextBounds && badgeIconBounds.get_height() <= checklist.get_height() &&
        hasChecklistIconBounds && hasDescriptionBounds && hasAttachmentBounds &&
        checklistIconBounds.get_height() === attachmentBounds.get_height() &&
        descriptionBounds.get_height() === attachmentBounds.get_height() &&
        Math.abs(checklistIconBounds.get_y() - attachmentBounds.get_y()) <= 1 &&
        Math.abs(descriptionBounds.get_y() - attachmentBounds.get_y()) <= 1 &&
        Math.abs(badgeIconBounds.get_y() + badgeIconBounds.get_height() / 2 -
            badgeTextBounds.get_y() - badgeTextBounds.get_height() / 2) <= 1,
    'Description, checklist and attachment icons have matching heights and alignment');
    editor = await openEditor();
    const actualSave = store.save.bind(store);
    store.save = () => { throw new Error('Simulated attachment save failure'); };
    selectedFile = textFile;
    button(editor, 'Add attachment').emit('clicked');
    await waitFor(() => find(editor, w => w instanceof Gtk.Label && w.get_visible() &&
        w.get_label().includes('Simulated attachment save failure')), 'Automatic save failure was not shown');
    const pendingDirectories = attachmentRoot.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    assert(pendingDirectories.next_file(null) && pendingDirectories.next_file(null) === null,
        'Failed automatic save removes the newly copied attachment');
    pendingDirectories.close(null);
    store.save = actualSave;
    button(editor, 'Close card').emit('clicked');
    const unsavedConfirmation = find(editor, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
    assert(unsavedConfirmation, 'Failed attachment save prevents silent closure');
    button(unsavedConfirmation, 'Confirm discard').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].attachments.length === 1,
        'Discarding the failed addition preserves the previously saved attachment');

    editor = await openEditor();
    const actualCopy = store.copyAttachments.bind(store);
    store.copyAttachments = async () => { throw new Error('Simulated attachment copy failure'); };
    button(editor, 'Add attachment').emit('clicked');
    await waitFor(() => find(editor, w => w instanceof Gtk.Label && w.get_visible() &&
        w.get_label().includes('Simulated attachment copy failure')), 'Automatic copy failure was not shown');
    assert(editor.get_visible() && activeBoard(store.load()).lists[0].cards[0].attachments.length === 1,
        'Failed automatic save keeps the editor open without persisting the attachment');
    store.copyAttachments = actualCopy;
    button(editor, 'Retry attachments').emit('clicked');
    await waitFor(() => activeBoard(store.load()).lists[0].cards[0].attachments.length === 2,
        'Retry did not save the pending attachment');
    button(editor, 'Close card').emit('clicked');
    await waitFor(() => badgeCount() === '2', 'Retry did not save the pending attachment');
    selectedFile = imageFile;

    editor = await openEditor();
    removeAttachment(editor, textName);
    button(editor, 'Close card').emit('clicked');
    await waitFor(() => badgeCount() === '1', 'Badge did not update after removing the retried attachment');

    editor = await openEditor();
    assert(!button(editor, 'Attachment').get_visible() &&
        button(editor, 'Add attachment').get_visible(), 'Saved attachment restores its section');
    removeAttachment(editor, 'image.png');
    assert(button(editor, 'Attachment').get_visible() && !copy.query_exists(null),
        'Removing an attachment restores the shortcut and deletes the saved copy');
    button(editor, 'Close card').emit('clicked');
    await waitFor(() => !copy.query_exists(null), 'Saved removal did not delete the copied file');
    assert(activeBoard(store.load()).lists[0].cards[0].attachments.length === 0,
        'Saved removal updates the card');
    assert(!cardBadge(), 'Removing the last attachment removes the badge');

    editor = await openEditor();
    await addFile(editor);
    button(editor, 'Close card').emit('clicked');
    const listCopy = store.attachmentFile(activeBoard(store.load()).lists[0].cards[0].attachments[0]);
    const beforeBulkArchive = store.load();
    const bulkArchiveWindow = createBoardWindow(null, settings, store);
    const bulkActions = button(bulkArchiveWindow, 'List actions');
    bulkActions.emit('clicked');
    const bulkMenu = find(bulkActions, w => w instanceof Gtk.Popover);
    find(bulkMenu, w => w instanceof Gtk.Button &&
        find(w, child => child instanceof Gtk.Label && child.get_label() === 'Archive all cards')).emit('clicked');
    const bulkConfirmation = find(bulkArchiveWindow, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
    button(bulkConfirmation, 'Confirm archiving').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].archived &&
        !activeBoard(store.load()).lists[0].archived && listCopy.query_exists(null),
    'Archiving all cards retains their managed attachments without archiving their list');
    bulkArchiveWindow.destroy();
    store.save(beforeBulkArchive);
    const cardFrame = button(window, 'Edit card').get_ancestor(Gtk.Frame);
    const controllers = cardFrame.observe_controllers();
    for (let i = 0; i < controllers.get_n_items(); i++) {
        const controller = controllers.get_item(i);
        if (controller instanceof Gtk.GestureClick)
            controller.emit('pressed', 1, 4, 4);
    }
    const cardMenu = find(cardFrame, w => w instanceof Gtk.Popover && w.has_css_class('menu'));
    find(cardMenu, w => w instanceof Gtk.Button &&
        find(w, child => child instanceof Gtk.Label && child.get_label() === 'Archive')).emit('clicked');
    const archiveConfirmation = find(window, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
    button(archiveConfirmation, 'Confirm archiving').emit('clicked');
    assert(activeBoard(store.load()).lists[0].cards[0].archived &&
        listCopy.query_exists(null) && imageFile.query_exists(null),
    'Archiving keeps the managed attachment copy and the original file');
    const beforeListArchive = store.load();
    const archiveListWindow = createBoardWindow(null, settings, store);
    const archiveListActions = button(archiveListWindow, 'List actions');
    archiveListActions.emit('clicked');
    const archiveListMenu = find(archiveListActions, w => w instanceof Gtk.Popover);
    find(archiveListMenu, w => w instanceof Gtk.Button &&
        find(w, child => child instanceof Gtk.Label && child.get_label() === 'Archive')).emit('clicked');
    const archiveListConfirmation = find(archiveListWindow, w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup') && w.get_visible());
    button(archiveListConfirmation, 'Confirm archiving').emit('clicked');
    assert(activeBoard(store.load()).lists[0].archived &&
        listCopy.query_exists(null) && imageFile.query_exists(null),
    'Archiving a list retains managed attachments even on individually archived cards');
    archiveListWindow.destroy();
    store.save(beforeListArchive);
    const listActions = button(window, 'List actions');
    listActions.emit('clicked');
    const listMenu = find(listActions, w => w instanceof Gtk.Popover);
    find(listMenu, w => w instanceof Gtk.Button &&
        find(w, child => child instanceof Gtk.Label && child.get_label() === 'Delete list')).emit('clicked');
    const confirmation = find(window, w => w instanceof Gtk.Popover && w.has_css_class('scrumboard-confirm-popup'));
    button(confirmation, 'Confirm deletion').emit('clicked');
    assert(!listCopy.query_exists(null) && imageFile.query_exists(null),
        'Deleting a list removes the saved copy, not the original file');
    window.destroy();
    await checkImageHeaders();
    await checkCardTransfers();
    print('Attachment tests passed');
}

const loop = new GLib.MainLoop(null, false);
let failure = null;
GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
    run().catch(error => failure = error).finally(() => loop.quit());
    return GLib.SOURCE_REMOVE;
});
loop.run();
window.destroy();
try {
    if (attachmentRoot.query_exists(null))
        attachmentRoot.delete(null);
    if (imageFile.query_exists(null))
        imageFile.delete(null);
    if (textFile.query_exists(null))
        textFile.delete(null);
    if (downloadFile.query_exists(null))
        downloadFile.delete(null);
    if (boardFile.query_exists(null))
        boardFile.delete(null);
    if (largeImage.query_exists(null))
        largeImage.delete(null);
    if (largeAttachment.query_exists(null))
        largeAttachment.delete(null);
    if (scriptAttachment.query_exists(null))
        scriptAttachment.delete(null);
    root.delete(null);
} catch (error) {
    if (!failure)
        throw error;
    console.error(`Could not clean test files in ${directory}: ${error.message}`);
}
if (failure)
    throw failure;
