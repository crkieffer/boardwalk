import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {BoardStore, createBoardWindow} from '../boardWindow.js';

Adw.init();
const schemaDirectory = Gio.File.new_for_uri(import.meta.url)
    .get_parent().get_parent().get_child('schemas').get_path();
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDirectory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('scrumboard-pin-test-XXXXXX'));
const window = createBoardWindow(null, settings, new BoardStore(directory.get_child('board.json')));
const manager = Adw.StyleManager.get_default();
const previousScheme = manager.color_scheme;
const animations = Gtk.Settings.get_default().gtk_enable_animations;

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

function settle() {
    const until = GLib.get_monotonic_time() + 200000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

try {
    Gtk.Settings.get_default().gtk_enable_animations = false;
    window.present();
    const pin = find(window, widget => widget.has_css_class('scrumboard-pin'));
    for (const scheme of [Adw.ColorScheme.FORCE_LIGHT, Adw.ColorScheme.FORCE_DARK]) {
        manager.color_scheme = scheme;
        pin.active = false;
        settle();
        const normal = pin.get_child().get_color();
        pin.active = true;
        settle();
        const pinned = pin.get_child().get_color();
        if (['red', 'green', 'blue', 'alpha'].some(channel =>
            Math.abs(normal[channel] - pinned[channel]) > 0.01))
            throw new Error('Pinning must preserve the window pin icon foreground color');
        if (!settings.get_boolean('pinned'))
            throw new Error('The pin must still update its setting');
    }
    print('Window pin tests passed');
} finally {
    window.destroy();
    manager.color_scheme = previousScheme;
    Gtk.Settings.get_default().gtk_enable_animations = animations;
    directory.delete(null);
}
