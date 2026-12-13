import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {BoardStore, createApplication} from '../boardWindow.js';

Adw.init();
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('boardwalk-quit-XXXXXX'));
const schemaDirectory = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('schemas');
const source = Gio.SettingsSchemaSource.new_from_directory(schemaDirectory.get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: source.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const application = createApplication(settings, new BoardStore(directory.get_child('board.json')));
if (!application.register(null) || application.get_is_remote())
    throw new Error('Run this test in an isolated D-Bus session.');
application.activate();
const window = application.get_active_window();
let closeRequests = 0;
window.connect('close-request', () => {
    closeRequests++;
    return true;
});
try {
    await new Promise((resolve, reject) => {
        Gio.DBus.session.call('org.gnome.Shell.Extensions.Scrumboard',
            '/org/gnome/Shell/Extensions/Scrumboard', 'org.gtk.Actions', 'Activate',
            new GLib.Variant('(sava{sv})', ['quit', [], {}]), null,
            Gio.DBusCallFlags.NO_AUTO_START, -1, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            });
    });
    if (closeRequests !== 1 || !application.get_active_window())
        throw new Error('D-Bus quit must honor a rejected close request.');
} finally {
    window.destroy();
    directory.delete(null);
}
print('D-Bus quit test passed');
