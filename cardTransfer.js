import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {cardFiles, transferCard} from './board.js';

export function createCardTransfer({store, getWorkspace, setWorkspace, popupContent, popupActions,
    presentAnchored, reportError, render}) {
    function showCardTransfer(anchor, list, card, copying) {
        const sourceBoardId = getWorkspace().activeBoardId;
        const action = copying ? 'Copy' : 'Move';
        const dialog = new Gtk.Popover({
            css_classes: ['scrumboard-date-menu', 'scrumboard-transfer-popup'],
        });
        const content = popupContent(dialog, `${action} card`);
        const boards = Gtk.DropDown.new_from_strings(['Select a board',
            ...getWorkspace().boards.map(board => board.title)]);
        const lists = new Gtk.DropDown({model: Gtk.StringList.new(['Select a list']), sensitive: false});
        const positions = new Gtk.DropDown({sensitive: false});
        for (const [label, field] of [
            ['Destination board', boards], ['Destination list', lists], ['Position in list', positions],
        ]) {
            content.append(new Gtk.Label({label, xalign: 0}));
            field.tooltip_text = label;
            field.update_property([Gtk.AccessibleProperty.LABEL], [label]);
            content.append(field);
        }
        const errorLabel = new Gtk.Label({
            label: ' ', xalign: 0, wrap: true, max_width_chars: 36,
            lines: 2, css_classes: ['error'],
        });
        content.append(errorLabel);
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: `Cancel ${action.toLowerCase()} card`});
        const submit = new Gtk.Button({
            label: action, tooltip_text: `${action} card`, sensitive: false, css_classes: ['suggested-action'],
        });
        content.append(popupActions(cancel, submit));
        let destinationLists = [];
        let operation = null;
        const updatePositions = () => {
            const target = destinationLists[lists.selected - 1];
            const visible = target?.cards.filter(item => !item.archived &&
                (copying || getWorkspace().boards[boards.selected - 1]?.id !== sourceBoardId ||
                    target.id !== list.id || item.id !== card.id)) ?? [];
            positions.model = Gtk.StringList.new(target ? Array.from({length: visible.length + 1},
                (_, index) => String(index + 1)) : []);
            positions.sensitive = !!target;
            positions.selected = target ? visible.length : Gtk.INVALID_LIST_POSITION;
            submit.sensitive = !!target;
        };
        boards.connect('notify::selected', () => {
            destinationLists = getWorkspace().boards[boards.selected - 1]?.lists.filter(item => !item.archived) ?? [];
            lists.model = Gtk.StringList.new(['Select a list', ...destinationLists.map(item => item.title)]);
            lists.sensitive = destinationLists.length > 0;
            lists.selected = 0;
            updatePositions();
        });
        lists.connect('notify::selected', updatePositions);
        cancel.connect('clicked', () => dialog.popdown());
        const key = new Gtk.EventControllerKey();
        key.connect('key-pressed', (_controller, keyval) => {
            if (keyval !== Gdk.KEY_Escape)
                return false;
            dialog.popdown();
            return true;
        });
        dialog.add_controller(key);
        dialog.connect('closed', () => operation?.cancel());
        submit.connect('clicked', async () => {
            if (!submit.sensitive || operation)
                return;
            const before = getWorkspace();
            const next = JSON.parse(JSON.stringify(before));
            const pending = [];
            const cancellable = new Gio.Cancellable();
            operation = cancellable;
            let copied = false;
            let saved = false;
            const controls = [boards, lists, positions, submit];
            const sensitivities = controls.map(control => control.sensitive);
            cancel.grab_focus();
            for (const control of controls)
                control.sensitive = false;
            errorLabel.label = ' ';
            try {
                const transferred = transferCard(next, sourceBoardId, list.id, card.id,
                    before.boards[boards.selected - 1].id, destinationLists[lists.selected - 1].id,
                    positions.selected, copying ? () => GLib.uuid_string_random() : null);
                if (copying) {
                    const sourceCard = before.boards.find(board => board.id === sourceBoardId)
                        .lists.find(item => item.id === list.id).cards.find(item => item.id === card.id);
                    const sources = cardFiles(sourceCard);
                    for (const [index, attachment] of cardFiles(transferred).entries())
                        pending.push({...attachment, source: store.attachmentFile(sources[index])});
                    if (pending.length) {
                        await store.copyAttachments(pending, cancellable);
                        copied = true;
                    }
                }
                if (cancellable.is_cancelled() || !dialog.get_parent())
                    return;
                if (getWorkspace() !== before)
                    throw new Error('The board changed while copying the card. Please try again.');
                store.save(next);
                setWorkspace(next);
                saved = true;
                render();
            } catch (error) {
                if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    console.error(`Boardwalk: ${error.message}`);
                    errorLabel.label = error.message;
                    errorLabel.visible = true;
                }
            } finally {
                if (copied && !saved) {
                    try {
                        store.removeAttachments(pending);
                    } catch (error) {
                        reportError(error);
                        errorLabel.label = error.message;
                        errorLabel.visible = true;
                    }
                }
                operation = null;
                for (const [index, control] of controls.entries())
                    control.sensitive = sensitivities[index];
            }
        });
        dialog.set_default_widget(submit);
        presentAnchored(anchor, dialog);
        boards.grab_focus();
    }

    return showCardTransfer;
}
