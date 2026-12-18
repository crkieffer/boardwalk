import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {isValidCommentLink} from './board.js';
import {formatDisplayDate} from './dateFormat.js';
import {appIcon} from './icons.js';

export const COMMENT_ICON = appIcon('chat-circle');

const textStyles = {
    bold: {weight: Pango.Weight.BOLD},
    italic: {style: Pango.Style.ITALIC},
    underline: {underline: Pango.Underline.SINGLE},
    strikethrough: {strikethrough: true},
};

export function createRichTextEditor(properties = {}) {
    const view = new Gtk.TextView({
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        top_margin: 10, bottom_margin: 10, left_margin: 10, right_margin: 10,
        css_classes: ['scrumboard-comment-text'],
        ...properties,
    });
    const buffer = view.buffer;
    buffer.enable_undo = true;
    const tags = new Map();
    for (const [style, properties] of Object.entries(textStyles)) {
        const tag = new Gtk.TextTag({name: style, ...properties});
        buffer.tag_table.add(tag);
        tags.set(style, tag);
    }
    const links = new Map();
    const colors = new Map();
    const colorTag = (style, color) => {
        for (const [tag, value] of colors) {
            if (value.style === style && value.color === color)
                return tag;
        }
        const tag = new Gtk.TextTag({[style]: color});
        buffer.tag_table.add(tag);
        colors.set(tag, {style, color});
        return tag;
    };
    const linkTag = url => {
        const tag = new Gtk.TextTag({underline: Pango.Underline.SINGLE});
        buffer.tag_table.add(tag);
        links.set(tag, url);
        return tag;
    };
    const serialize = () => {
        const formats = [];
        for (const [tag, style, extra] of [
            ...[...tags].map(([style, tag]) => [tag, style]),
            ...[...links].map(([tag, url]) => [tag, 'link', {url}]),
            ...[...colors].map(([tag, value]) => [tag, value.style, {color: value.color}]),
        ]) {
            const iter = buffer.get_start_iter();
            let start = iter.has_tag(tag) ? 0 : null;
            while (iter.forward_to_tag_toggle(tag)) {
                if (start === null) {
                    start = iter.get_offset();
                } else {
                    formats.push({style, start, end: iter.get_offset(), ...extra});
                    start = null;
                }
            }
            if (start !== null)
                formats.push({style, start, end: buffer.get_char_count(), ...extra});
        }
        return {text: buffer.text, formats};
    };
    const editor = {view, buffer, tags, links, colors, linkTag, colorTag, serialize, loading: false};
    editor.load = ({text, formats}) => {
        editor.loading = true;
        buffer.begin_irreversible_action();
        try {
            buffer.text = text;
            for (const tag of links.keys())
                buffer.tag_table.remove(tag);
            links.clear();
            for (const tag of colors.keys())
                buffer.tag_table.remove(tag);
            colors.clear();
            for (const format of formats) {
                const tag = format.style === 'link' ? linkTag(format.url) :
                    ['foreground', 'background'].includes(format.style) ?
                        colorTag(format.style, format.color) : tags.get(format.style);
                buffer.apply_tag(tag, buffer.get_iter_at_offset(format.start),
                    buffer.get_iter_at_offset(format.end));
            }
        } finally {
            buffer.end_irreversible_action();
            editor.loading = false;
        }
    };
    return editor;
}

export function createRichTextToolbar(editor, {colors: enableColors = false} = {}) {
    const {view, buffer, tags} = editor;
    const toolbar = new Gtk.Box({spacing: 0, css_classes: ['scrumboard-comment-toolbar']});
    let syncing = false;
    let inserting = false;
    let internalEdit = false;
    let typingStyles = [];
    let activeColors = new Map();
    let typingColors = new Map();
    const buttons = new Map();
    const syncButtons = () => {
        if (inserting || internalEdit || editor.loading)
            return;
        syncing = true;
        const iter = buffer.get_iter_at_mark(buffer.get_insert());
        if (iter.is_end() && iter.get_offset() > 0)
            iter.backward_char();
        for (const [style, button] of buttons)
            button.active = iter.has_tag(tags.get(style));
        activeColors = new Map([...editor.colors].filter(([tag]) => iter.has_tag(tag))
            .map(([, value]) => [value.style, value.color]));
        syncing = false;
    };
    const icons = {
        bold: 'text-b', italic: 'text-italic',
        underline: 'text-underline', strikethrough: 'text-strikethrough',
    };
    for (const [style, icon] of Object.entries(icons)) {
        const button = new Gtk.ToggleButton({
            child: new Gtk.Image({gicon: appIcon(icon), valign: Gtk.Align.CENTER}),
            tooltip_text: style[0].toUpperCase() + style.slice(1),
            focus_on_click: false, css_classes: ['flat'],
        });
        buttons.set(style, button);
        toolbar.append(button);
        button.connect('toggled', () => {
            if (syncing)
                return;
            const [selected, start, end] = buffer.get_selection_bounds();
            if (selected) {
                if (button.active)
                    buffer.apply_tag(tags.get(style), start, end);
                else
                    buffer.remove_tag(tags.get(style), start, end);
            }
            view.grab_focus();
        });
    }
    buffer.connect('mark-set', syncButtons);
    buffer.connect('insert-text', () => {
        if (internalEdit || editor.loading)
            return;
        inserting = true;
        typingStyles = [...buttons].filter(([, button]) => button.active).map(([style]) => style);
        typingColors = new Map(activeColors);
    });
    buffer.connect_after('insert-text', (_buffer, location, text) => {
        if (internalEdit || editor.loading)
            return;
        internalEdit = true;
        const end = location.get_offset();
        const start = end - [...text].length;
        for (const [style, tag] of tags) {
            const from = buffer.get_iter_at_offset(start);
            const to = buffer.get_iter_at_offset(end);
            if (typingStyles.includes(style))
                buffer.apply_tag(tag, from, to);
            else
                buffer.remove_tag(tag, from, to);
        }
        for (const [tag, value] of editor.colors) {
            const from = buffer.get_iter_at_offset(start);
            const to = buffer.get_iter_at_offset(end);
            if (typingColors.get(value.style) === value.color)
                buffer.apply_tag(tag, from, to);
            else
                buffer.remove_tag(tag, from, to);
        }
        if (text === '\n') {
            const previous = buffer.get_iter_at_offset(start);
            previous.set_line_offset(0);
            const line = buffer.get_text(previous, buffer.get_iter_at_offset(start), false);
            if (/^\s*---\s*$/.test(line)) {
                buffer.delete(previous, buffer.get_iter_at_offset(start));
                buffer.insert(previous, '\u2500'.repeat(20), -1);
            }
            const match = /^(\u2022 |(\d+)\. )(.*)$/.exec(line);
            if (match) {
                if (match[3].trim()) {
                    const prefix = match[2] ? `${Number(match[2]) + 1}. ` : '\u2022 ';
                    buffer.insert_at_cursor(prefix, -1);
                } else {
                    buffer.delete(previous, buffer.get_iter_at_offset(end));
                }
            }
        }
        internalEdit = false;
        inserting = false;
    });
    const key = new Gtk.EventControllerKey();
    key.connect('key-pressed', (_controller, keyval, _keycode, state) => {
        if (!(state & Gdk.ModifierType.CONTROL_MASK))
            return false;
        const style = {[Gdk.KEY_b]: 'bold', [Gdk.KEY_i]: 'italic', [Gdk.KEY_u]: 'underline'}[keyval];
        if (!style)
            return false;
        buttons.get(style).active = !buttons.get(style).active;
        return true;
    });
    view.add_controller(key);

    for (const [numbered, icon, tooltip] of [
        [false, 'list-bullets', 'Bullet list'],
        [true, 'list-numbers', 'Numbered list'],
    ]) {
        const button = new Gtk.Button({
            child: new Gtk.Image({gicon: appIcon(icon), valign: Gtk.Align.CENTER}),
            tooltip_text: tooltip, focus_on_click: false,
            css_classes: ['flat']});
        toolbar.append(button);
        button.connect('clicked', () => {
            const [selected, start, end] = buffer.get_selection_bounds();
            const cursor = buffer.get_iter_at_mark(buffer.get_insert());
            const first = selected ? start.get_line() : cursor.get_line();
            const last = selected ? end.get_line() - (end.starts_line() ? 1 : 0) : first;
            const lines = buffer.text.split('\n');
            const offsets = [];
            let offset = 0;
            for (const line of lines) {
                offsets.push(offset);
                offset += [...line].length + 1;
            }
            const pattern = numbered ? /^\d+\. / : /^\u2022 /;
            const remove = lines.slice(first, last + 1).every(line => pattern.test(line));
            buffer.begin_user_action();
            for (let i = last; i >= first; i--) {
                const old = /^(?:\u2022 |\d+\. )/.exec(lines[i])?.[0] ?? '';
                if (old)
                    buffer.delete(buffer.get_iter_at_offset(offsets[i]),
                        buffer.get_iter_at_offset(offsets[i] + [...old].length));
                if (!remove)
                    buffer.insert(buffer.get_iter_at_offset(offsets[i]),
                        numbered ? `${i - first + 1}. ` : '\u2022 ', -1);
            }
            buffer.end_user_action();
            view.grab_focus();
        });
    }

    if (enableColors) {
        for (const [style, tooltip] of [['foreground', 'Font color'], ['background', 'Background color']]) {
            const button = new Gtk.MenuButton({
                label: style === 'foreground' ? 'A' : '▣', tooltip_text: tooltip,
                focus_on_click: false, css_classes: ['flat'],
            });
            button.update_property([Gtk.AccessibleProperty.LABEL], [tooltip]);
            const chooser = new Gtk.ColorChooserWidget({use_alpha: false});
            const controls = new Gtk.Box({spacing: 6, halign: Gtk.Align.END});
            const clear = new Gtk.Button({label: 'Default'});
            const apply = new Gtk.Button({label: 'Apply', css_classes: ['suggested-action']});
            controls.append(clear);
            controls.append(apply);
            const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6,
                margin_top: 8, margin_bottom: 8, margin_start: 8, margin_end: 8});
            content.append(chooser);
            content.append(controls);
            button.popover = new Gtk.Popover({child: content});
            toolbar.append(button);
            let range = null;
            button.popover.connect('show', () => {
                const [selected, start, end] = buffer.get_selection_bounds();
                range = selected ? [start.get_offset(), end.get_offset()] : null;
                const rgba = new Gdk.RGBA();
                rgba.parse(activeColors.get(style) ?? '#000000');
                chooser.rgba = rgba;
            });
            const setColor = color => {
                if (range) {
                    buffer.begin_user_action();
                    for (const [tag, value] of editor.colors) {
                        if (value.style === style)
                            buffer.remove_tag(tag, buffer.get_iter_at_offset(range[0]),
                                buffer.get_iter_at_offset(range[1]));
                    }
                    if (color)
                        buffer.apply_tag(editor.colorTag(style, color), buffer.get_iter_at_offset(range[0]),
                            buffer.get_iter_at_offset(range[1]));
                    buffer.end_user_action();
                } else if (color) {
                    editor.colorTag(style, color);
                }
                if (color)
                    activeColors.set(style, color);
                else
                    activeColors.delete(style);
                button.popdown();
                view.grab_focus();
            };
            clear.connect('clicked', () => setColor(null));
            apply.connect('clicked', () => {
                const rgba = chooser.rgba;
                const color = [rgba.red, rgba.green, rgba.blue]
                    .map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('');
                setColor(`#${color}`);
            });
        }
    }

    const link = new Gtk.MenuButton({
        child: new Gtk.Image({gicon: appIcon('link'), valign: Gtk.Align.CENTER}), tooltip_text: 'Insert link',
        focus_on_click: false, css_classes: ['flat']});
    const linkFields = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8,
        margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12});
    const url = new Gtk.Entry({placeholder_text: 'https://example.com', width_chars: 28});
    const applyLink = new Gtk.Button({
        label: 'Add link', tooltip_text: 'Add link', sensitive: false,
        halign: Gtk.Align.END, css_classes: ['suggested-action'],
    });
    linkFields.append(url);
    linkFields.append(applyLink);
    link.popover = new Gtk.Popover({child: linkFields});
    toolbar.append(link);
    let linkRange = null;
    link.popover.connect('show', () => {
        const [selected, start, end] = buffer.get_selection_bounds();
        const offset = buffer.get_iter_at_mark(buffer.get_insert()).get_offset();
        linkRange = selected ? [start.get_offset(), end.get_offset()] : [offset, offset];
        url.text = '';
        url.grab_focus();
    });
    url.connect('changed', () => applyLink.sensitive = isValidCommentLink(url.text.trim()));
    applyLink.connect('clicked', () => {
        if (!applyLink.sensitive || !linkRange)
            return;
        const uri = url.text.trim();
        let [start, end] = linkRange;
        buffer.begin_user_action();
        if (start === end) {
            buffer.insert(buffer.get_iter_at_offset(start), uri, -1);
            end = start + [...uri].length;
        }
        for (const tag of editor.links.keys())
            buffer.remove_tag(tag, buffer.get_iter_at_offset(start), buffer.get_iter_at_offset(end));
        buffer.apply_tag(editor.linkTag(uri), buffer.get_iter_at_offset(start), buffer.get_iter_at_offset(end));
        buffer.end_user_action();
        link.popdown();
        view.grab_focus();
    });
    url.connect('activate', () => {
        if (applyLink.sensitive)
            applyLink.emit('clicked');
    });
    const emoji = new Gtk.EmojiChooser();
    const emojiButton = new Gtk.MenuButton({
        child: new Gtk.Image({gicon: appIcon('smiley'), valign: Gtk.Align.CENTER}),
        tooltip_text: 'Insert emoji', popover: emoji,
        focus_on_click: false, css_classes: ['flat'],
    });
    emoji.connect('emoji-picked', (_chooser, text) => {
        view.grab_focus();
        buffer.insert_at_cursor(text, -1);
    });
    toolbar.append(emojiButton);

    return {toolbar, syncButtons};
}

function renderComment(comment, onError) {
    const characters = [...comment.text];
    const boundaries = [...new Set([0, characters.length,
        ...comment.formats.flatMap(format => [format.start, format.end])])].sort((a, b) => a - b);
    const escape = text => GLib.markup_escape_text(text, -1);
    let markup = '';
    for (let i = 0; i < boundaries.length - 1; i++) {
        const [start, end] = [boundaries[i], boundaries[i + 1]];
        const formats = comment.formats.filter(format => format.start <= start && format.end >= end);
        let run = escape(characters.slice(start, end).join(''));
        for (const [style, tag] of Object.entries({bold: 'b', italic: 'i', underline: 'u', strikethrough: 's'})) {
            if (formats.some(format => format.style === style))
                run = `<${tag}>${run}</${tag}>`;
        }
        for (const style of ['foreground', 'background']) {
            const color = formats.find(format => format.style === style);
            if (color)
                run = `<span ${style}="${escape(color.color)}">${run}</span>`;
        }
        const link = formats.find(format => format.style === 'link');
        if (link)
            run = `<a href="${escape(link.url)}">${run}</a>`;
        markup += run;
    }
    const label = new Gtk.Label({
        label: markup, use_markup: true, selectable: true, wrap: true,
        wrap_mode: Pango.WrapMode.WORD_CHAR, xalign: 0, hexpand: true,
        css_classes: ['scrumboard-comment-text'],
    });
    label.connect('activate-link', (_label, uri) => {
        try {
            if (!isValidCommentLink(uri))
                throw new Error('Cannot open an invalid comment link.');
            Gio.AppInfo.launch_default_for_uri(uri, null);
        } catch (error) {
            onError(error);
        }
        return true;
    });
    return label;
}

export function createCommentsSection(comments, onSave, onError, onDelete, spellChecker = null) {
    const section = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 4, hexpand: true, valign: Gtk.Align.START,
        css_classes: ['scrumboard-comments'],
    });
    const heading = new Gtk.Box({spacing: 8, margin_bottom: 8});
    heading.append(new Gtk.Image({
        gicon: appIcon('chat-circle'), pixel_size: 16, valign: Gtk.Align.CENTER,
        accessible_role: Gtk.AccessibleRole.PRESENTATION,
    }));
    heading.append(new Gtk.Label({label: 'Comments', xalign: 0, css_classes: ['heading']}));
    section.append(heading);
    const editor = createRichTextEditor();
    const {view, buffer} = editor;
    spellChecker?.attach(view);
    view.update_property([Gtk.AccessibleProperty.LABEL], ['Add a comment']);
    const formatting = createRichTextToolbar(editor);
    const {toolbar} = formatting;
    const toolbarStack = new Gtk.Stack({halign: Gtk.Align.START, valign: Gtk.Align.END, hexpand: false});
    toolbarStack.add_named(new Gtk.Box(), 'empty');
    toolbarStack.add_named(toolbar, 'controls');
    const save = new Gtk.Button({
        label: 'Post', tooltip_text: 'Post comment', sensitive: false,
        halign: Gtk.Align.END, css_classes: ['suggested-action', 'scrumboard-comment-post'],
    });
    const saveStack = new Gtk.Stack({halign: Gtk.Align.START, valign: Gtk.Align.END, hexpand: false});
    saveStack.add_named(new Gtk.Box(), 'empty');
    saveStack.add_named(save, 'controls');
    const errorLabel = new Gtk.Label({xalign: 0, wrap: true, visible: false, css_classes: ['error']});
    const placeholder = new Gtk.Label({
        label: 'Add a comment here...', xalign: 0, halign: Gtk.Align.START, valign: Gtk.Align.START,
        margin_top: 10, margin_start: 10, can_target: false,
        css_classes: ['dim-label', 'scrumboard-description-placeholder'],
        accessible_role: Gtk.AccessibleRole.PRESENTATION,
    });
    const overlay = new Gtk.Overlay({
        child: new Gtk.ScrolledWindow({
            child: view, min_content_height: 80, max_content_height: 180,
            propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        }),
    });
    overlay.add_overlay(placeholder);
    const composer = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2});
    const controls = new Gtk.Box({spacing: 4});
    controls.append(toolbarStack);
    controls.append(saveStack);
    composer.append(controls);
    composer.append(new Gtk.Frame({child: overlay}));
    section.append(composer);
    section.append(errorLabel);
    const list = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12, margin_top: 8});
    section.append(list);
    let revealSent = false;
    let adjustment = null;
    let scrollHandler = 0;
    section.connect('map', () => {
        adjustment = section.get_ancestor(Gtk.ScrolledWindow)?.get_vadjustment() ?? null;
        if (adjustment) {
            scrollHandler = adjustment.connect('changed', () => {
                if (revealSent)
                    adjustment.value = Math.max(adjustment.lower, adjustment.upper - adjustment.page_size);
            });
        }
    });
    section.connect('unmap', () => {
        if (scrollHandler)
            adjustment.disconnect(scrollHandler);
        scrollHandler = 0;
        adjustment = null;
    });
    const expand = () => {
        toolbarStack.visible_child_name = 'controls';
        saveStack.visible_child_name = 'controls';
    };
    const focus = new Gtk.EventControllerFocus();
    focus.connect('enter', expand);
    view.add_controller(focus);
    const click = new Gtk.GestureClick();
    click.connect('pressed', expand);
    view.add_controller(click);
    buffer.connect('changed', () => {
        placeholder.visible = buffer.get_char_count() === 0;
        save.sensitive = !!buffer.text.trim();
        if (buffer.get_char_count())
            revealSent = false;
    });

    const {syncButtons} = formatting;

    const append = comment => {
        const row = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2,
            css_classes: ['scrumboard-comment']});
        const rendered = renderComment(comment, onError);
        rendered.update_property([Gtk.AccessibleProperty.LABEL], ['Posted comment']);
        row.append(rendered);
        const sent = GLib.DateTime.new_from_iso8601(comment.createdAt, null).to_local();
        row.append(new Gtk.Label({
            label: `${formatDisplayDate(sent)} ${sent.format('%X')} \u00b7 ${comment.author}`, xalign: 0, wrap: true,
            css_classes: ['dim-label', 'caption'],
        }));
        const remove = new Gtk.Label({
            label: '<a href="delete"><u>Delete</u></a>', use_markup: true,
            xalign: 1, halign: Gtk.Align.END, tooltip_text: 'Delete comment',
            css_classes: ['caption', 'scrumboard-comment-delete'],
        });
        remove.connect('activate-link', () => {
            onDelete(remove, comment.id, () => list.remove(row));
            return true;
        });
        row.append(remove);
        list.append(row);
    };
    for (const comment of comments)
        append(comment);
    save.connect('clicked', () => {
        if (!save.sensitive)
            return;
        const comment = {
            id: GLib.uuid_string_random(), createdAt: new Date().toISOString(),
            author: GLib.get_user_name(), ...editor.serialize(),
        };
        if (!onSave(comment, error => {
            errorLabel.label = `Could not save comment: ${error.message}`;
            errorLabel.visible = true;
        }))
            return;
        view.get_root().set_focus(null);
        revealSent = true;
        append(comment);
        buffer.text = '';
        buffer.set_modified(false);
        syncButtons();
        errorLabel.visible = false;
        toolbarStack.visible_child_name = 'empty';
        saveStack.visible_child_name = 'empty';
    });
    return section;
}
