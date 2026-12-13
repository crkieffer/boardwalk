import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {appIcon} from '../icons.js';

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
function count(widget, predicate) {
    let total = predicate(widget) ? 1 : 0;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        total += count(child, predicate);
    return total;
}
function pixels(widget, window) {
    const snapshot = new Gtk.Snapshot();
    Gtk.WidgetPaintable.new(widget).snapshot(snapshot, widget.get_width(), widget.get_height());
    const node = snapshot.to_node();
    if (!node)
        return null;
    const texture = window.get_renderer().render_texture(node, null);
    return GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
}
function alphaSum(widget, window) {
    const image = pixels(widget, window);
    if (!image)
        return 0;
    assert(image.get_has_alpha(), 'The rendered search snapshot includes an alpha channel');
    const data = image.get_pixels();
    let total = 0;
    for (let y = 0; y < image.get_height(); y++) {
        for (let x = 0; x < image.get_width(); x++)
            total += data[y * image.get_rowstride() + x * image.get_n_channels() + 3];
    }
    return total;
}
const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
async function waitFor(predicate, message) {
    for (let attempt = 0; attempt < 150; attempt++) {
        if (predicate())
            return;
        await delay(20);
    }
    throw new Error(message);
}
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-search-XXXXXX'));
const store = new BoardStore(directory.get_child('board.json'));
const workspace = createWorkspace('first');
addList(activeBoard(workspace), 'style-list', 'Style');
addCard(activeBoard(workspace), 'style-list', 'style-card', 'Title');
activeBoard(workspace).lists[0].cards[0].dueDate = '2026-11-20';
addBoard(workspace, 'second', 'Destination');
const destination = activeBoard(workspace);
destination.description = 'Roadmap for delivery needle';
for (let index = 0; index < 6; index++)
    addList(destination, `list-${index}`, `List ${index}`);
for (let index = 0; index < 20; index++)
    addCard(destination, 'list-5', `card-${index}`, `Card ${index}`);
const card = destination.lists[5].cards[19];
destination.lists[0].title += ' needle';
destination.lists[5].cards[0].description = 'needle';
card.description = 'Unique launch details';
card.comments = [{
    id: 'comment', author: 'tester', text: 'Customer discussion', formats: [],
    createdAt: new Date().toISOString(),
}];
addList(destination, 'archived-list', 'Historical list');
destination.lists[6].archived = true;
addCard(destination, 'archived-list', 'hidden-card', 'Historical card');
destination.lists[6].cards[0].description = 'Historical description';
addCard(destination, 'list-0', 'archived-card', 'Archived card');
destination.lists[0].cards[0].archived = true;
for (let index = 0; index < 12; index++)
    addList(destination, `queue-${index}`, `Card queue ${index}`);
workspace.activeBoardId = 'first';
store.save(workspace);
const source = Gio.SettingsSchemaSource.new_from_directory(
    Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('schemas').get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const window = createBoardWindow(null, settings, store);
const button = tooltip => find(window, widget => widget instanceof Gtk.Button && widget.tooltip_text === tooltip);
const popup = css => find(window, widget => widget instanceof Gtk.Popover &&
    widget.has_css_class(css) && widget.get_visible());
const label = (root, text) => find(root, widget => widget instanceof Gtk.Label && widget.label === text);
const searchControl = find(window, widget => widget.has_css_class('scrumboard-search-control'));
const searchReveal = find(searchControl, widget => widget instanceof Gtk.Revealer);
const searchEntry = searchReveal.get_child();
async function search(query, predicate) {
    if (!searchReveal.reveal_child) {
        button('Search all boards').emit('clicked');
        await waitFor(() => searchReveal.child_revealed, 'Search field did not expand');
    }
    searchEntry.text = query;
    searchEntry.emit('activate');
    const dialog = popup('scrumboard-search-popup');
    await waitFor(() => predicate(dialog), `Search did not return ${query}`);
    return dialog;
}
const result = (dialog, id) => find(dialog, widget => widget instanceof Gtk.Button &&
    (widget.searchResult?.cardId ?? widget.searchResult?.listId ?? widget.searchResult?.boardId) === id);
const loadMore = (dialog, kind) => find(dialog, widget => widget instanceof Gtk.Label &&
    widget.tooltip_text === `Load more ${kind}`);
try {
    window.present();
    await delay(200);
    const shortListScrollbar = find(window, widget => widget.has_css_class('scrumboard-scrollbar'));
    const shortListAdjustment = shortListScrollbar.get_first_child().get_next_sibling().get_adjustment();
    assert(shortListAdjustment.page_size > 0 &&
        shortListAdjustment.upper - shortListAdjustment.lower <= shortListAdjustment.page_size &&
        !shortListScrollbar.get_mapped(),
    'A list whose card fits has no visible scrollbar or arrow buttons');
    const cardTitleFont = find(window, widget => widget instanceof Gtk.Label &&
        widget.has_css_class('scrumboard-card-title')).get_pango_context().get_font_description();
    const cardDateFont = find(window, widget => widget instanceof Gtk.Label &&
        widget.has_css_class('scrumboard-card-date')).get_pango_context().get_font_description();
    assert(searchControl.get_prev_sibling() === button('Keep above other windows') &&
        button('Search all boards').get_child().get_gicon().equal(appIcon('magnifying-glass')),
    'Search sits beside the pin in the header and uses the bundled search icon');
    const collapsedIcon = button('Search all boards').compute_bounds(window)[1];
    const boardTitle = find(window, widget => widget.has_css_class('scrumboard-window-title'));
    const titlePosition = () => {
        const [, bounds] = boardTitle.compute_bounds(window);
        const [textX, textY] = boardTitle.get_layout_offsets();
        return {
            x: bounds.get_x() + textX, y: bounds.get_y() + textY,
            width: boardTitle.get_layout().get_pixel_size()[0],
        };
    };
    const initialTitle = titlePosition();
    const assertFixedTitle = () => {
        const current = titlePosition();
        assert(Object.keys(initialTitle).every(key => Math.abs(current[key] - initialTitle[key]) <= 1),
            'Opening search preserves the visible board title position and width');
    };
    assert(!searchReveal.reveal_child && !popup('scrumboard-search-popup'),
        'Search starts as just the header icon');
    button('Search all boards').emit('clicked');
    const positions = [];
    for (let frame = 0; frame < 15; frame++) {
        await delay(20);
        positions.push(searchReveal.compute_bounds(window)[1].get_width());
        assertFixedTitle();
    }
    await waitFor(() => searchReveal.child_revealed, 'Inline search field did not finish expanding');
    assert(button('Search all boards').opacity === 0 && !button('Search all boards').can_target &&
        !popup('scrumboard-search-popup'),
    'Opening search hides the icon and reveals the inline field without a popup');
    if (Gtk.Settings.get_default().gtk_enable_animations) {
        const expandedWidth = searchReveal.compute_bounds(window)[1].get_width();
        assert(positions.some(width => width > 1 && width < expandedWidth - 1),
            'The field grows through intermediate widths');
    }
    const [, expandedField] = searchEntry.compute_bounds(window);
    assert(Math.abs(expandedField.get_x() - collapsedIcon.get_x()) <= 1 &&
        expandedField.get_x() + expandedField.get_width() <= initialTitle.x - 11 &&
        expandedField.get_width() > 0 && searchEntry.placeholder_text === 'Search...',
    'The field starts at the old icon and fills only the gap before the visible title');
    const border = searchEntry.get_style_context().get_border();
    assert(!searchEntry.has_frame && [border.top, border.bottom, border.left, border.right].every(value => value === 0),
        `The search field has no border (${searchEntry.has_frame}, ${border.top}/${border.bottom}/${border.left}/${border.right})`);
    const padding = searchEntry.get_style_context().get_padding();
    assert(padding.left >= 12 && padding.right >= 12,
        'The search field has comfortable left and right inner padding');
    const picked = window.pick(expandedField.get_x() + expandedField.get_width() - 16,
        expandedField.get_y() + expandedField.get_height() / 2, Gtk.PickFlags.DEFAULT);
    assert(picked === searchEntry || picked?.is_ancestor(searchEntry),
        'The expanded field accepts clicks beyond the old icon allocation');
    const fieldBounds = () => {
        const [, bounds] = searchEntry.compute_bounds(window);
        return {
            x: bounds.get_x(), y: bounds.get_y(),
            width: bounds.get_width(), height: bounds.get_height(),
        };
    };
    const initialField = fieldBounds();
    const assertFixedField = () => {
        const current = fieldBounds();
        assert(Object.keys(initialField).every(key => Math.abs(current[key] - initialField[key]) <= 1),
            `Search field stays fixed as results grow: ${JSON.stringify(initialField)} / ${JSON.stringify(current)}`);
    };
    searchEntry.text = 'needle';
    await delay(300);
    assert(!popup('scrumboard-search-popup'), 'Typing alone does not start searching');
    searchEntry.emit('activate');
    let dialog = popup('scrumboard-search-popup');
    await waitFor(() => result(dialog, 'card-0'), 'Search did not return all matching categories');
    await waitFor(() => ['Boards (1)', 'Lists (1)', 'Cards (1)']
        .every(text => label(dialog, text).get_width() > 0), 'Search columns were not allocated');
    const fade = find(dialog, widget => widget.has_css_class('scrumboard-search-fade'));
    const fading = Gtk.Settings.get_default().gtk_enable_animations && !fade.child_revealed;
    const fadingAlpha = alphaSum(fade.get_parent(), window);
    await waitFor(() => fade.child_revealed, 'Search results did not finish fading in');
    await delay(20);
    assert(!fading || alphaSum(fade.get_parent(), window) > fadingAlpha,
        'Initial search results fade toward full opacity');
    const arrowImage = pixels(dialog, window);
    const arrowPixels = arrowImage.get_pixels();
    const solid = (x, y) => arrowPixels[y * arrowImage.get_rowstride() +
        x * arrowImage.get_n_channels() + 3] > 200;
    let bodyY = 0;
    for (; bodyY < arrowImage.get_height(); bodyY++) {
        let filled = 0;
        for (let x = 0; x < arrowImage.get_width(); x++)
            filled += solid(x, bodyY) ? 1 : 0;
        if (filled > arrowImage.get_width() / 2)
            break;
    }
    const arrowBase = [];
    for (let x = 0; x < arrowImage.get_width(); x++) {
        if (solid(x, bodyY - 1))
            arrowBase.push(x);
    }
    assert(arrowBase.length > 4 && arrowBase.every(x => solid(x, bodyY)),
        'The entire solid base of the popup arrow joins the popup body');
    const headings = ['Boards (1)', 'Lists (1)', 'Cards (1)'].map(text =>
        label(dialog, text).compute_bounds(dialog)[1]);
    assert(headings[0].get_x() < headings[1].get_x() && headings[1].get_x() < headings[2].get_x() &&
        headings.every(bounds => Math.abs(bounds.get_y() - headings[0].get_y()) <= 1),
    'Result groups appear side by side in three columns');
    assert(dialog.get_width() < 840, `The three result columns stay compact with a scrollbar gutter (${dialog.get_width()})`);
    const columnWidths = ['Boards (1)', 'Lists (1)', 'Cards (1)'].map(text =>
        label(dialog, text).get_parent().get_width());
    assert(Math.max(...columnWidths) - Math.min(...columnWidths) <= 1 &&
        columnWidths.every(width => width <= 220),
        'All visible search columns have the same compact width');
    assert(count(dialog, widget => widget instanceof Gtk.Separator &&
        widget.orientation === Gtk.Orientation.VERTICAL && widget.get_width() <= 2 &&
        widget.get_height() > 0) === 2, 'Fine vertical dividers separate the three result columns');
    for (const text of ['Boards (1)', 'Lists (1)', 'Cards (1)']) {
        const divider = label(dialog, text).get_next_sibling();
        assert(divider instanceof Gtk.Separator && divider.orientation === Gtk.Orientation.HORIZONTAL &&
            divider.get_height() > 0 && divider.get_height() <= 2,
        'Each column heading has a fine horizontal divider above its result list');
    }
    assertFixedField();
    const [, resultBounds] = dialog.get_child().compute_bounds(dialog);
    assert(dialog.position === Gtk.PositionType.BOTTOM &&
        dialog.get_native().get_surface().get_position_y() + resultBounds.get_y() >=
            initialField.y + initialField.height,
    'Results open below the inline field');
    const assertContext = (id, title, text) => {
        const reference = result(dialog, id);
        assert(reference.has_css_class('flat'), 'Search references are plain list entries rather than boxed buttons');
        const titleLabel = label(reference, title);
        const context = label(reference, text);
        assert(titleLabel && context?.has_css_class('scrumboard-search-context') &&
            context.get_pango_context().get_font_description().get_size() <
                titleLabel.get_pango_context().get_font_description().get_size(),
        'Each result has a title and smaller context text');
        assert(titleLabel.get_pango_context().get_font_description().equal(cardTitleFont) &&
            context.get_pango_context().get_font_description().equal(cardDateFont) &&
            context.has_css_class('dim-label'),
        'Result titles match card-title typography and context matches muted card-date typography');
        const [, titleBounds] = titleLabel.compute_bounds(reference);
        const [, contextBounds] = context.compute_bounds(reference);
        assert(contextBounds.get_y() >= titleBounds.get_y() + titleBounds.get_height(),
            'Context text appears below the result title');
        assert(count(reference, widget => widget instanceof Gtk.Label) === 2,
            'Results contain only title and context, without a matching-text line');
    };
    assertContext('second', 'Destination', 'Roadmap for delivery needle');
    assertContext('list-0', 'List 0 needle', 'Board: Destination');
    assertContext('card-0', 'Card 0', 'Board: Destination \u00b7 List: List 5');
    searchEntry.text = 'roadmap';
    searchEntry.emit('activate');
    dialog = popup('scrumboard-search-popup');
    await waitFor(() => label(dialog, 'Boards (1)') && !label(dialog, 'Lists (1)') &&
        !label(dialog, 'Cards (1)'), 'Empty result categories did not disappear');
    await waitFor(() => dialog.get_width() < 450, 'Search did not shrink to a single result column');
    await waitFor(() => label(dialog, 'Boards (1)').get_parent().get_width() > 0,
        'The single result column was not allocated');
    assert(Math.abs(label(dialog, 'Boards (1)').get_parent().get_width() - columnWidths[0]) <= 1,
        `Column width stays the same when other categories disappear ` +
        `(${label(dialog, 'Boards (1)').get_parent().get_width()} vs ${columnWidths[0]})`);
    assert(!find(dialog, widget => widget instanceof Gtk.Separator &&
        widget.orientation === Gtk.Orientation.VERTICAL),
        'A single result column has no unnecessary divider');
    searchEntry.text = 'no matching content';
    searchEntry.emit('activate');
    dialog = popup('scrumboard-search-popup');
    await waitFor(() => label(dialog, 'No matches.').get_visible(),
        'An unmatched query should show a status instead of empty columns');
    searchEntry.text = '';
    await waitFor(() => !popup('scrumboard-search-popup'),
        'Clearing the query should return to just the search field');
    searchEntry.text = 'a';
    searchEntry.emit('activate');
    dialog = popup('scrumboard-search-popup');
    assert(label(dialog, 'Lists (8 of 13)') && label(dialog, 'Cards (8 of 22)') &&
        count(dialog, widget => !!widget.searchResult?.cardId) === 8 &&
        count(dialog, widget => !!widget.searchResult?.listId && !widget.searchResult.cardId) === 8 &&
        !result(dialog, 'queue-7') && !result(dialog, 'card-7'),
    'A one-letter query shows at most eight references per column and the total counts');
    await delay(100);
    assertFixedField();
    const moreCards = loadMore(dialog, 'cards');
    const linkImage = pixels(moreCards, window);
    const linkPixels = linkImage.get_pixels();
    let inkPixels = 0;
    let chroma = 0;
    for (let y = 0; y < linkImage.get_height(); y++) {
        for (let x = 0; x < linkImage.get_width(); x++) {
            const offset = y * linkImage.get_rowstride() + x * linkImage.get_n_channels();
            if (linkPixels[offset + 3] > 64) {
                const rgb = linkPixels.slice(offset, offset + 3);
                chroma += Math.max(...rgb) - Math.min(...rgb);
                inkPixels++;
            }
        }
    }
    assert(inkPixels > 0 && chroma / inkPixels < 20,
        'Load more renders in a neutral color rather than the red/orange accent');
    const [, linkBounds] = moreCards.compute_bounds(dialog);
    const firstCardTitle = label(result(dialog, 'archived-card'), 'Archived card');
    const [, firstTitleBounds] = firstCardTitle.compute_bounds(dialog);
    assert(moreCards.use_markup && moreCards.get_label().includes('<a href=') &&
        moreCards.halign === Gtk.Align.START &&
        Math.abs(linkBounds.get_x() + moreCards.get_layout_offsets()[0] -
            firstTitleBounds.get_x() - firstCardTitle.get_layout_offsets()[0]) <= 1,
    `Load more aligns with the visible result text above it ` +
    `(${linkBounds.get_x()} + ${moreCards.get_layout_offsets()[0]} vs ` +
    `${firstTitleBounds.get_x()} + ${firstCardTitle.get_layout_offsets()[0]})`);
    const existingCard = result(dialog, 'archived-card');
    assert(moreCards.emit('activate-link', 'more'), 'Load more handles its link without opening a browser');
    assert(label(dialog, 'Cards (16 of 22)') && result(dialog, 'card-14') && !result(dialog, 'card-15') &&
        count(dialog, widget => !!widget.searchResult?.cardId) === 16 &&
        label(dialog, 'Lists (8 of 13)'),
    'Loading eight more cards does not expand the Lists column');
    assert(result(dialog, 'archived-card') === existingCard,
        'Loading more preserves existing result widgets instead of rebuilding them');
    const newResult = result(dialog, 'card-7').get_parent();
    await delay(30);
    const revealingHeight = newResult.get_height();
    const revealing = Gtk.Settings.get_default().gtk_enable_animations && !newResult.child_revealed;
    await waitFor(() => newResult.child_revealed, 'New search rows did not finish revealing');
    assert((!Gtk.Settings.get_default().gtk_enable_animations ||
        revealing && newResult.get_height() > revealingHeight) &&
        newResult.has_css_class('scrumboard-search-new-result'),
        'New results gently expand into the list');
    const currentScroller = find(dialog, widget => widget instanceof Gtk.ScrolledWindow);
    await waitFor(() => currentScroller.get_vscrollbar().get_mapped(), 'Long search results did not show a scrollbar');
    await delay(100);
    const archiveIcon = find(existingCard, widget => widget instanceof Gtk.Image && widget.tooltip_text === 'Archived');
    const [, archiveBounds] = archiveIcon.compute_bounds(currentScroller);
    const [, scrollbarBounds] = currentScroller.get_vscrollbar().compute_bounds(currentScroller);
    assert(!currentScroller.overlay_scrolling &&
        scrollbarBounds.get_x() - archiveBounds.get_x() - archiveBounds.get_width() >= 8,
    `The scrollbar has its own gutter to the right of archive icons ` +
    `(${scrollbarBounds.get_x()} - ${archiveBounds.get_x()} - ${archiveBounds.get_width()})`);
    await delay(100);
    assertFixedField();
    const pagedPopupWidth = dialog.get_width();
    assert(['Lists (8 of 13)', 'Cards (16 of 22)'].every(text =>
        Math.abs(label(dialog, text).get_parent().get_width() - columnWidths[0]) <= 1),
    'Scrollbar appearance preserves the fixed result-column widths');
    loadMore(dialog, 'lists').emit('activate-link', 'more');
    assert(label(dialog, 'Lists (13)') && !loadMore(dialog, 'lists') && label(dialog, 'Cards (16 of 22)'),
        'Each column paginates independently and removes Load more after its final page');
    loadMore(dialog, 'cards').emit('activate-link', 'more');
    assert(label(dialog, 'Cards (22)') && result(dialog, 'hidden-card') && !loadMore(dialog, 'cards') &&
        count(dialog, widget => !!widget.searchResult?.cardId) === 22,
        'The last partial page exposes the remaining cards without duplicates');
    searchEntry.emit('activate');
    dialog = popup('scrumboard-search-popup');
    assert(label(dialog, 'Cards (8 of 22)') && label(dialog, 'Lists (8 of 13)'),
        'Submitting a search resets every column to its first page');
    await waitFor(() => dialog.get_width() > 0, 'Reset search popup was not allocated');
    assert(Math.abs(dialog.get_width() - pagedPopupWidth) <= 1,
        'Loading more extends the popup downward without changing its width');
    const gtkSettings = Gtk.Settings.get_default();
    const animationsEnabled = gtkSettings.gtk_enable_animations;
    try {
        gtkSettings.gtk_enable_animations = false;
        searchEntry.emit('activate');
        dialog = popup('scrumboard-search-popup');
        assert(!dialog.get_child().has_css_class('scrumboard-popup-opening'),
            'Reduced motion opens the popup without a fade or offset');
        const reducedFade = find(dialog, widget => widget.has_css_class('scrumboard-search-fade'));
        await waitFor(() => reducedFade.get_mapped(), 'Reduced-motion search did not map');
        assert(reducedFade.child_revealed, 'Reduced motion shows results without a fade transition');
        loadMore(dialog, 'cards').emit('activate-link', 'more');
        const reducedRow = result(dialog, 'card-7').get_parent();
        await waitFor(() => reducedRow.get_mapped(), 'Reduced-motion rows did not map');
        assert(reducedRow.child_revealed, 'Reduced motion loads new rows without a reveal transition');
    } finally {
        gtkSettings.gtk_enable_animations = animationsEnabled;
    }
    searchEntry.text = 'roadmap';
    searchEntry.emit('activate');
    dialog = popup('scrumboard-search-popup');
    await waitFor(() => result(dialog, 'second'), 'Board match did not return');
    const save = store.save;
    store.save = () => { throw new Error('Simulated search navigation save failure'); };
    result(dialog, 'second').emit('clicked');
    assert(store.load().activeBoardId === 'first' && popup('scrumboard-search-popup'),
        'Failed board navigation preserves the active board and search for retry');
    store.save = save;
    result(dialog, 'second').emit('clicked');
    assert(store.load().activeBoardId === 'second', 'A board description result switches boards');

    dialog = await search('List 5', root => result(root, 'list-5'));
    result(dialog, 'list-5').emit('clicked');
    await delay(150);
    const boardScroll = find(window, widget => widget.has_css_class('scrumboard-columns'))
        .get_ancestor(Gtk.ScrolledWindow);
    assert(boardScroll.get_hadjustment().value > 0, 'A list result scrolls the target list into view');
    const longListCard = find(window, widget => widget instanceof Gtk.Button &&
        widget.tooltip_text === 'Edit card' && label(widget, 'Card 19'));
    const longListScroller = longListCard.get_ancestor(Gtk.ScrolledWindow);
    const longListScrollbar = longListScroller.get_parent().get_last_child();
    assert(longListScroller.get_vadjustment().upper > longListScroller.get_vadjustment().page_size &&
        longListScrollbar.has_css_class('scrumboard-scrollbar') && longListScrollbar.get_mapped(),
    'An overflowing list shows its scrollbar and arrow buttons');

    const firstBoardRow = find(window, widget => widget instanceof Gtk.ListBoxRow && widget.boardId === 'first');
    firstBoardRow.get_parent().emit('row-activated', firstBoardRow);
    assert(store.load().activeBoardId === 'first', 'Return to the first board before navigating to a card');
    dialog = await search('customer', root => result(root, 'card-19'));
    result(dialog, 'card-19').emit('clicked');
    await waitFor(() => popup('scrumboard-card-editor'), 'Card comment result did not open Card details');
    assert(store.load().activeBoardId === 'second', 'A card reference switches to its owning board');
    assert(find(popup('scrumboard-card-editor'), widget =>
        widget instanceof Gtk.Entry && widget.text === 'Card 19'), 'The matching card is opened');
    button('Close card').emit('clicked');
    await delay(100);

    for (const [query, id] of [['historical list', 'archived-list'], ['historical description', 'hidden-card'],
        ['archived card', 'archived-card']]) {
        dialog = await search(query, root => result(root, id));
        const reference = result(dialog, id);
        assert(find(reference, widget => widget instanceof Gtk.Image && widget.tooltip_text === 'Archived'),
            'Archived results explicitly show the archive icon');
        reference.emit('clicked');
        const archive = popup('scrumboard-archive-popup');
        assert(archive && find(archive, widget => widget.archiveItemId === id),
            'An archived result opens the matching preview');
        if (id === 'hidden-card')
            assert(label(archive, 'Historical description'), 'Archived card preview includes its description');
        button('Close popup').emit('clicked');
        await delay(100);
    }
    const saved = activeBoard(store.load());
    assert(saved.lists[6].archived && saved.lists[0].cards[0].archived &&
        !saved.lists[6].cards[0].archived, 'Opening search references never restores archived data');
    dialog = await search('historical description', root => result(root, 'hidden-card'));
    result(dialog, 'hidden-card').emit('clicked');
    const restore = find(popup('scrumboard-archive-popup'), widget =>
        widget instanceof Gtk.Label && widget.tooltip_text === 'Restore card');
    restore.emit('activate-link', 'restore');
    button('Confirm restoration').emit('clicked');
    assert(!activeBoard(store.load()).lists[6].archived &&
        !activeBoard(store.load()).lists[6].cards[0].archived,
    'Restoring a card hidden only by its list restores that list without failing on the active card');
    const controllers = searchControl.observe_controllers();
    let keys;
    for (let index = 0; index < controllers.get_n_items(); index++) {
        if (controllers.get_item(index) instanceof Gtk.EventControllerKey)
            keys = controllers.get_item(index);
    }
    assert(keys.emit('key-pressed', Gdk.KEY_Escape, 0, 0), 'Escape handles collapsing inline search');
    await waitFor(() => !searchReveal.child_revealed, 'Inline search did not collapse');
    assert(!searchReveal.reveal_child && !searchEntry.text && !popup('scrumboard-search-popup'),
        'Escape clears the query and collapses back to the search icon');
    assert(button('Search all boards').opacity === 1 && button('Search all boards').can_target,
        'Collapsing search restores its clickable icon');
    const searchIcon = button('Search all boards');
    const snapshotIcon = () => {
        const snapshot = new Gtk.Snapshot();
        Gtk.WidgetPaintable.new(searchIcon).snapshot(snapshot, searchIcon.get_width(), searchIcon.get_height());
        return window.get_renderer().render_texture(snapshot.to_node(), null).save_to_png_bytes();
    };
    searchEntry.grab_focus();
    searchIcon.unset_state_flags(Gtk.StateFlags.FOCUSED | Gtk.StateFlags.FOCUS_VISIBLE | Gtk.StateFlags.FOCUS_WITHIN);
    await delay(250);
    const unfocusedIcon = snapshotIcon();
    searchIcon.grab_focus();
    searchIcon.set_state_flags(Gtk.StateFlags.FOCUSED | Gtk.StateFlags.FOCUS_VISIBLE | Gtk.StateFlags.FOCUS_WITHIN, false);
    await delay(250);
    assert(unfocusedIcon.equal(snapshotIcon()),
        'Keyboard focus does not add a visible ring, border, or shadow to the collapsed search icon');
} finally {
    window.destroy();
}
console.log('Global search tests passed');
