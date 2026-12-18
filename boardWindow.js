import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Pango from 'gi://Pango';

import {
    addCard, addList, archiveAllCards, archiveCard, archiveList, moveCard, moveList, orderList, removeCard, removeList, renameCard, renameList,
    CARD_HEADER_COLORS, setCardCompleted,
    activeBoard, addBoard, addNote, moveBoard, moveNote, removeBoard, renameBoard, selectBoard, setBoardDescription,
    renameNote, removeNote, setNoteContent, setNoteDescription, setProtectedNoteContent,
    cardFiles, listMoveRange, setCardHeaderColor, setCardHeaderImage, setListPinned,
} from './board.js';
import {COMMENT_ICON, createRichTextEditor, createRichTextToolbar} from './comments.js';
import {SpellChecker} from './spellCheck.js';
import {formatDisplayDate} from './dateFormat.js';
import {createHelpView} from './helpView.js';
import {aboutIcon, boardwalkArtwork, appIcon, resizeGripIcon, scrumboardIcon} from './icons.js';
import {createDragPreview, createMotionController} from './motion.js';
import {BoardStore} from './store.js';
import {createPopupManager} from './popups.js';
import {createSearchPopover} from './searchPopover.js';
import {createArchivePopover} from './archivePopover.js';
import {createCardEditor} from './cardEditor.js';
import {createCardTransfer} from './cardTransfer.js';
import {createNoteProtectionController} from './noteProtection.js';
import {encryptNoteContent} from './noteCrypto.js';
import {
    CARD_IMAGE_HEADER_HEIGHT, chooseHeaderImage, drawHeaderImage, prepareHeaderImage,
} from './attachments.js';

export {chooseAttachmentDestination, chooseAttachmentFiles, chooseHeaderImage, prepareHeaderImage}
    from './attachments.js';

export {createDragPreview} from './motion.js';
export {BoardStore} from './store.js';

const APP_ID = 'org.gnome.Shell.Extensions.Scrumboard';
const CARD_HEADER_HEIGHT = 24;
const LIST_WIDTH = 230;
const LIST_MARGIN = 12;
const decoder = new TextDecoder();
const HEADER_IMAGE_DIRECTORY = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('header-images');
const [, headerImageSources] = HEADER_IMAGE_DIRECTORY.get_child('sources.json').load_contents(null);
const CARD_HEADER_IMAGES = JSON.parse(decoder.decode(headerImageSources)).images;
const ARCHIVE_ICON = appIcon('archive');
const CHECKBOX_CHECK_ICON_URI = Gio.File.new_for_uri(import.meta.url).get_parent()
    .resolve_relative_path('icons/lucide/check-symbolic.svg').get_uri();
const BOARD_TEMPLATES = [{
    title: 'Very simple board',
    lists: [{title: 'To do'}, {title: 'Doing'}, {title: 'Done'}],
}, {
    title: 'Basic SCRUM board',
    lists: [
        {title: 'Backlog'}, {title: 'Next sprint'}, {title: 'Sprint backlog'},
        {title: 'In development'}, {title: 'Code review'}, {title: 'Testing'},
        {title: 'Done <Sprint date>'},
    ],
}, {
    title: 'Basic KANBAN board',
    lists: [
        {title: 'Backlog'}, {title: 'To do'}, {title: 'In progress'},
        {title: 'Review'}, {title: 'Done'},
    ],
}];

const CardControlOverlay = GObject.registerClass(class CardControlOverlay extends Gtk.Box {
    // Let clicks on the spacer reach the card while keeping the control interactive.
    vfunc_contains(x, y) {
        const reveal = this.get_last_child().get_last_child();
        if (!reveal.reveal_child && !reveal.child_revealed)
            return false;
        const [measured, bounds] = reveal.compute_bounds(this);
        return measured && x >= bounds.get_x() && x < bounds.get_x() + bounds.get_width() &&
            y >= bounds.get_y() && y < bounds.get_y() + bounds.get_height();
    }
});

function animate(widget, update) {
    if (!Gtk.Settings.get_default().gtk_enable_animations) {
        update(1);
        return;
    }
    let start = 0;
    widget.add_tick_callback((_widget, clock) => {
        if (!start)
            start = clock.get_frame_time();
        const progress = Gtk.Settings.get_default().gtk_enable_animations ?
            Math.min(1, (clock.get_frame_time() - start) / 160000) : 1;
        update(1 - (1 - progress) ** 3);
        return progress < 1;
    });
}

function completionButton(completed, onToggle, animateCompletion = false) {
    const button = new Gtk.Button({valign: Gtk.Align.START, css_classes: ['scrumboard-complete']});
    const circle = new Gtk.DrawingArea({
        content_width: 14, content_height: 14, can_target: false,
        css_classes: ['scrumboard-complete-circle'],
    });
    circle.set_draw_func((area, cr, width, height) => {
        const color = area.get_color();
        cr.setSourceRGBA(color.red, color.green, color.blue, color.alpha);
        cr.arc(width / 2, height / 2, Math.min(width, height) / 2 - (completed ? 0 : 0.5),
            0, 2 * Math.PI);
        if (completed) {
            cr.fill();
        } else {
            cr.setLineWidth(1);
            cr.stroke();
        }
    });
    const indicator = new Gtk.Overlay();
    const checkmark = new Gtk.Image({
        gicon: appIcon('check'), pixel_size: 10, css_classes: ['scrumboard-complete-check'],
        halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER, can_target: false,
    });
    indicator.add_overlay(checkmark);
    const refresh = () => {
        button.tooltip_text = completed ? 'Mark incomplete' : 'Mark complete';
        if (completed)
            button.add_css_class('completed');
        else
            button.remove_css_class('completed');
        if (completed) {
            if (circle.get_parent() === button)
                button.set_child(null);
            indicator.set_child(circle);
            button.set_child(indicator);
            if (animateCompletion) {
                checkmark.set_pixel_size(5);
                animate(checkmark, progress => checkmark.set_pixel_size(Math.round(5 + 5 * progress)));
                animateCompletion = false;
            }
        } else {
            if (circle.get_parent() === indicator)
                indicator.set_child(null);
            button.set_child(circle);
        }
        circle.queue_draw();
    };
    refresh();
    button.connect('state-flags-changed', () => circle.queue_draw());
    button.connect('clicked', () => {
        const next = !completed;
        if (onToggle(next)) {
            completed = next;
            if (button.get_parent()) {
                animateCompletion = next;
                refresh();
            }
        }
    });
    return button;
}


function iconButton(iconName, tooltip) {
    const button = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon(iconName), valign: Gtk.Align.CENTER}),
        tooltip_text: tooltip,
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    if (iconName === 'dots-three')
        button.add_css_class('scrumboard-dots-button');
    return button;
}

function closeButton(tooltip) {
    const button = iconButton('x', tooltip);
    button.remove_css_class('flat');
    button.add_css_class('circular');
    button.add_css_class('scrumboard-add-small');
    return button;
}

export function isCardOverdue(card, now = GLib.DateTime.new_now_local()) {
    if (!card.dueDate)
        return false;
    if (!card.dueTime)
        return now.format('%Y-%m-%d') > card.dueDate;
    return now.format('%Y-%m-%d %H:%M:%S') > `${card.dueDate} ${card.dueTime}:00`;
}

export function createBoardWindow(application, settings, store = new BoardStore(), options = {}) {
    let workspace;
    let loadError;
    let selectedNoteId = null;
    let noteTextDirty = false;
    let noteTextLoading = false;
    let noteSaveTimeout = 0;
    let loadedNoteId = null;
    try {
        workspace = store.load();
    } catch (error) {
        console.error(`Boardwalk: could not load board: ${error.message}`);
        loadError = error;
    }

    const window = new Adw.ApplicationWindow({
        application,
        title: 'Boardwalk',
        default_height: 600,
        css_classes: ['scrumboard-window'],
    });
    const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
    const iconDirectory = scrumboardIcon().get_file().get_parent().get_path();
    if (!iconTheme.get_search_path().includes(iconDirectory))
        iconTheme.add_search_path(iconDirectory);
    window.set_icon_name('scrumboard-symbolic');
    const provider = new Gtk.CssProvider();
    const [, windowCss] = Gio.File.new_for_uri(import.meta.url).get_parent()
        .get_child('window.css').load_contents(null);
    provider.load_from_string(`${decoder.decode(windowCss)}
        .scrumboard-card-header { min-height: ${CARD_HEADER_HEIGHT}px; }
        ${Object.entries(CARD_HEADER_COLORS).map(([color, value]) =>
        `.scrumboard-card-header.${color}, button.scrumboard-header-color.${color} {
            background-color: ${value};
        }`).join('\n')}
        checkbutton.scrumboard-soft-check > check:checked {
            -gtk-icon-source: -gtk-recolor(url("${CHECKBOX_CHECK_ICON_URI}"));
        }
    `);
    const display = window.get_display();
    Gtk.StyleContext.add_provider_for_display(display, provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    let dateRefreshers = [];
    const {dismissAnchored, dismissWithin, closeAnchoredMenus, presentAnchored, showMenu} =
        createPopupManager();
    const dateTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
        const now = GLib.DateTime.new_now_local();
        for (const refresh of dateRefreshers)
            refresh(now);
        return GLib.SOURCE_CONTINUE;
    });
    window.connect('unrealize', closeAnchoredMenus);
    window.connect('destroy', () => {
        closeAnchoredMenus();
        GLib.source_remove(dateTimer);
        Gtk.StyleContext.remove_provider_for_display(display, provider);
    });
    let activeDrag = null;
    let pendingMove = null;
    let activeListDrag = null;
    let pendingListMove = null;
    let animatedCompletion = null;
    let animatedNewCard = null;
    const toolbar = new Adw.ToolbarView();
    const header = new Adw.HeaderBar();
    const windowTitle = new Gtk.Label({
        label: 'Boardwalk', use_markup: true, single_line_mode: true,
        ellipsize: Pango.EllipsizeMode.END, css_classes: ['title', 'scrumboard-window-title'],
    });
    header.set_title_widget(windowTitle);
    toolbar.add_top_bar(header);

    const pin = new Gtk.ToggleButton({
        child: new Gtk.Image({gicon: appIcon('push-pin'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'Keep above other windows',
        css_classes: ['flat', 'scrumboard-pin'],
    });
    settings.bind('pinned', pin, 'active', Gio.SettingsBindFlags.DEFAULT);
    const updatePinTooltip = () => {
        pin.tooltip_text = pin.active ? 'Pinned above other windows' : 'Keep above other windows';
    };
    pin.connect('notify::active', updatePinTooltip);
    updatePinTooltip();
    const sidebarToggle = new Gtk.ToggleButton({
        child: new Gtk.Image({gicon: appIcon('sidebar-simple'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'Show boards',
        css_classes: ['flat'],
    });
    header.pack_start(sidebarToggle);
    const boardMenuButton = iconButton('dots-three', 'Board menu');
    boardMenuButton.sensitive = !loadError;
    const headerActions = new Gtk.Box({spacing: 0, css_classes: ['scrumboard-header-actions']});
    headerActions.append(pin);
    const addListButton = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'Add list', valign: Gtk.Align.CENTER,
        css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
    });
    addListButton.sensitive = !loadError;
    addListButton.connect('clicked', () => editTitle(addListButton, 'Add List', '', 'Add',
        text => commit(next => addList(next, GLib.uuid_string_random(), text))));
    const searchButton = iconButton('magnifying-glass', 'Search all boards');
    searchButton.add_css_class('scrumboard-search-button');
    searchButton.sensitive = !loadError;
    const searchEntry = new Gtk.Entry({
        placeholder_text: 'Search...', has_frame: false, width_chars: 1, max_width_chars: 1,
        css_classes: ['flat', 'scrumboard-search-field'],
    });
    searchEntry.update_property([Gtk.AccessibleProperty.LABEL], ['Search all boards']);
    const searchReveal = new Gtk.Revealer({
        child: searchEntry, transition_type: Gtk.RevealerTransitionType.SLIDE_RIGHT,
        transition_duration: 220, halign: Gtk.Align.START,
    });
    const searchControl = new Gtk.Overlay({
        child: searchButton, valign: Gtk.Align.CENTER, css_classes: ['scrumboard-search-control'],
    });
    searchControl.add_overlay(searchReveal);
    headerActions.append(searchControl);
    const helpButton = new Gtk.ToggleButton({
        child: new Gtk.Image({gicon: appIcon('question'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'Help', valign: Gtk.Align.CENTER, css_classes: ['flat', 'scrumboard-help-button'],
    });
    headerActions.append(helpButton);
    const aboutButton = new Gtk.Button({
        child: new Gtk.Image({gicon: aboutIcon(), valign: Gtk.Align.CENTER}),
        tooltip_text: 'About Boardwalk', valign: Gtk.Align.CENTER, css_classes: ['flat'],
    });
    headerActions.append(aboutButton);
    header.pack_start(headerActions);

    const zoomOut = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon('minus')}), tooltip_text: 'Smaller text',
    });
    const zoomReset = new Gtk.Button({tooltip_text: 'Reset text size', css_classes: ['scrumboard-zoom-label']});
    const zoomIn = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon('plus')}), tooltip_text: 'Larger text',
        css_classes: ['circular', 'scrumboard-plus'],
    });
    const zoomControl = new Gtk.Box({
        valign: Gtk.Align.CENTER, css_classes: ['linked', 'scrumboard-zoom'],
    });
    for (const button of [zoomOut, zoomReset, zoomIn])
        zoomControl.append(button);
    header.pack_end(zoomControl);
    const textScaleStep = 0.1;
    const textScaleClass = `scrumboard-scale-${GLib.uuid_string_random()}`;
    const textScaleProvider = new Gtk.CssProvider();
    window.add_css_class(textScaleClass);
    Gtk.StyleContext.add_provider_for_display(display, textScaleProvider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    const applyTextScale = () => {
        const scale = Math.round(settings.get_double('text-scale') * 10) / 10;
        textScaleProvider.load_from_string(`.${textScaleClass} { font-size: ${Math.round(scale * 80)}%; }`);
        zoomReset.label = `${Math.round(scale * 100)}%`;
        zoomOut.sensitive = scale > 0.8;
        zoomIn.sensitive = scale < 1.6;
    };
    const stepTextScale = delta => settings.set_double('text-scale',
        Math.min(1.6, Math.max(0.8, Math.round((settings.get_double('text-scale') + delta) * 10) / 10)));
    zoomOut.connect('clicked', () => stepTextScale(-textScaleStep));
    zoomIn.connect('clicked', () => stepTextScale(textScaleStep));
    zoomReset.connect('clicked', () => settings.set_double('text-scale', 1));
    const textScaleChanged = settings.connect('changed::text-scale', applyTextScale);
    window.connect('destroy', () => {
        settings.disconnect(textScaleChanged);
        Gtk.StyleContext.remove_provider_for_display(display, textScaleProvider);
    });
    applyTextScale();

    const toastOverlay = new Adw.ToastOverlay({css_classes: ['scrumboard-board-background']});
    toolbar.set_content(toastOverlay);
    const boardList = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
    const notesList = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
    const sidebarContent = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    const boardsHeader = new Gtk.CenterBox({
        margin_top: 11, margin_bottom: 4,
        css_classes: ['scrumboard-sidebar-section-header'],
    });
    const addBoardButton = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'New board', valign: Gtk.Align.CENTER,
        css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
    });
    addBoardButton.sensitive = !loadError;
    boardsHeader.set_center_widget(new Gtk.Label({
        label: 'Boards', xalign: 0.5, halign: Gtk.Align.CENTER, css_classes: ['heading'],
    }));
    boardsHeader.set_end_widget(addBoardButton);
    sidebarContent.append(boardsHeader);
    sidebarContent.append(boardList);
    sidebarContent.append(new Gtk.Separator({
        orientation: Gtk.Orientation.HORIZONTAL,
        margin_top: 12, margin_start: 12, margin_end: 12,
    }));
    const notesHeader = new Gtk.CenterBox({
        margin_top: 12, margin_bottom: 4,
        css_classes: ['scrumboard-sidebar-section-header'],
    });
    const addNoteButton = new Gtk.Button({
        child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'New note', valign: Gtk.Align.CENTER,
        css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
    });
    addNoteButton.sensitive = !loadError;
    notesHeader.set_center_widget(new Gtk.Label({
        label: 'Notes', xalign: 0.5, halign: Gtk.Align.CENTER, css_classes: ['heading'],
    }));
    notesHeader.set_end_widget(addNoteButton);
    sidebarContent.append(notesHeader);
    sidebarContent.append(notesList);
    const sidebarBrand = new Gtk.Box({
        spacing: 6, halign: Gtk.Align.CENTER, css_classes: ['scrumboard-sidebar-brand'],
    });
    sidebarBrand.append(new Gtk.Image({gicon: scrumboardIcon(), pixel_size: 24}));
    sidebarBrand.append(new Gtk.Label({label: 'Boardwalk', css_classes: ['title']}));
    const sidebarHeader = new Adw.HeaderBar({
        show_end_title_buttons: false,
        title_widget: sidebarBrand,
        css_classes: ['scrumboard-sidebar-header'],
    });
    const sidebar = new Adw.ToolbarView({
        content: new Gtk.ScrolledWindow({
            child: sidebarContent,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
        }),
    });
    sidebar.add_top_bar(sidebarHeader);
    const split = new Adw.OverlaySplitView({
        sidebar,
        content: toolbar,
        show_sidebar: true,
        min_sidebar_width: 160,
        max_sidebar_width: 220,
    });
    split.bind_property('show-sidebar', sidebarToggle, 'active',
        GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.BIDIRECTIONAL);
    const updateSidebarTooltip = () => {
        sidebarToggle.tooltip_text = sidebarToggle.active ? 'Hide boards' : 'Show boards';
    };
    sidebarToggle.connect('notify::active', updateSidebarTooltip);
    updateSidebarTooltip();
    const resizeGrip = new Gtk.Image({
        gicon: resizeGripIcon(),
        tooltip_text: 'Resize window',
        halign: Gtk.Align.END,
        valign: Gtk.Align.END,
        cursor: Gdk.Cursor.new_from_name('se-resize', null),
        css_classes: ['scrumboard-resize-grip'],
    });
    const resizeClick = new Gtk.GestureClick({button: Gdk.BUTTON_PRIMARY});
    resizeClick.connect('pressed', (gesture, _n, x, y) => {
        const surface = window.get_surface();
        const [, point] = resizeGrip.compute_point(window, new Graphene.Point({x, y}));
        const [offsetX, offsetY] = window.get_surface_transform();
        surface?.begin_resize(Gdk.SurfaceEdge.SOUTH_EAST, gesture.get_device(),
            gesture.get_current_button(), point.x + offsetX, point.y + offsetY,
            gesture.get_current_event_time());
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
    });
    resizeGrip.add_controller(resizeClick);
    const windowOverlay = new Gtk.Overlay({child: split});
    const motionLayer = new Gtk.Fixed({
        can_target: false, hexpand: true, vexpand: true,
        halign: Gtk.Align.FILL, valign: Gtk.Align.FILL, overflow: Gtk.Overflow.HIDDEN,
        css_classes: ['scrumboard-motion-layer'],
    });
    windowOverlay.add_overlay(motionLayer);
    windowOverlay.add_overlay(resizeGrip);
    window.set_content(windowOverlay);
    const columns = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        css_classes: ['scrumboard-columns'],
        spacing: 16,
        margin_top: 20,
        margin_bottom: 20,
    });
    const listWidgets = [];
    const {captureMotion, playMotion, cancelMotion} =
        createMotionController(window, windowOverlay, motionLayer, listWidgets);
    let listPlaceholder = null;
    let listDropPosition = 0;
    const clearListDropState = () => {
        if (listPlaceholder) {
            const removed = listPlaceholder;
            listPlaceholder = null;
            // GTK is still walking the old target's ancestry during crossing signals.
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                if (removed.get_parent() === columns)
                    columns.remove(removed);
                return GLib.SOURCE_REMOVE;
            });
        }
    };
    const updateListDropState = (_target, x) => {
        if (!activeListDrag)
            return 0;
        const centerX = x - activeListDrag.pointerOffsetX + activeListDrag.width / 2;
        if (listPlaceholder) {
            const [, bounds] = listPlaceholder.compute_bounds(columns);
            if (centerX >= bounds.get_x() && centerX <= bounds.get_x() + bounds.get_width())
                return Gdk.DragAction.MOVE;
        }
        let previous = null;
        listDropPosition = 0;
        for (const {id, widget} of listWidgets) {
            if (id === activeListDrag.listId)
                continue;
            const [, bounds] = widget.compute_bounds(columns);
            if (centerX < bounds.get_x() + bounds.get_width() / 2)
                break;
            previous = widget;
            listDropPosition++;
        }
        const {first, last} = listMoveRange(activeBoard(workspace), activeListDrag.listId);
        if (listDropPosition < first || listDropPosition > last) {
            clearListDropState();
            return 0;
        }
        if (!listPlaceholder) {
            listPlaceholder = new Gtk.Box({
                css_classes: ['scrumboard-placeholder', 'scrumboard-list-placeholder'],
                width_request: activeListDrag.width,
                height_request: activeListDrag.height,
                valign: Gtk.Align.START,
                can_target: false,
            });
            columns.append(listPlaceholder);
        }
        columns.reorder_child_after(listPlaceholder, previous);
        return Gdk.DragAction.MOVE;
    };
    const listDropTarget = new Gtk.DropTarget({actions: Gdk.DragAction.MOVE});
    listDropTarget.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
    listDropTarget.set_gtypes([GObject.TYPE_STRING]);
    listDropTarget.connect('accept', () => activeListDrag !== null);
    listDropTarget.connect('enter', updateListDropState);
    listDropTarget.connect('motion', updateListDropState);
    listDropTarget.connect('leave', clearListDropState);
    listDropTarget.connect('drop', (target, listId, x) => {
        if (!activeListDrag || listId !== activeListDrag.listId) {
            clearListDropState();
            return false;
        }
        if (!updateListDropState(target, x))
            return false;
        pendingListMove = {listId, position: listDropPosition};
        clearListDropState();
        return true;
    });
    columns.add_controller(listDropTarget);
    const scroller = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        vscrollbar_policy: Gtk.PolicyType.NEVER,
        margin_start: 20,
        margin_end: 20,
        child: columns,
    });
    const empty = new Adw.StatusPage({
        paintable: Gtk.IconTheme.get_for_display(display).lookup_by_gicon(
            appIcon('list'), 128, window.get_scale_factor(), Gtk.TextDirection.NONE, 0),
        title: loadError ? 'Could Not Load Board' : 'Start Your Board',
        description: loadError
            ? `Your saved data has not been changed. ${loadError.message}`
            : 'Add a list, then fill it with cards.',
    });
    const stack = new Gtk.Stack();
    stack.add_named(empty, 'empty');
    stack.add_named(scroller, 'board');
    const noteRichText = createRichTextEditor({
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        left_margin: 16,
        right_margin: 16,
        top_margin: 16,
        bottom_margin: 16,
        pixels_below_lines: 3,
        pixels_inside_wrap: 3,
        hexpand: true,
        vexpand: true,
        css_classes: ['scrumboard-note-text'],
    });
    const noteTextView = noteRichText.view;
    const noteFormatting = createRichTextToolbar(noteRichText, {colors: true});
    noteFormatting.toolbar.halign = Gtk.Align.START;
    noteFormatting.toolbar.margin_start = 8;
    noteFormatting.toolbar.margin_top = 6;
    const noteEditor = new Gtk.ScrolledWindow({
        child: noteTextView,
        hexpand: true,
        vexpand: true,
    });
    const noteContent = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        hexpand: true,
        vexpand: true,
    });
    noteContent.append(noteFormatting.toolbar);
    noteContent.append(noteEditor);
    stack.add_named(new Gtk.Frame({
        child: noteContent,
        hexpand: true,
        vexpand: true,
        margin_top: 12,
        margin_bottom: 12,
        margin_start: 12,
        margin_end: 12,
        css_classes: ['scrumboard-note-card'],
    }), 'note');
    const listActions = new Gtk.Box({
        spacing: 4, margin_start: 20, margin_top: 8,
        halign: Gtk.Align.START, css_classes: ['scrumboard-board-list-actions'],
    });
    const headerRows = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.VERTICAL});
    headerRows.add_widget(boardsHeader);
    headerRows.add_widget(listActions);
    listActions.append(addListButton);
    listActions.append(boardMenuButton);
    stack.vexpand = true;
    const boardContent = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    boardContent.append(listActions);
    boardContent.append(stack);
    const contentStack = new Gtk.Stack();
    contentStack.add_named(boardContent, 'board');
    let helpView = null;
    let helpBuildId = 0;
    helpButton.connect('toggled', () => {
        if (helpBuildId) {
            GLib.source_remove(helpBuildId);
            helpBuildId = 0;
        }
        if (!helpButton.active) {
            contentStack.set_visible_child_name('board');
            return;
        }
        if (helpView) {
            contentStack.set_visible_child_name('help');
            helpView.focusSearch();
            return;
        }
        helpBuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            helpBuildId = 0;
            if (!helpButton.active)
                return GLib.SOURCE_REMOVE;
            helpView = createHelpView(() => helpButton.active = false);
            contentStack.add_named(helpView.widget, 'help');
            contentStack.set_visible_child_name('help');
            helpView.focusSearch();
            return GLib.SOURCE_REMOVE;
        });
    });
    toastOverlay.set_child(contentStack);

    const reportError = error => {
        console.error(`Boardwalk: ${error.message}`);
        toastOverlay.add_toast(new Adw.Toast({title: error.message}));
    };
    const spellChecker = new SpellChecker(reportError);
    noteTextView.update_property([Gtk.AccessibleProperty.LABEL], ['Note content']);
    spellChecker.attach(noteTextView, () =>
        !workspace.notes?.find(note => note.id === selectedNoteId)?.protected);
    window.connect('destroy', () => spellChecker.close());
    const commitWorkspace = (mutate, onError = null, renderNow = true) => {
        let removedAttachments = [];
        try {
            const next = JSON.parse(JSON.stringify(workspace));
            mutate(next);
            const attachments = data => data.boards.flatMap(board =>
                board.lists.flatMap(list => list.cards.flatMap(cardFiles)));
            const remainingIds = new Set(attachments(next).map(item => item.id));
            removedAttachments = attachments(workspace).filter(item => !remainingIds.has(item.id));
            cancelMotion();
            const motion = renderNow ? captureMotion(activeBoard(workspace), activeBoard(next)) : [];
            store.save(next);
            workspace = next;
            if (renderNow) {
                render();
                playMotion(motion);
            }
        } catch (error) {
            reportError(error);
            onError?.(error);
            return false;
        }
        if (removedAttachments.length) {
            try {
                store.removeAttachments(removedAttachments);
            } catch (error) {
                reportError(error);
            }
        }
        return true;
    };

    function flushNoteText() {
        if (noteSaveTimeout) {
            GLib.source_remove(noteSaveTimeout);
            noteSaveTimeout = 0;
        }
        if (!noteTextDirty || !selectedNoteId)
            return true;
        const noteId = selectedNoteId;
        const note = workspace.notes?.find(item => item.id === noteId);
        if (!note)
            return true;
        if (note.protected && !getNoteProtectionKey()) {
            reportError(new Error('Unlock this note before editing it.'));
            return false;
        }
        const content = noteRichText.serialize();
        const saveContent = note.protected
            ? next => setProtectedNoteContent(next, noteId,
                encryptNoteContent(JSON.stringify(content), noteId, getNoteProtectionKey(), 2))
            : next => setNoteContent(next, noteId, content.text, content.formats);
        if (!commitWorkspace(saveContent, null, false))
            return false;
        noteTextDirty = false;
        return true;
    }

    const scheduleNoteSave = () => {
        if (noteTextLoading || !selectedNoteId)
            return;
        noteTextDirty = true;
        if (noteSaveTimeout)
            GLib.source_remove(noteSaveTimeout);
        noteSaveTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
            noteSaveTimeout = 0;
            flushNoteText();
            return GLib.SOURCE_REMOVE;
        });
    };
    noteTextView.buffer.connect('changed', scheduleNoteSave);
    for (const signal of ['apply-tag', 'remove-tag']) {
        noteTextView.buffer.connect_after(signal, (_buffer, tag) => {
            if ([...noteRichText.tags.values()].includes(tag) || noteRichText.links.has(tag) ||
                noteRichText.colors.has(tag))
                scheduleNoteSave();
        });
    }
    const noteFocus = new Gtk.EventControllerFocus();
    noteFocus.connect('leave', () => flushNoteText());
    noteTextView.add_controller(noteFocus);
    window.connect('close-request', () => !flushNoteText());
    window.connect('destroy', () => {
        flushNoteText();
        if (noteSaveTimeout) {
            GLib.source_remove(noteSaveTimeout);
            noteSaveTimeout = 0;
        }
        clearNoteProtectionKey();
    });

    const commit = (mutate, onError = null, renderNow = true) =>
        commitWorkspace(next => mutate(activeBoard(next)), onError, renderNow);

    function popupContent(menu, title, closeTooltip = 'Close popup') {
        const content = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8,
            margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
            width_request: 300,
        });
        const header = new Gtk.Box({spacing: 6});
        header.append(new Gtk.Label({
            label: title, xalign: 0, hexpand: true,
            css_classes: ['heading', 'scrumboard-popup-title'],
        }));
        const close = closeButton(closeTooltip);
        close.connect('clicked', () => menu.popdown());
        header.append(close);
        content.append(header);
        menu.child = content;
        return content;
    }

    function popupActions(...buttons) {
        const row = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, halign: Gtk.Align.END,
        });
        for (const button of buttons)
            row.append(button);
        return row;
    }

    function editTitle(anchor, title, initial, acceptLabel, onAccept, field = 'title') {
        const allowEmpty = field === 'description';
        const dialog = new Gtk.Popover({css_classes: ['scrumboard-date-menu', 'scrumboard-title-popup']});
        const content = popupContent(dialog, title);
        const entry = new Gtk.Entry({
            text: initial,
            placeholder_text: allowEmpty ? 'Brief description (optional)' : 'Title',
            hexpand: true,
        });
        entry.update_property([Gtk.AccessibleProperty.LABEL], [title]);
        spellChecker.attach(entry);
        const save = new Gtk.Button({
            label: acceptLabel, tooltip_text: `Save ${field}`,
            css_classes: ['suggested-action'], sensitive: allowEmpty || !!entry.text.trim(),
        });
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: `Cancel ${field}`});
        content.append(entry);
        content.append(popupActions(cancel, save));
        entry.connect('changed', () => save.sensitive = allowEmpty || !!entry.text.trim());
        const submit = () => {
            if (save.sensitive)
                onAccept(entry.text.trim());
        };
        save.connect('clicked', submit);
        entry.connect('activate', submit);
        cancel.connect('clicked', () => {
            dialog.popdown();
            dismissAnchored(dialog);
        });
        presentAnchored(anchor, dialog);
        entry.grab_focus();
    }

    let noteLockTimeout = 0;
    function lockProtectedNotes() {
        if (!getNoteProtectionKey())
            return true;
        if (!flushNoteText()) {
            resetNoteLockTimer();
            return false;
        }
        clearNoteProtectionKey();
        if (noteLockTimeout)
            GLib.source_remove(noteLockTimeout);
        noteLockTimeout = 0;
        if (workspace.notes?.find(note => note.id === selectedNoteId)?.protected)
            render();
        else
            renderSidebar();
        return true;
    }
    function resetNoteLockTimer() {
        if (noteLockTimeout)
            GLib.source_remove(noteLockTimeout);
        noteLockTimeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            options.noteLockIdleSeconds ?? 900, () => {
                noteLockTimeout = 0;
                lockProtectedNotes();
                return GLib.SOURCE_REMOVE;
            });
    }
    const {getNoteProtectionKey, clearNoteProtectionKey, decryptNoteDocument,
        changeNoteProtection, unlockSelectedNote} = createNoteProtectionController({
        getWorkspace: () => workspace, getSelectedNoteId: () => selectedNoteId, noteTextView,
        popupContent, popupActions, dismissAnchored, presentAnchored, reportError, commitWorkspace, render,
        onKeyUnlocked: resetNoteLockTimer,
    });
    const noteActivity = new Gtk.EventControllerLegacy({propagation_phase: Gtk.PropagationPhase.CAPTURE});
    noteActivity.connect('event', () => {
        if (getNoteProtectionKey())
            resetNoteLockTimer();
        return Gdk.EVENT_PROPAGATE;
    });
    window.add_controller(noteActivity);
    window.connect('destroy', () => {
        if (noteLockTimeout)
            GLib.source_remove(noteLockTimeout);
    });

    const noteUnlockClick = new Gtk.GestureClick({button: Gdk.BUTTON_PRIMARY});
    noteUnlockClick.connect('pressed', () => unlockSelectedNote());
    noteTextView.add_controller(noteUnlockClick);
    const noteUnlockKey = new Gtk.EventControllerKey();
    noteUnlockKey.connect('key-pressed', (_controller, keyval) => {
        if (noteTextView.editable || (keyval !== Gdk.KEY_Return && keyval !== Gdk.KEY_space))
            return false;
        unlockSelectedNote();
        return true;
    });
    noteTextView.add_controller(noteUnlockKey);

    function inlineTitle(label, target, accessibleName, save, singleClick) {
        let timer = 0;
        let editing = false;
        const cancelTimer = () => {
            if (timer)
                GLib.source_remove(timer);
            timer = 0;
        };
        label.connect('unmap', cancelTimer);
        const gesture = new Gtk.GestureClick({
            button: Gdk.BUTTON_PRIMARY, propagation_phase: Gtk.PropagationPhase.CAPTURE,
        });
        gesture.connect('released', (click, nPress, x, y) => {
            if (editing || activeDrag || activeListDrag || !label.get_mapped())
                return;
            const [found, bounds] = label.compute_bounds(target);
            if (!found || x < bounds.get_x() || x >= bounds.get_x() + bounds.get_width() ||
                y < bounds.get_y() || y >= bounds.get_y() + bounds.get_height())
                return;
            click.set_state(Gtk.EventSequenceState.CLAIMED);
            if (nPress === 1) {
                cancelTimer();
                timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
                    Gtk.Settings.get_default().gtk_double_click_time, () => {
                        timer = 0;
                        if (label.get_mapped())
                            singleClick();
                        return GLib.SOURCE_REMOVE;
                    });
            } else if (nPress === 2) {
                cancelTimer();
                const parent = label.get_parent();
                const previous = label.get_prev_sibling();
                const initial = label.label;
                const entry = new Gtk.Entry({
                    text: initial, hexpand: true, margin_start: label.margin_start,
                    has_frame: false, css_classes: ['flat', 'scrumboard-inline-title'],
                });
                entry.update_property([Gtk.AccessibleProperty.LABEL], [accessibleName]);
                spellChecker.attach(entry);
                editing = true;
                const focusOnClick = target.focus_on_click;
                if (target instanceof Gtk.Button)
                    target.focus_on_click = false;
                parent.remove(label);
                parent.insert_child_after(entry, previous);
                let finishing = false;
                const restore = (value = initial) => {
                    finishing = true;
                    editing = false;
                    if (target instanceof Gtk.Button)
                        target.focus_on_click = focusOnClick;
                    label.label = value;
                    parent.remove(entry);
                    parent.insert_child_after(label, previous);
                };
                const finish = () => {
                    if (finishing)
                        return;
                    const value = entry.text.trim();
                    if (!value) {
                        entry.add_css_class('error');
                        reportError(new Error('Title cannot be empty.'));
                        return;
                    }
                    if (value === initial) {
                        restore();
                        return;
                    }
                    if (save(value))
                        restore(value);
                    else
                        entry.add_css_class('error');
                };
                entry.connect('changed', () => entry.remove_css_class('error'));
                entry.connect('activate', finish);
                const focus = new Gtk.EventControllerFocus();
                focus.connect('leave', () => {
                    if (!finishing) {
                        // GTK is still walking the focus chain when it emits leave.
                        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                            if (!focus.contains_focus && entry.get_mapped())
                                finish();
                            return GLib.SOURCE_REMOVE;
                        });
                    }
                });
                entry.add_controller(focus);
                const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
                keys.connect('key-pressed', (_controller, keyval) => {
                    if (keyval !== Gdk.KEY_Escape)
                        return false;
                    restore();
                    return true;
                });
                entry.add_controller(keys);
                entry.grab_focus();
                entry.select_region(0, -1);
            }
        });
        target.add_controller(gesture);
        return () => editing;
    }

    function showBoardCreation(anchor, kind) {
        const useTemplate = kind === 'template';
        const emptyBoard = kind === 'empty';
        const heading = emptyBoard ? 'Empty board' : useTemplate ? 'Use a template' : 'Clone existing board';
        const action = emptyBoard ? 'empty' : useTemplate ? 'template' : 'clone';
        const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        const content = popupContent(menu, heading);
        const sources = useTemplate ? BOARD_TEMPLATES : workspace.boards;
        const boards = Gtk.DropDown.new_from_strings(sources.map(board => board.title));
        boards.selected = useTemplate ? 0 : sources.findIndex(board => board.id === workspace.activeBoardId);
        const sourceLabel = useTemplate ? 'Board template' : 'Board to clone';
        boards.update_property([Gtk.AccessibleProperty.LABEL], [sourceLabel]);
        boards.tooltip_text = sourceLabel;
        if (!emptyBoard)
            content.append(boards);
        const name = new Gtk.Entry({
            placeholder_text: 'Board name', activates_default: true,
        });
        if (!emptyBoard && !useTemplate) {
            name.text = `${sources[boards.selected].title} (copy)`;
            boards.connect('notify::selected', () => name.text = `${sources[boards.selected].title} (copy)`);
        }
        spellChecker.attach(name);
        name.update_property([Gtk.AccessibleProperty.LABEL], ['Board name']);
        content.append(name);
        const description = new Gtk.Entry({placeholder_text: 'Brief description (optional)', activates_default: true});
        description.update_property([Gtk.AccessibleProperty.LABEL], ['Board description']);
        spellChecker.attach(description);
        content.append(description);
        const create = new Gtk.Button({
            label: 'Create', tooltip_text: emptyBoard ? 'Create empty board' :
                useTemplate ? 'Create template board' : 'Create cloned board',
            css_classes: ['suggested-action'],
        });
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: `Cancel ${action}`});
        content.append(popupActions(cancel, create));
        const updateCreate = () =>
            create.sensitive = (emptyBoard || !!sources[boards.selected]) && !!name.text.trim();
        boards.connect('notify::selected', updateCreate);
        name?.connect('changed', updateCreate);
        updateCreate();
        create.connect('clicked', () => {
            if (!create.sensitive)
                return;
            if (!flushNoteText())
                return;
            const source = sources[boards.selected];
            const previousNoteId = selectedNoteId;
            selectedNoteId = null;
            if (!commitWorkspace(next => {
                addBoard(next, GLib.uuid_string_random(), name.text, description.text);
                if (!emptyBoard) {
                    for (const list of source.lists.filter(list => !list.archived))
                        addList(activeBoard(next), GLib.uuid_string_random(), list.title);
                }
            }))
                selectedNoteId = previousNoteId;
        });
        cancel.connect('clicked', () => {
            menu.popdown();
            dismissAnchored(menu);
        });
        menu.set_default_widget(create);
        presentAnchored(anchor, menu);
        (name ?? boards).grab_focus();
    }

    function showNewNote(anchor) {
        const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        const content = popupContent(menu, 'New Note');
        const name = new Gtk.Entry({placeholder_text: 'Note name', activates_default: true});
        name.update_property([Gtk.AccessibleProperty.LABEL], ['Note name']);
        spellChecker.attach(name);
        content.append(name);
        const description = new Gtk.Entry({
            placeholder_text: 'Description (optional)', activates_default: true,
        });
        description.update_property([Gtk.AccessibleProperty.LABEL], ['Note description']);
        spellChecker.attach(description);
        content.append(description);
        const create = new Gtk.Button({
            label: 'Create', tooltip_text: 'Create note',
            css_classes: ['suggested-action'],
        });
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: 'Cancel note creation'});
        content.append(popupActions(cancel, create));
        const updateCreate = () => create.sensitive = !!name.text.trim();
        name.connect('changed', updateCreate);
        updateCreate();
        create.connect('clicked', () => {
            if (!create.sensitive || !flushNoteText())
                return;
            const id = GLib.uuid_string_random();
            const previousNoteId = selectedNoteId;
            selectedNoteId = id;
            if (!commitWorkspace(next => addNote(next, id, name.text, description.text))) {
                selectedNoteId = previousNoteId;
                return;
            }
            noteTextView.grab_focus();
        });
        cancel.connect('clicked', () => {
            menu.popdown();
            dismissAnchored(menu);
        });
        menu.set_default_widget(create);
        presentAnchored(anchor, menu);
        name.grab_focus();
    }

    function showOrderList(anchor, list) {
        const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        const content = popupContent(menu, 'Order list');
        for (const [label, by] of [
            ['by Card title', 'title'], ['by Due date', 'dueDate'], ['by Creation date', 'createdAt'],
        ]) {
            const button = new Gtk.Button({label});
            button.connect('clicked', () => commit(next => orderList(next, list.id, by)));
            content.append(button);
        }
        presentAnchored(anchor, menu);
    }

    function showAddCard(anchor, list) {
        const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        const content = popupContent(menu, 'Add Card', 'Close add card');
        const entry = new Gtk.Entry({placeholder_text: 'Add a title here...'});
        spellChecker.attach(entry);
        entry.update_property([Gtk.AccessibleProperty.LABEL], ['Card title']);
        content.append(entry);
        const add = new Gtk.Button({
            label: 'Add', tooltip_text: 'Create card', css_classes: ['suggested-action'],
            sensitive: false,
        });
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: 'Cancel add card'});
        content.append(popupActions(cancel, add));
        entry.connect('changed', () => add.sensitive = !!entry.text.trim());
        const submit = () => {
            if (!add.sensitive)
                return;
            const title = entry.text.trim();
            menu.popdown();
            dismissAnchored(menu);
            const cardId = GLib.uuid_string_random();
            animatedNewCard = cardId;
            commit(next => addCard(next, list.id, cardId, title));
            animatedNewCard = null;
        };
        add.connect('clicked', submit);
        entry.connect('activate', submit);
        cancel.connect('clicked', () => menu.popdown());
        presentAnchored(anchor, menu);
        entry.grab_focus();
    }

    function confirmAction(anchor, heading, body, onConfirm,
        {label = 'Delete', action = 'deletion', destructive = true} = {}) {
        const dialog = new Gtk.Popover({css_classes: ['scrumboard-date-menu', 'scrumboard-confirm-popup']});
        const content = popupContent(dialog, heading);
        content.append(new Gtk.Label({label: body, xalign: 0, wrap: true, max_width_chars: 40}));
        const cancel = new Gtk.Button({label: 'Cancel', tooltip_text: `Cancel ${action}`});
        const remove = new Gtk.Button({
            label, tooltip_text: `Confirm ${action}`,
            css_classes: [destructive ? 'destructive-action' : 'suggested-action'],
        });
        content.append(popupActions(cancel, remove));
        cancel.connect('clicked', () => {
            dialog.popdown();
            dismissAnchored(dialog);
        });
        remove.connect('clicked', onConfirm);
        const key = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        key.connect('key-pressed', (_controller, keyval) => {
            if (keyval !== Gdk.KEY_Escape)
                return false;
            cancel.emit('clicked');
            return true;
        });
        dialog.add_controller(key);
        const defaultButton = destructive ? cancel : remove;
        dialog.set_default_widget(defaultButton);
        presentAnchored(anchor, dialog);
        defaultButton.grab_focus();
        return dialog;
    }

    function deleteList(anchor, list) {
        confirmAction(anchor, 'Delete List?',
            `Delete "${list.title}" and its ${list.cards.length} card(s)? This cannot be undone.`,
            () => commit(next => removeList(next, list.id)));
    }

    function deleteCard(anchor, list, card) {
        confirmAction(anchor, 'Delete Card?',
            `Delete "${card.title}"? This cannot be undone.`,
            () => commit(next => removeCard(next, list.id, card.id)));
    }

    const showCardTransfer = createCardTransfer({
        store, getWorkspace: () => workspace, setWorkspace: next => workspace = next,
        popupContent, popupActions, presentAnchored, reportError, render,
    });

    const galleryThumbnails = new Map();
    function showCardHeader(anchor, list, card) {
        const dialog = new Gtk.Popover({autohide: false, css_classes: ['scrumboard-date-menu']});
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, keyval) => {
            if (keyval !== Gdk.KEY_Escape)
                return false;
            dialog.popdown();
            return true;
        });
        dialog.add_controller(keys);
        const content = popupContent(dialog, 'Card header');
        if (card.headerColor || card.headerImage) {
            const remove = new Gtk.Button({label: 'Remove header', tooltip_text: 'Remove header'});
            remove.connect('clicked', () =>
                commit(next => setCardHeaderColor(next, list.id, card.id, null)));
            const header = content.get_first_child();
            const title = header.get_first_child();
            const close = header.get_last_child();
            header.remove(title);
            header.remove(close);
            content.remove(header);
            title.hexpand = false;
            content.prepend(new Gtk.CenterBox({
                start_widget: title, center_widget: remove, end_widget: close,
            }));
        }
        const colorSection = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8, css_classes: ['scrumboard-editor-section'],
        });
        colorSection.append(new Gtk.Label({label: 'Choose a color', xalign: 0, css_classes: ['heading']}));
        const colors = new Gtk.Grid({
            row_spacing: 6, column_spacing: 6, halign: Gtk.Align.CENTER,
        });
        for (const [index, color] of Object.keys(CARD_HEADER_COLORS).entries()) {
            const name = `${color[0].toUpperCase()}${color.slice(1)} header`;
            const button = new Gtk.Button({
                tooltip_text: name, css_classes: ['scrumboard-header-color', color],
                child: new Gtk.Image({
                    gicon: appIcon('check'), opacity: card.headerColor === color ? 1 : 0,
                }),
            });
            button.update_property([Gtk.AccessibleProperty.LABEL], [name]);
            button.connect('clicked', () =>
                commit(next => setCardHeaderColor(next, list.id, card.id, color)));
            colors.attach(button, index % 5, Math.floor(index / 5), 1, 1);
        }
        colorSection.append(colors);
        content.append(colorSection);
        const imageSection = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8, css_classes: ['scrumboard-editor-section'],
        });
        imageSection.append(new Gtk.Label({label: 'Choose an image', xalign: 0, css_classes: ['heading']}));
        const choose = new Gtk.Button({
            label: 'Select image', tooltip_text: 'Choose header image', halign: Gtk.Align.START,
            css_classes: ['suggested-action'],
        });
        imageSection.append(choose);
        const cancellable = new Gio.Cancellable();
        dialog.connect('closed', () => cancellable.cancel());
        const applyImage = async selectFile => {
            if (!choose.sensitive)
                return;
            const before = workspace;
            let pending = null;
            let copied = false;
            let saved = false;
            choose.sensitive = false;
            colors.sensitive = false;
            collectionSection.sensitive = false;
            try {
                const file = await selectFile();
                if (!file || cancellable.is_cancelled())
                    return;
                const prepared = await prepareHeaderImage(file, cancellable);
                if (cancellable.is_cancelled() || !dialog.get_parent())
                    return;
                pending = {...prepared.image, bytes: prepared.bytes};
                await store.copyAttachments([pending], cancellable);
                copied = true;
                if (cancellable.is_cancelled() || !dialog.get_parent())
                    return;
                if (workspace !== before)
                    throw new Error('The board changed while preparing the image. Please try again.');
                saved = commit(next => setCardHeaderImage(next, list.id, card.id, prepared.image));
            } catch (error) {
                if (!cancellable.is_cancelled())
                    reportError(error);
            } finally {
                if (copied && !saved) {
                    try {
                        store.removeAttachments([pending]);
                    } catch (error) {
                        reportError(error);
                    }
                }
                if (dialog.get_parent()) {
                    choose.sensitive = true;
                    colors.sensitive = true;
                    collectionSection.sensitive = true;
                    choose.grab_focus();
                }
            }
        };
        choose.connect('clicked', () =>
            applyImage(() => (options.chooseHeaderImage ?? chooseHeaderImage)(window, cancellable)));
        content.append(imageSection);
        const collectionSection = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8, css_classes: ['scrumboard-editor-section'],
        });
        collectionSection.append(new Gtk.Label({label: 'Use these images', xalign: 0, css_classes: ['heading']}));
        const gallery = new Gtk.Grid({
            row_spacing: 6, column_spacing: 6, column_homogeneous: true, halign: Gtk.Align.CENTER,
        });
        for (const [index, image] of CARD_HEADER_IMAGES.entries()) {
            const file = HEADER_IMAGE_DIRECTORY.get_child(image.file);
            const thumbnail = new Gtk.DrawingArea({content_width: 52, content_height: 32});
            const button = new Gtk.Button({
                child: thumbnail, tooltip_text: image.title, css_classes: ['scrumboard-header-image'],
            });
            button.update_property([Gtk.AccessibleProperty.LABEL], [image.title]);
            try {
                if (!galleryThumbnails.has(image.file))
                    galleryThumbnails.set(image.file, GdkPixbuf.Pixbuf.new_from_file_at_scale(
                        file.get_path(), 104, 64, true));
                drawHeaderImage(thumbnail, galleryThumbnails.get(image.file));
            } catch (error) {
                button.sensitive = false;
                button.tooltip_text = `Could not load ${image.title}: ${error.message}`;
                reportError(new Error(button.tooltip_text));
            }
            button.connect('clicked', () => {
                if (button.sensitive)
                    applyImage(() => file);
            });
            gallery.attach(button, index % 4, Math.floor(index / 4), 1, 1);
        }
        const galleryScroller = new Gtk.ScrolledWindow({
            child: gallery, hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            propagate_natural_height: true,
        });
        collectionSection.append(galleryScroller);
        galleryScroller.connect('realize', () => {
            const visibleRows = Math.min(4, Math.ceil(CARD_HEADER_IMAGES.length / 4));
            const [, rowHeight] = gallery.get_first_child().measure(Gtk.Orientation.VERTICAL, -1);
            const galleryHeight = visibleRows * rowHeight + (visibleRows - 1) * gallery.get_row_spacing();
            galleryScroller.min_content_height = galleryHeight;
            galleryScroller.max_content_height = galleryHeight;
        });
        content.append(collectionSection);
        dialog.set_default_widget(choose);
        presentAnchored(anchor, dialog);
        choose.grab_focus();
    }

    function showCardActions(anchor, list, card, pointingTo = null) {
        showMenu(anchor, [{
            gicon: appIcon('image'),
            label: card.headerColor || card.headerImage ? 'Edit header' : 'Add header',
            onActivate: () => showCardHeader(anchor, list, card),
        }, {
            gicon: appIcon('arrow-bend-up-right'),
            label: 'Move card',
            onActivate: () => showCardTransfer(anchor, list, card, false),
        }, {
            gicon: appIcon('copy'),
            label: 'Copy card',
            onActivate: () => showCardTransfer(anchor, list, card, true),
        }, {
            gicon: appIcon('archive'),
            label: 'Archive',
            onActivate: () => confirmAction(anchor, 'Archive Card?',
                `Archive "${card.title}"? The card and all its details will be kept.`,
                () => commit(next => archiveCard(next, list.id, card.id)),
                {label: 'Archive', action: 'archiving', destructive: false}),
        }, {
            gicon: appIcon('trash'),
            label: 'Delete',
            onActivate: () => deleteCard(anchor, list, card),
        }], pointingTo);
    }

    function openSearchResult(result) {
        if (!flushNoteText())
            return;
        const previousNoteId = selectedNoteId;
        const wasShowingNote = selectedNoteId !== null;
        const boardWasActive = result.boardId === workspace.activeBoardId;
        selectedNoteId = null;
        if (!boardWasActive &&
            !commitWorkspace(next => selectBoard(next, result.boardId))) {
            selectedNoteId = previousNoteId;
            return;
        }
        if (wasShowingNote && boardWasActive)
            render();
        closeSearchResults();
        if (result.archived) {
            showArchivedItems(searchButton, result.boardId, result);
            return;
        }
        if (!result.listId)
            return;
        const target = listWidgets.find(item => item.id === result.listId);
        if (!target) {
            reportError(new Error('This list no longer exists.'));
            return;
        }
        window.add_tick_callback(() => {
            if (!target.widget.get_mapped())
                return GLib.SOURCE_REMOVE;
            if (!target.widget.get_width() || !target.scroller.get_height())
                return GLib.SOURCE_CONTINUE;
            const [, bounds] = target.widget.compute_bounds(columns);
            const adjustment = scroller.get_hadjustment();
            adjustment.clamp_page(bounds.get_x(), bounds.get_x() + bounds.get_width());
            if (result.cardId) {
                const match = target.cards.find(item => item.id === result.cardId);
                if (!match) {
                    reportError(new Error('This card no longer exists.'));
                    return GLib.SOURCE_REMOVE;
                }
                const [, cardBounds] = match.widget.compute_bounds(target.scroller.get_child());
                target.scroller.get_vadjustment().clamp_page(
                    cardBounds.get_y(), cardBounds.get_y() + cardBounds.get_height());
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    if (match.button.get_mapped())
                        match.button.emit('clicked');
                    return GLib.SOURCE_REMOVE;
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    }
    const {showSearch, closeSearchResults} = createSearchPopover({
        window, display, searchEntry, searchControl, getWorkspace: () => workspace,
        openResult: openSearchResult, presentAnchored, dismissAnchored, reportError,
    });
    searchEntry.connect('activate', showSearch);
    searchEntry.connect('changed', closeSearchResults);
    searchReveal.connect('notify::child-revealed', () => {
        if (searchReveal.child_revealed && searchReveal.reveal_child)
            searchEntry.grab_focus();
    });
    const fitSearchField = () => {
        const [hasTitle, titleBounds] = windowTitle.compute_bounds(window);
        const [hasControl, controlBounds] = searchControl.compute_bounds(window);
        if (!hasTitle || !hasControl)
            return;
        const [textX] = windowTitle.get_layout_offsets();
        const width = Math.max(1, Math.floor(titleBounds.get_x() + textX - controlBounds.get_x() - 12));
        if (searchEntry.width_request !== width)
            searchEntry.width_request = width;
    };
    let searchSizingTick = 0;
    searchButton.connect('clicked', () => {
        fitSearchField();
        searchButton.opacity = 0;
        searchButton.can_target = false;
        searchButton.focusable = false;
        searchReveal.reveal_child = true;
        searchEntry.grab_focus();
        if (!searchSizingTick) {
            searchSizingTick = searchControl.add_tick_callback(() => {
                if (!searchReveal.reveal_child && !searchReveal.child_revealed) {
                    searchSizingTick = 0;
                    return GLib.SOURCE_REMOVE;
                }
                fitSearchField();
                return GLib.SOURCE_CONTINUE;
            });
        }
    });
    const searchKeys = new Gtk.EventControllerKey();
    searchKeys.connect('key-pressed', (_controller, keyval) => {
        if (keyval !== Gdk.KEY_Escape || !searchReveal.reveal_child)
            return false;
        closeSearchResults();
        searchButton.opacity = 1;
        searchButton.can_target = true;
        searchButton.focusable = true;
        searchButton.grab_focus();
        searchEntry.text = '';
        searchReveal.reveal_child = false;
        return true;
    });
    searchControl.add_controller(searchKeys);

    const showArchivedItems = createArchivePopover({
        window, display, popupContent, iconButton, commitWorkspace, getWorkspace: () => workspace,
        dismissWithin, createCardContent, confirmAction, dismissAnchored, presentAnchored, render,
    });

    const editCard = createCardEditor({
        window, display, store, options, getWorkspace: () => workspace, spellChecker,
        commit, render, reportError, completionButton, confirmAction, iconButton, closeButton,
        popupActions, showCardActions, showMenu, presentAnchored, dismissAnchored,
    });

    function renderSidebar() {
        boardList.remove_all();
        for (const [index, item] of workspace.boards.entries()) {
            const rowContent = new Gtk.Grid({column_spacing: 6});
            rowContent.attach(new Gtk.Label({
                label: item.title,
                xalign: 0,
                hexpand: true,
                valign: Gtk.Align.CENTER,
                ellipsize: Pango.EllipsizeMode.END,
            }), 0, 0, 1, 1);
            if (item.description) {
                rowContent.attach(new Gtk.Label({
                    label: item.description, xalign: 0, ellipsize: Pango.EllipsizeMode.END,
                    tooltip_text: item.description, css_classes: ['dim-label', 'caption'],
                }), 0, 1, 1, 1);
            }
            const more = iconButton('dots-three', 'Board actions');
            more.add_css_class('scrumboard-sidebar-actions');
            const actions = [{
                iconName: 'caret-up',
                label: 'Move up',
                sensitive: index > 0,
                onActivate: () => {
                    if (flushNoteText())
                        commitWorkspace(next => moveBoard(next, item.id, -1));
                },
            }, {
                iconName: 'caret-down',
                label: 'Move down',
                sensitive: index < workspace.boards.length - 1,
                onActivate: () => {
                    if (flushNoteText())
                        commitWorkspace(next => moveBoard(next, item.id, 1));
                },
            }, {
                iconName: 'pencil-simple',
                label: 'Rename board',
                onActivate: () => editTitle(more, 'Rename Board', item.title, 'Save',
                    text => commitWorkspace(next => renameBoard(next, item.id, text))),
            }, {
                iconName: 'text-align-left',
                label: 'Edit description',
                onActivate: () => editTitle(more, 'Edit Description', item.description ?? '', 'Save',
                    text => commitWorkspace(next => setBoardDescription(next, item.id, text)), 'description'),
            }, {
                gicon: appIcon('archive'),
                label: 'Restore archived items',
                onActivate: () => showArchivedItems(more, item.id),
            }];
            if (workspace.boards.length > 1) {
                actions.push({
                    iconName: 'trash',
                    label: 'Delete board',
                    onActivate: () => confirmAction(more, 'Delete Board?',
                        `Delete "${item.title}" with all its lists and cards? This cannot be undone.`,
                        () => commitWorkspace(next => removeBoard(next, item.id))),
                });
            }
            more.connect('clicked', () => showMenu(more, actions));
            rowContent.attach(more, 1, 0, 1, 1);
            const row = new Gtk.ListBoxRow({child: rowContent});
            row.boardId = item.id;
            boardList.append(row);
            if (!selectedNoteId && item.id === workspace.activeBoardId)
                boardList.select_row(row);
        }
        notesList.remove_all();
        for (const [index, note] of (workspace.notes ?? []).entries()) {
            const rowContent = new Gtk.Grid({column_spacing: 6});
            rowContent.attach(new Gtk.Label({
                label: note.title,
                xalign: 0,
                hexpand: true,
                valign: Gtk.Align.CENTER,
                ellipsize: Pango.EllipsizeMode.END,
            }), 0, 0, 1, 1);
            if (note.description) {
                rowContent.attach(new Gtk.Label({
                    label: note.description, xalign: 0, ellipsize: Pango.EllipsizeMode.END,
                    tooltip_text: note.description, css_classes: ['dim-label', 'caption'],
                }), 0, 1, 1, 1);
            }
            const more = iconButton('dots-three', 'Note actions');
            more.add_css_class('scrumboard-sidebar-actions');
            const actions = [{
                iconName: 'caret-up',
                label: 'Move up',
                sensitive: index > 0,
                onActivate: () => {
                    if (flushNoteText())
                        commitWorkspace(next => moveNote(next, note.id, -1));
                },
            }, {
                iconName: 'caret-down',
                label: 'Move down',
                sensitive: index < workspace.notes.length - 1,
                onActivate: () => {
                    if (flushNoteText())
                        commitWorkspace(next => moveNote(next, note.id, 1));
                },
            }, {
                iconName: note.protected ? 'lock-open' : 'lock',
                label: note.protected ? 'Remove protection' : 'Protect',
                onActivate: () => {
                    if (flushNoteText())
                        changeNoteProtection(more, note);
                },
            }, {
                iconName: 'pencil-simple',
                label: 'Rename note',
                onActivate: () => {
                    if (flushNoteText())
                        editTitle(more, 'Rename Note', note.title, 'Save',
                            text => commitWorkspace(next => renameNote(next, note.id, text)));
                },
            }, {
                iconName: 'text-align-left',
                label: 'Edit description',
                onActivate: () => {
                    if (flushNoteText())
                        editTitle(more, 'Edit Description', note.description, 'Save',
                            text => commitWorkspace(next => setNoteDescription(next, note.id, text)),
                            'description');
                },
            }, {
                iconName: 'trash',
                label: 'Delete note',
                onActivate: () => confirmAction(more, 'Delete Note?',
                    `Delete "${note.title}"? This cannot be undone.`,
                    () => {
                        if (flushNoteText() &&
                            commitWorkspace(next => removeNote(next, note.id)) &&
                            !workspace.noteProtection)
                            clearNoteProtectionKey();
                    }),
            }];
            if (note.protected && getNoteProtectionKey()) {
                actions.unshift({
                    iconName: 'lock',
                    label: 'Lock protected notes',
                    onActivate: lockProtectedNotes,
                });
            }
            more.connect('clicked', () => showMenu(more, actions));
            rowContent.attach(more, 1, 0, 1, 1);
            const row = new Gtk.ListBoxRow({child: rowContent});
            row.noteId = note.id;
            notesList.append(row);
            if (note.id === selectedNoteId)
                notesList.select_row(row);
        }
    }

    boardList.connect('row-activated', (_list, row) => {
        if (!flushNoteText())
            return;
        const previousNoteId = selectedNoteId;
        const wasShowingNote = selectedNoteId !== null;
        selectedNoteId = null;
        if (row.boardId !== workspace.activeBoardId) {
            if (!commitWorkspace(next => selectBoard(next, row.boardId)))
                selectedNoteId = previousNoteId;
        } else if (wasShowingNote) {
            render();
        }
    });
    notesList.connect('row-activated', (_list, row) => {
        if (!flushNoteText())
            return;
        selectedNoteId = row.noteId;
        render();
        const note = workspace.notes.find(item => item.id === selectedNoteId);
        if (note?.protected && !getNoteProtectionKey())
            unlockSelectedNote();
        else
            noteTextView.grab_focus();
    });
    addNoteButton.connect('clicked', () => {
        if (flushNoteText())
            showNewNote(addNoteButton);
    });
    addBoardButton.connect('clicked', () => {
        const menu = new Gtk.Popover({css_classes: ['scrumboard-date-menu']});
        const content = popupContent(menu, 'New Board');
        const empty = new Gtk.Button({label: 'Empty board'});
        empty.connect('clicked', () => {
            menu.popdown();
            dismissAnchored(menu);
            showBoardCreation(addBoardButton, 'empty');
        });
        content.append(empty);
        const clone = new Gtk.Button({label: 'Clone existing board'});
        clone.connect('clicked', () => {
            menu.popdown();
            dismissAnchored(menu);
            showBoardCreation(addBoardButton, 'clone');
        });
        content.append(clone);
        const template = new Gtk.Button({label: 'Use a template'});
        template.connect('clicked', () => {
            menu.popdown();
            dismissAnchored(menu);
            showBoardCreation(addBoardButton, 'template');
        });
        content.append(template);
        presentAnchored(addBoardButton, menu);
    });

    const headerImageCache = new Map();
    let headerImageCacheBytes = 0;
    function loadCardHeaderImage(image) {
        const cached = headerImageCache.get(image.id);
        if (cached)
            return cached;
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file(store.attachmentFile(image).get_path());
        const size = pixbuf.get_rowstride() * pixbuf.get_height();
        const limit = 32 * 1024 * 1024;
        if (size <= limit) {
            while (headerImageCacheBytes + size > limit) {
                const id = headerImageCache.keys().next().value;
                const removed = headerImageCache.get(id);
                headerImageCacheBytes -= removed.get_rowstride() * removed.get_height();
                headerImageCache.delete(id);
            }
            headerImageCache.set(image.id, pixbuf);
            headerImageCacheBytes += size;
        }
        return pixbuf;
    }

    function createCardContent(board, card, trackDates = true) {
        const content = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 4,
            margin_top: 6, margin_bottom: 6, margin_start: 8, margin_end: 8,
        });
        const cardLabels = (board.labels ?? []).filter(label => (card.labelIds ?? []).includes(label.id));
        let labelHeights = null;
        if (cardLabels.length) {
            const labels = new Gtk.FlowBox({
                selection_mode: Gtk.SelectionMode.NONE,
                min_children_per_line: 1, max_children_per_line: 6,
                row_spacing: 4, column_spacing: 4, homogeneous: false,
                halign: Gtk.Align.START, css_classes: ['scrumboard-card-labels'],
            });
            for (const item of cardLabels) {
                const bar = new Gtk.Box({
                    tooltip_text: item.title, css_classes: ['scrumboard-card-label', item.color],
                });
                labels.append(new Gtk.FlowBoxChild({child: bar, tooltip_text: item.title}));
            }
            content.append(labels);
            labelHeights = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.VERTICAL});
            labelHeights.add_widget(labels);
        }
        const title = new Gtk.Label({
            label: card.title, xalign: 0, hexpand: true, wrap: true,
            wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 22,
            css_classes: ['scrumboard-card-title'],
        });
        spellChecker.attachLabel(title);
        content.append(title);
        if (card.startDate || card.dueDate) {
            const formatDate = value => {
                const [year, month, day] = value.split('-').map(Number);
                return formatDisplayDate(GLib.DateTime.new_local(year, month, day, 12, 0, 0));
            };
            const start = card.startDate ? formatDate(card.startDate) : '';
            const due = card.dueDate ? formatDate(card.dueDate) : '';
            const text = start && due
                ? `${start} - ${due}${card.dueTime ? `, ${card.dueTime}` : ''}`
                : start ? `Started: ${start}` : `${due}${card.dueTime ? `, ${card.dueTime}` : ''}`;
            const dateRow = new Gtk.Box({spacing: 4, css_classes: ['scrumboard-card-date-row']});
            dateRow.append(new Gtk.Image({gicon: appIcon('clock'), css_classes: ['dim-label']}));
            const dateLabel = new Gtk.Label({
                label: text, tooltip_text: text, xalign: 0, hexpand: true,
                ellipsize: Pango.EllipsizeMode.END, single_line_mode: true, max_width_chars: 22,
                css_classes: ['dim-label', 'scrumboard-card-date'],
            });
            dateRow.append(dateLabel);
            const refreshDate = now => {
                const overdue = !card.completed && isCardOverdue(card, now);
                if (overdue) {
                    const [found, color] = dateLabel.get_style_context().lookup_color('error_color');
                    if (!found)
                        throw new Error('Could not resolve the overdue date color.');
                    const attributes = new Pango.AttrList();
                    const channel = value => Math.round(Math.max(0, Math.min(1, value)) * 65535);
                    const red = Pango.attr_foreground_new(channel(color.red), channel(color.green), channel(color.blue));
                    const encoder = new TextEncoder();
                    red.start_index = encoder.encode(start ? `${start} - ` : '').length;
                    red.end_index = red.start_index + encoder.encode(due).length;
                    attributes.insert(red);
                    dateLabel.set_attributes(attributes);
                    dateLabel.add_css_class('overdue');
                } else {
                    dateLabel.set_attributes(null);
                    dateLabel.remove_css_class('overdue');
                }
            };
            refreshDate(GLib.DateTime.new_now_local());
            if (trackDates)
                dateRefreshers.push(refreshDate);
            content.append(dateRow);
        }
        const badges = new Gtk.Box({spacing: 6, css_classes: ['scrumboard-badges']});
        if (card.description?.trim()) {
            badges.append(new Gtk.Image({
                gicon: appIcon('text-align-left'), pixel_size: 12, valign: Gtk.Align.CENTER,
                tooltip_text: 'Has description', css_classes: ['dim-label'],
            }));
        }
        if (card.checklist?.length) {
            const done = card.checklist.filter(item => item.completed).length;
            const checklist = new Gtk.Box({spacing: 3, tooltip_text: 'Checklist progress'});
            checklist.append(new Gtk.Image({
                gicon: appIcon('list-checks'), pixel_size: 12,
                valign: Gtk.Align.CENTER, css_classes: ['dim-label'],
            }));
            checklist.append(new Gtk.Label({label: `${done}/${card.checklist.length}`, css_classes: ['dim-label']}));
            badges.append(checklist);
        }
        if (card.attachments?.length) {
            const attachments = new Gtk.Box({spacing: 3, tooltip_text: 'Attachments'});
            attachments.append(new Gtk.Image({
                gicon: appIcon('paperclip'), pixel_size: 12,
                valign: Gtk.Align.CENTER, css_classes: ['dim-label'],
            }));
            attachments.append(new Gtk.Label({label: String(card.attachments.length), css_classes: ['dim-label']}));
            badges.append(attachments);
        }
        if (card.comments?.length) {
            const comments = new Gtk.Box({spacing: 3, tooltip_text: 'Comments'});
            comments.append(new Gtk.Image({
                gicon: COMMENT_ICON, pixel_size: 12, valign: Gtk.Align.CENTER, css_classes: ['dim-label'],
            }));
            comments.append(new Gtk.Label({label: String(card.comments.length), css_classes: ['dim-label']}));
            badges.append(comments);
        }
        if (badges.get_first_child())
            content.append(badges);
        if (!card.headerColor && !card.headerImage)
            return {content, body: content, title, labelHeights};
        const decorated = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        if (card.headerImage) {
            const image = card.headerImage;
            const header = new Gtk.DrawingArea({
                content_height: Math.min(image.height, CARD_IMAGE_HEADER_HEIGHT),
                css_classes: ['scrumboard-card-image-header'],
                tooltip_text: `${image.width} x ${image.height}, ${GLib.format_size(image.size)}`,
                accessible_role: Gtk.AccessibleRole.IMG,
            });
            header.update_property([Gtk.AccessibleProperty.LABEL], ['Card header image']);
            try {
                drawHeaderImage(header, loadCardHeaderImage(image));
            } catch (error) {
                header.tooltip_text = `Could not load header image: ${error.message}`;
                reportError(new Error(header.tooltip_text));
            }
            decorated.append(header);
        } else {
            decorated.append(new Gtk.Box({
                css_classes: ['scrumboard-card-header', card.headerColor],
                accessible_role: Gtk.AccessibleRole.PRESENTATION,
            }));
        }
        decorated.append(content);
        return {content: decorated, body: content, title, labelHeights};
    }

    function render() {
        cancelMotion();
        const board = activeBoard(workspace);
        const visibleLists = board.lists.filter(list => !list.archived);
        const note = workspace.notes?.find(item => item.id === selectedNoteId) ?? null;
        listActions.visible = !note;
        if (!note)
            selectedNoteId = null;
        closeAnchoredMenus();
        dateRefreshers = [];
        const clearDropStates = [];
        const title = note ?? board;
        windowTitle.label = `<b>${GLib.markup_escape_text(title.title, -1)}</b>` +
            (title.description ? `<span weight="normal"> \u00b7 ${GLib.markup_escape_text(title.description, -1)}</span>` : '');
        renderSidebar();
        clearListDropState();
        listWidgets.length = 0;
        for (let child = columns.get_first_child(); child;) {
            const next = child.get_next_sibling();
            columns.remove(child);
            child = next;
        }
        if (note) {
            let content = {text: '', formats: []};
            let locked = note.protected === true && !getNoteProtectionKey();
            if (note.protected && getNoteProtectionKey()) {
                try {
                    content = decryptNoteDocument(note, getNoteProtectionKey());
                } catch {
                    clearNoteProtectionKey();
                    locked = true;
                    reportError(new Error('Could not decrypt this protected note. Unlock it again.'));
                }
            } else if (!note.protected) {
                content = {text: note.content, formats: note.formats ?? []};
            }
            noteTextView.editable = !locked;
            noteTextView.tooltip_text = locked ? 'Click to unlock note' : null;
            noteFormatting.toolbar.sensitive = !locked;
            if (!noteTextDirty && (loadedNoteId !== note.id ||
                JSON.stringify(noteRichText.serialize()) !== JSON.stringify(content))) {
                noteTextLoading = true;
                try {
                    noteRichText.load(content);
                    noteFormatting.syncButtons();
                    loadedNoteId = note.id;
                } finally {
                    noteTextLoading = false;
                }
            }
            stack.set_visible_child_name('note');
            return;
        }
        noteTextView.editable = true;
        noteTextView.tooltip_text = null;
        noteFormatting.toolbar.sensitive = true;
        if (loadedNoteId !== null) {
            noteTextLoading = true;
            try {
                noteRichText.load({text: '', formats: []});
                noteFormatting.syncButtons();
                loadedNoteId = null;
            } finally {
                noteTextLoading = false;
            }
        }
        stack.set_visible_child_name(visibleLists.length ? 'board' : 'empty');
        for (const list of visibleLists) {
            const visibleCards = list.cards.filter(card => !card.archived);
            const column = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 12,
                width_request: LIST_WIDTH,
                margin_top: LIST_MARGIN,
                margin_bottom: LIST_MARGIN,
                margin_start: LIST_MARGIN,
                margin_end: LIST_MARGIN,
            });
            const listFrame = new Gtk.Frame({
                child: column,
                hexpand: false,
                valign: Gtk.Align.START,
                css_classes: ['scrumboard-list'],
            });
            const dropTarget = new Gtk.DropTarget({
                actions: Gdk.DragAction.MOVE,
            });
            dropTarget.set_gtypes([GObject.TYPE_STRING]);
            dropTarget.connect('accept', () => activeDrag !== null);
            const cardWidgets = [];
            let placeholder = null;
            let dropPosition;
            const clearDropState = () => {
                listFrame.remove_css_class('drop-active');
                if (placeholder) {
                    const removed = placeholder;
                    placeholder = null;
                    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        if (removed.get_parent() === cards)
                            cards.remove(removed);
                        return GLib.SOURCE_REMOVE;
                    });
                }
                dropPosition = undefined;
                emptyLabel?.set_visible(true);
            };
            clearDropStates.push(clearDropState);
            const updateDropState = (_target, _x, y) => {
                if (!activeDrag)
                    return 0;
                const centerY = y - activeDrag.pointerOffsetY + activeDrag.height / 2;
                if (placeholder) {
                    const [, bounds] = placeholder.compute_bounds(listFrame);
                    if (centerY >= bounds.get_y() && centerY <= bounds.get_y() + bounds.get_height())
                        return Gdk.DragAction.MOVE;
                }
                let previous = null;
                const sameList = activeDrag.listId === list.id;
                dropPosition = 0;
                for (const {id, widget} of cardWidgets) {
                    if (sameList && id === activeDrag.cardId)
                        continue;
                    const [, bounds] = widget.compute_bounds(listFrame);
                    if (centerY < bounds.get_y() + bounds.get_height() / 2)
                        break;
                    dropPosition++;
                    previous = widget;
                }
                listFrame.add_css_class('drop-active');
                if (!placeholder) {
                    placeholder = new Gtk.Box({
                        css_classes: ['scrumboard-placeholder'],
                        height_request: activeDrag.height,
                        can_target: false,
                    });
                    emptyLabel?.set_visible(false);
                    cards.append(placeholder);
                }
                cards.reorder_child_after(placeholder, previous);
                return Gdk.DragAction.MOVE;
            };
            dropTarget.connect('enter', updateDropState);
            dropTarget.connect('motion', updateDropState);
            dropTarget.connect('leave', clearDropState);
            dropTarget.connect('drop', (target, cardId, x, y) => {
                if (!activeDrag || activeDrag.cardId !== cardId) {
                    clearDropState();
                    return false;
                }
                updateDropState(target, x, y);
                // Rebuilding now would destroy the drag source mid-drag; move once the drag ends.
                pendingMove = {from: activeDrag.listId, to: list.id, cardId, position: dropPosition};
                clearDropState();
                return true;
            });
            listFrame.add_controller(dropTarget);
            const listHeader = new Gtk.Box({
                spacing: 6, tooltip_text: list.pinned ? 'Pinned list' : 'Drag to reorder list',
            });
            const listDragSource = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
            listDragSource.connect('prepare', (_source, x, y) => {
                if (activeDrag || list.pinned)
                    return null;
                const [, bounds] = listHeader.compute_bounds(listFrame);
                activeListDrag = {
                    listId: list.id, width: listFrame.get_width(), height: listFrame.get_height(),
                    pointerOffsetX: x + bounds.get_x(),
                    hotspotX: Math.round(x + bounds.get_x() + 32),
                    hotspotY: Math.round(y + bounds.get_y() + 32),
                };
                pendingListMove = null;
                columns.add_css_class('list-dragging');
                return Gdk.ContentProvider.new_for_value(list.id);
            });
            listDragSource.connect('drag-begin', source => {
                // GTK owns the native drag window; only pass it an immutable image.
                source.set_icon(createDragPreview(listFrame),
                    activeListDrag.hotspotX, activeListDrag.hotspotY);
                listFrame.add_css_class('dragging');
            });
            const finishListDrag = () => {
                const move = pendingListMove;
                pendingListMove = null;
                activeListDrag = null;
                columns.remove_css_class('list-dragging');
                listFrame.remove_css_class('dragging');
                clearListDropState();
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    if (move)
                        commit(next => moveList(next, move.listId, move.position));
                    return GLib.SOURCE_REMOVE;
                });
            };
            listDragSource.connect('drag-end', finishListDrag);
            listDragSource.connect('drag-cancel', () => {
                finishListDrag();
                return false;
            });
            listHeader.add_controller(listDragSource);
            const title = new Gtk.Label({
                label: list.title,
                xalign: 0,
                hexpand: true,
                wrap: true,
                wrap_mode: Pango.WrapMode.WORD_CHAR,
                max_width_chars: 20,
                css_classes: ['heading'],
            });
            listHeader.append(title);
            const renameTitle = anchor => editTitle(anchor, 'Rename List', list.title, 'Save',
                text => commit(next => renameList(next, list.id, text)));
            const editingListTitle = inlineTitle(title, listFrame, 'List title', text => {
                if (!commit(next => renameList(next, list.id, text), null, false))
                    return false;
                list.title = text;
                return true;
            }, () => renameTitle(listFrame));
            const backgroundClick = new Gtk.GestureClick({button: Gdk.BUTTON_PRIMARY});
            backgroundClick.connect('released', (_gesture, nPress) => {
                if (nPress === 1 && !activeDrag && !activeListDrag && !editingListTitle())
                    renameTitle(listFrame);
            });
            listFrame.add_controller(backgroundClick);
            const remove = iconButton('dots-three', 'List actions');
            remove.connect('clicked', () => showMenu(remove, [{
                iconName: 'push-pin',
                label: list.pinned ? 'Unpin list' : 'Pin list',
                onActivate: () => commit(next => setListPinned(next, list.id, !list.pinned)),
            }, {
                iconName: 'pencil-simple',
                label: 'Edit title',
                onActivate: () => renameTitle(remove),
            }, {
                iconName: 'sort-ascending',
                label: 'Order list',
                onActivate: () => showOrderList(remove, list),
            }, {
                gicon: appIcon('archive'),
                label: 'Archive',
                onActivate: () => confirmAction(remove, 'Archive List?',
                    `Archive "${list.title}" and all its cards? The list and all card details will be kept.`,
                    () => commit(next => archiveList(next, list.id)),
                    {label: 'Archive', action: 'archiving', destructive: false}),
            }, {
                gicon: appIcon('archive'),
                label: 'Archive all cards',
                onActivate: () => confirmAction(remove, 'Archive All Cards?',
                    `Archive all ${visibleCards.length} card(s) in "${list.title}"? ` +
                    'The list will remain on the board, and all card details will be kept.',
                    () => commit(next => archiveAllCards(next, list.id)),
                    {label: 'Archive all cards', action: 'archiving', destructive: false}),
            }, {
                iconName: 'trash',
                label: 'Delete list',
                sensitive: !list.pinned,
                onActivate: () => deleteList(remove, list),
            }]));
            listHeader.append(new Gtk.Label({
                label: String(visibleCards.length),
                css_classes: ['dim-label', 'scrumboard-list-count'],
            }));
            if (list.pinned) {
                const listActions = new Gtk.Box({spacing: 0, css_classes: ['scrumboard-list-actions']});
                const unpin = iconButton('push-pin', 'Unpin list');
                unpin.add_css_class('scrumboard-list-pin');
                unpin.connect('clicked', () => commit(next => setListPinned(next, list.id, false)));
                listActions.append(unpin);
                listActions.append(remove);
                listHeader.append(listActions);
            } else {
                listHeader.append(remove);
            }
            column.append(listHeader);
            const cards = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 8,
            });
            const hoveredCards = new Set();
            let emptyLabel = null;
            for (const card of visibleCards) {
                const cardButton = new Gtk.Button({
                    hexpand: true,
                    tooltip_text: 'Edit card',
                    css_classes: ['flat', 'scrumboard-card-button'],
                });
                const {content: cardContent, title: cardTitle, labelHeights} = createCardContent(board, card);
                cardButton.set_child(cardContent);
                const editingTitle = inlineTitle(cardTitle, cardButton, 'Card title', text => {
                    if (!commit(next => renameCard(next, list.id, card.id, text), null, false))
                        return false;
                    card.title = text;
                    return true;
                }, () => editCard(cardButton, list, card));
                cardButton.connect('clicked', () => {
                    if (!activeDrag && !editingTitle())
                        editCard(cardButton, list, card);
                });
                const complete = completionButton(card.completed === true, completed => {
                    animatedCompletion = completed ? card.id : null;
                    const saved = commit(next => setCardCompleted(next, list.id, card.id, completed));
                    animatedCompletion = null;
                    return saved;
                }, animatedCompletion === card.id);
                const completeReveal = new Gtk.Revealer({
                    child: complete,
                    reveal_child: card.completed === true,
                    transition_type: Gtk.RevealerTransitionType.SLIDE_RIGHT,
                    transition_duration: 150,
                });
                const alignTitle = () => {
                    const [, width] = complete.measure(Gtk.Orientation.HORIZONTAL, -1);
                    cardTitle.margin_start = completeReveal.reveal_child ? Math.max(0, width - 4) : 0;
                };
                completeReveal.connect('notify::reveal-child', alignTitle);
                alignTitle();
                const alignControl = reveal => {
                    const container = new CardControlOverlay({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
                    if (labelHeights) {
                        const spacer = new Gtk.Box({can_target: false});
                        labelHeights.add_widget(spacer);
                        container.append(spacer);
                    }
                    const line = new Gtk.Overlay({
                        child: new Gtk.Label({label: ' ', width_request: 20, opacity: 0, can_target: false}),
                        can_target: reveal.reveal_child,
                    });
                    reveal.connect('notify::reveal-child', () => line.can_target = reveal.reveal_child);
                    reveal.halign = Gtk.Align.START;
                    reveal.valign = Gtk.Align.CENTER;
                    line.add_overlay(reveal);
                    container.append(line);
                    return container;
                };
                const cardRow = new Gtk.Overlay({
                    child: cardButton, css_classes: ['scrumboard-card-content'],
                });
                const control = alignControl(completeReveal);
                control.margin_top = 7 + (card.headerImage ? Math.min(card.headerImage.height, CARD_IMAGE_HEADER_HEIGHT) :
                    card.headerColor ? CARD_HEADER_HEIGHT : 0);
                control.halign = Gtk.Align.START;
                control.valign = Gtk.Align.START;
                cardRow.add_overlay(control);
                const cardFrame = new Gtk.Frame({
                    child: cardRow,
                    css_classes: ['card', 'scrumboard-card'],
                });
                const hover = new Gtk.EventControllerMotion();
                hover.connect('enter', () => {
                    hoveredCards.add(cardFrame);
                    listFrame.add_css_class('card-hover');
                });
                hover.connect('leave', () => {
                    hoveredCards.delete(cardFrame);
                    if (!hoveredCards.size)
                        listFrame.remove_css_class('card-hover');
                });
                hover.connect('notify::contains-pointer', () => {
                    const hovered = hover.contains_pointer && !activeDrag && !activeListDrag;
                    completeReveal.reveal_child = hovered || card.completed === true;
                });
                cardFrame.add_controller(hover);
                const rightClick = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
                rightClick.connect('pressed', (_gesture, _n, x, y) =>
                    showCardActions(cardFrame, list, card, new Gdk.Rectangle({x, y, width: 1, height: 1})));
                cardFrame.add_controller(rightClick);
                const dragSource = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
                dragSource.connect('prepare', (_source, x, y) => {
                    if (activeListDrag || editingTitle())
                        return null;
                    const [, bounds] = cardButton.compute_bounds(cardFrame);
                    activeDrag = {
                        listId: list.id, cardId: card.id, height: cardFrame.get_height(),
                        pointerOffsetX: x + bounds.get_x(), pointerOffsetY: y + bounds.get_y(),
                    };
                    return Gdk.ContentProvider.new_for_value(card.id);
                });
                dragSource.connect('drag-begin', source => {
                    source.set_icon(createDragPreview(cardFrame),
                        Math.round(activeDrag.pointerOffsetX + 32),
                        Math.round(activeDrag.pointerOffsetY + 32));
                    cardFrame.add_css_class('dragging');
                });
                const finishDrag = () => {
                    const move = pendingMove;
                    pendingMove = null;
                    activeDrag = null;
                    for (const clear of clearDropStates)
                        clear();
                    cardFrame.remove_css_class('dragging');
                    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        if (move)
                            commit(next => moveCard(next, move.from, move.to, move.cardId, move.position));
                        return GLib.SOURCE_REMOVE;
                    });
                };
                dragSource.connect('drag-end', finishDrag);
                dragSource.connect('drag-cancel', () => {
                    finishDrag();
                    return false;
                });
                cardButton.add_controller(dragSource);
                cards.append(cardFrame);
                if (animatedNewCard === card.id && Gtk.Settings.get_default().gtk_enable_animations) {
                    cardFrame.opacity = 0;
                    cardFrame.margin_top = 4;
                    animate(cardFrame, progress => {
                        cardFrame.opacity = progress;
                        cardFrame.margin_top = Math.round(4 * (1 - progress));
                    });
                }
                cardWidgets.push({id: card.id, widget: cardFrame, button: cardButton});
            }
            if (!visibleCards.length) {
                emptyLabel = new Gtk.Label({
                    label: 'No cards yet',
                    margin_top: 24,
                    margin_bottom: 24,
                    css_classes: ['dim-label'],
                });
                cards.append(emptyLabel);
            }
            const cardScroller = new Gtk.ScrolledWindow({
                child: cards,
                hscrollbar_policy: Gtk.PolicyType.NEVER,
                vscrollbar_policy: Gtk.PolicyType.EXTERNAL,
                propagate_natural_height: true,
                css_classes: ['scrumboard-cards'],
                hexpand: true,
            });
            const vadjustment = cardScroller.get_vadjustment();
            const scrollBy = delta => vadjustment.set_value(Math.max(vadjustment.lower,
                Math.min(vadjustment.value + delta, vadjustment.upper - vadjustment.page_size)));
            const scrollbar = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                css_classes: ['scrumboard-scrollbar'],
            });
            const scrollUp = iconButton('caret-up', 'Scroll up');
            scrollUp.connect('clicked', () => scrollBy(-48));
            const scrollDown = iconButton('caret-down', 'Scroll down');
            scrollDown.connect('clicked', () => scrollBy(48));
            for (const button of [scrollUp, scrollDown])
                button.halign = Gtk.Align.CENTER;
            scrollbar.append(scrollUp);
            scrollbar.append(new Gtk.Scrollbar({
                orientation: Gtk.Orientation.VERTICAL,
                adjustment: vadjustment,
                vexpand: true,
                halign: Gtk.Align.CENTER,
            }));
            scrollbar.append(scrollDown);
            const updateScrollbar = () => {
                scrollbar.visible = vadjustment.upper - vadjustment.lower > vadjustment.page_size;
            };
            vadjustment.connect('changed', updateScrollbar);
            updateScrollbar();
            const cardArea = new Gtk.Box({spacing: 4, vexpand: true});
            cardArea.append(cardScroller);
            cardArea.append(scrollbar);
            column.append(cardArea);
            const add = new Gtk.Button({
                child: new Gtk.Image({gicon: appIcon('plus'), valign: Gtk.Align.CENTER}),
                tooltip_text: 'Add card',
                halign: Gtk.Align.CENTER,
                css_classes: ['circular', 'scrumboard-add-small', 'scrumboard-plus'],
            });
            add.connect('clicked', () => showAddCard(add, list));
            column.append(add);
            columns.append(listFrame);
            listWidgets.push({id: list.id, widget: listFrame, cards: cardWidgets, scroller: cardScroller});
        }
    }

    boardMenuButton.connect('clicked', () => showMenu(boardMenuButton, [{
        iconName: 'plus',
        label: 'Add list',
        onActivate: () => editTitle(boardMenuButton, 'Add List', '', 'Add',
            text => commit(next => addList(next, GLib.uuid_string_random(), text))),
    }, {
        gicon: appIcon('archive'),
        label: 'Restore archived items',
        onActivate: () => showArchivedItems(boardMenuButton, workspace.activeBoardId),
    }]));
    aboutButton.connect('clicked', () => {
        let version;
        try {
            const metadataFile = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('metadata.json');
            const [, contents] = metadataFile.load_contents(null);
            version = JSON.parse(decoder.decode(contents))['version-name'];
            if (typeof version !== 'string' || !version)
                throw new Error('Boardwalk version is missing from metadata.');
        } catch (error) {
            reportError(error);
            return;
        }
        const theme = Gtk.IconTheme.get_for_display(display);
        const iconDirectory = boardwalkArtwork().get_file().get_parent().get_path();
        if (!theme.get_search_path().includes(iconDirectory))
            theme.add_search_path(iconDirectory);
        if (!theme.has_icon('scrumboard-symbolic')) {
            reportError(new Error('Could not load the Boardwalk artwork.'));
            return;
        }
        const about = new Adw.Window({
            transient_for: window, modal: true, title: 'About Boardwalk',
            default_width: 420, default_height: 440,
        });
        const aboutToolbar = new Adw.ToolbarView();
        aboutToolbar.add_top_bar(new Adw.HeaderBar());
        const content = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 10,
            margin_start: 24, margin_end: 24, margin_bottom: 24,
        });
        content.append(new Gtk.Image({
            icon_name: 'scrumboard-symbolic', pixel_size: 96, margin_top: 24,
        }));
        content.append(new Gtk.Label({label: 'Boardwalk', css_classes: ['title-1']}));
        content.append(new Gtk.Label({label: version, css_classes: ['dim-label']}));
        content.append(new Gtk.Label({
            label: 'A flexible workspace to organise projects, track tasks, and keep notes together in one window.',
            wrap: true, justify: Gtk.Justification.CENTER,
        }));
        content.append(new Gtk.Box({vexpand: true}));
        content.append(new Gtk.Label({
            label: 'Licensed under the <a href="https://www.gnu.org/licenses/gpl-3.0.html">' +
                'GNU General Public License, version 3 or later</a>.',
            use_markup: true, wrap: true, justify: Gtk.Justification.CENTER,
            halign: Gtk.Align.CENTER, css_classes: ['caption', 'dim-label'],
        }));
        aboutToolbar.set_content(content);
        about.set_content(aboutToolbar);
        about.present();
    });
    if (!loadError)
        render();
    const sampleList = new Gtk.Frame({
        child: new Gtk.Box({
            width_request: LIST_WIDTH, margin_start: LIST_MARGIN, margin_end: LIST_MARGIN,
        }),
        css_classes: ['scrumboard-list'],
    });
    columns.append(sampleList);
    const sampleWidth = sampleList.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
    const listWidths = listWidgets.slice(0, 3)
        .map(({widget}) => widget.measure(Gtk.Orientation.HORIZONTAL, -1)[1]);
    columns.remove(sampleList);
    while (listWidths.length < 3)
        listWidths.push(sampleWidth);
    const contentWidth = listWidths.reduce((sum, width) => sum + width, 0) +
        2 * columns.spacing + scroller.margin_start + scroller.margin_end;
    const gtkSettings = Gtk.Settings.get_default();
    const minSidebar = Adw.length_unit_to_px(split.sidebar_width_unit, split.min_sidebar_width, gtkSettings);
    const maxSidebar = Adw.length_unit_to_px(split.sidebar_width_unit, split.max_sidebar_width, gtkSettings);
    const fraction = split.sidebar_width_fraction;
    const sidebarWidth = Math.min(maxSidebar, Math.max(minSidebar, contentWidth * fraction / (1 - fraction)));
    window.set_default_size(Math.ceil(contentWidth + sidebarWidth), 600);
    return window;
}

export function createApplication(settings, store) {
    const application = new Adw.Application({
        application_id: APP_ID,
        flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
    });
    const quit = new Gio.SimpleAction({name: 'quit'});
    quit.connect('activate', () => {
        for (const window of application.get_windows())
            window.close();
    });
    application.add_action(quit);
    application.connect('activate', () => {
        const window = application.get_active_window();
        if (window)
            window.present();
        else
            createBoardWindow(application, settings, store).present();
    });
    return application;
}
