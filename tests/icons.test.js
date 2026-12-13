import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';

import {activeBoard, addCard, addList, createWorkspace} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {COMMENT_ICON} from '../comments.js';
import {HELP} from '../helpContent.js';
import {boardwalkArtwork, appIcon, scrumboardIcon} from '../icons.js';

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

function settleLayout() {
    const until = GLib.get_monotonic_time() + 400000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
function checkHelpIcons(nodes) {
    for (const node of nodes) {
        assert(appIcon(node.icon).get_file().query_exists(null), `Help icon ${node.icon} exists`);
        for (const [, , icon] of node.sections ?? []) {
            if (icon)
                assert(appIcon(icon).get_file().query_exists(null), `Help section icon ${icon} exists`);
        }
        checkHelpIcons(node.children ?? []);
    }
}
checkHelpIcons(HELP);
const assets = root.resolve_relative_path('icons/lucide');
const files = assets.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
const gallery = new Gtk.Box({spacing: 4, margin_top: 8, margin_bottom: 8});
const icons = [];
try {
    for (let info; (info = files.next_file(null));) {
        const name = info.get_name();
        if (!/-symbolic\.svg$/.test(name))
            continue;
        const image = new Gtk.Image({
            gicon: new Gio.FileIcon({file: assets.get_child(name)}), pixel_size: 16,
        });
        icons.push(image);
        gallery.append(image);
    }
} finally {
    files.close(null);
}
const boardIcon = new Gtk.Image({gicon: scrumboardIcon(), pixel_size: 16});
icons.push(boardIcon);
gallery.append(boardIcon);
const artwork = new Gtk.Image({gicon: boardwalkArtwork(), pixel_size: 64});
icons.push(artwork);
gallery.append(artwork);
const preview = new Adw.Window({content: gallery});
const manager = Adw.StyleManager.get_default();
const originalScheme = manager.color_scheme;
try {
    preview.present();
    for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
        manager.color_scheme = scheme;
        settleLayout();
        for (const image of icons) {
            const paintable = Gtk.IconTheme.get_for_display(preview.get_display()).lookup_by_gicon(
                image.get_gicon(), image.pixel_size, 1, Gtk.TextDirection.NONE, 0);
            assert(paintable.get_file()?.equal(image.get_gicon().get_file()),
                'Each bundled icon resolves as its own symbolic SVG, not a missing-icon fallback');
            const snapshot = Gtk.Snapshot.new();
            Gtk.WidgetPaintable.new(image).snapshot(snapshot, image.get_width(), image.get_height());
            const texture = preview.get_renderer().render_texture(snapshot.to_node(), null);
            const pixels = GdkPixbuf.Pixbuf.new_from_stream(
                Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
            const data = pixels.get_pixels();
            if (image.get_gicon().get_file().get_basename() === 'ellipsis-symbolic.svg') {
                const backgroundPixel = pixels.get_rowstride() + pixels.get_n_channels() + 3;
                assert(data[backgroundPixel] < 10, 'The three-dot icon background remains transparent');
            }
            if (image === boardIcon) {
                const hasInk = (start, end) => {
                    for (let y = start; y < end; y++) {
                        for (let x = 0; x < pixels.get_width(); x++) {
                            if (data[y * pixels.get_rowstride() + x * pixels.get_n_channels() + 3] >= 64)
                                return true;
                        }
                    }
                    return false;
                };
                assert(hasInk(2, 8) && hasInk(9, pixels.get_height()),
                    'The panel icon shows a walking figure at 16px');
                const bottomLeft = (pixels.get_height() - 2) * pixels.get_rowstride() +
                    pixels.get_n_channels() + 3;
                assert(data[bottomLeft] < 10, 'The panel icon has no boardwalk beneath the walker');
            }
            const foreground = image.get_color();
            let visible = false;
            for (let y = 0; y < pixels.get_height(); y++) {
                for (let x = 0; x < pixels.get_width(); x++) {
                    const offset = y * pixels.get_rowstride() + x * pixels.get_n_channels();
                    if (data[offset + 3] < 64)
                        continue;
                    visible = true;
                    assert([foreground.red, foreground.green, foreground.blue].every((channel, index) =>
                        Math.abs(data[offset + index] - channel * 255) < 10),
                    'Bundled icons follow the foreground color in light and dark mode');
                }
            }
            assert(visible, `${image.get_gicon().get_file().get_basename()} renders visible strokes ` +
                `(${image.get_width()}x${image.get_height()}, ${pixels.get_width()}x${pixels.get_height()})`);
        }
    }
} finally {
    preview.destroy();
    manager.color_scheme = originalScheme;
}

const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-icons-XXXXXX'));
const file = directory.get_child('board.json');
const store = new BoardStore(file);
const workspace = createWorkspace('icons');
addList(activeBoard(workspace), 'list', 'List');
addCard(activeBoard(workspace), 'list', 'card', 'Card');
Object.assign(activeBoard(workspace).lists[0].cards[0], {
    completed: true, description: 'Description', dueDate: '2026-11-12',
    checklist: [{id: 'item', title: 'Item', completed: true}],
    attachments: [{
        id: GLib.uuid_string_random(), name: 'notes.txt', contentType: 'text/plain',
        addedAt: new Date().toISOString(),
    }],
    comments: [{
        id: 'comment', author: 'Tester', text: 'Comment', formats: [],
        createdAt: new Date().toISOString(),
    }],
});
store.save(workspace);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(root.get_child('schemas').get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
settings.set_boolean('pinned', false);
let window;
try {
    window = createBoardWindow(null, settings, store);
    window.present();
    settleLayout();
    for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
        manager.color_scheme = scheme;
        settleLayout();
        for (const tooltip of ['New board', 'New note', 'Add list', 'Add card', 'Larger text']) {
            const button = find(window, w => w instanceof Gtk.Button && w.tooltip_text === tooltip);
            const snapshot = Gtk.Snapshot.new();
            Gtk.WidgetPaintable.new(button).snapshot(snapshot, button.get_width(), button.get_height());
            const texture = window.get_renderer().render_texture(snapshot.to_node(), null);
            const pixels = GdkPixbuf.Pixbuf.new_from_stream(
                Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
            const data = pixels.get_pixels();
            const alpha = (x, y) => data[y * pixels.get_rowstride() + x * pixels.get_n_channels() + 3];
            assert(button.has_css_class('scrumboard-plus') && alpha(1, 1) < 10 &&
                alpha(3, Math.floor(pixels.get_height() / 2)) > 10,
            `${tooltip} has a rounded gray background in light and dark mode`);
        }
        const complete = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'Mark incomplete');
        const completedSnapshot = Gtk.Snapshot.new();
        Gtk.WidgetPaintable.new(complete).snapshot(completedSnapshot, complete.get_width(), complete.get_height());
        const completedTexture = window.get_renderer().render_texture(completedSnapshot.to_node(), null);
        const completedPixels = GdkPixbuf.Pixbuf.new_from_stream(
            Gio.MemoryInputStream.new_from_bytes(completedTexture.save_to_png_bytes()), null);
        let green = 0;
        let white = 0;
        for (let y = 0; y < completedPixels.get_height(); y++) {
            for (let x = 0; x < completedPixels.get_width(); x++) {
                const offset = y * completedPixels.get_rowstride() + x * completedPixels.get_n_channels();
                const [r, g, b, a] = completedPixels.get_pixels().slice(offset, offset + 4);
                if (a > 200 && g > r + 30 && g > b + 30)
                    green++;
                if (a > 200 && r > 190 && g > 200 && b > 190)
                    white++;
            }
        }
        assert(green > 20 && white > 3,
            `Completed cards show a visible white check on a green circle in both themes (${green}, ${white})`);
        const snapshot = Gtk.Snapshot.new();
        Gtk.WidgetPaintable.new(window).snapshot(snapshot, window.get_width(), window.get_height());
        const texture = window.get_renderer().render_texture(snapshot.to_node(), null);
        const pixels = GdkPixbuf.Pixbuf.new_from_stream(
            Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
        const colorAt = (x, y) => {
            const offset = Math.floor(y) * pixels.get_rowstride() + Math.floor(x) * pixels.get_n_channels();
            return [...pixels.get_pixels().slice(offset, offset + 3)];
        };
        const mainHeader = find(window, w => w.tooltip_text === 'Hide boards').get_ancestor(Adw.HeaderBar);
        const [, mainBounds] = mainHeader.compute_bounds(window);
        const mainColor = colorAt(mainBounds.get_x() + mainBounds.get_width() / 2, mainBounds.get_y() + 4);
        const sidebarHeader = find(window, w => w.has_css_class('scrumboard-sidebar-header'));
        const [, sidebarBounds] = sidebarHeader.compute_bounds(window);
        const sidebarColor = colorAt(sidebarBounds.get_x() + sidebarBounds.get_width() / 2, sidebarBounds.get_y() + 4);
        assert(sidebarColor.every((channel, index) => Math.abs(channel - mainColor[index]) <= 2),
            `Sidebar and main headers match in light and dark mode (${sidebarColor} / ${mainColor})`);
        for (const tooltip of ['New board', 'New note']) {
            const section = find(window, w => w.tooltip_text === tooltip).get_parent();
            const sectionSnapshot = Gtk.Snapshot.new();
            Gtk.WidgetPaintable.new(section).snapshot(sectionSnapshot, section.get_width(), section.get_height());
            const viewport = new Graphene.Rect();
            viewport.init(0, 0, section.get_width(), section.get_height());
            const sectionTexture = window.get_renderer().render_texture(sectionSnapshot.to_node(), viewport);
            const sectionPixels = GdkPixbuf.Pixbuf.new_from_stream(
                Gio.MemoryInputStream.new_from_bytes(sectionTexture.save_to_png_bytes()), null);
            const offset = Math.floor(sectionPixels.get_height() / 2) * sectionPixels.get_rowstride() +
                10 * sectionPixels.get_n_channels() + 3;
            assert(sectionPixels.get_pixels()[offset] < 10,
                `${tooltip} header has no background in light or dark mode (${sectionPixels.get_pixels()[offset]}, ` +
                    `${sectionPixels.get_width()}x${sectionPixels.get_height()})`);
        }
    }
    manager.color_scheme = originalScheme;
    settleLayout();
    const edit = find(window, w => w instanceof Gtk.Button && w.tooltip_text === 'Edit card');
    const card = edit.get_ancestor(Gtk.Frame);
    const circle = find(card, w => w instanceof Gtk.DrawingArea && w.has_css_class('scrumboard-complete-circle'));
    const circleSnapshot = Gtk.Snapshot.new();
    Gtk.WidgetPaintable.new(circle).snapshot(circleSnapshot, circle.get_width(), circle.get_height());
    const circleTexture = window.get_renderer().render_texture(circleSnapshot.to_node(), null);
    const circlePixels = GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(circleTexture.save_to_png_bytes()), null);
    const center = Math.floor(circlePixels.get_height() / 2) * circlePixels.get_rowstride() +
        Math.floor(circlePixels.get_width() / 2) * circlePixels.get_n_channels() + 3;
    assert(circlePixels.get_pixels()[center] > 200, 'Completed-card circle is filled');
    for (const name of ['check', 'clock', 'text-align-left', 'list-checks', 'paperclip']) {
        assert(find(card, w => w instanceof Gtk.Image && w.get_gicon()?.equal(appIcon(name))),
            `On-card ${name} icon uses the shared outline set`);
    }
    assert(find(card, w => w instanceof Gtk.Image && w.get_gicon()?.equal(COMMENT_ICON)),
        'On-card comment bubble uses the shared outline set');
    for (const [tooltip, name] of [['Board menu', 'dots-three'], ['List actions', 'dots-three'],
        ['Add list', 'plus'],
        ['Keep above other windows', 'push-pin'],
        ['Add card', 'plus'], ['Scroll up', 'caret-up'], ['Scroll down', 'caret-down']]) {
        const control = find(window, w => w instanceof Gtk.Button && w.tooltip_text === tooltip);
        assert(control?.get_child().get_gicon()?.equal(appIcon(name)),
            `${tooltip} uses its bundled outline icon`);
        if (name === 'dots-three')
            assert(control.has_css_class('scrumboard-dots-button'),
                `${tooltip} has no GTK button background`);
    }
    edit.emit('clicked');
    settleLayout();
    const editor = find(window, w => w.has_css_class('scrumboard-editor-content'));
    for (const [caption, name] of [['Title', 'pencil-simple'], ['Description', 'text-align-left'],
        ['Dates', 'calendar'], ['Checklist', 'list'], ['Labels', 'tag'], ['Attachments', 'paperclip']]) {
        const heading = find(editor, w => w instanceof Gtk.Label &&
            w.get_label() === caption && w.has_css_class('heading'));
        assert(heading?.get_prev_sibling().get_gicon()?.equal(appIcon(name)),
            `${caption} editor heading uses the bundled outline icon`);
    }
    const check = find(editor, w => w instanceof Gtk.CheckButton &&
        w.tooltip_text === 'Complete checklist item');
    try {
        for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
            manager.color_scheme = scheme;
            for (const active of [false, true]) {
                check.set_active(active);
                settleLayout();
                const indicator = check.get_first_child();
                const [measured, bounds] = indicator.compute_bounds(check);
                assert(measured && bounds.get_width() === 24 && bounds.get_height() === 24,
                    'Interactive checkbox indicators match the 24px plus/minus controls');
                const snapshot = Gtk.Snapshot.new();
                Gtk.WidgetPaintable.new(indicator).snapshot(snapshot,
                    bounds.get_width(), bounds.get_height());
                const texture = window.get_renderer().render_texture(snapshot.to_node(), null);
                const pixels = GdkPixbuf.Pixbuf.new_from_stream(
                    Gio.MemoryInputStream.new_from_bytes(texture.save_to_png_bytes()), null);
                const data = pixels.get_pixels();
                const alphaAt = (x, y) =>
                    data[y * pixels.get_rowstride() + x * pixels.get_n_channels() + 3];
                assert(alphaAt(0, 0) < 10 && alphaAt(23, 0) < 10 &&
                    alphaAt(0, 23) < 10 && alphaAt(23, 23) < 10 &&
                    alphaAt(12, 2) < 10 && alphaAt(2, 12) < 10,
                'Checkboxes have transparent interiors rather than filled backgrounds');
                const foreground = check.get_color();
                let marked = false;
                for (let y = 0; y < pixels.get_height(); y++) {
                    for (let x = 0; x < pixels.get_width(); x++) {
                        const offset = y * pixels.get_rowstride() + x * pixels.get_n_channels();
                        if (data[offset + 3] < 64)
                            continue;
                        assert([foreground.red, foreground.green, foreground.blue].every((channel, index) =>
                            Math.abs(data[offset + index] - channel * 255) < 10),
                        'Checkbox checkmarks remain monochrome rather than accent-colored');
                        if (x >= pixels.get_width() / 4 && x < pixels.get_width() * 3 / 4 &&
                            y >= pixels.get_height() / 4 && y < pixels.get_height() * 3 / 4)
                            marked = true;
                    }
                }
                assert(marked === active,
                    'Checkboxes show a fine checkmark only when selected');
            }
        }
    } finally {
        manager.color_scheme = originalScheme;
    }
} finally {
    window?.destroy();
    file.delete(null);
    directory.delete(null);
}
print(`Icon tests passed (${icons.length} SVGs in light/dark mode)`);
