import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {removeCard, removeList, restoreCard, restoreList} from './board.js';
import {appIcon} from './icons.js';

const ARCHIVE_ICON = appIcon('archive');

export function createArchivePopover({window, display, popupContent, iconButton, commitWorkspace,
    getWorkspace, dismissWithin, createCardContent, confirmAction, dismissAnchored, presentAnchored, render}) {
    function showArchivedItems(anchor, boardId, reference = null) {
        const dialog = new Gtk.Popover({css_classes: ['scrumboard-archive-popup']});
        const content = popupContent(dialog, 'Archived items');
        const surface = window.get_surface();
        const monitor = (surface && display.get_monitor_at_surface(surface)) || display.get_monitors().get_item(0);
        const geometry = monitor.get_geometry();
        content.width_request = Math.min(420, geometry.width - 80);
        const header = content.get_first_child();
        header.get_first_child().xalign = 0.5;
        const back = iconButton('caret-left', 'Back');
        header.prepend(back);
        const controls = new Gtk.Box({spacing: 8});
        const search = new Gtk.SearchEntry({placeholder_text: 'Search', hexpand: true});
        const initiallyLists = !!reference?.listId && !reference.cardId;
        const switchView = new Gtk.Button({
            label: initiallyLists ? 'Cards' : 'Lists',
            tooltip_text: initiallyLists ? 'Show archived cards' : 'Show archived lists',
        });
        controls.append(search);
        controls.append(switchView);
        content.append(controls);
        const errorLabel = new Gtk.Label({
            visible: false, xalign: 0, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR,
            max_width_chars: 40, css_classes: ['error'],
        });
        content.append(errorLabel);
        const items = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12});
        const maxHeight = Math.max(120, Math.min(500, geometry.height - 260));
        const itemScroller = new Gtk.ScrolledWindow({
            child: items, hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            min_content_height: Math.min(240, maxHeight), max_content_height: maxHeight,
            propagate_natural_height: true,
        });
        content.append(itemScroller);
        let showLists = initiallyLists;
        let needsRender = false;
        let sizingTick = 0;
        const sizeViewport = () => {
            itemScroller.min_content_height = 0;
            let height = maxHeight;
            if (showLists) {
                height = 0;
                let count = 0;
                for (let child = items.get_first_child(); child && count < 3; child = child.get_next_sibling()) {
                    if (count > 0)
                        height += items.spacing;
                    height += child.measure(Gtk.Orientation.VERTICAL, items.get_width() || content.width_request)[1];
                    count++;
                }
            }
            itemScroller.max_content_height = Math.min(maxHeight, height);
            if (!showLists)
                itemScroller.min_content_height = Math.min(240, maxHeight);
        };
        const applyChange = mutate => {
            errorLabel.visible = false;
            const saved = commitWorkspace(next => {
                const target = next.boards.find(item => item.id === boardId);
                if (!target)
                    throw new Error('This board no longer exists.');
                mutate(target);
            }, error => {
                errorLabel.label = error.message;
                errorLabel.visible = true;
            }, false);
            needsRender ||= saved;
            return saved;
        };
        const refresh = () => {
            dismissWithin(items);
            for (let child = items.get_first_child(); child;) {
                const next = child.get_next_sibling();
                items.remove(child);
                child = next;
            }
            const current = getWorkspace().boards.find(item => item.id === boardId);
            const query = search.text.trim().toLocaleLowerCase();
            const entries = current.lists.flatMap(list => showLists
                ? (list.archived ? [{list, card: null}] : [])
                : list.cards.filter(card => card.archived || (reference && list.archived))
                    .map(card => ({list, card})));
            for (const {list, card} of entries) {
                const item = card ?? list;
                if (reference && (list.id !== reference.listId ||
                    (reference.cardId && card?.id !== reference.cardId)))
                    continue;
                if (!item.title.toLocaleLowerCase().includes(query))
                    continue;
                const row = new Gtk.Box({
                    orientation: Gtk.Orientation.VERTICAL, spacing: 4, css_classes: ['scrumboard-archive-item'],
                });
                row.archiveItemId = item.id;
                const cardContent = card ? createCardContent(current, card, false) : null;
                const preview = cardContent?.content ?? new Gtk.Box({
                    orientation: Gtk.Orientation.VERTICAL, spacing: 6,
                    margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
                });
                if (!card) {
                    preview.append(new Gtk.Label({
                        label: list.title, xalign: 0, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR,
                        max_width_chars: 36, css_classes: ['heading'],
                    }));
                }
                const archived = new Gtk.Box({spacing: 6});
                if (!card) {
                    archived.append(new Gtk.Image({gicon: appIcon('list'), pixel_size: 16, css_classes: ['dim-label']}));
                    archived.append(new Gtk.Label({label: `${list.cards.length} card(s)`, css_classes: ['dim-label']}));
                }
                archived.append(new Gtk.Image({
                    gicon: card ? ARCHIVE_ICON : appIcon('archive'),
                    pixel_size: card ? 12 : 16, css_classes: ['dim-label'],
                }));
                archived.append(new Gtk.Label({label: 'Archived', css_classes: ['dim-label']}));
                (cardContent?.body ?? preview).append(archived);
                if (card) {
                    row.append(new Gtk.Frame({
                        child: preview, css_classes: ['card', 'scrumboard-card', 'scrumboard-archive-preview'],
                    }));
                    if (reference) {
                        for (const [heading, text] of [
                            ['Description', card.description],
                            ['Checklist', (card.checklist ?? []).map(item =>
                                `${item.completed ? '[x]' : '[ ]'} ${item.title}`).join('\n')],
                            ['Comments', (card.comments ?? []).map(comment =>
                                `${comment.author}: ${comment.text}`).join('\n\n')],
                        ]) {
                            if (!text)
                                continue;
                            row.append(new Gtk.Label({label: heading, xalign: 0, css_classes: ['heading']}));
                            row.append(new Gtk.Label({
                                label: text, xalign: 0, wrap: true, selectable: true,
                                wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 48,
                            }));
                        }
                    }
                } else {
                    const listPreview = new Gtk.ListBox({
                        selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'],
                    });
                    listPreview.append(new Gtk.ListBoxRow({child: preview, activatable: false, selectable: false}));
                    row.append(listPreview);
                }
                const links = new Gtk.Box({spacing: 6, margin_start: 8});
                const restore = new Gtk.Label({
                    label: '<a href="restore"><u>Restore</u></a>', use_markup: true,
                    tooltip_text: card ? 'Restore card' : 'Restore list',
                    css_classes: ['scrumboard-archive-link'],
                });
                restore.connect('activate-link', () => {
                    if (card && list.archived) {
                        const confirmation = confirmAction(restore, 'Restore Original List?',
                            `Restore "${list.title}" and "${card.title}"? ` +
                            'The original list must be restored with this card. Other individually archived cards will stay archived.',
                            () => {
                                if (applyChange(target => {
                                    restoreList(target, list.id);
                                    if (card.archived)
                                        restoreCard(target, list.id, card.id);
                                })) {
                                    confirmation.popdown();
                                    dismissAnchored(confirmation);
                                    refresh();
                                }
                            }, {label: 'Restore', action: 'restoration', destructive: false});
                        return true;
                    }
                    if (applyChange(target => card ? restoreCard(target, list.id, card.id) : restoreList(target, list.id)))
                        refresh();
                    return true;
                });
                const remove = new Gtk.Label({
                    label: '<a href="delete"><u>Delete</u></a>', use_markup: true,
                    tooltip_text: card ? 'Permanently delete card' : 'Permanently delete list',
                    css_classes: ['scrumboard-archive-link'],
                });
                remove.connect('activate-link', () => {
                    const confirmation = confirmAction(remove, card ? 'Delete Card?' : 'Delete List?',
                        card ? `Permanently delete "${card.title}"? This cannot be undone.` :
                            `Permanently delete "${list.title}" and all its ${list.cards.length} card(s)? This cannot be undone.`,
                        () => {
                            if (applyChange(target => card ? removeCard(target, list.id, card.id) : removeList(target, list.id))) {
                                confirmation.popdown();
                                dismissAnchored(confirmation);
                                refresh();
                            }
                        });
                    return true;
                });
                links.append(restore);
                links.append(new Gtk.Label({label: '\u00b7', css_classes: ['dim-label']}));
                links.append(remove);
                row.append(links);
                items.append(row);
            }
            if (!items.get_first_child()) {
                items.append(new Gtk.Label({
                    label: query ? 'No matching archived items.' :
                        showLists ? 'No archived lists.' : 'No archived cards.',
                    wrap: true, margin_top: 24, margin_bottom: 24, css_classes: ['dim-label'],
                }));
            }
            sizeViewport();
            if (sizingTick)
                items.remove_tick_callback(sizingTick);
            sizingTick = 0;
            if (showLists) {
                sizingTick = items.add_tick_callback(() => {
                    if (!items.get_width())
                        return GLib.SOURCE_CONTINUE;
                    sizingTick = 0;
                    sizeViewport();
                    return GLib.SOURCE_REMOVE;
                });
            }
        };
        const changeView = () => {
            reference = null;
            showLists = !showLists;
            switchView.label = showLists ? 'Cards' : 'Lists';
            switchView.tooltip_text = showLists ? 'Show archived cards' : 'Show archived lists';
            errorLabel.visible = false;
            refresh();
        };
        switchView.connect('clicked', changeView);
        back.connect('clicked', () => showLists ? changeView() : dialog.popdown());
        search.connect('search-changed', refresh);
        refresh();
        presentAnchored(anchor, dialog);
        dialog.connect('closed', () => {
            if (sizingTick) {
                items.remove_tick_callback(sizingTick);
                sizingTick = 0;
            }
            if (needsRender)
                render();
        });
        search.grab_focus();
    }

    return showArchivedItems;
}
