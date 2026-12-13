import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {createCommentsSection} from '../comments.js';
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

const linkErrors = [];
const linkSection = createCommentsSection([{
    id: 'comment', author: 'tester', createdAt: '2026-01-01T00:00:00.000Z',
    text: 'Example', formats: [{style: 'link', url: 'https://example.com', start: 0, end: 7}],
}], () => true, error => linkErrors.push(error), () => true);
const linkLabel = find(linkSection, widget => widget instanceof Gtk.Label &&
    widget.has_css_class('scrumboard-comment-text'));
assert(linkLabel.emit('activate-link', 'javascript:alert(1)') &&
    linkErrors[0]?.message.includes('invalid comment link'),
'Unsafe URIs are rejected and reported again at activation time');

const button = (widget, tooltip) => find(widget, w =>
    w instanceof Gtk.Widget && w.get_tooltip_text() === tooltip);
const delay = (milliseconds = 150) => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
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
const root = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-comments-XXXXXX'));
const file = root.get_child('board.json');
const store = new BoardStore(file);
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
const window = createBoardWindow(null, settings, store);
const savedCard = () => activeBoard(store.load()).lists[0].cards[0];
const editor = () => find(window, w => w instanceof Gtk.Popover &&
    w.has_css_class('scrumboard-card-editor') && w.get_visible());
const composer = () => find(editor(), w => w instanceof Gtk.TextView &&
    w.has_css_class('scrumboard-comment-text') && w.get_editable());
const title = () => find(editor(), w => w instanceof Gtk.Entry &&
    w.get_placeholder_text() === 'Card title');
const commentBadge = () => find(button(window, 'Edit card'),
    w => w.get_tooltip_text() === 'Comments');
function snapshotPixels(view) {
    const snapshot = Gtk.Snapshot.new();
    Gtk.WidgetPaintable.new(view).snapshot(snapshot, view.get_width(), view.get_height());
    const bounds = new Graphene.Rect();
    bounds.init(0, 0, view.get_width(), view.get_height());
    const texture = window.get_renderer().render_texture(snapshot.to_node(), bounds);
    const stream = Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes());
    return GdkPixbuf.Pixbuf.new_from_stream(stream, null);
}
function textInk(view) {
    const image = snapshotPixels(view);
    const pixels = image.get_pixels();
    let ink = 0;
    for (let y = 0; y < image.get_height(); y++) {
        for (let x = 0; x < image.get_width(); x++) {
            const offset = y * image.get_rowstride() + x * image.get_n_channels();
            const alpha = image.get_has_alpha() ? pixels[offset + 3] / 255 : 1;
            const backgroundAlpha = image.get_has_alpha() ? pixels[3] / 255 : 1;
            for (let channel = 0; channel < 3; channel++)
                ink += Math.abs(pixels[offset + channel] * alpha - pixels[channel] * backgroundAlpha);
        }
    }
    return ink;
}
async function open() {
    button(window, 'Edit card').emit('clicked');
    await delay();
}

async function run() {
    window.present();
    await delay();
    assert(!commentBadge(), 'Cards without comments have no comment icon or count');
    await open();
    const commentSave = () => button(editor(), 'Post comment');
    assert(!commentSave().get_mapped() && !button(editor(), 'Bold').get_parent().get_mapped(),
        'Comment toolbar and save button start hidden');
    const comments = find(editor(), w => w.has_css_class('scrumboard-comments'));
    const descriptionView = find(editor(), w => w.has_css_class('scrumboard-description-text'));
    const assertMatchingFieldFill = () => {
        const image = snapshotPixels(editor());
        const data = image.get_pixels();
        const sample = widget => {
            const [, bounds] = widget.compute_bounds(editor());
            const offset = Math.floor(bounds.get_y() + bounds.get_height() - 6) * image.get_rowstride() +
                Math.floor(bounds.get_x() + bounds.get_width() / 2) * image.get_n_channels();
            return data.slice(offset, offset + 3);
        };
        const titleColor = sample(title().get_parent());
        const descriptionColor = sample(descriptionView.get_ancestor(Gtk.Frame));
        assert(titleColor.every((channel, index) => Math.abs(channel - descriptionColor[index]) <= 1),
            `Title and Description have identical rendered fills (${titleColor}/${descriptionColor})`);
    };
    assertMatchingFieldFill();
    const commentHeading = find(comments, w => w instanceof Gtk.Label && w.get_label() === 'Comments');
    assert(commentHeading.get_prev_sibling() instanceof Gtk.Image &&
        commentHeading.get_prev_sibling().get_gicon() instanceof Gio.FileIcon &&
        commentHeading.get_prev_sibling().get_pixel_size() === 16,
    'Comments section title has a leading speech-bubble icon');
    const details = find(editor(), w => w.has_css_class('scrumboard-editor-content'));
    const [hasComments, commentBounds] = comments.compute_bounds(editor());
    const [hasDetails, detailBounds] = details.compute_bounds(editor());
    assert(hasComments && hasDetails && commentBounds.get_x() >=
        detailBounds.get_x() + detailBounds.get_width(),
    'Comments form a column to the right of the existing card fields');
    title().text = 'Unsaved title';
    const complete = find(editor(), w => w.has_css_class('scrumboard-editor-complete'));
    const [, completeBounds] = complete.compute_bounds(editor());
    const [, titleBounds] = title().compute_bounds(editor());
    assert(complete.get_child() instanceof Gtk.DrawingArea &&
        completeBounds.get_x() + completeBounds.get_width() < titleBounds.get_x() &&
        Math.abs(completeBounds.get_y() + completeBounds.get_height() / 2 -
            titleBounds.get_y() - titleBounds.get_height() / 2) <= 1,
    'An empty completion circle is centered beside the left of the card title field');
    complete.emit('clicked');
    assert(savedCard().completed === true && complete.has_css_class('completed') &&
        complete.get_tooltip_text() === 'Mark incomplete' && editor().get_visible() &&
        title().text === 'Unsaved title' && savedCard().title === 'Card',
    'Completing from Card Details saves immediately without closing it or saving pending title edits');
    const completionIcon = find(complete, w => w instanceof Gtk.Image);
    await waitFor(() => completionIcon.get_pixel_size() === 10, 'Completion animation did not settle');
    assert(completionIcon?.get_gicon()?.equal(appIcon('check')) &&
        completionIcon.get_pixel_size() === 10,
    `The popup uses the same small completion checkmark as board cards ` +
        `(${completionIcon?.get_gicon()?.to_string()}, ${completionIcon?.get_pixel_size()})`);
    const saveBeforeCompletion = store.save;
    store.save = () => { throw new Error('Simulated completion save failure'); };
    complete.emit('clicked');
    store.save = saveBeforeCompletion;
    assert(savedCard().completed === true && complete.has_css_class('completed'),
        'Failed completion changes retain the saved state and visible check');
    complete.emit('clicked');
    assert(savedCard().completed === false && complete.get_child() instanceof Gtk.DrawingArea,
        'The editor completion control also reopens the card');
    const toolbar = button(editor(), 'Bold').get_parent();
    const field = toolbar.get_parent().get_parent().get_next_sibling();
    const [, beforeFieldBounds] = field.compute_bounds(editor());
    const beforePopupSize = [editor().get_width(), editor().get_height()];
    const [, beforeDetailsBounds] = details.compute_bounds(editor());
    composer().grab_focus();
    await delay();
    assert(commentSave().get_mapped() && toolbar.get_mapped(),
        'Focusing the comment field reveals formatting and save');
    assertMatchingFieldFill();
    const [, toolbarBounds] = toolbar.compute_bounds(editor());
    const [, fieldBounds] = field.compute_bounds(editor());
    const [, saveBounds] = commentSave().compute_bounds(editor());
    const [, afterDetailsBounds] = details.compute_bounds(editor());
    const lastIcon = find(button(editor(), 'Insert emoji'), w => w instanceof Gtk.Image);
    const previousIcon = find(button(editor(), 'Insert link'), w => w instanceof Gtk.Image);
    const [, lastIconBounds] = lastIcon.compute_bounds(editor());
    const [, precedingIconBounds] = previousIcon.compute_bounds(editor());
    const lastIconWidth = lastIcon.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
    const previousIconWidth = previousIcon.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
    const lastIconX = lastIconBounds.get_x() + (lastIconBounds.get_width() - lastIconWidth) / 2;
    const previousIconX = precedingIconBounds.get_x() +
        (precedingIconBounds.get_width() - previousIconWidth) / 2;
    const iconGap = lastIconX - previousIconX - previousIconWidth;
    const postIconGap = saveBounds.get_x() - lastIconX - lastIconWidth;
    assert(postIconGap >= 0 && Math.abs(postIconGap - iconGap) <= 1,
        `Post follows the last formatting icon with the same visible gap as adjacent icons (${postIconGap}/${iconGap})`);
    assert(beforePopupSize[0] === editor().get_width() && beforePopupSize[1] === editor().get_height() &&
        ['get_x', 'get_y', 'get_width', 'get_height'].every(property =>
            Math.abs(beforeFieldBounds[property]() - fieldBounds[property]()) <= 1 &&
            Math.abs(beforeDetailsBounds[property]() - afterDetailsBounds[property]()) <= 1),
    'Revealing comment controls does not resize the popup, move the field, or shift the card details');
    let previousIconBounds = null;
    for (const tooltip of ['Bold', 'Italic', 'Underline', 'Strikethrough',
        'Bullet list', 'Numbered list', 'Insert link', 'Insert emoji']) {
        const control = button(editor(), tooltip);
        const icon = find(control, w => w instanceof Gtk.Image);
        const [, controlBounds] = control.compute_bounds(toolbar);
        const [, iconBounds] = icon.compute_bounds(toolbar);
        assert(controlBounds.get_width() === 24 && controlBounds.get_height() === 24 &&
            (!previousIconBounds || iconBounds.get_x() - previousIconBounds.get_x() -
                previousIconBounds.get_width() <= 8),
        'Rich-text icons have compact 24px controls with no more than 8px between visible icons');
        previousIconBounds = iconBounds;
    }
    assert(fieldBounds.get_y() - toolbarBounds.get_y() - toolbarBounds.get_height() <= 2,
        'Formatting toolbar sits immediately above the comment field');
    const toolbarGap = fieldBounds.get_y() - toolbarBounds.get_y() - toolbarBounds.get_height();
    const postGap = fieldBounds.get_y() - saveBounds.get_y() - saveBounds.get_height();
    assert(postGap >= 0 && Math.abs(postGap - toolbarGap) <= 1,
        'Post sits above the field with the same bottom gap as the formatting controls');
    const buffer = composer().buffer;
    buffer.text = ' \n ';
    assert(!commentSave().sensitive, 'Whitespace cannot be posted');
    buffer.text = '';
    button(editor(), 'Bold').active = true;
    buffer.insert_at_cursor('Hello', -1);
    assert(buffer.get_iter_at_offset(1).has_tag(buffer.tag_table.lookup('bold')),
        'Formatting enabled before typing applies to inserted text');
    composer().cursor_visible = false;
    await delay();
    const boldInk = textInk(composer());
    const boldWidth = composer().get_iter_location(buffer.get_end_iter()).x;
    buffer.select_range(buffer.get_start_iter(), buffer.get_end_iter());
    button(editor(), 'Bold').active = false;
    buffer.place_cursor(buffer.get_end_iter());
    await delay();
    const regularInk = textInk(composer());
    assert(!buffer.get_iter_at_offset(1).has_tag(buffer.tag_table.lookup('bold')),
        'Turning bold off removes its tag from the selected text');
    assert(boldInk > regularInk * 1.1,
        `Bold visibly draws thicker text in the current font (${boldInk} versus ${regularInk}; ` +
        `width ${boldWidth} versus ${composer().get_iter_location(buffer.get_end_iter()).x}; ` +
        `${composer().get_pango_context().get_font_description().to_string()})`);
    composer().cursor_visible = true;
    buffer.select_range(buffer.get_start_iter(), buffer.get_end_iter());
    button(editor(), 'Bold').active = true;
    for (const style of ['Italic', 'Underline', 'Strikethrough'])
        button(editor(), style).active = true;
    for (const style of ['bold', 'italic', 'underline', 'strikethrough'])
        assert(buffer.get_iter_at_offset(1).has_tag(buffer.tag_table.lookup(style)),
            `${style} applies to a selection`);
    button(editor(), 'Insert link').popup();
    await delay();
    const linkPopover = button(editor(), 'Insert link').popover;
    const linkEntry = find(linkPopover, w => w instanceof Gtk.Entry);
    const addLink = button(linkPopover, 'Add link');
    assert(addLink.halign === Gtk.Align.END && addLink.get_width() < linkEntry.get_width(),
        'The link action is compact and right-aligned beneath its field');
    linkEntry.text = 'javascript:alert(1)';
    assert(!button(linkPopover, 'Add link').sensitive, 'Unsafe link schemes cannot be inserted');
    linkEntry.text = 'https://example.com';
    linkEntry.emit('activate');
    await delay();
    buffer.place_cursor(buffer.get_end_iter());
    for (const style of ['Bold', 'Italic', 'Underline', 'Strikethrough'])
        button(editor(), style).active = false;
    button(editor(), 'Insert emoji').popover.emit('emoji-picked', '\u{1f600}');
    buffer.insert_at_cursor(' <team> & friends', -1);
    assert(buffer.text === 'Hello\u{1f600} <team> & friends', 'Emoji and literal markup remain intact');
    commentSave().emit('clicked');
    const posted = savedCard().comments[0];
    assert(posted.author === GLib.get_user_name() && Number.isFinite(Date.parse(posted.createdAt)) &&
        posted.text === 'Hello\u{1f600} <team> & friends' &&
        ['bold', 'italic', 'underline', 'strikethrough', 'link'].every(style =>
            posted.formats.some(format => format.style === style && format.start === 0 && format.end >= 5)),
    'Posting persists rich text, emoji, Unix author, and timestamp');
    assert(savedCard().title === 'Unsaved title' && composer().buffer.text === '' && !commentSave().get_mapped(),
        'Comment posts independently of autosaved card edits and resets the composer');
    assert(find(comments, w => w instanceof Gtk.Label &&
        w.get_label().includes(GLib.get_user_name())), 'Posted comment shows author below its text');
    await delay();
    const sentImmediately = find(comments, w => w instanceof Gtk.Label &&
        w.has_css_class('scrumboard-comment-text'));
    const [, sentTextHeight] = sentImmediately.get_layout().get_pixel_size();
    assert(sentImmediately.get_mapped() && sentImmediately.get_height() >= sentTextHeight,
        `Posted comment text is visible immediately without saving the card ` +
        `(${sentImmediately.get_height()}px allocated; text needs ${sentTextHeight}px)`);
    const commentRow = sentImmediately.get_parent();
    const [, fieldInComments] = field.compute_bounds(comments);
    const [, rowBeforeFocus] = commentRow.compute_bounds(comments);
    const metadata = sentImmediately.get_next_sibling();
    const metadataLineHeight = metadata.get_layout().get_pixel_size()[1];
    const firstCommentGap = rowBeforeFocus.get_y() - fieldInComments.get_y() - fieldInComments.get_height();
    assert(Math.abs(firstCommentGap - metadataLineHeight) <= 2,
        `The first posted comment is separated by about one small-text line (${firstCommentGap}/${metadataLineHeight})`);
    composer().grab_focus();
    await delay();
    const [, rowAfterFocus] = commentRow.compute_bounds(comments);
    assert(Math.abs(rowAfterFocus.get_y() - rowBeforeFocus.get_y()) <= 1,
        'Revealing Save does not move the comment list');
    const [, textBounds] = sentImmediately.compute_bounds(editor());
    const [, metadataBounds] = metadata.compute_bounds(editor());
    assert(textBounds.get_x() === metadataBounds.get_x() &&
        metadataBounds.get_y() - textBounds.get_y() - textBounds.get_height() <= 2,
    'Sent text and metadata share the left edge with a compact vertical gap');
    button(editor(), 'Close card').emit('clicked');
    await delay();
    assert(commentBadge()?.get_first_child() instanceof Gtk.Image &&
        commentBadge().get_last_child().get_label() === '1',
    'Posting and cancelling card edits shows the comment icon with its count on the right');
    const icon = commentBadge().get_first_child().get_gicon();
    const paintable = Gtk.IconTheme.get_for_display(window.get_display()).lookup_by_gicon(
        icon, 12, 1, Gtk.TextDirection.LTR, Gtk.IconLookupFlags.FORCE_SYMBOLIC);
    assert(icon instanceof Gio.FileIcon && icon.get_file().query_exists(null) &&
        paintable.get_file()?.equal(icon.get_file()) && paintable.get_intrinsic_width() > 0,
    'Plain symbolic comment bubble loads without falling back to a missing icon');
    await open();
    const rendered = find(editor(), w => w instanceof Gtk.Label &&
        w.has_css_class('scrumboard-comment-text'));
    assert(rendered?.get_text() === posted.text &&
        /weight (bold|700)/.test(rendered.get_layout().get_attributes().to_string()) &&
        title().text === 'Unsaved title', 'Closing preserves posted comments and reopening restores formatting');

    composer().grab_focus();
    await delay();
    composer().buffer.text = 'Retry me';
    const originalSave = store.save;
    store.save = () => { throw new Error('Simulated comment save failure'); };
    commentSave().emit('clicked');
    store.save = originalSave;
    assert(savedCard().comments.length === 1 && composer().buffer.text === 'Retry me' &&
        find(editor(), w => w instanceof Gtk.Label && w.get_visible() &&
            w.get_label().includes('Could not save comment: Simulated comment save failure')),
    'Save failure is explicit and retains the draft without adding a comment');
    commentSave().emit('clicked');
    assert(savedCard().comments.length === 2, 'Retry posts exactly one comment');

    title().grab_focus();
    composer().grab_focus();
    await delay();
    const lists = composer().buffer;
    button(editor(), 'Bullet list').emit('clicked');
    lists.insert_at_cursor('First', -1);
    lists.insert_at_cursor('\n', -1);
    lists.insert_at_cursor('Second', -1);
    assert(lists.text === '\u2022 First\n\u2022 Second', 'Bullet lists continue on Enter');
    lists.select_range(lists.get_start_iter(), lists.get_end_iter());
    button(editor(), 'Numbered list').emit('clicked');
    assert(lists.text === '1. First\n2. Second', 'Selected lines convert to a numbered list');
    lists.place_cursor(lists.get_end_iter());
    lists.insert_at_cursor('\n', -1);
    assert(lists.text.endsWith('\n3. '), 'Numbered lists increment on Enter');
    lists.insert_at_cursor('\n', -1);
    assert(lists.text === '1. First\n2. Second\n', 'An empty list item ends the list');
    commentSave().emit('clicked');
    assert(savedCard().comments[2].text === '1. First\n2. Second\n', 'List formatting survives posting');
    title().text = 'Saved title';
    button(editor(), 'Close card').emit('clicked');
    await delay();
    assert(savedCard().title === 'Saved title' && savedCard().comments.length === 3,
        'Saving other card edits preserves every posted comment');
    assert(commentBadge().get_last_child().get_label() === '3', 'Card comment count updates after more posts');
    await open();
    composer().grab_focus();
    await delay();
    composer().buffer.text = 'A newly sent comment\n'.repeat(60);
    const scroll = find(editor(), w => w.has_css_class('scrumboard-comments'))
        .get_ancestor(Gtk.ScrolledWindow);
    scroll.get_vadjustment().value = 0;
    commentSave().emit('clicked');
    const adjustment = scroll.get_vadjustment();
    await waitFor(() => adjustment.value > 0 &&
        Math.abs(adjustment.value + adjustment.page_size - adjustment.upper) <= 1,
    'Newly posted comment did not scroll into view after layout');
    assert(savedCard().comments.length === 4 && editor().get_visible() &&
        adjustment.value > 0 &&
        Math.abs(adjustment.value + adjustment.page_size - adjustment.upper) <= 1,
    'Posting saves immediately and scrolls the newly sent comment into view without saving the card ' +
        `(${savedCard().comments.length} comments; scroll ${adjustment.value}, ` +
        `page ${adjustment.page_size}, upper ${adjustment.upper})`);
    button(editor(), 'Close card').emit('clicked');
    await delay();
    await open();
    const deleteLink = () => button(editor(), 'Delete comment');
    const confirmation = () => find(editor(), w => w instanceof Gtk.Popover &&
        w.has_css_class('scrumboard-confirm-popup'));
    const row = deleteLink().get_parent();
    assert(row.get_first_child().get_next_sibling().get_next_sibling() === deleteLink() &&
        deleteLink().get_text() === 'Delete' &&
        /underline/.test(deleteLink().get_layout().get_attributes().to_string()),
    'Underlined Delete link is the third line below each comment and its metadata');
    const [, deleteBounds] = deleteLink().compute_bounds(row);
    const [, deleteInk] = deleteLink().get_layout().get_pixel_extents();
    const [deleteOffset] = deleteLink().get_layout_offsets();
    assert(Math.abs(deleteBounds.get_x() + deleteOffset + deleteInk.x + deleteInk.width -
        row.get_width()) <= 2,
    'Visible Delete text is aligned to the right edge of the comment row');
    const deletePixels = snapshotPixels(deleteLink());
    const pixels = deletePixels.get_pixels();
    for (let y = 0; y < deletePixels.get_height(); y++) {
        for (let x = 0; x < deletePixels.get_width(); x++) {
            const offset = y * deletePixels.get_rowstride() + x * deletePixels.get_n_channels();
            assert(Math.abs(pixels[offset] - pixels[offset + 1]) <= 2 &&
                Math.abs(pixels[offset + 1] - pixels[offset + 2]) <= 2,
            'Delete link renders grey rather than using the accent or destructive color');
        }
    }
    deleteLink().emit('activate-link', 'delete');
    await delay();
    assert(confirmation()?.get_visible() && savedCard().comments.length === 4 &&
        button(confirmation(), 'Cancel deletion').get_visible(),
    'Delete asks for confirmation and offers Cancel before removing anything');
    button(confirmation(), 'Cancel deletion').emit('clicked');
    await delay();
    assert(savedCard().comments.length === 4 && deleteLink().get_parent() === row,
        'Cancelling deletion preserves both the comment and its displayed row');
    deleteLink().emit('activate-link', 'delete');
    await delay();
    store.save = () => { throw new Error('Simulated comment deletion failure'); };
    button(confirmation(), 'Confirm deletion').emit('clicked');
    store.save = originalSave;
    assert(savedCard().comments.length === 4 && deleteLink().get_parent() === row &&
        confirmation().get_visible(), 'Failed deletion retains the comment and confirmation for retry');
    button(confirmation(), 'Confirm deletion').emit('clicked');
    await delay();
    assert(savedCard().comments.length === 3 && !row.get_parent() && editor().get_visible(),
        'Confirmed deletion immediately saves and removes only the selected comment');
    button(editor(), 'Close card').emit('clicked');
    await delay();
    assert(commentBadge().get_last_child().get_label() === '3',
        'Cancelling card edits does not undo comment deletion and updates the badge count');
    await open();
    assert(!find(editor(), w => w instanceof Gtk.Label &&
        w.has_css_class('scrumboard-comment-text') && w.get_text() === posted.text),
    'Deleted comment remains absent after reopening');
    while (savedCard().comments.length) {
        const section = find(editor(), w => w.has_css_class('scrumboard-comments'));
        const [, linkBounds] = deleteLink().compute_bounds(section);
        section.get_ancestor(Gtk.ScrolledWindow).get_vadjustment().value = linkBounds.get_y();
        await delay();
        deleteLink().emit('activate-link', 'delete');
        await waitFor(() => confirmation()?.get_visible(), 'Comment deletion confirmation did not open');
        button(confirmation(), 'Confirm deletion').emit('clicked');
        await delay();
    }
    assert(!deleteLink(), 'Deleting the final comment removes its displayed row');
    button(editor(), 'Close card').emit('clicked');
    await delay();
    assert(!commentBadge(), 'Deleting the final comment hides the card comment icon and count');
    await open();
    find(editor(), w => w.has_css_class('scrumboard-editor-complete')).emit('clicked');
    button(editor(), 'Close card').emit('clicked');
    await delay();
    await open();
    assert(savedCard().completed === true &&
        find(editor(), w => w.has_css_class('scrumboard-editor-complete')).has_css_class('completed'),
    'Completion survives cancelling other card edits and reopening Card Details');
    print('Comment tests passed');
}

const loop = new GLib.MainLoop(null, false);
let failure = null;
GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
    run().catch(error => failure = error).finally(() => loop.quit());
    return GLib.SOURCE_REMOVE;
});
loop.run();
window.destroy();
file.delete(null);
root.delete(null);
if (failure)
    throw failure;
