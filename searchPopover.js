import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {searchWorkspace} from './board.js';
import {appIcon} from './icons.js';

export function createSearchPopover({window, display, searchEntry, searchControl, getWorkspace,
    openResult, presentAnchored, dismissAnchored, reportError}) {
    let searchDialog = null;
    const closeSearchResults = () => {
        if (searchDialog) {
            const dialog = searchDialog;
            searchDialog = null;
            dialog.popdown();
            dismissAnchored(dialog);
        }
    };
    function showSearch() {
        closeSearchResults();
        const query = searchEntry.text.trim();
        if (!query)
            return;
        const dialog = new Gtk.Popover({
            position: Gtk.PositionType.BOTTOM, halign: Gtk.Align.START,
            css_classes: ['scrumboard-search-popup'],
        });
        const content = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 12,
            margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
        });
        dialog.child = content;
        const surface = window.get_surface();
        const monitor = (surface && display.get_monitor_at_surface(surface)) ||
            display.get_monitors().get_item(0);
        if (!monitor) {
            reportError(new Error('Cannot open search without an available display monitor.'));
            return;
        }
        const geometry = monitor.get_geometry();
        const columnWidth = Math.min(220, Math.floor((geometry.width - 130) / 3));
        const [, fieldBounds] = searchEntry.compute_bounds(searchControl);
        dialog.set_pointing_to(new Gdk.Rectangle({
            x: Math.round(fieldBounds.get_x()), y: 0,
            width: Math.round(Math.min(columnWidth, fieldBounds.get_width())),
            height: searchControl.get_height(),
        }));
        const results = new Gtk.Box({spacing: 12, margin_end: 8});
        const resultsFade = new Gtk.Revealer({
            child: results, transition_type: Gtk.RevealerTransitionType.CROSSFADE,
            transition_duration: 150, css_classes: ['scrumboard-search-fade'],
        });
        resultsFade.connect('map', () => resultsFade.reveal_child = true);
        const resultScroller = new Gtk.ScrolledWindow({
            child: resultsFade, hscrollbar_policy: Gtk.PolicyType.NEVER, overlay_scrolling: false,
            max_content_height: Math.max(120, Math.min(540, geometry.height - 220)),
            propagate_natural_height: true,
        });
        content.append(resultScroller);
        const noMatches = new Gtk.Label({label: 'No matches.', xalign: 0, css_classes: ['dim-label']});
        content.append(noMatches);
        const matches = searchWorkspace(getWorkspace(), query);
        const pageSize = 8;
        const refresh = () => {
            for (let child = results.get_first_child(); child;) {
                const next = child.get_next_sibling();
                results.remove(child);
                child = next;
            }
            const count = Object.values(matches).filter(items => items.length).length;
            resultScroller.visible = count > 0;
            noMatches.visible = !!query && count === 0;
            // Reserve the scrollbar gutter before paging so columns never shift.
            content.width_request = Math.max(columnWidth,
                count * columnWidth + Math.max(0, count - 1) * 25) +
                results.margin_end + resultScroller.get_vscrollbar().measure(Gtk.Orientation.HORIZONTAL, -1)[1];
            const columnSizes = new Gtk.SizeGroup({mode: Gtk.SizeGroupMode.HORIZONTAL});
            for (const [key, title] of [['boards', 'Boards'], ['lists', 'Lists'], ['cards', 'Cards']]) {
                if (!matches[key].length)
                    continue;
                const column = new Gtk.Box({
                    orientation: Gtk.Orientation.VERTICAL, spacing: 4, valign: Gtk.Align.START, hexpand: false,
                    width_request: columnWidth,
                });
                columnSizes.add_widget(column);
                const countLabel = new Gtk.Label({xalign: 0, css_classes: ['heading']});
                column.append(countLabel);
                column.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
                let shown = 0;
                const more = new Gtk.Label({
                    label: '<a href="more"><u>Load more</u></a>', use_markup: true,
                    tooltip_text: `Load more ${title.toLowerCase()}`,
                    xalign: 0, halign: Gtk.Align.START,
                    css_classes: ['scrumboard-search-more'],
                });
                const appendPage = (animate = false) => {
                    const nextShown = Math.min(shown + pageSize, matches[key].length);
                    for (const result of matches[key].slice(shown, nextShown)) {
                        const row = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
                        const heading = new Gtk.Box({spacing: 6});
                        heading.append(new Gtk.Label({
                            label: result.title, xalign: 0, hexpand: true, wrap: true,
                            wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 28,
                            css_classes: ['scrumboard-card-title'],
                        }));
                        if (result.archived) {
                            heading.append(new Gtk.Image({
                                gicon: appIcon('archive'), pixel_size: 16, tooltip_text: 'Archived',
                            }));
                        }
                        row.append(heading);
                        const context = result.cardId
                            ? `Board: ${result.boardTitle} \u00b7 List: ${result.listTitle}`
                            : result.listId ? `Board: ${result.boardTitle}` : result.description;
                        if (context) {
                            row.append(new Gtk.Label({
                                label: context, xalign: 0, wrap: true,
                                wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 28,
                                css_classes: ['dim-label', 'scrumboard-search-context'],
                            }));
                        }
                        const button = new Gtk.Button({
                            child: row, tooltip_text: `Open ${result.title}`,
                            css_classes: ['flat', 'scrumboard-search-result'],
                        });
                        button.searchResult = result;
                        button.connect('clicked', () => openResult(result));
                        const item = animate ? new Gtk.Revealer({
                            child: button, transition_type: Gtk.RevealerTransitionType.SLIDE_DOWN,
                            transition_duration: 160, css_classes: ['scrumboard-search-new-result'],
                        }) : button;
                        column.insert_child_after(item,
                            more.get_parent() ? more.get_prev_sibling() : column.get_last_child());
                        if (animate)
                            item.reveal_child = true;
                    }
                    shown = nextShown;
                    countLabel.label = shown < matches[key].length
                        ? `${title} (${shown} of ${matches[key].length})` : `${title} (${shown})`;
                    if (shown < matches[key].length && !more.get_parent())
                        column.append(more);
                    else if (shown === matches[key].length && more.get_parent())
                        column.remove(more);
                };
                more.connect('activate-link', () => {
                    appendPage(true);
                    return true;
                });
                appendPage();
                if (results.get_first_child())
                    results.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
                results.append(column);
            }
        };
        refresh();
        searchDialog = dialog;
        dialog.connect('closed', () => {
            if (searchDialog === dialog)
                searchDialog = null;
        });
        presentAnchored(searchControl, dialog);
    }
    return {showSearch, closeSearchResults};
}
