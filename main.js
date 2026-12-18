import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {createApplication} from './boardWindow.js';

function main() {
    const directory = Gio.File.new_for_uri(import.meta.url).get_parent().get_path();
    const source = Gio.SettingsSchemaSource.new_from_directory(
        GLib.build_filenamev([directory, 'schemas']),
        Gio.SettingsSchemaSource.get_default(), false);
    const schema = source.lookup('org.gnome.shell.extensions.scrumboard', false);
    if (!schema)
        throw new Error('Boardwalk settings are missing. Run glib-compile-schemas schemas first.');
    const settings = new Gio.Settings({settings_schema: schema});
    return createApplication(settings).run([System.programInvocationName, ...ARGV]);
}

main();
