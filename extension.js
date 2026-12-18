import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {scrumboardIcon} from './icons.js';

const APP_ID = 'org.gnome.Shell.Extensions.Scrumboard';

export default class ScrumboardExtension extends Extension {
    enable() {
        this._cancellable = new Gio.Cancellable();
        this._launchPending = false;
        this._placedWindows = new WeakSet();
        this._processes = new Set();
        this._settings = this.getSettings();
        this._button = new PanelMenu.Button(0.0, this.metadata.name, true);
        this._button.add_style_class_name('scrumboard-panel-button');
        this._button.add_child(new St.Icon({
            gicon: scrumboardIcon(),
            style_class: 'system-status-icon',
        }));
        this._buttonPressId = this._button.connect('button-press-event', () => {
            this._openBoard();
            return Clutter.EVENT_STOP;
        });
        this._buttonTouchId = this._button.connect('touch-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.TOUCH_END)
                this._openBoard();
            return Clutter.EVENT_STOP;
        });
        this._buttonKeyId = this._button.connect('key-press-event', (_actor, event) => {
            const key = event.get_key_symbol();
            if (key === Clutter.KEY_Return || key === Clutter.KEY_space) {
                this._openBoard();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        Main.panel.addToStatusArea(this.uuid, this._button);

        this._mapId = global.window_manager.connect('map', (_manager, actor) => {
            const window = actor.meta_window;
            if (!this._isBoard(window))
                return;

            this._launchPending = false;
            if (!this._placedWindows.has(window)) {
                this._placedWindows.add(window);
                const area = Main.layoutManager.getWorkAreaForMonitor(window.get_monitor());
                const frame = window.get_frame_rect();
                const width = Math.min(frame.width, area.width - 32);
                const height = Math.min(frame.height, area.height - 32);
                window.move_resize_frame(false,
                    area.x + area.width - width - 16, area.y + 16, width, height);
            }
            this._applyPin(window);
        });
        this._pinId = this._settings.connect('changed::pinned', () => {
            this._boardWindows().forEach(window => this._applyPin(window));
        });
        this._boardWindows().forEach(window => this._applyPin(window));
    }

    _isBoard(window) {
        return !!window && window.get_gtk_application_id() === APP_ID;
    }

    _boardWindows() {
        return global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => this._isBoard(window));
    }

    _applyPin(window) {
        if (this._settings.get_boolean('pinned'))
            window.make_above();
        else
            window.unmake_above();
    }

    _openBoard() {
        const existing = this._boardWindows()[0];
        if (existing) {
            existing.activate(global.get_current_time());
            return;
        }
        if (this._launchPending)
            return;
        try {
            if (!GLib.find_program_in_path('gjs'))
                throw new Error('The gjs executable was not found.');
            const process = Gio.Subprocess.new(['gjs', '-m', `${this.path}/main.js`],
                Gio.SubprocessFlags.NONE);
            const processes = this._processes;
            const cancellable = this._cancellable;
            this._launchPending = true;
            processes.add(process);
            process.wait_check_async(cancellable, (subprocess, result) => {
                processes.delete(subprocess);
                if (cancellable.is_cancelled())
                    return;
                this._launchPending = false;
                try {
                    subprocess.wait_check_finish(result);
                } catch (error) {
                    this._reportLaunchError(error);
                }
            });
        } catch (error) {
            this._reportLaunchError(error);
        }
    }

    _reportLaunchError(error) {
        console.error(`Boardwalk: ${error.message}`);
        Main.notifyError('Boardwalk', `Could not run the board: ${error.message}`);
    }

    disable() {
        this._cancellable.cancel();
        this._cancellable = null;
        if (this._mapId)
            global.window_manager.disconnect(this._mapId);
        this._mapId = null;
        if (this._pinId)
            this._settings.disconnect(this._pinId);
        this._pinId = null;

        Gio.DBus.session.call(APP_ID, '/org/gnome/Shell/Extensions/Scrumboard',
            'org.gtk.Actions', 'Activate', new GLib.Variant('(sava{sv})', ['quit', [], {}]),
            null, Gio.DBusCallFlags.NO_AUTO_START, -1, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                } catch (error) {
                    if (!error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) &&
                        !error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER))
                        console.error(`Boardwalk: could not close the board: ${error.message}`);
                }
            });
        this._processes.clear();

        if (this._button) {
            this._button.disconnect(this._buttonPressId);
            this._button.disconnect(this._buttonTouchId);
            this._button.disconnect(this._buttonKeyId);
            this._button.destroy();
        }
        this._button = null;
        this._settings = null;
    }
}
