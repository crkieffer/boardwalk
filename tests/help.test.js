import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addBoard, addList, addNote, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {HELP, helpTopics, searchHelp} from '../helpContent.js';
import {fillPreferencesWindow} from '../prefsView.js';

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

function settle(ms = 400) {
    const until = GLib.get_monotonic_time() + ms * 1000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

assert(helpTopics().length > 10, 'Help has topics');
assert(searchHelp('checklist').length > 0, 'Search finds checklist topics');
assert(searchHelp('zzzqqq').length === 0, 'Search returns nothing for gibberish');
assert(HELP.length > 0, 'Help tree exists');
const boardCreation = helpTopics().find(({node}) => node.id === 'boards-create').node;
assert(boardCreation.sections.some(([heading, text]) => heading === 'Clone existing board' &&
    text.includes('active list names') && text.includes('archived lists')) &&
    searchHelp('Basic SCRUM Next sprint Code review').length > 0,
'Help explains board cloning and provides searchable template details');
assert(searchHelp('enchant-2 en_US').length > 0 &&
    searchHelp('comments checklist text').length > 0,
'Help covers spell checking requirements and what search includes');

const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-help-XXXXXX'));
const store = new BoardStore(directory.get_child('board.json'));
const workspace = createWorkspace('help');
addList(activeBoard(workspace), 'list', 'List');
const activeBoardId = workspace.activeBoardId;
addBoard(workspace, 'help-board', 'Board title', 'Board description');
workspace.activeBoardId = activeBoardId;
addNote(workspace, 'help-note', 'Note title', 'Note description');
addNote(workspace, 'plain-note', 'Plain note');
store.save(workspace);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(root.get_child('schemas').get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
settings.set_boolean('pinned', false);
const window = createBoardWindow(null, settings, store);
try {
    window.present();
    settle();
    const boardRow = find(window, w => w instanceof Gtk.ListBox &&
        w.get_row_at_index(1)?.boardId === 'help-board').get_row_at_index(1);
    const noteRow = find(window, w => w instanceof Gtk.ListBox &&
        w.get_row_at_index(0)?.noteId === 'help-note').get_row_at_index(0);
    const plainBoardRow = boardRow.get_parent().get_row_at_index(0);
    const plainNoteRow = noteRow.get_parent().get_row_at_index(1);
    for (const scale of [0.8, 1, 1.4]) {
        settings.set_double('text-scale', scale);
        settle();
        for (const [row, titleText, tooltip] of [
            [boardRow, 'Board title', 'Board actions'],
            [plainBoardRow, 'My Board', 'Board actions'],
            [noteRow, 'Note title', 'Note actions'],
            [plainNoteRow, 'Plain note', 'Note actions'],
        ]) {
            const title = find(row, w => w instanceof Gtk.Label && w.get_label() === titleText);
            const actions = find(row, w => w instanceof Gtk.Button && w.tooltip_text === tooltip);
            const [titlePositioned, titleBounds] = title.compute_bounds(row);
            const [iconPositioned, iconBounds] = actions.get_child().compute_bounds(row);
            const [, offsetY] = title.get_layout_offsets();
            const [ink] = title.get_layout().get_pixel_extents();
            const titleCenter = titleBounds.get_y() + offsetY + ink.y + ink.height / 2;
            const iconCenter = iconBounds.get_y() + iconBounds.get_height() / 2;
            assert(titlePositioned && iconPositioned && Math.abs(titleCenter - iconCenter) <= 2,
                `${tooltip} visible dots align with "${titleText}" at ${scale * 100}% ` +
                `(difference: ${Math.abs(titleCenter - iconCenter)}px)`);
        }
    }
    settings.set_double('text-scale', 1);
    settle();
    for (const [row, tooltip, menuLabel] of [
        [boardRow, 'Board actions', 'Rename board'],
        [noteRow, 'Note actions', 'Rename note'],
    ]) {
        const actions = find(row, w => w instanceof Gtk.Button && w.tooltip_text === tooltip);
        actions.emit('clicked');
        const menu = find(actions, w => w instanceof Gtk.Popover);
        assert(menu?.get_visible() && find(menu, w => w instanceof Gtk.Label && w.label === menuLabel),
            `${tooltip} still opens its menu`);
        menu.popdown();
        settle();
    }
    const boardMenu = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'Board menu');
    boardMenu.emit('clicked');
    const menu = find(boardMenu, w => w instanceof Gtk.Popover);
    assert(!find(menu, w => w instanceof Gtk.Label && w.label === 'About Boardwalk'),
        'The list menu does not contain About');
    menu.popdown();
    const button = find(window, w => w instanceof Gtk.ToggleButton && w.tooltip_text === 'Help');
    const aboutButton = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'About Boardwalk');
    assert(button && aboutButton && button.get_next_sibling() === aboutButton,
        'About button is next to Help');
    assert(aboutButton.get_child().get_gicon().get_file().get_basename() === 'info-symbolic.svg',
        'About uses the bundled information icon');
    assert(window.get_icon_name() === 'scrumboard-symbolic' &&
        Gtk.IconTheme.get_for_display(window.get_display()).has_icon(window.get_icon_name()),
    'The window uses the panel walking-person icon');
    const brandIcon = find(window, w => w instanceof Gtk.Image &&
        w.get_gicon()?.get_file?.().get_basename() === 'scrumboard-symbolic.svg');
    let brandHeader = brandIcon;
    while (brandHeader && !(brandHeader instanceof Adw.HeaderBar))
        brandHeader = brandHeader.get_parent();
    assert(brandHeader?.get_title_widget()?.has_css_class('scrumboard-sidebar-brand') &&
        brandIcon.get_next_sibling()?.get_label() === 'Boardwalk',
    'The walking-person icon and Boardwalk title appear together in the sidebar header');
    aboutButton.emit('clicked');
    settle();
    const topLevels = Gtk.Window.get_toplevels();
    let about = null;
    for (let i = 0; i < topLevels.get_n_items(); i++) {
        const candidate = topLevels.get_item(i);
        if (candidate instanceof Adw.Window && candidate.get_transient_for() === window &&
            candidate.get_title() === 'About Boardwalk')
            about = candidate;
    }
    const [, metadataBytes] = root.get_child('metadata.json').load_contents(null);
    const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
    assert(about?.get_visible() && find(about, w => w instanceof Gtk.Label &&
        w.get_label() === metadata['version-name']),
    'About displays the current version and detailed artwork');
    assert(find(about, w => w instanceof Gtk.Label &&
        w.get_label() === 'A flexible workspace to organise projects, track tasks, and keep notes together in one window.'),
    'About describes Boardwalk as a general workspace');
    const legal = find(about, w => w instanceof Gtk.Label &&
        w.get_label().includes('GNU General Public License, version 3 or later'));
    assert(legal?.get_mapped() && !find(about, w => w instanceof Gtk.MenuButton ||
        w instanceof Gtk.Expander || w instanceof Gtk.Popover),
    'About displays the license without expandable menus');
    const [, legalBounds] = legal.compute_bounds(about);
    assert(Math.abs(legalBounds.get_x() + legalBounds.get_width() / 2 - about.get_width() / 2) <= 2 &&
        legalBounds.get_y() > about.get_height() / 2,
    'About license is centered near the bottom of the window');
    const aboutImage = find(about, w => w instanceof Gtk.Image &&
        w.get_gicon()?.get_file?.().get_basename() === 'scrumboard-symbolic.svg');
    const manager = Adw.StyleManager.get_default();
    const originalScheme = manager.color_scheme;
    try {
        for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
            manager.color_scheme = scheme;
            settle();
            assert(aboutImage?.get_mapped(), 'About artwork is visible');
            const snapshot = Gtk.Snapshot.new();
            Gtk.WidgetPaintable.new(aboutImage).snapshot(snapshot, aboutImage.get_width(), aboutImage.get_height());
            const texture = about.get_renderer().render_texture(snapshot.to_node(), null);
            const pixels = GdkPixbuf.Pixbuf.new_from_stream(
                Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
            const data = pixels.get_pixels();
            const foreground = aboutImage.get_color();
            let visible = false;
            for (let y = 0; y < pixels.get_height(); y++) {
                for (let x = 0; x < pixels.get_width(); x++) {
                    const offset = y * pixels.get_rowstride() + x * pixels.get_n_channels();
                    if (data[offset + 3] < 128)
                        continue;
                    visible = true;
                    assert([foreground.red, foreground.green, foreground.blue].every((channel, index) =>
                        Math.abs(data[offset + index] - channel * 255) < 10),
                    `About artwork follows the theme foreground: ` +
                    `${data.slice(offset, offset + 4)} vs ${foreground.to_string()}`);
                }
            }
            assert(visible, 'About artwork renders visible strokes');
        }
    } finally {
        manager.color_scheme = originalScheme;
    }
    about.destroy();
    assert(button, 'Help button exists');
    button.active = true;
    settle();
    assert(find(window, w => w instanceof Gtk.SearchEntry && w.get_mapped()), 'Help view is shown');
    const headingImage = find(window, w => w instanceof Gtk.Image && w.has_css_class('scrumboard-help-heading-icon'));
    assert(headingImage.get_pixel_size() === 64 &&
        headingImage.get_gicon().get_file().get_basename() === 'scrumboard-symbolic.svg',
    'The Help overview shows the detailed boardwalk artwork');
    const entries = [];
    find(window, w => (w instanceof Gtk.SearchEntry && entries.push(w), false));
    entries.at(-1).text = 'checklist';
    settle();
    assert(headingImage.get_pixel_size() === 26, 'Search results use their normal-sized icon');
    entries.at(-1).text = '';
    settle();
    assert(headingImage.get_pixel_size() === 64, 'Clearing search restores the overview artwork');
    button.active = false;
    settle();
    assert(!find(window, w => w instanceof Gtk.SearchEntry && w.get_mapped() && entries.at(-1) === w),
        'Help hides again');
    const zoomIn = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'Larger text');
    const zoomReset = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'Reset text size');
    const prefs = new Adw.PreferencesWindow();
    fillPreferencesWindow(prefs, settings);
    const scaleControl = find(prefs, w => w instanceof Gtk.SpinButton);
    assert(scaleControl && scaleControl.get_value() === 100, 'Preferences show the saved text size');
    scaleControl.set_value(130);
    assert(settings.get_double('text-scale') === 1.3 && zoomReset.label === '130%',
        'Changing preferences updates the board');
    zoomReset.emit('clicked');
    assert(scaleControl.get_value() === 100, 'Changing the board updates preferences');
    scaleControl.set_value(80);
    assert(settings.get_double('text-scale') === 0.8 && zoomReset.label === '80%',
        'The minimum text size can be selected in preferences');
    scaleControl.set_value(160);
    prefs.destroy();
    const reopenedSettings = new Gio.Settings({
        settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
    });
    const reopenedPrefs = new Adw.PreferencesWindow();
    fillPreferencesWindow(reopenedPrefs, reopenedSettings);
    assert(find(reopenedPrefs, w => w instanceof Gtk.SpinButton).get_value() === 160,
        'Preferences reopen with the saved size');
    reopenedPrefs.destroy();
    zoomReset.emit('clicked');
    settle();
    const originalDpi = Gtk.Settings.get_default().gtk_xft_dpi;
    const originalSize = window.get_pango_context().get_font_description().get_size();
    zoomIn.emit('clicked');
    settle();
    assert(zoomReset.label === '110%', 'Larger text raises the scale');
    assert(Gtk.Settings.get_default().gtk_xft_dpi === originalDpi &&
        window.get_pango_context().get_font_description().get_size() > originalSize,
    'Scale enlarges the window font without overriding system DPI');
    zoomReset.emit('clicked');
    assert(zoomReset.label === '100%', 'Reset restores 100%');
} finally {
    window.destroy();
}
print('help tests passed');
