import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {HELP, helpTopics, searchHelp} from './helpContent.js';
import {boardwalkArtwork, appIcon} from './icons.js';

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function helpMarkup(text, query = '') {
    const words = query.split(/\s+/).filter(Boolean).map(escapeRegExp);
    const highlight = words.length ? new RegExp(`(${words.join('|')})`, 'gi') : null;
    return text.split(/(\*\*[^*]+\*\*)/).map(part => {
        const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
        const raw = bold ? part.slice(2, -2) : part;
        const body = (highlight ? raw.split(highlight) : [raw]).map((piece, index) => {
            const escaped = GLib.markup_escape_text(piece, -1);
            return highlight && index % 2 ? `<span background="#e9542066">${escaped}</span>` : escaped;
        }).join('');
        return bold ? `<b>${body}</b>` : body;
    }).join('');
}

function icon(name, size = 16) {
    return new Gtk.Image({gicon: appIcon(name), pixel_size: size, valign: Gtk.Align.CENTER});
}

export function createHelpView(onClose) {
    const topics = new Map(helpTopics().map(item => [item.node.id, item]));
    const rows = new Map();
    let selectedId = null;

    const chapterBox = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 2,
        margin_top: 14, margin_bottom: 14, margin_start: 10, margin_end: 10,
    });
    chapterBox.append(new Gtk.Label({
        label: 'HELP CHAPTERS', xalign: 0, margin_start: 10, margin_bottom: 8,
        css_classes: ['dim-label', 'caption-heading'],
    }));

    const addNode = (node, depth, parent, container) => {
        const group = !!node.children;
        const content = new Gtk.Box({spacing: 10});
        const nodeIcon = icon(node.icon, depth === 0 ? 18 : 14);
        content.append(nodeIcon);
        content.append(new Gtk.Label({
            label: node.title, xalign: 0, hexpand: true, ellipsize: 3,
            css_classes: depth === 0 || group ? ['heading'] : [],
        }));
        let caret = null;
        if (group) {
            caret = icon('caret-left', 12);
            content.append(caret);
        }
        const button = new Gtk.Button({
            child: content, css_classes: ['flat', 'scrumboard-help-row', `scrumboard-help-depth-${Math.min(depth, 2)}`],
            tooltip_text: node.title,
        });
        if (depth > 0)
            button.margin_start = 8 + depth * 14;
        container.append(button);
        const entry = {node, button, parent, revealer: null, caret};
        rows.set(node.id, entry);
        if (!group) {
            button.connect('clicked', () => select(node.id));
            return;
        }
        const inner = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2});
        entry.revealer = new Gtk.Revealer({
            child: inner, transition_type: Gtk.RevealerTransitionType.SLIDE_DOWN, transition_duration: 160,
        });
        container.append(entry.revealer);
        for (const child of node.children)
            addNode(child, depth + 1, entry, inner);
        button.connect('clicked', () => {
            const open = !entry.revealer.reveal_child;
            setOpen(entry, open);
            if (open && !selectedBelongsTo(entry))
                select(firstLeaf(node).id);
        });
    };

    const setOpen = (entry, open) => {
        entry.revealer.reveal_child = open;
        entry.caret.set_from_gicon(appIcon(open ? 'caret-down' : 'caret-left'));
    };
    const firstLeaf = node => node.children ? firstLeaf(node.children[0]) : node;
    const selectedBelongsTo = entry => {
        for (let row = rows.get(selectedId); row; row = row.parent) {
            if (row === entry)
                return true;
        }
        return false;
    };

    for (const node of HELP)
        addNode(node, 0, null, chapterBox);

    const chapters = new Gtk.ScrolledWindow({
        child: chapterBox, hscrollbar_policy: Gtk.PolicyType.NEVER, width_request: 250, hexpand: false,
        css_classes: ['scrumboard-help-chapters'],
    });

    const search = new Gtk.SearchEntry({placeholder_text: 'Search help...', hexpand: false, halign: Gtk.Align.START, width_request: 360});
    search.update_property([Gtk.AccessibleProperty.LABEL], ['Search help']);
    const heading = new Gtk.Box({spacing: 12, margin_top: 4});
    const headingIcon = new Gtk.Image({pixel_size: 26, css_classes: ['scrumboard-help-heading-icon']});
    const headingTitle = new Gtk.Label({xalign: 0, css_classes: ['title-2']});
    heading.append(headingIcon);
    heading.append(headingTitle);
    const sections = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12});
    const scroller = new Gtk.ScrolledWindow({
        child: sections, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER,
    });
    const main = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 12, hexpand: true,
        margin_top: 14, margin_bottom: 14, margin_start: 24, margin_end: 24,
    });
    main.append(search);
    main.append(heading);
    main.append(scroller);

    const sectionWidget = ([title, text, iconName], fallbackIcon, query) => {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ['scrumboard-editor-section'],
        });
        const head = new Gtk.Box({spacing: 8});
        head.append(icon(iconName ?? fallbackIcon));
        head.append(new Gtk.Label({
            label: helpMarkup(title, query), use_markup: true, xalign: 0, hexpand: true, css_classes: ['heading'],
        }));
        box.append(head);
        box.append(new Gtk.Label({
            label: helpMarkup(text, query), use_markup: true, xalign: 0, wrap: true, selectable: true,
            css_classes: ['scrumboard-help-text'],
        }));
        return box;
    };
    const clearSections = () => {
        for (let child = sections.get_first_child(); child;) {
            const next = child.get_next_sibling();
            sections.remove(child);
            child = next;
        }
    };
    const pathText = path => path.map(item => item.title).join(' › ');

    function select(id) {
        const topic = topics.get(id);
        if (!topic)
            return;
        selectedId = id;
        for (const [rowId, row] of rows) {
            if (rowId === id)
                row.button.add_css_class('scrumboard-help-selected');
            else
                row.button.remove_css_class('scrumboard-help-selected');
        }
        for (let row = rows.get(id).parent; row; row = row.parent) {
            if (!row.revealer.reveal_child)
                setOpen(row, true);
        }
        search.text = '';
        showTopic(topic);
    }

    function showTopic({node, path}) {
        clearSections();
        headingIcon.set_pixel_size(node.id === 'start-overview' ? 64 : 26);
        headingIcon.set_from_gicon(node.id === 'start-overview' ? boardwalkArtwork() : appIcon(node.icon));
        headingTitle.label = node.title;
        for (const section of node.sections)
            sections.append(sectionWidget(section, node.icon, ''));
        scroller.vadjustment.value = 0;
    }

    function showResults(query) {
        clearSections();
        const results = searchHelp(query);
        headingIcon.set_pixel_size(26);
        headingIcon.set_from_gicon(appIcon('magnifying-glass'));
        headingTitle.label = results.length ?
            `${results.length} ${results.length === 1 ? 'topic' : 'topics'}` : 'No matching topics';
        for (const {node, path, sections: matches} of results) {
            const link = new Gtk.Button({
                child: (() => {
                    const line = new Gtk.Box({spacing: 8});
                    line.append(icon(node.icon, 18));
                    line.append(new Gtk.Label({
                        label: helpMarkup(pathText(path), query), use_markup: true, css_classes: ['heading'],
                    }));
                    return line;
                })(),
                halign: Gtk.Align.START, css_classes: ['flat'], tooltip_text: `Open ${node.title}`,
            });
            link.connect('clicked', () => select(node.id));
            sections.append(link);
            for (const section of matches)
                sections.append(sectionWidget(section, node.icon, query));
        }
        scroller.vadjustment.value = 0;
    }

    search.connect('search-changed', () => {
        const query = search.text.trim();
        if (query)
            showResults(query);
        else if (selectedId)
            showTopic(topics.get(selectedId));
    });

    const root = new Gtk.Box({
        hexpand: true, vexpand: true, css_classes: ['scrumboard-board-background', 'scrumboard-help'],
    });
    root.append(chapters);
    root.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
    root.append(main);
    const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
    keys.connect('key-pressed', (_controller, keyval) => {
        if (keyval !== Gdk.KEY_Escape)
            return false;
        if (search.text)
            search.text = '';
        else
            onClose();
        return true;
    });
    root.add_controller(keys);

    const first = firstLeaf(HELP[0]);
    setOpen(rows.get(HELP[0].id), true);
    select(first.id);

    return {
        widget: root,
        select,
        focusSearch: () => search.grab_focus(),
    };
}
