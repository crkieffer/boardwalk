import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {LABEL_COLORS} from './board.js';

export function createLabelsPopover({clearTimer, closeButton, dismissAnchored, flush, iconButton,
    labelDrafts, labelMenus, labelRows, markRequired, newLabelDraft, pending, popupActions,
    presentAnchored, queueChange, refreshLabelChoices, refreshSections, saveLabelSelection, spellChecker}) {
    function showLabels(anchor) {
        const menu = new Gtk.Popover({has_arrow: true, css_classes: ['scrumboard-label-menu']});
        const outer = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8,
            margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
            width_request: 330,
        });
        const header = new Gtk.Box({spacing: 6});
        const back = iconButton('caret-left', 'Back to labels');
        back.visible = false;
        const heading = new Gtk.Label({
            label: 'Labels', hexpand: true, xalign: 0, css_classes: ['heading'],
        });
        const close = closeButton('Close labels');
        close.connect('clicked', () => menu.popdown());
        header.append(back);
        header.append(heading);
        header.append(close);
        outer.append(header);
        const stack = new Gtk.Stack();
        outer.append(stack);
        const listPage = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        const search = new Gtk.SearchEntry({placeholder_text: 'Search labels...'});
        search.update_property([Gtk.AccessibleProperty.LABEL], ['Search labels']);
        listPage.append(search);
        listPage.append(new Gtk.Label({
            label: '', css_classes: ['heading'], accessible_role: Gtk.AccessibleRole.PRESENTATION,
        }));
        const list = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
        listPage.append(new Gtk.ScrolledWindow({
            child: list, max_content_height: 320, propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        }));
        const create = new Gtk.Button({
            label: 'Add label',
            tooltip_text: 'Add label',
        });
        listPage.append(popupActions(create));
        stack.add_named(listPage, 'list');
        const form = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        const name = new Gtk.Entry({placeholder_text: 'Label name'});
        spellChecker.attach(name);
        name.update_property([Gtk.AccessibleProperty.LABEL], ['Label name']);
        form.append(new Gtk.Label({label: 'Name', xalign: 0, css_classes: ['heading']}));
        form.append(name);
        form.append(new Gtk.Label({label: 'Color', xalign: 0, css_classes: ['heading']}));
        const color = Gtk.DropDown.new_from_strings(LABEL_COLORS.map(
            item => item[0].toUpperCase() + item.slice(1)));
        color.tooltip_text = 'Label color';
        form.append(color);
        const preview = new Gtk.Label({label: 'Preview', xalign: 0});
        form.append(preview);
        const formSave = new Gtk.Button({
            label: 'Create', tooltip_text: 'Create label', css_classes: ['suggested-action'],
        });
        const deleteLabel = new Gtk.Button({
            label: 'Delete label', tooltip_text: 'Delete label',
        });
        form.append(popupActions(deleteLabel, formSave));
        const confirmation = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, visible: false});
        confirmation.append(new Gtk.Label({
            label: 'Remove this label from every card on the board?',
            xalign: 0, wrap: true,
        }));
        const confirmDelete = new Gtk.Button({
            label: 'Confirm deletion', tooltip_text: 'Confirm label deletion',
            css_classes: ['destructive-action'],
        });
        confirmation.append(popupActions(confirmDelete));
        form.append(confirmation);
        stack.add_named(form, 'form');
        let editing = null;
        let updatingForm = false;
        const updateForm = () => {
            formSave.sensitive = !!name.text.trim();
            preview.label = name.text.trim() || 'Preview';
            preview.css_classes = ['scrumboard-label', LABEL_COLORS[color.selected]];
        };
        name.connect('changed', () => {
            updateForm();
            if (updatingForm)
                return;
            if (!editing) {
                newLabelDraft.text = name.text;
                return;
            }
            const item = editing;
            const draft = labelDrafts.get(item.id);
            draft.text = name.text;
            if (draft.text.trim()) {
                item.title = draft.text.trim();
                refreshLabelChoices();
            }
            markRequired(name);
            queueChange(`label-name:${item.id}`, board => {
                const savedLabel = board.labels?.find(label => label.id === item.id);
                if (!savedLabel)
                    throw new Error('This label no longer exists.');
                savedLabel.title = draft.text.trim();
            }, () => draft.text.trim() ? null : 'Label names cannot be empty.', 800);
        });
        const labelFocus = new Gtk.EventControllerFocus();
        labelFocus.connect('leave', () => {
            if (editing)
                flush(`label-name:${editing.id}`);
        });
        name.add_controller(labelFocus);
        color.connect('notify::selected', () => {
            updateForm();
            if (updatingForm)
                return;
            if (!editing) {
                newLabelDraft.color = LABEL_COLORS[color.selected];
                return;
            }
            const item = editing;
            item.color = LABEL_COLORS[color.selected];
            refreshLabelChoices();
            queueChange(`label-color:${item.id}`, board => {
                const savedLabel = board.labels?.find(label => label.id === item.id);
                if (!savedLabel)
                    throw new Error('This label no longer exists.');
                savedLabel.color = item.color;
            });
        });
        const showList = () => {
            heading.label = 'Labels';
            back.visible = false;
            stack.set_visible_child_name('list');
        };
        const showForm = item => {
            updatingForm = true;
            editing = item;
            heading.label = item ? 'Edit label' : 'Create label';
            back.visible = true;
            deleteLabel.visible = !!item;
            formSave.label = item ? 'Done' : 'Create';
            formSave.tooltip_text = item ? 'Done editing label' : 'Create label';
            confirmation.visible = false;
            if (item && !labelDrafts.has(item.id))
                labelDrafts.set(item.id, {text: item.title});
            name.text = item ? labelDrafts.get(item.id).text : newLabelDraft.text;
            color.selected = LABEL_COLORS.indexOf(item?.color ?? newLabelDraft.color);
            updatingForm = false;
            if (item)
                markRequired(name);
            else
                name.remove_css_class('error');
            updateForm();
            stack.set_visible_child_name('form');
            name.grab_focus();
        };
        const renderLabelList = () => {
            for (let child = list.get_first_child(); child;) {
                const next = child.get_next_sibling();
                list.remove(child);
                child = next;
            }
            const query = search.text.trim().toLocaleLowerCase();
            const matches = labelRows.filter(item => item.title.toLocaleLowerCase().includes(query));
            if (!matches.length) {
                list.append(new Gtk.Label({
                    label: query ? 'No matching labels' : 'No labels yet',
                    xalign: 0, css_classes: ['dim-label'],
                }));
            }
            for (const item of matches) {
                const row = new Gtk.Box({spacing: 6});
                const check = new Gtk.CheckButton({
                    active: item.selected, tooltip_text: `Select ${item.title}`,
                    css_classes: ['scrumboard-soft-check'],
                });
                check.update_property([Gtk.AccessibleProperty.LABEL], [`Select ${item.title}`]);
                check.connect('toggled', () => {
                    item.selected = check.active;
                    refreshLabelChoices();
                    saveLabelSelection();
                });
                const chip = new Gtk.Label({
                    label: item.title, xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.END,
                    height_request: 32, css_classes: ['scrumboard-label', item.color],
                });
                const choose = new Gtk.Button({
                    child: chip, hexpand: true, css_classes: ['flat', 'scrumboard-label-choice'],
                    tooltip_text: `Select ${item.title}`,
                });
                choose.connect('clicked', () => check.active = !check.active);
                const edit = iconButton('pencil-simple', `Edit ${item.title}`);
                edit.connect('clicked', () => showForm(item));
                row.append(check);
                row.append(choose);
                row.append(edit);
                list.append(row);
            }
        };
        search.connect('changed', renderLabelList);
        create.connect('clicked', () => showForm(null));
        back.connect('clicked', showList);
        formSave.connect('clicked', () => {
            if (!name.text.trim())
                return;
            if (editing) {
                if (!flush(`label-name:${editing.id}`) || !flush(`label-color:${editing.id}`))
                    return;
            } else {
                const item = {
                    id: GLib.uuid_string_random(), title: name.text.trim(),
                    color: LABEL_COLORS[color.selected], selected: true,
                };
                labelRows.push(item);
                newLabelDraft.text = '';
                newLabelDraft.color = 'green';
                search.text = '';
                queueChange(`label-create:${item.id}`, (board, savedCard) => {
                    board.labels ??= [];
                    if (!board.labels.some(label => label.id === item.id))
                        board.labels.push({id: item.id, title: item.title, color: item.color});
                    if (item.selected && !savedCard.labelIds?.includes(item.id)) {
                        savedCard.labelIds ??= [];
                        savedCard.labelIds.push(item.id);
                    }
                });
            }
            refreshLabelChoices();
            renderLabelList();
            showList();
        });
        name.connect('activate', () => {
            if (formSave.sensitive)
                formSave.emit('clicked');
        });
        deleteLabel.connect('clicked', () => confirmation.visible = true);
        confirmDelete.connect('clicked', () => {
            if (!flush('label-selection'))
                return;
            for (const key of [`label-name:${editing.id}`, `label-color:${editing.id}`]) {
                clearTimer(key);
                pending.delete(key);
            }
            clearTimer(`label-create:${editing.id}`);
            pending.delete(`label-create:${editing.id}`);
            labelDrafts.delete(editing.id);
            const id = editing.id;
            labelRows.splice(labelRows.indexOf(editing), 1);
            refreshLabelChoices();
            queueChange(`label-delete:${id}`, board => {
                board.labels = (board.labels ?? []).filter(item => item.id !== id);
                for (const boardList of board.lists) {
                    for (const item of boardList.cards) {
                        if (item.labelIds)
                            item.labelIds = item.labelIds.filter(labelId => labelId !== id);
                    }
                }
            });
            renderLabelList();
            showList();
        });
        renderLabelList();
        menu.child = outer;
        labelMenus.add(menu);
        menu.connect('closed', () => {
            labelMenus.delete(menu);
            dismissAnchored(menu);
            refreshSections();
        });
        presentAnchored(anchor, menu);
    }
    return showLabels;
}
