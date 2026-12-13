import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
const read = file => new TextDecoder().decode(file.load_contents(null)[1]);
const metadata = JSON.parse(read(root.get_child('metadata.json')));
assert(metadata.uuid === 'boardwalk@crk', 'Extension UUID is boardwalk@crk');
const readme = read(root.get_child('README.md'));
const command = readme.match(/gnome-extensions pack --force \\\n([\s\S]*?)--out-dir=\/tmp \./);
assert(command, 'README contains the extension packaging command');
const sources = [...command[1].matchAll(/--extra-source=([^\s\\]+)/g)]
    .map(match => `--extra-source=${match[1]}`);
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('boardwalk-package-XXXXXX'));
const archive = directory.get_child('boardwalk@crk.shell-extension.zip');

function run(argv) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    launcher.set_cwd(root.get_path());
    const process = launcher.spawnv(argv);
    const [, stdout, stderr] = process.communicate_utf8(null, null);
    assert(process.get_successful(), `${argv[0]} failed: ${stderr}`);
    return stdout;
}

try {
    run(['gnome-extensions', 'pack', '--force', ...sources, `--out-dir=${directory.get_path()}`, '.']);
    const files = new Set(run(['unzip', '-Z', '-1', archive.get_path()]).trim().split('\n'));
    for (const asset of [
        'window.css', 'header-images/sources.json',
        'schemas/org.gnome.shell.extensions.scrumboard.gschema.xml',
    ])
        assert(files.has(asset), `Package includes ${asset}`);
    for (const path of files) {
        assert(!/^(?:tests|boardwalk-proposals|\.git|graphify-out)(?:\/|$)/.test(path) &&
            path !== 'schemas/gschemas.compiled',
        `Package excludes development files and compiled schemas: ${path}`);
    }

    for (const path of files) {
        if (!path.endsWith('.js'))
            continue;
        const file = root.resolve_relative_path(path);
        const imports = read(file).matchAll(/(?:import|export)\s+(?:[^;'"]*?\s+from\s*)?['"](\.[^'"]+)['"]/gs);
        for (const match of imports) {
            const dependency = file.get_parent().resolve_relative_path(match[1]);
            const relative = root.get_relative_path(dependency);
            assert(relative && files.has(relative), `${path} requires missing ${match[1]}`);
        }
    }
} finally {
    if (archive.query_exists(null))
        archive.delete(null);
    directory.delete(null);
}
print('Packaging test passed');
