import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {createWorkspace} from '../board.js';
import {BoardStore} from '../store.js';

if (ARGV[0] === '--child') {
    const root = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'scrumboard']));
    const store = new BoardStore();
    try {
        root.make_directory(null);
        root.set_attribute_uint32('unix::mode', 0o755, Gio.FileQueryInfoFlags.NONE, null);
        store.save(createWorkspace('permissions'));
        const mode = root.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
            .get_attribute_uint32('unix::mode') & 0o777;
        if (mode !== 0o700)
            throw new Error(`Boardwalk data directory permissions are ${mode.toString(8)}, not 700.`);
    } finally {
        if (store.file.query_exists(null))
            store.file.delete(null);
        if (root.query_exists(null))
            root.delete(null);
    }
} else {
    const temporary = Gio.File.new_for_path(GLib.dir_make_tmp('boardwalk-data-XXXXXX'));
    try {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDERR_PIPE});
        launcher.setenv('GIO_USE_VFS', 'local', true);
        launcher.setenv('XDG_DATA_HOME', temporary.get_path(), true);
        const process = launcher.spawnv(['gjs', '-m', Gio.File.new_for_uri(import.meta.url).get_path(), '--child']);
        const [, , stderr] = process.communicate_utf8(null, null);
        if (!process.get_successful())
            throw new Error(`Storage permissions check failed: ${stderr}`);
    } finally {
        temporary.delete(null);
    }
    print('Storage permissions test passed');
}
