import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {
    activeBoard, addCard, addList, addNote, createWorkspace, setBoardDescription,
    setCardCompleted, setCardDetails, setCardHeaderColor,
} from '../board.js';
import {BoardStore, createBoardWindow} from '../boardWindow.js';
import {scrumboardIcon} from '../icons.js';

Adw.init();

function findAll(widget, predicate) {
    let result = predicate(widget) ? [widget] : [];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        result = result.concat(findAll(child, predicate));
    return result;
}

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function inkBounds(label, relativeTo) {
    const [positioned, bounds] = label.compute_bounds(relativeTo);
    const [, offsetY] = label.get_layout_offsets();
    const [ink] = label.get_layout().get_pixel_extents();
    assert(positioned, 'Text is positioned in its sidebar row');
    return {top: bounds.get_y() + offsetY + ink.y, bottom: bounds.get_y() + offsetY + ink.y + ink.height};
}

function settle() {
    const until = GLib.get_monotonic_time() + 500000;
    while (GLib.get_monotonic_time() < until) {
        while (GLib.MainContext.default().iteration(false));
        GLib.usleep(1000);
    }
}

const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(root.get_child('schemas').get_path(),
    Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup('org.gnome.shell.extensions.scrumboard', false),
});
const directory = Gio.File.new_for_path(GLib.dir_make_tmp('boardwalk-layout-XXXXXX'));
const store = new BoardStore(directory.get_child('board.json'));
const workspace = createWorkspace('layout');
setBoardDescription(workspace, workspace.activeBoardId, 'Board description');
addNote(workspace, 'note', 'Note title', 'Note description');
for (let index = 1; index <= 4; index++)
    addList(activeBoard(workspace), `list-${index}`, `List ${index}`);
for (const id of ['plain', 'decorated']) {
    addCard(activeBoard(workspace), 'list-1', id,
        `A ${id} card title that wraps onto several lines`);
}
setCardCompleted(activeBoard(workspace), 'list-1', 'plain', true);
setCardDetails(activeBoard(workspace), 'list-1', 'decorated',
    [{id: 'blue', title: 'Blue', color: 'blue'}], {
        labelIds: ['blue'], startDate: '', dueDate: '', checklist: [],
    });
setCardHeaderColor(activeBoard(workspace), 'list-1', 'decorated', 'pink');
store.save(workspace);

try {
    for (const scale of [0.8, 1, 1.4, 1.6]) {
        settings.set_double('text-scale', scale);
        const window = createBoardWindow(null, settings, store);
        try {
            window.present();
            settle();
            const frames = findAll(window, w => w.has_css_class('scrumboard-list'));
            for (const [index, controlTooltip] of ['Mark incomplete', 'Mark complete'].entries()) {
                const card = findAll(frames[0], w => w instanceof Gtk.Button && w.tooltip_text === 'Edit card')[index]
                    .get_ancestor(Gtk.Frame);
                const control = findAll(card, w => w instanceof Gtk.Button && w.tooltip_text === controlTooltip)[0];
                control.get_parent().reveal_child = true;
                settle();
                const title = findAll(card, w => w.has_css_class('scrumboard-card-title'))[0];
                const [, titleBounds] = title.compute_bounds(card);
                const [, controlBounds] = control.compute_bounds(card);
                const [, offsetY] = title.get_layout_offsets();
                const [ink] = title.get_layout().get_iter().get_line_extents();
                const titleCenter = titleBounds.get_y() + offsetY + (ink.y + ink.height / 2) / Pango.SCALE;
                const difference = controlBounds.get_y() + controlBounds.get_height() / 2 - titleCenter;
                assert(title.get_layout().get_line_count() > 1 && Math.abs(difference) <= 2,
                    `${controlTooltip} aligns with the visible first title line at ${scale} (${difference}px)`);
                const [, windowBounds] = control.compute_bounds(window);
                const visiblePick = window.pick(windowBounds.get_x() + windowBounds.get_width() / 2,
                    windowBounds.get_y() + windowBounds.get_height() / 2, Gtk.PickFlags.DEFAULT);
                assert(visiblePick === control || visiblePick?.is_ancestor(control),
                    'The visible completion control remains clickable');
                if (controlTooltip === 'Mark complete') {
                    control.get_parent().reveal_child = false;
                    settle();
                    const picked = window.pick(windowBounds.get_x() + windowBounds.get_width() / 2,
                        windowBounds.get_y() + windowBounds.get_height() / 2, Gtk.PickFlags.DEFAULT);
                    const cardButton = findAll(card, w => w instanceof Gtk.Button && w.tooltip_text === 'Edit card')[0];
                    assert(picked === cardButton || picked?.is_ancestor(cardButton),
                        `The hidden completion control does not block card clicks (${picked?.constructor.name}, ` +
                            `${windowBounds.get_x()},${windowBounds.get_y()}, window ${window.get_width()}x${window.get_height()})`);
                }
            }
            const viewport = frames[0].get_parent().get_parent();
            const split = findAll(window, w => w instanceof Adw.OverlaySplitView)[0];
            const content = split.get_content();
            const brand = findAll(window, w => w.has_css_class('scrumboard-sidebar-brand'))[0];
            const brandImage = brand.get_first_child();
            const sidebarHeader = brand.get_ancestor(Adw.HeaderBar);
            const sidebarToggle = findAll(window, w => w.tooltip_text === 'Hide boards')[0];
            const mainHeader = sidebarToggle.get_ancestor(Adw.HeaderBar);
            const [, sidebarHeaderBounds] = sidebarHeader.compute_bounds(window);
            const [, mainHeaderBounds] = mainHeader.compute_bounds(window);
            assert(brandImage.get_gicon().equal(scrumboardIcon()) &&
                brandImage.get_next_sibling().get_label() === 'Boardwalk',
            'The sidebar header uses the panel icon followed by Boardwalk');
            assert(Math.abs(sidebarHeaderBounds.get_y() - mainHeaderBounds.get_y()) <= 1 &&
                Math.abs(sidebarHeaderBounds.get_height() - mainHeaderBounds.get_height()) <= 1,
            `Sidebar and main headers align at ${scale}`);
            const boardRow = findAll(window, w => w instanceof Gtk.ListBoxRow && w.boardId)[0];
            const noteRow = findAll(window, w => w instanceof Gtk.ListBoxRow && w.noteId === 'note')[0];
            const boardList = boardRow.get_parent();
            const noteList = noteRow.get_parent();
            const separator = boardList.get_next_sibling();
            const notesHeader = separator.get_next_sibling();
            const boardsHeader = boardList.get_prev_sibling();
            assert(separator instanceof Gtk.Separator &&
                separator.orientation === Gtk.Orientation.HORIZONTAL &&
                notesHeader.get_next_sibling() === noteList &&
                boardsHeader.get_end_widget().tooltip_text === 'New board' &&
                notesHeader.get_end_widget().tooltip_text === 'New note',
            'Boards and Notes have their own add controls and a separator between the lists');
            for (const [section, title] of [[boardsHeader, 'Boards'], [notesHeader, 'Notes']]) {
                const [, sectionBounds] = section.compute_bounds(window);
                const [, sidebarBounds] = section.get_parent().compute_bounds(window);
                assert(section.has_css_class('scrumboard-sidebar-section-header') &&
                    section.get_center_widget().get_label() === title &&
                    section.get_end_widget().has_css_class('scrumboard-plus') &&
                    Math.abs(sectionBounds.get_x() - sidebarBounds.get_x()) <= 1 &&
                    Math.abs(sectionBounds.get_width() - sidebarBounds.get_width()) <= 1,
                `${title} and its plus share a full-width section header`);
            }
            const addList = findAll(window, w => w.tooltip_text === 'Add list' && w instanceof Gtk.Button)[0];
            const boardMenu = findAll(window, w => w.tooltip_text === 'Board menu')[0];
            const [, addBounds] = addList.compute_bounds(window);
            const [, menuBounds] = boardMenu.compute_bounds(window);
            const iconCenter = button => {
                const [, bounds] = button.get_child().compute_bounds(window);
                return bounds.get_y() + bounds.get_height() / 2;
            };
            const boardPlusCenter = iconCenter(boardsHeader.get_end_widget());
            const addListCenter = iconCenter(addList);
            const menuCenter = iconCenter(boardMenu);
            assert(Math.abs(boardPlusCenter - addListCenter) <= 1 &&
                Math.abs(boardPlusCenter - menuCenter) <= 1,
            `Boards plus, Add list plus and menu icons align at ${scale} ` +
                `(${boardPlusCenter}, ${addListCenter}, ${menuCenter})`);
            const [, firstBounds] = frames[0].compute_bounds(window);
            assert(addList.get_next_sibling() === boardMenu &&
                addBounds.get_y() >= mainHeaderBounds.get_y() + mainHeaderBounds.get_height() - 1 &&
                menuBounds.get_y() + menuBounds.get_height() <= firstBounds.get_y() &&
                Math.abs(addBounds.get_x() - firstBounds.get_x()) <= 1 &&
                menuBounds.get_x() + menuBounds.get_width() <= firstBounds.get_x() + firstBounds.get_width(),
            `List controls sit below the header and above the first list at ${scale}`);
            const [, first] = frames[0].compute_bounds(content);
            const [, third] = frames[2].compute_bounds(content);
            const [, fourth] = frames[3].compute_bounds(viewport);
            const [requestedWidth] = window.get_default_size();
            if (Math.abs(window.get_width() - requestedWidth) <= 2) {
                const leftMargin = first.get_x();
                const rightMargin = content.get_width() - third.get_x() - third.get_width();
                assert(Math.abs(leftMargin - 20) <= 1 && Math.abs(rightMargin - 20) <= 1,
                    `Three lists have equal 20px margins at ${scale}: ${leftMargin}/${rightMargin}`);
                assert(fourth.get_x() >= viewport.get_width(),
                    `The fourth list is clipped until scrolling at ${scale}`);
            }
            const adjustment = frames[0].get_ancestor(Gtk.ScrolledWindow).get_hadjustment();
            assert(adjustment.get_upper() > adjustment.get_page_size(),
                `Additional lists remain horizontally scrollable at ${scale}`);
            for (const [titleText, descriptionText] of [
                ['My Board', 'Board description'], ['Note title', 'Note description'],
            ]) {
                const title = findAll(window, w => w instanceof Gtk.Label && w.label === titleText)[0];
                const desc = findAll(window, w => w instanceof Gtk.Label && w.label === descriptionText)[0];
                const row = title.get_ancestor(Gtk.ListBoxRow);
                const gap = inkBounds(desc, row).top - inkBounds(title, row).bottom;
                assert(gap >= 0 && gap <= Math.ceil(8 * scale) + 1,
                    `${descriptionText} is close to its title without overlapping at ${scale}: ${gap}px`);
            }
            if (scale === 1) {
                noteList.emit('row-activated', noteRow);
                assert(!addList.get_mapped() && !boardMenu.get_mapped(),
                    'List controls hide while editing a note');
                boardList.emit('row-activated', boardRow);
                settle();
                assert(addList.get_mapped() && boardMenu.get_mapped(),
                    'List controls return when switching back to a board');
                addList.emit('clicked');
                const popover = findAll(addList, w => w instanceof Gtk.Popover)[0];
                const entry = findAll(popover, w => w instanceof Gtk.Entry)[0];
                entry.text = 'Added from board controls';
                findAll(popover, w => w.tooltip_text === 'Save title')[0].emit('clicked');
                assert(activeBoard(store.load()).lists.some(list => list.title === 'Added from board controls'),
                    'The relocated plus adds a list');
            }
        } finally {
            window.destroy();
        }
    }
    store.save(createWorkspace('empty-layout'));
    const emptyWindow = createBoardWindow(null, settings, store);
    try {
        emptyWindow.present();
        settle();
        const addList = findAll(emptyWindow, w => w.tooltip_text === 'Add list' && w instanceof Gtk.Button)[0];
        const menu = findAll(emptyWindow, w => w.tooltip_text === 'Board menu')[0];
        assert(addList.get_mapped() && menu.get_mapped(),
            'List controls remain available on an empty board');
        menu.emit('clicked');
        assert(findAll(menu, w => w instanceof Gtk.Label && w.label === 'Restore archived items').length === 1,
            'The relocated menu still offers the archive');
    } finally {
        emptyWindow.destroy();
    }
} finally {
    directory.get_child('board.json').delete(null);
    directory.delete(null);
}
print('Layout tests passed');
