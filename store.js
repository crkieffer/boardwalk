import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {createWorkspace, migrateBoard, validateAttachment, validateWorkspace} from './board.js';

const decoder = new TextDecoder();
Gio._promisify(Gio.File.prototype, 'copy_async', 'copy_finish');

export class BoardStore {
    constructor(file = Gio.File.new_for_path(GLib.build_filenamev([
        GLib.get_user_data_dir(), 'scrumboard', 'board.json',
    ]))) {
        this.file = file;
    }

    load() {
        let bytes;
        try {
            [, bytes] = this.file.load_contents(null);
        } catch (error) {
            if (error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return createWorkspace(GLib.uuid_string_random());
            throw error;
        }
        const data = JSON.parse(decoder.decode(bytes));
        const workspace = data?.version === 1
            ? migrateBoard(data, GLib.uuid_string_random())
            : validateWorkspace(data);
        const now = new Date().toISOString();
        let changed = data.version === 1;
        for (const board of workspace.boards) {
            for (const item of [board, ...board.lists.flatMap(list => list.cards)]) {
                if (item.createdAt === undefined) {
                    item.createdAt = now;
                    changed = true;
                }
            }
        }
        if (changed)
            this.save(workspace);
        return workspace;
    }

    save(workspace) {
        validateWorkspace(workspace);
        const parent = this.file.get_parent();
        try {
            parent.make_directory_with_parents(null);
        } catch (error) {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw error;
        }
        const defaultRoot = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_data_dir(), 'scrumboard',
        ]));
        if (parent.equal(defaultRoot))
            parent.set_attribute_uint32('unix::mode', 0o700, Gio.FileQueryInfoFlags.NONE, null);
        this.file.replace_contents(JSON.stringify(workspace, null, 2),
            null, false, Gio.FileCreateFlags.PRIVATE, null);
    }

    attachmentFile(attachment) {
        validateAttachment(attachment);
        return this.file.get_parent().get_child('attachments').get_child(attachment.id).get_child(attachment.name);
    }

    removeAttachments(attachments) {
        const failures = [];
        for (const attachment of attachments) {
            const file = this.attachmentFile(attachment);
            for (const item of [file, file.get_parent()]) {
                try {
                    item.delete(null);
                } catch (error) {
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                        failures.push(`${attachment.name}: ${error.message}`);
                }
            }
        }
        if (failures.length)
            throw new Error(`Could not remove attachment files: ${failures.join('; ')}`);
    }

    async copyAttachments(attachments, cancellable) {
        const created = [];
        try {
            for (const {source, bytes, ...attachment} of attachments) {
                const destination = this.attachmentFile(attachment);
                const directory = destination.get_parent();
                const root = directory.get_parent();
                try {
                    root.make_directory_with_parents(cancellable);
                } catch (error) {
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                        throw error;
                }
                root.set_attribute_uint32('unix::mode', 0o700, Gio.FileQueryInfoFlags.NONE, cancellable);
                directory.make_directory(cancellable);
                created.push(attachment);
                directory.set_attribute_uint32('unix::mode', 0o700, Gio.FileQueryInfoFlags.NONE, cancellable);
                if (bytes) {
                    destination.replace_contents(bytes, null, false, Gio.FileCreateFlags.PRIVATE, cancellable);
                } else {
                    await source.copy_async(destination, Gio.FileCopyFlags.NONE, GLib.PRIORITY_DEFAULT,
                        cancellable, null);
                }
                destination.set_attribute_uint32('unix::mode', 0o600, Gio.FileQueryInfoFlags.NONE, cancellable);
            }
        } catch (error) {
            try {
                this.removeAttachments(created);
            } catch (cleanupError) {
                throw new Error(`${error.message}. ${cleanupError.message}`);
            }
            throw error;
        }
    }
}

