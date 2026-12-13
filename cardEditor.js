import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {
    activeBoard, addComment, removeComment, renameCard, setCardCompleted,
    setCardDescription, validateAttachment,
} from './board.js';
import {chooseAttachmentDestination, chooseAttachmentFiles, MAX_ATTACHMENT_SIZE} from './attachments.js';
import {createCommentsSection} from './comments.js';
import {formatDisplayDate} from './dateFormat.js';
import {appIcon} from './icons.js';
import {createLabelsPopover} from './labelsPopover.js';

export function createCardEditor({window, display, store, options, getWorkspace, spellChecker,
    commit, render, reportError, completionButton, confirmAction, iconButton, closeButton,
    popupActions, showCardActions, showMenu, presentAnchored, dismissAnchored}) {
    function editCard(anchor, list, card) {
        const dialog = new Gtk.Popover({autohide: false, css_classes: ['scrumboard-card-editor']});
        const toolbar = new Adw.ToolbarView();
        const header = new Adw.HeaderBar({
            show_start_title_buttons: false,
            show_end_title_buttons: false,
        });
        header.set_title_widget(new Adw.WindowTitle({title: 'Card details', subtitle: list.title}));
        const close = closeButton('Close card');
        const cardActions = iconButton('dots-three', 'Card actions');
        cardActions.connect('clicked', () => {
            if (!flushAll() || newItem.text.trim() || newDueDate || pendingAttachments.length ||
                newLabelDraft.text.trim()) {
                if (newItem.text.trim() || newDueDate) {
                    saveError.label = 'Add or clear the new checklist item before using card actions.';
                    saveError.visible = true;
                } else if (pendingAttachments.length) {
                    saveError.label = 'Retry the unsaved attachments before using card actions.';
                    saveError.visible = true;
                } else if (newLabelDraft.text.trim()) {
                    saveError.label = 'Create or clear the new label before using card actions.';
                    saveError.visible = true;
                }
                return;
            }
            const currentList = activeBoard(getWorkspace()).lists.find(item => item.id === list.id);
            const currentCard = currentList?.cards.find(item => item.id === card.id);
            if (!currentCard) {
                reportError(new Error('This card no longer exists.'));
                return;
            }
            showCardActions(cardActions, currentList, currentCard);
        });
        header.pack_end(close);
        header.pack_end(cardActions);
        toolbar.add_top_bar(header);
        dialog.child = toolbar;
        const surface = window.get_surface();
        const monitor = (surface && display.get_monitor_at_surface(surface)) ||
            display.get_monitors().get_item(0);
        const geometry = monitor.get_geometry();
        toolbar.width_request = Math.min(1080, geometry.width - 80);
        const queueResize = () => dialog.queue_resize();
        let refreshSections = () => {};
        let operation = null;
        let needsRender = false;
        let discardConfirmation = null;
        let pendingAttachments = [];
        const newLabelDraft = {text: '', color: 'green'};
        const pending = new Map();
        const timers = new Map();
        const currentCard = board => {
            const current = board.lists.find(item => item.id === list.id)?.cards.find(item => item.id === card.id);
            if (!current)
                throw new Error('This card no longer exists.');
            return current;
        };
        const clearTimer = key => {
            if (timers.has(key))
                GLib.source_remove(timers.get(key));
            timers.delete(key);
        };
        const flush = key => {
            clearTimer(key);
            const change = pending.get(key);
            if (!change)
                return true;
            const problem = change.validate?.();
            if (problem) {
                saveError.label = problem;
                saveError.visible = true;
                return false;
            }
            if (!commit(next => change.apply(next, currentCard(next)), error => {
                saveError.label = `Could not save changes: ${error.message}`;
                saveError.visible = true;
            }, false))
                return false;
            pending.delete(key);
            needsRender = true;
            change.after?.();
            if (!pending.size && !pendingAttachments.length)
                saveError.visible = false;
            return true;
        };
        const queueChange = (key, apply, validate = null, delay = 0, after = null) => {
            clearTimer(key);
            pending.set(key, {apply, validate, after});
            if (delay) {
                timers.set(key, GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                    timers.delete(key);
                    flush(key);
                    return GLib.SOURCE_REMOVE;
                }));
            } else {
                flush(key);
            }
        };
        const flushAll = () => {
            for (const key of [...pending.keys()])
                flush(key);
            return pending.size === 0;
        };
        const watchText = (widget, key, read, apply, validate = null) => {
            const changed = () => queueChange(key, (board, savedCard) =>
                apply(board, savedCard, read()), validate, 800);
            const focus = new Gtk.EventControllerFocus();
            focus.connect('leave', () => flush(key));
            widget.add_controller(focus);
            return changed;
        };
        const requestClose = (closingApp = false) => {
            if (operation)
                return false;
            if (discardConfirmation?.get_parent())
                return false;
            if (datesButton.active) {
                hour.update();
                minute.update();
                persistDates();
            }
            const saved = flushAll();
            if (saved && !newItem.text.trim() && !newDueDate && !pendingAttachments.length &&
                !newLabelDraft.text.trim()) {
                dialog.popdown();
                return true;
            }
            discardConfirmation = confirmAction(close, 'Discard Unsaved Changes?',
                'Some changes could not be saved, or a new item has not been added. Fix them or discard them and close.',
                () => {
                    for (const key of [...timers.keys()])
                        clearTimer(key);
                    pending.clear();
                    pendingAttachments = [];
                    dialog.popdown();
                    if (closingApp)
                        window.close();
                }, {label: 'Discard', action: 'discard'});
            discardConfirmation.connect('closed', () => discardConfirmation = null);
            return false;
        };
        const outsideClick = new Gtk.GestureClick({button: 0, propagation_phase: Gtk.PropagationPhase.CAPTURE});
        outsideClick.connect('pressed', gesture => {
            if (gesture.get_current_event()?.get_surface() === window.get_surface() && !requestClose())
                gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        });
        window.add_controller(outsideClick);
        const closingWindow = window.connect('close-request', () => !requestClose(true));
        const keyController = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keyController.connect('key-pressed', (_controller, keyval) => {
            if (keyval !== Gdk.KEY_Escape)
                return false;
            const hasOpenPopover = widget => {
                for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
                    if ((child instanceof Gtk.Popover && child.get_mapped()) || hasOpenPopover(child))
                        return true;
                }
                return false;
            };
            if (hasOpenPopover(dialog))
                return false;
            requestClose();
            return true;
        });
        dialog.add_controller(keyController);
        dialog.connect('closed', () => {
            operation?.cancel();
            for (const key of [...timers.keys()])
                clearTimer(key);
            window.remove_controller(outsideClick);
            window.disconnect(closingWindow);
        });
        const sectionGap = 7;
        const fields = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: sectionGap,
            margin_top: 16,
            margin_bottom: sectionGap,
            margin_start: 24,
            margin_end: 24,
        });
        const section = (text, iconName) => {
            const box = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL, spacing: 8,
                css_classes: ['scrumboard-editor-section'],
            });
            const heading = new Gtk.Box({spacing: 8});
            heading.append(new Gtk.Image({
                gicon: appIcon(iconName), pixel_size: 16, valign: Gtk.Align.CENTER,
                accessible_role: Gtk.AccessibleRole.PRESENTATION,
            }));
            heading.append(new Gtk.Label({label: text, xalign: 0, hexpand: true, css_classes: ['heading']}));
            box.append(heading);
            return box;
        };
        const markRequired = entry => {
            if (entry.text.trim())
                entry.remove_css_class('error');
            else
                entry.add_css_class('error');
        };
        const titleSection = section('Title', 'pencil-simple');
        const saveError = new Gtk.Label({
            xalign: 0, wrap: true, visible: false, css_classes: ['error'],
        });
        const retryAttachments = new Gtk.Button({
            label: 'Retry attachments', tooltip_text: 'Retry attachments',
            halign: Gtk.Align.START, visible: false,
        });
        const title = new Gtk.Entry({
            text: card.title,
            placeholder_text: 'Card title',
            activates_default: true,
            hexpand: true,
            has_frame: false,
            css_classes: ['flat', 'scrumboard-editor-title'],
        });
        title.update_property([Gtk.AccessibleProperty.LABEL], ['Title']);
        spellChecker.attach(title);
        const titleLine = new Gtk.Box({spacing: 8});
        const complete = completionButton(card.completed === true, completed => {
            const saved = commit(next => setCardCompleted(next, list.id, card.id, completed), null, false);
            if (saved)
                needsRender = true;
            return saved;
        });
        complete.add_css_class('scrumboard-editor-complete');
        complete.valign = Gtk.Align.CENTER;
        titleLine.append(complete);
        titleLine.append(new Gtk.Frame({child: title, hexpand: true}));
        titleSection.append(titleLine);
        const descriptionSection = section('Description', 'text-align-left');
        const description = new Gtk.TextView({
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            left_margin: 12,
            right_margin: 28,
            css_classes: ['scrumboard-description-text'],
        });
        description.buffer.text = card.description ?? '';
        spellChecker.attach(description);
        description.update_property([Gtk.AccessibleProperty.LABEL], ['Description']);
        const descriptionPlaceholder = new Gtk.Label({
            label: 'Add a detailed description here...', xalign: 0,
            halign: Gtk.Align.START, valign: Gtk.Align.START,
            margin_top: 12, margin_start: 12, can_target: false,
            css_classes: ['dim-label', 'scrumboard-description-placeholder'],
            accessible_role: Gtk.AccessibleRole.PRESENTATION,
        });
        const refreshDescriptionPlaceholder = () =>
            descriptionPlaceholder.visible = description.buffer.get_char_count() === 0;
        description.buffer.connect('changed', refreshDescriptionPlaceholder);
        refreshDescriptionPlaceholder();
        const descriptionScroll = new Gtk.ScrolledWindow({
            child: description,
            min_content_width: 320,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vscrollbar_policy: Gtk.PolicyType.EXTERNAL,
            margin_top: 12,
            margin_bottom: 12,
        });
        let minimumDescriptionHeight = 0;
        description.connect('map', () => {
            const [, textHeight] = description.create_pango_layout('Ag\nAg').get_pixel_size();
            minimumDescriptionHeight = textHeight;
            descriptionScroll.min_content_height = textHeight;
            descriptionScroll.max_content_height = textHeight;
        });
        const descriptionOverlay = new Gtk.Overlay({
            child: descriptionScroll,
        });
        descriptionOverlay.add_overlay(descriptionPlaceholder);
        const descriptionGrip = new Gtk.Image({
            gicon: appIcon('dots-six'),
            pixel_size: 12,
            width_request: 18,
            height_request: 18,
            tooltip_text: 'Drag to resize description',
            halign: Gtk.Align.END,
            valign: Gtk.Align.END,
            margin_end: 2,
            margin_bottom: 2,
            cursor: Gdk.Cursor.new_from_name('s-resize', null),
            css_classes: ['scrumboard-description-resize-grip'],
        });
        descriptionOverlay.add_overlay(descriptionGrip);
        const descriptionResize = new Gtk.GestureDrag({
            button: Gdk.BUTTON_PRIMARY,
            propagation_phase: Gtk.PropagationPhase.CAPTURE,
        });
        let descriptionResizeStart = null;
        descriptionResize.connect('drag-begin', (gesture, x, y) => {
            const [measured, bounds] = descriptionGrip.compute_bounds(descriptionOverlay);
            if (!measured || x < bounds.get_x() || x >= bounds.get_x() + bounds.get_width() ||
                y < bounds.get_y() || y >= bounds.get_y() + bounds.get_height()) {
                descriptionResizeStart = null;
                gesture.set_state(Gtk.EventSequenceState.DENIED);
                return;
            }
            descriptionResizeStart = descriptionScroll.get_height();
            gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        });
        descriptionResize.connect('drag-update', (_gesture, _x, y) => {
            if (descriptionResizeStart === null)
                return;
            const maximumHeight = Math.max(minimumDescriptionHeight, Math.floor((geometry.height - 180) / 2));
            descriptionScroll.height_request = Math.max(minimumDescriptionHeight,
                Math.min(maximumHeight, Math.round(descriptionResizeStart + y)));
            queueResize();
        });
        descriptionResize.connect('drag-end', () => {
            descriptionResizeStart = null;
        });
        descriptionOverlay.add_controller(descriptionResize);
        descriptionSection.append(new Gtk.Frame({child: descriptionOverlay}));
        const labelsSection = section('Labels', 'tag');
        const labelChoices = Adw.WrapBox ? new Adw.WrapBox({
            child_spacing: 8,
            line_spacing: 4,
            natural_line_length: 600,
            hexpand: true,
        }) : new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            min_children_per_line: 1,
            max_children_per_line: 65535,
            row_spacing: 4,
            column_spacing: 8,
            hexpand: true,
        });
        const noLabels = new Gtk.Label({label: 'No labels selected', xalign: 0, css_classes: ['dim-label']});
        labelsSection.append(noLabels);
        labelsSection.append(labelChoices);
        const labelRows = (activeBoard(getWorkspace()).labels ?? []).map(item => ({
            ...item, selected: (card.labelIds ?? []).includes(item.id),
        }));
        const labelDrafts = new Map();
        const saveLabelSelection = () => queueChange('label-selection', (_board, savedCard) => {
            savedCard.labelIds = labelRows.filter(item => item.selected).map(item => item.id);
        }, () => {
            const ids = new Set((activeBoard(getWorkspace()).labels ?? []).map(item => item.id));
            return labelRows.some(item => item.selected && !ids.has(item.id))
                ? 'A selected label has not been saved yet.' : null;
        });
        const labelMenus = new Set();
        dialog.connect('closed', () => {
            for (const menu of labelMenus) {
                menu.popdown();
                dismissAnchored(menu);
            }
            labelMenus.clear();
        });
        const selectedChips = [];
        const labelPlus = new Gtk.Button({
            child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
            tooltip_text: 'Add label',
            halign: Gtk.Align.START, valign: Gtk.Align.CENTER,
            css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
        });
        const plusChild = labelChoices instanceof Gtk.FlowBox ? new Gtk.FlowBoxChild({child: labelPlus}) : labelPlus;
        labelChoices.append(plusChild);
        const refreshLabelChoices = () => {
            for (const child of selectedChips)
                labelChoices.remove(child);
            selectedChips.length = 0;
            for (const item of labelRows.filter(label => label.selected)) {
                const chip = new Gtk.Label({
                    label: item.title, ellipsize: Pango.EllipsizeMode.END, max_width_chars: 20,
                    tooltip_text: item.title, valign: Gtk.Align.CENTER,
                    css_classes: ['scrumboard-label', 'scrumboard-selected-label', item.color],
                });
                const child = labelChoices instanceof Gtk.FlowBox ? new Gtk.FlowBoxChild({child: chip}) : chip;
                if (labelChoices instanceof Gtk.FlowBox)
                    labelChoices.insert(child, selectedChips.length);
                else
                    labelChoices.insert_child_after(child, selectedChips.at(-1) ?? null);
                selectedChips.push(child);
            }
            noLabels.visible = selectedChips.length === 0;
            refreshSections();
            queueResize();
        };
        refreshLabelChoices();

        const showLabels = createLabelsPopover({
            clearTimer, closeButton, dismissAnchored, flush, iconButton, labelDrafts, labelMenus,
            labelRows, markRequired, newLabelDraft, pending, popupActions, presentAnchored, queueChange,
            refreshLabelChoices, refreshSections: () => refreshSections(), saveLabelSelection, spellChecker,
        });
        labelPlus.connect('clicked', () => showLabels(labelPlus));

        const actionContent = (iconName, label) => {
            const box = new Gtk.Box({spacing: 6, halign: Gtk.Align.CENTER});
            box.append(new Gtk.Image({gicon: appIcon(iconName)}));
            box.append(new Gtk.Label({label}));
            return box;
        };
        const actions = new Gtk.Box({spacing: 8});
        const datesButton = new Gtk.MenuButton({
            child: actionContent('calendar', 'Dates'),
            tooltip_text: 'Dates',
        });
        datesButton.update_property([Gtk.AccessibleProperty.LABEL], ['Dates']);
        actions.append(datesButton);
        const checklistButton = new Gtk.Button({
            child: actionContent('list', 'Checklist'), tooltip_text: 'Checklist',
        });
        actions.append(checklistButton);
        const labelButton = new Gtk.Button({
            child: actionContent('tag', 'Label'), tooltip_text: 'Label',
        });
        labelButton.connect('clicked', () => showLabels(labelButton));
        actions.append(labelButton);
        const attachmentButton = new Gtk.Button({
            child: actionContent('paperclip', 'Attachment'), tooltip_text: 'Attachment',
        });
        actions.append(attachmentButton);

        const createdAt = card.createdAt ? GLib.DateTime.new_from_iso8601(card.createdAt, null)?.to_local() : null;
        const createdLabel = new Gtk.Label({
            label: createdAt ? `Created: ${formatDisplayDate(createdAt)}` : '',
            visible: !!createdAt, xalign: 1, hexpand: true, halign: Gtk.Align.END,
            valign: Gtk.Align.END, margin_end: 5, css_classes: ['dim-label', 'scrumboard-created-date'],
        });
        const actionsRow = new Gtk.Box({spacing: 8});
        actionsRow.append(actions);
        actionsRow.append(createdLabel);

        let cardDates = {
            startDate: card.startDate ?? '', dueDate: card.dueDate ?? '', dueTime: card.dueTime ?? '',
        };
        let editingDates = {...cardDates};
        let updatingDates = false;
        const datesSection = section('Dates', 'calendar');
        const datesAndLabels = new Gtk.Box({spacing: sectionGap, homogeneous: true});
        datesSection.hexpand = true;
        labelsSection.hexpand = true;
        datesAndLabels.append(datesSection);
        datesAndLabels.append(labelsSection);
        const dateLine = new Gtk.Box({spacing: 8});
        const dateSummary = new Gtk.Label({xalign: 0, wrap: true, valign: Gtk.Align.CENTER, css_classes: ['dim-label']});
        dateLine.append(dateSummary);
        datesSection.append(dateLine);
        const dateTime = value => {
            if (!value)
                return GLib.DateTime.new_now_local();
            const [year, month, day] = value.split('-').map(Number);
            return GLib.DateTime.new_local(year, month, day, 12, 0, 0);
        };
        const updateDateSummary = () => {
            const values = [
                cardDates.startDate ? `Start: ${formatDisplayDate(dateTime(cardDates.startDate))}` : '',
                cardDates.dueDate
                    ? `Due: ${formatDisplayDate(dateTime(cardDates.dueDate))}${cardDates.dueTime ? ` ${cardDates.dueTime}` : ''}`
                    : '',
            ].filter(Boolean);
            dateSummary.label = values.length ? values.join('  ·  ') : 'No dates';
        };
        updateDateSummary();
        const popover = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        datesButton.popover = popover;
        const dateContent = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8,
            margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
            width_request: 300,
        });
        const dateHeader = new Gtk.Box({spacing: 6});
        dateHeader.append(new Gtk.Label({
            label: 'Dates', hexpand: true, xalign: 0, css_classes: ['heading', 'scrumboard-popup-title'],
        }));
        const closeDates = closeButton('Close dates');
        closeDates.connect('clicked', () => popover.popdown());
        dateHeader.append(closeDates);
        dateContent.append(dateHeader);
        const calendar = new Gtk.Calendar({
            halign: Gtk.Align.END, css_classes: ['scrumboard-card-calendar'],
        });
        dateContent.append(calendar);
        dateContent.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
        const startCheck = new Gtk.CheckButton({label: 'Start date', css_classes: ['scrumboard-soft-check']});
        const startField = new Gtk.ToggleButton({tooltip_text: 'Choose start date', hexpand: true});
        const dueCheck = new Gtk.CheckButton({label: 'Due date', css_classes: ['scrumboard-soft-check']});
        const dueField = new Gtk.ToggleButton({tooltip_text: 'Choose due date', hexpand: true});
        dueField.set_group(startField);
        const startRow = new Gtk.Box({spacing: 8});
        startRow.append(startCheck);
        startRow.append(startField);
        const dueRow = new Gtk.Box({spacing: 8});
        dueRow.append(dueCheck);
        dueRow.append(dueField);
        dateContent.append(startRow);
        dateContent.append(dueRow);
        const timeRow = new Gtk.Box({spacing: 8});
        const timeCheck = new Gtk.CheckButton({label: 'Time (24-hour)', css_classes: ['scrumboard-soft-check']});
        const hour = Gtk.SpinButton.new_with_range(0, 23, 1);
        const minute = Gtk.SpinButton.new_with_range(0, 59, 1);
        for (const spin of [hour, minute]) {
            spin.numeric = true;
            spin.update_policy = Gtk.SpinButtonUpdatePolicy.IF_VALID;
            spin.width_chars = 2;
            spin.connect('output', () => {
                spin.text = String(spin.get_value_as_int()).padStart(2, '0');
                return true;
            });
        }
        hour.update_property([Gtk.AccessibleProperty.LABEL], ['Due hour']);
        minute.update_property([Gtk.AccessibleProperty.LABEL], ['Due minute']);
        hour.tooltip_text = 'Due hour';
        minute.tooltip_text = 'Due minute';
        timeRow.append(timeCheck);
        timeRow.append(hour);
        timeRow.append(new Gtk.Label({label: ':'}));
        timeRow.append(minute);
        dateContent.append(timeRow);
        const dateError = new Gtk.Label({
            label: 'Due date must not be earlier than start date.',
            wrap: true, xalign: 0, css_classes: ['error'],
            visible: false,
        });
        dateContent.append(dateError);
        const saveDates = new Gtk.Button({
            label: 'Done', tooltip_text: 'Done editing dates', css_classes: ['suggested-action'],
        });
        const removeDates = new Gtk.Button({label: 'Remove dates', tooltip_text: 'Remove dates'});
        dateContent.append(popupActions(removeDates, saveDates));
        popover.child = new Gtk.ScrolledWindow({
            child: dateContent, max_content_height: 700, propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        });
        const refreshDates = () => {
            startField.label = editingDates.startDate ? formatDisplayDate(dateTime(editingDates.startDate)) : 'Select date';
            dueField.label = editingDates.dueDate ? formatDisplayDate(dateTime(editingDates.dueDate)) : 'Select date';
            startField.update_property([Gtk.AccessibleProperty.LABEL], [`Start date: ${startField.label}`]);
            dueField.update_property([Gtk.AccessibleProperty.LABEL], [`Due date: ${dueField.label}`]);
            startField.sensitive = startCheck.active;
            dueField.sensitive = dueCheck.active;
            timeCheck.sensitive = dueCheck.active;
            hour.sensitive = minute.sensitive = dueCheck.active && timeCheck.active;
            const valid = !startCheck.active || !dueCheck.active || editingDates.startDate <= editingDates.dueDate;
            dateError.visible = !valid;
            saveDates.sensitive = valid;
        };
        const selectCalendar = value => {
            updatingDates = true;
            calendar.select_day(dateTime(value));
            updatingDates = false;
        };
        const persistDates = () => {
            if (updatingDates)
                return;
            const values = {
                startDate: startCheck.active ? editingDates.startDate : '',
                dueDate: dueCheck.active ? editingDates.dueDate : '',
                dueTime: dueCheck.active && timeCheck.active
                    ? `${String(hour.get_value_as_int()).padStart(2, '0')}:${String(minute.get_value_as_int()).padStart(2, '0')}`
                    : '',
            };
            const valid = !values.startDate || !values.dueDate || values.startDate <= values.dueDate;
            const unchanged = Object.keys(values).every(key => values[key] === cardDates[key]);
            if (valid) {
                cardDates = values;
                updateDateSummary();
            }
            if (valid && unchanged && !pending.has('dates'))
                return;
            queueChange('dates', (_board, savedCard) => Object.assign(savedCard, values),
                () => valid ? null : 'Due date must not be earlier than start date.');
        };
        for (const [check, field, key] of [
            [startCheck, startField, 'startDate'], [dueCheck, dueField, 'dueDate'],
        ]) {
            check.connect('toggled', () => {
                if (updatingDates)
                    return;
                if (check.active) {
                    if (!editingDates[key])
                        editingDates[key] = calendar.get_date().format('%Y-%m-%d');
                    field.active = true;
                    selectCalendar(editingDates[key]);
                }
                refreshDates();
                persistDates();
            });
            field.connect('toggled', () => {
                if (!updatingDates && field.active)
                    selectCalendar(editingDates[key]);
            });
        }
        timeCheck.connect('toggled', () => {
            refreshDates();
            persistDates();
        });
        for (const spin of [hour, minute]) {
            spin.connect('value-changed', persistDates);
            const spinFocus = new Gtk.EventControllerFocus();
            spinFocus.connect('leave', () => {
                spin.update();
                persistDates();
            });
            spin.add_controller(spinFocus);
        }
        calendar.connect('day-selected', () => {
            if (updatingDates)
                return;
            const check = startField.active && startCheck.active ? startCheck : dueCheck;
            const key = check === startCheck ? 'startDate' : 'dueDate';
            editingDates[key] = calendar.get_date().format('%Y-%m-%d');
            if (!check.active)
                check.active = true;
            refreshDates();
            persistDates();
        });
        datesButton.connect('notify::active', () => {
            if (!datesButton.active) {
                refreshSections();
                return;
            }
            if (pending.has('dates'))
                return;
            editingDates = {...cardDates};
            updatingDates = true;
            startCheck.active = !!editingDates.startDate;
            dueCheck.active = !!editingDates.dueDate;
            timeCheck.active = !!editingDates.dueTime;
            const [hours, minutes] = (editingDates.dueTime || '09:00').split(':').map(Number);
            hour.value = hours;
            minute.value = minutes;
            if (dueCheck.active || !startCheck.active)
                dueField.active = true;
            else
                startField.active = true;
            calendar.select_day(dateTime(dueCheck.active ? editingDates.dueDate : editingDates.startDate));
            updatingDates = false;
            refreshDates();
        });
        saveDates.connect('clicked', () => {
            if (!saveDates.sensitive)
                return;
            hour.update();
            minute.update();
            persistDates();
            if (!pending.has('dates'))
                popover.popdown();
        });
        removeDates.connect('clicked', () => {
            cardDates = {startDate: '', dueDate: '', dueTime: ''};
            queueChange('dates', (_board, savedCard) => Object.assign(savedCard, cardDates));
            updateDateSummary();
            if (!pending.has('dates'))
                popover.popdown();
        });

        const checklistSection = section('Checklist', 'list');
        let checklistExpanded = false;
        const progressRow = new Gtk.Box({spacing: 6});
        const progressLabel = new Gtk.Label({label: '0%', width_chars: 4, xalign: 0});
        const progressBar = new Gtk.ProgressBar({hexpand: true, valign: Gtk.Align.CENTER});
        progressBar.update_property([Gtk.AccessibleProperty.LABEL], ['Checklist progress']);
        progressRow.append(progressLabel);
        progressRow.append(progressBar);
        const checklistRemoveWidths = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.HORIZONTAL});
        const progressEnd = new Gtk.Box({width_request: 24});
        checklistRemoveWidths.add_widget(progressEnd);
        progressRow.append(progressEnd);
        checklistSection.append(progressRow);
        const checklistBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6});
        checklistSection.append(checklistBox);
        const checklistRows = [];
        const checklistChecks = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.HORIZONTAL});
        checklistChecks.add_widget(progressLabel);
        const checklistDateWidths = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.HORIZONTAL});
        const checklistColumns = () => new Gtk.Grid({
            hexpand: true, column_spacing: 6,
        });
        const updateProgress = () => {
            const completed = checklistRows.filter(item => item.check.active).length;
            const fraction = checklistRows.length ? completed / checklistRows.length : 0;
            progressLabel.label = `${Math.round(fraction * 100)}%`;
            progressBar.fraction = fraction;
        };
        const checklistItem = (savedCard, id) => {
            const item = savedCard.checklist?.find(entry => entry.id === id);
            if (!item)
                throw new Error('This checklist item has not been saved.');
            return item;
        };
        const checklistDateButton = (getDate, setDate) => {
            const button = new Gtk.MenuButton({
                tooltip_text: 'Checklist item due date', css_classes: ['scrumboard-checklist-date'],
            });
            checklistDateWidths.add_widget(button);
            const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
            const content = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL, spacing: 8,
                margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
            });
            content.append(new Gtk.Label({label: 'Due date', css_classes: ['heading']}));
            const calendar = new Gtk.Calendar({halign: Gtk.Align.CENTER});
            content.append(calendar);
            const saveDate = new Gtk.Button({
                label: 'Done', tooltip_text: 'Done editing checklist due date', css_classes: ['suggested-action'],
            });
            const clearDate = new Gtk.Button({label: 'Remove date', tooltip_text: 'Remove checklist due date'});
            content.append(popupActions(clearDate, saveDate));
            menu.child = content;
            button.popover = menu;
            const refresh = () => {
                const value = getDate();
                button.label = value ? formatDisplayDate(dateTime(value)) : 'Due date';
                button.update_property([Gtk.AccessibleProperty.LABEL], [
                    value ? `Checklist due date: ${button.label}` : 'Set checklist due date',
                ]);
                clearDate.sensitive = !!value;
            };
            let opening = false;
            button.connect('notify::active', () => {
                if (button.active) {
                    opening = true;
                    calendar.select_day(dateTime(getDate()));
                    opening = false;
                    refresh();
                }
            });
            calendar.connect('day-selected', () => {
                if (opening || !button.active)
                    return;
                setDate(calendar.get_date().format('%Y-%m-%d'));
                refresh();
            });
            saveDate.connect('clicked', () => {
                button.popdown();
            });
            clearDate.connect('clicked', () => {
                setDate('');
                refresh();
                button.popdown();
            });
            refresh();
            return {button, refresh};
        };
        const addChecklistRow = item => {
            const row = new Gtk.Box({spacing: 6});
            const check = new Gtk.CheckButton({
                active: item.completed, tooltip_text: 'Complete checklist item',
                css_classes: ['scrumboard-soft-check'],
            });
            checklistChecks.add_widget(check);
            const name = new Gtk.Entry({
                text: item.title, hexpand: true, width_chars: 10, placeholder_text: 'Checklist item',
            });
            spellChecker.attach(name);
            name.update_property([Gtk.AccessibleProperty.LABEL], ['Checklist item']);
            const remove = new Gtk.Button({
                child: new Gtk.Image({gicon: appIcon('minus'), valign: Gtk.Align.CENTER}),
                tooltip_text: 'Remove checklist item',
                valign: Gtk.Align.CENTER, css_classes: ['circular', 'scrumboard-add-small'],
            });
            checklistRemoveWidths.add_widget(remove);
            const state = {id: item.id, row, check, name, dueDate: item.dueDate ?? ''};
            const due = checklistDateButton(() => state.dueDate, value => {
                state.dueDate = value;
                queueChange(`checklist-date:${state.id}`, (_board, savedCard) =>
                    checklistItem(savedCard, state.id).dueDate = state.dueDate);
            }).button;
            const columns = checklistColumns();
            const dateControls = new Gtk.Box({spacing: 6});
            remove.halign = Gtk.Align.START;
            checklistRows.push(state);
            row.append(check);
            dateControls.append(due);
            dateControls.append(remove);
            columns.attach(name, 0, 0, 1, 1);
            columns.attach(dateControls, 1, 0, 1, 1);
            row.append(columns);
            checklistBox.append(row);
            check.connect('toggled', () => {
                updateProgress();
                queueChange(`checklist-completed:${state.id}`, (_board, savedCard) =>
                    checklistItem(savedCard, state.id).completed = check.active);
            });
            updateProgress();
            queueResize();
            const nameChanged = watchText(name, `checklist-name:${state.id}`, () => name.text.trim(),
                (_board, savedCard, value) => checklistItem(savedCard, state.id).title = value,
                () => name.text.trim() ? null : 'Checklist item names cannot be empty.');
            name.connect('changed', () => {
                markRequired(name);
                updateSave();
                nameChanged();
            });
            remove.connect('clicked', () => {
                const key = `checklist-delete:${state.id}`;
                const confirmation = confirmAction(remove, 'Delete Checklist Item?',
                    `Delete "${name.text}"?`, () => {
                        queueChange(key, (_board, savedCard) => {
                            savedCard.checklist = (savedCard.checklist ?? []).filter(entry => entry.id !== state.id);
                        }, null, 0, () => {
                            for (const itemKey of [`checklist-add:${state.id}`, `checklist-name:${state.id}`,
                                `checklist-date:${state.id}`, `checklist-completed:${state.id}`]) {
                                clearTimer(itemKey);
                                pending.delete(itemKey);
                            }
                            confirmation.popdown();
                            dismissAnchored(confirmation);
                            checklistRows.splice(checklistRows.indexOf(state), 1);
                            checklistBox.remove(row);
                            updateProgress();
                            updateSave();
                            if (!checklistRows.length && !newItem.text.trim() && !newDueDate)
                                checklistExpanded = false;
                            refreshSections();
                        });
                    });
                confirmation.connect('closed', () => {
                    if (pending.delete(key) && !pending.size && !pendingAttachments.length)
                        saveError.visible = false;
                });
            });
        };
        for (const item of card.checklist ?? [])
            addChecklistRow(item);
        const newItem = new Gtk.Entry({placeholder_text: 'New checklist item', hexpand: true, width_chars: 10});
        spellChecker.attach(newItem);
        newItem.update_property([Gtk.AccessibleProperty.LABEL], ['New checklist item']);
        const newItemRow = new Gtk.Box({spacing: 6});
        const addItem = new Gtk.Button({
            label: 'Add', tooltip_text: 'Add checklist item', css_classes: ['suggested-action'],
        });
        const cancelItem = new Gtk.Button({label: 'Cancel', tooltip_text: 'Clear new checklist item'});
        let newDueDate = '';
        const newDue = checklistDateButton(() => newDueDate, value => {
            newDueDate = value;
            updateSave();
        });
        const newFields = new Gtk.Box({spacing: 6});
        const checkSpacer = new Gtk.Box({width_request: 20});
        checklistChecks.add_widget(checkSpacer);
        const newColumns = checklistColumns();
        const newDateControls = new Gtk.Box({spacing: 6});
        newDateControls.append(newDue.button);
        const newRemoveSpacer = new Gtk.Box({width_request: 24});
        checklistRemoveWidths.add_widget(newRemoveSpacer);
        newDateControls.append(newRemoveSpacer);
        newColumns.attach(newItem, 0, 0, 1, 1);
        newColumns.attach(newDateControls, 1, 0, 1, 1);
        newFields.append(checkSpacer);
        newFields.append(newColumns);
        checklistSection.append(newFields);
        addItem.sensitive = false;
        newItem.connect('changed', () => {
            addItem.sensitive = !!newItem.text.trim();
            updateSave();
        });
        const appendItem = () => {
            if (!newItem.text.trim())
                return;
            const item = {
                id: GLib.uuid_string_random(), title: newItem.text.trim(), completed: false,
                dueDate: newDueDate,
            };
            addChecklistRow(item);
            queueChange(`checklist-add:${item.id}`, (_board, savedCard) => {
                savedCard.checklist ??= [];
                if (!savedCard.checklist.some(entry => entry.id === item.id))
                    savedCard.checklist.push({...item});
            });
            newDueDate = '';
            newItem.text = '';
            newDue.refresh();
            refreshSections();
        };
        addItem.connect('clicked', appendItem);
        newItem.connect('activate', appendItem);
        cancelItem.connect('clicked', () => {
            newDueDate = '';
            newItem.text = '';
            newDue.refresh();
            if (!checklistRows.length)
                checklistExpanded = false;
            refreshSections();
            updateSave();
        });
        const actionSpacer = new Gtk.Box({width_request: 20});
        checklistChecks.add_widget(actionSpacer);
        newItemRow.append(actionSpacer);
        newItemRow.append(addItem);
        newItemRow.append(cancelItem);
        checklistSection.append(newItemRow);
        checklistButton.connect('clicked', () => {
            checklistExpanded = true;
            refreshSections();
            newItem.grab_focus();
        });
        const pendingItem = new Gtk.Label({
            label: 'Add or clear the new item before closing.',
            xalign: 0, wrap: true, visible: false, css_classes: ['dim-label'],
        });
        checklistSection.append(pendingItem);

        const attachmentRows = (card.attachments ?? []).map(item => ({...item}));
        const attachmentSection = section('Attachments', 'paperclip');
        const checklistAndAttachments = new Gtk.Box({spacing: sectionGap, homogeneous: true});
        checklistSection.hexpand = true;
        attachmentSection.hexpand = true;
        checklistAndAttachments.append(checklistSection);
        checklistAndAttachments.append(attachmentSection);
        const attachmentList = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        attachmentSection.append(attachmentList);
        const addAttachment = new Gtk.Button({
            child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
            tooltip_text: 'Add attachment',
            halign: Gtk.Align.END, valign: Gtk.Align.CENTER,
            css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
        });
        attachmentSection.get_first_child().append(addAttachment);

        let previewCancellable = null;
        dialog.connect('closed', () => previewCancellable?.cancel());
        const renderAttachments = () => {
            previewCancellable?.cancel();
            const cancellable = new Gio.Cancellable();
            previewCancellable = cancellable;
            const detailWidths = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.HORIZONTAL});
            for (let child = attachmentList.get_first_child(); child;) {
                const next = child.get_next_sibling();
                attachmentList.remove(child);
                child = next;
            }
            for (const item of attachmentRows) {
                const file = item.source ?? store.attachmentFile(item);
                const row = new Gtk.CenterBox({shrink_center_last: true});
                const fileDetails = new Gtk.Box({spacing: 10, margin_end: 6});
                detailWidths.add_widget(fileDetails);
                const preview = new Gtk.Image({
                    gicon: Gio.content_type_get_icon(item.contentType), pixel_size: 32,
                    width_request: 64, height_request: 48, css_classes: ['scrumboard-attachment-preview'],
                });
                if (item.contentType.startsWith('image/')) {
                    file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
                        try {
                            const stream = source.read_finish(result);
                            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, 64, 32, true, cancellable,
                                (_stream, loaded) => {
                                    try {
                                        const thumbnail = GdkPixbuf.Pixbuf.new_from_stream_finish(loaded);
                                        if (!cancellable.is_cancelled()) {
                                            preview.set_from_pixbuf(thumbnail);
                                            preview.set_pixel_size(Math.max(thumbnail.get_width(), thumbnail.get_height()));
                                        }
                                    } catch (error) {
                                        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                                            console.error(`Boardwalk: could not preview ${item.name}: ${error.message}`);
                                    }
                                    try {
                                        stream.close(null);
                                    } catch (error) {
                                        console.error(`Boardwalk: could not close ${item.name}: ${error.message}`);
                                    }
                                });
                        } catch (error) {
                            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                                console.error(`Boardwalk: could not preview ${item.name}: ${error.message}`);
                        }
                    });
                }
                fileDetails.append(preview);
                const details = new Gtk.Box({
                    orientation: Gtk.Orientation.VERTICAL, spacing: 4, valign: Gtk.Align.CENTER,
                });
                details.append(new Gtk.Label({
                    label: item.name, xalign: 0, ellipsize: Pango.EllipsizeMode.END,
                    max_width_chars: 16, tooltip_text: item.name, css_classes: ['heading'],
                }));
                const added = GLib.DateTime.new_from_iso8601(item.addedAt, null).to_local();
                details.append(new Gtk.Label({
                    label: `Added ${formatDisplayDate(added)} ${added.format('%X')}`, xalign: 0,
                    ellipsize: Pango.EllipsizeMode.END, max_width_chars: 16,
                    tooltip_text: `Added ${formatDisplayDate(added)} ${added.format('%X')}`,
                    css_classes: ['dim-label'],
                }));
                fileDetails.append(details);
                row.set_start_widget(fileDetails);
                const actions = new Gtk.Box({spacing: 2, homogeneous: true, valign: Gtk.Align.CENTER});
                const open = iconButton('eye', `Open ${item.name}`);
                open.connect('clicked', () => {
                    const launch = () => {
                        try {
                            file.query_info('standard::type', Gio.FileQueryInfoFlags.NONE, null);
                            Gio.AppInfo.launch_default_for_uri(file.get_uri(), null);
                        } catch (error) {
                            reportError(error);
                        }
                    };
                    const riskyType = ['application/x-executable', 'application/x-sharedlib',
                        'application/x-shellscript', 'application/x-desktop', 'application/javascript',
                        'text/javascript', 'text/x-python', 'text/html', 'image/svg+xml']
                        .some(type => Gio.content_type_is_a(item.contentType, type));
                    if (riskyType ||
                        /\.(?:appimage|bat|cmd|com|command|desktop|exe|html?|jar|js|msi|php|pl|ps1|py|rb|run|sh|svg)$/i.test(item.name)) {
                        const confirmation = confirmAction(open, 'Open Attachment?',
                            'This file may run code or display active content. Open it only if you trust it.',
                            () => {
                                confirmation.popdown();
                                launch();
                            }, {label: 'Open', action: 'open'});
                    } else {
                        launch();
                    }
                });
                actions.append(open);
                const more = iconButton('dots-three', `Attachment actions: ${item.name}`);
                more.connect('clicked', () => showMenu(more, [{
                    iconName: 'arrow-line-down',
                    label: 'Download',
                    onActivate: async () => {
                        const cancellable = new Gio.Cancellable();
                        const closed = dialog.connect('closed', () => cancellable.cancel());
                        more.sensitive = false;
                        try {
                            const destination = await (options.chooseAttachmentDestination ??
                                chooseAttachmentDestination)(window, item.name, cancellable);
                            if (!destination || cancellable.is_cancelled())
                                return;
                            await file.copy_async(destination, Gio.FileCopyFlags.OVERWRITE,
                                GLib.PRIORITY_DEFAULT, cancellable, null);
                        } catch (error) {
                            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                                reportError(error);
                        } finally {
                            dialog.disconnect(closed);
                            more.sensitive = true;
                        }
                    },
                }, {
                    iconName: 'trash',
                    label: 'Remove attachment',
                    onActivate: () => {
                        const key = `attachment-remove:${item.id}`;
                        queueChange(key, (_board, savedCard) => {
                            savedCard.attachments = (savedCard.attachments ?? [])
                                .filter(attachment => attachment.id !== item.id);
                        }, null, 0, () => {
                            attachmentRows.splice(attachmentRows.indexOf(item), 1);
                            renderAttachments();
                        });
                    },
                }]));
                actions.append(more);
                // Keep Open and More in their existing columns.
                actions.append(new Gtk.CenterBox({valign: Gtk.Align.CENTER, width_request: 24}));
                row.set_center_widget(actions);
                attachmentList.append(row);
            }
            refreshSections();
            queueResize();
        };
        const saveAttachments = async cancellable => {
            let copied = false;
            let saved = false;
            const additions = pendingAttachments;
            try {
                await store.copyAttachments(additions, cancellable);
                copied = true;
                if (cancellable.is_cancelled() || !dialog.get_parent())
                    return;
                for (const item of additions) {
                    const info = await store.attachmentFile(item).query_info_async('standard::size',
                        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
                    if (info.get_size() > MAX_ATTACHMENT_SIZE)
                        throw new Error('Attachments must be 25 MB or smaller.');
                }
                saved = commit((_board) => {
                    const target = currentCard(_board);
                    target.attachments ??= [];
                    target.attachments.push(...additions.map(({source, ...item}) => item));
                }, error => {
                    saveError.label = `Could not save attachments: ${error.message}`;
                    saveError.visible = true;
                }, false);
                if (saved) {
                    attachmentRows.push(...additions.map(({source, ...item}) => item));
                    pendingAttachments = [];
                    retryAttachments.visible = false;
                    if (!pending.size)
                        saveError.visible = false;
                    needsRender = true;
                    renderAttachments();
                }
            } catch (error) {
                if (!cancellable.is_cancelled()) {
                    reportError(error);
                    saveError.label = `Could not add attachment: ${error.message}`;
                    saveError.visible = true;
                }
            } finally {
                if (copied && !saved) {
                    try {
                        store.removeAttachments(additions);
                    } catch (error) {
                        reportError(error);
                        saveError.label = `Could not clean up attachments: ${error.message}`;
                        saveError.visible = true;
                    }
                }
                if (!saved && pendingAttachments.length)
                    retryAttachments.visible = true;
            }
        };
        const addFiles = async () => {
            if (operation)
                return;
            if (pendingAttachments.length) {
                saveError.label = 'Retry the unsaved attachments before adding more files.';
                saveError.visible = true;
                return;
            }
            operation = new Gio.Cancellable();
            const cancellable = operation;
            updateSave();
            try {
                const files = await (options.chooseAttachmentFiles ?? chooseAttachmentFiles)(window, cancellable);
                if (cancellable.is_cancelled() || !dialog.get_parent() || !files.length)
                    return;
                const additions = [];
                for (const file of files) {
                    const info = await file.query_info_async('standard::type,standard::content-type,standard::size',
                        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
                    if (info.get_file_type() !== Gio.FileType.REGULAR)
                        throw new Error('Only regular files can be attached.');
                    if (info.get_size() > MAX_ATTACHMENT_SIZE)
                        throw new Error('Attachments must be 25 MB or smaller.');
                    const item = {
                        id: GLib.uuid_string_random(), name: file.get_basename(),
                        addedAt: new Date().toISOString(),
                        contentType: info.get_content_type() || 'application/octet-stream',
                    };
                    validateAttachment(item);
                    additions.push({...item, source: file});
                }
                pendingAttachments = additions;
                await saveAttachments(cancellable);
            } catch (error) {
                if (!cancellable.is_cancelled()) {
                    reportError(error);
                    saveError.label = `Could not add attachment: ${error.message}`;
                    saveError.visible = true;
                }
            } finally {
                if (operation === cancellable)
                    operation = null;
                if (dialog.get_parent())
                    updateSave();
            }
        };
        retryAttachments.connect('clicked', async () => {
            if (operation || !pendingAttachments.length)
                return;
            operation = new Gio.Cancellable();
            const cancellable = operation;
            retryAttachments.sensitive = false;
            updateSave();
            try {
                await saveAttachments(cancellable);
            } finally {
                if (operation === cancellable)
                    operation = null;
                retryAttachments.sensitive = true;
                if (dialog.get_parent())
                    updateSave();
            }
        });
        attachmentButton.connect('clicked', addFiles);
        addAttachment.connect('clicked', addFiles);

        refreshSections = () => {
            const hasDates = !!cardDates.startDate || !!cardDates.dueDate;
            datesSection.visible = hasDates;
            const datesParent = hasDates ? dateLine : actions;
            if (datesButton.get_parent() !== datesParent) {
                datesButton.get_parent().remove(datesButton);
                datesButton.child = hasDates ? new Gtk.Image({
                    gicon: appIcon('pencil-simple'), valign: Gtk.Align.CENTER,
                }) :
                    actionContent('calendar', 'Dates');
                if (hasDates) {
                    datesButton.add_css_class('scrumboard-date-edit');
                    datesButton.valign = Gtk.Align.CENTER;
                    dateLine.append(datesButton);
                } else {
                    datesButton.remove_css_class('scrumboard-date-edit');
                    datesButton.valign = Gtk.Align.FILL;
                    actions.prepend(datesButton);
                }
            }
            const hasLabels = labelRows.some(item => item.selected);
            labelsSection.visible = hasLabels || [...labelMenus].some(menu => menu.get_parent() === labelPlus);
            datesAndLabels.visible = datesSection.visible || labelsSection.visible;
            labelButton.visible = !hasLabels || [...labelMenus].some(menu => menu.get_parent() === labelButton);
            const hasChecklist = checklistRows.length > 0 || checklistExpanded;
            checklistSection.visible = hasChecklist;
            checklistButton.visible = checklistRows.length === 0;
            attachmentSection.visible = attachmentRows.length > 0;
            checklistAndAttachments.visible = checklistSection.visible || attachmentSection.visible;
            attachmentButton.visible = attachmentRows.length === 0;
            actions.visible = [datesButton, checklistButton, labelButton, attachmentButton]
                .some(button => button.get_parent() === actions && button.visible);
            queueResize();
        };
        renderAttachments();
        for (const part of [actionsRow, saveError, retryAttachments, titleSection, descriptionSection, datesAndLabels,
            checklistAndAttachments])
            fields.append(part);

        const editorColumns = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL});
        editorColumns.append(new Gtk.ScrolledWindow({
            child: fields,
            hexpand: true,
            min_content_width: 360,
            max_content_height: Math.max(200, geometry.height - 180),
            propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            css_classes: ['scrumboard-editor-content'],
        }));
        editorColumns.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
        const comments = createCommentsSection(card.comments ?? [], (comment, onError) => {
            const saved = commit(next => addComment(next, list.id, card.id, comment), onError, false);
            if (saved)
                needsRender = true;
            return saved;
        }, reportError, (deleteAnchor, commentId, onDeleted) => {
            const confirmation = confirmAction(deleteAnchor, 'Delete Comment?',
                'Delete this comment? This cannot be undone.', () => {
                    if (commit(next => removeComment(next, list.id, card.id, commentId), null, false)) {
                        needsRender = true;
                        confirmation.popdown();
                        dismissAnchored(confirmation);
                        onDeleted();
                    }
                });
        }, spellChecker);
        comments.margin_top = 16;
        comments.margin_bottom = sectionGap;
        comments.margin_start = 16;
        comments.margin_end = 16;
        comments.add_css_class('scrumboard-editor-section');
        editorColumns.append(new Gtk.ScrolledWindow({
            child: comments, width_request: 330, hexpand: false,
            max_content_height: Math.max(200, geometry.height - 180),
            propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        }));
        toolbar.content = editorColumns;
        function updateSave() {
            pendingItem.visible = !!newItem.text.trim() || !!newDueDate;
            cardActions.sensitive = !operation;
            queueResize();
        }
        const titleChanged = watchText(title, 'title', () => title.text.trim(),
            (board, _savedCard, value) => renameCard(board, list.id, card.id, value),
            () => title.text.trim() ? null : 'Card title cannot be empty.');
        title.connect('changed', () => {
            markRequired(title);
            updateSave();
            titleChanged();
        });
        title.connect('activate', () => flush('title'));
        const descriptionChanged = watchText(description, 'description', () => description.buffer.text,
            (board, _savedCard, value) => setCardDescription(board, list.id, card.id, value));
        description.buffer.connect('changed', descriptionChanged);
        updateSave();
        close.connect('clicked', () => requestClose());
        presentAnchored(anchor, dialog);
        dialog.connect('closed', () => {
            if (needsRender)
                render();
        });
        queueResize();
        title.grab_focus();
    }

    return editCard;
}
