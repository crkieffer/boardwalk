import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
const MAX_CACHE_WORDS = 5000;

export function chooseDictionary(available, languages) {
    const normalize = value => value.split(/[.@]/, 1)[0].replaceAll('-', '_').toLowerCase();
    const choices = new Map(available.map(value => [normalize(value), value]));
    if (choices.has('en_us'))
        return choices.get('en_us');
    for (const language of languages) {
        const locale = normalize(language);
        for (const candidate of [locale, locale.split('_')[0]]) {
            if (choices.has(candidate))
                return choices.get(candidate);
        }
    }
    return available.filter(value => /^en(?:[_-]|$)/i.test(value)).sort()[0] ?? null;
}

export function spellingWords(text) {
    const words = [];
    const encoder = new TextEncoder();
    let position = 0;
    let offset = 0;
    let byteOffset = 0;
    for (const match of text.matchAll(/(?:https?:\/\/|mailto:|www\.)\S+|[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu)) {
        const preceding = text.slice(position, match.index);
        offset += [...preceding].length;
        byteOffset += encoder.encode(preceding).length;
        const start = offset;
        const byteStart = byteOffset;
        offset += [...match[0]].length;
        byteOffset += encoder.encode(match[0]).length;
        position = match.index + match[0].length;
        if (!/^(?:https?:\/\/|mailto:|www\.)/.test(match[0])) {
            words.push({
                word: match[0].normalize('NFC'), start, end: offset, byteStart, byteEnd: byteOffset,
            });
        }
    }
    return words;
}

export function parseSpelling(words, output) {
    const newline = output.indexOf('\n');
    if (!output.startsWith('@(#)') || newline < 0)
        throw new Error('The system spell checker returned an invalid response.');
    const groups = output.slice(newline + 1).trimEnd().split(/\r?\n\r?\n/);
    if (groups.length !== words.length)
        throw new Error('The system spell checker returned an incomplete response.');
    return new Map(words.map((word, i) => {
        const suggestions = new Set();
        let incorrect = false;
        for (const line of groups[i].split(/\r?\n/)) {
            if (/^[&#] /.test(line)) {
                incorrect = true;
                if (line.startsWith('& ')) {
                    const separator = line.indexOf(': ');
                    if (separator < 0)
                        throw new Error('The system spell checker returned invalid suggestions.');
                    for (const suggestion of line.slice(separator + 2).split(', '))
                        suggestions.add(suggestion);
                }
            } else if (!/^(?:\*|\+ .+|-)$/.test(line)) {
                throw new Error('The system spell checker returned an unrecognized response.');
            }
        }
        return [word, incorrect ? [...suggestions].slice(0, 8) : null];
    }));
}

function spellingAttributes(widget, attributes, errors, color) {
    const list = attributes?.copy() ?? new Pango.AttrList();
    const rgb = [color.red, color.green, color.blue]
        .map(value => Math.round(Math.max(0, Math.min(1, value)) * 65535));
    for (const word of errors) {
        for (const attribute of [
            Pango.attr_underline_new(Pango.Underline.DOUBLE),
            Pango.attr_underline_color_new(...rgb),
        ]) {
            attribute.start_index = word.byteStart;
            attribute.end_index = word.byteEnd;
            list.insert(attribute);
        }
    }
    widget.set_attributes(list);
}

export class SpellChecker {
    constructor(onError) {
        this.onError = onError;
        this.pending = new Set();
        this.cache = new Map();
        this.timer = 0;
        this.running = false;
        this.closed = false;
        this.failed = false;
        this.process = null;
        this.dictionary = null;
        this.cancellable = new Gio.Cancellable();
    }

    async checkWords(words) {
        const executable = GLib.find_program_in_path('enchant-2');
        if (!executable)
            throw new Error('Spell checking requires the system enchant-2 command.');
        if (!this.dictionary) {
            const listExecutable = GLib.find_program_in_path('enchant-lsmod-2');
            if (!listExecutable)
                throw new Error('Spell checking requires the system enchant-lsmod-2 command.');
            const listing = Gio.Subprocess.new([listExecutable, '-list-dicts'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            this.process = listing;
            try {
                const [stdout, stderr] = await listing.communicate_utf8_async(null, this.cancellable);
                if (!listing.get_successful())
                    throw new Error(`Could not list spelling dictionaries: ${stderr.trim() || 'Enchant exited unsuccessfully.'}`);
                const available = stdout.split(/\r?\n/).map(line => line.match(/^([A-Za-z][\w-]*)\s+\(/)?.[1])
                    .filter(Boolean);
                this.dictionary = chooseDictionary(available, GLib.get_language_names());
                if (!this.dictionary)
                    throw new Error('Install a dictionary for your language or an English dictionary to use spell checking.');
            } finally {
                this.process = null;
            }
        }
        const process = Gio.Subprocess.new([executable, '-a', '-d', this.dictionary],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        this.process = process;
        try {
            const [stdout, stderr] = await process.communicate_utf8_async(
                words.map(word => `^${word}\n`).join(''), this.cancellable);
            if (!process.get_successful())
                throw new Error(`System spell checking failed: ${stderr.trim() || 'Enchant exited unsuccessfully.'}`);
            return parseSpelling(words, stdout);
        } finally {
            this.process = null;
        }
    }

    queue(field) {
        if (this.closed || this.failed || !field.widget.get_mapped() || !field.enabled())
            return;
        this.pending.add(field);
        if (this.running)
            return;
        if (this.timer)
            GLib.source_remove(this.timer);
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this.timer = 0;
            this.checkPending();
            return GLib.SOURCE_REMOVE;
        });
    }

    async checkPending() {
        const fields = [...this.pending].filter(field => field.enabled()).map(field => ({
            field, text: field.read(), words: spellingWords(field.read()),
        }));
        this.pending.clear();
        this.running = true;
        try {
            const unknown = [...new Set(fields.flatMap(item => item.words.map(word => word.word)))]
                .filter(word => !this.cache.has(word));
            if (unknown.length) {
                for (const [word, suggestions] of await this.checkWords(unknown))
                    this.cache.set(word, suggestions);
            }
            for (const {field, text, words} of fields) {
                if (!this.closed && field.enabled() && field.widget.get_mapped() && field.read() === text) {
                    const errors = words.filter(word => this.cache.get(word.word) !== null);
                    field.render(text, errors, new Map(errors.map(word =>
                        [word.word, this.cache.get(word.word)])));
                }
            }
            while (this.cache.size > MAX_CACHE_WORDS)
                this.cache.delete(this.cache.keys().next().value);
        } catch (error) {
            if (!this.closed) {
                this.failed = true;
                this.pending.clear();
                this.onError(error);
            }
        } finally {
            this.running = false;
            if (this.pending.size)
                this.queue(this.pending.values().next().value);
        }
    }

    attachLabel(label) {
        const attributes = label.get_attributes()?.copy();
        const field = {
            widget: label,
            enabled: () => true,
            read: () => label.get_text(),
            render: (_text, errors) => {
                const [found, color] = label.get_style_context().lookup_color('error_color');
                if (!found)
                    throw new Error('Could not resolve the spell-check underline color.');
                spellingAttributes(label, attributes, errors, color);
            },
        };
        label.connect('notify::label', () => {
            label.set_attributes(attributes?.copy() ?? new Pango.AttrList());
            this.queue(field);
        });
        label.connect('map', () => this.queue(field));
        label.connect('unmap', () => this.pending.delete(field));
        this.queue(field);
    }

    attach(widget, enabled = () => true) {
        const multiline = widget instanceof Gtk.TextView;
        const buffer = multiline ? widget.buffer : null;
        const attributes = multiline ? null : widget.get_attributes()?.copy();
        const tag = multiline ? new Gtk.TextTag({underline: Pango.Underline.DOUBLE}) : null;
        if (tag)
            buffer.tag_table.add(tag);
        const baseMenu = widget.get_extra_menu();
        const menu = new Gio.Menu();
        const actions = new Gio.SimpleActionGroup();
        const correct = new Gio.SimpleAction({name: 'correct', parameter_type: new GLib.VariantType('s')});
        actions.add_action(correct);
        widget.insert_action_group('spelling', actions);
        widget.set_extra_menu(menu);
        const field = {
            widget,
            enabled,
            read: () => multiline ? buffer.text : widget.text,
            text: '',
            errors: [],
            suggestions: new Map(),
            selected: null,
        };
        const updateMenu = (offset = multiline ? buffer.cursor_position : widget.get_position()) => {
            menu.remove_all();
            if (baseMenu)
                menu.append_section(null, baseMenu);
            field.selected = field.errors.find(word => offset >= word.start && offset <= word.end) ?? null;
            correct.enabled = field.selected !== null;
            if (!field.selected)
                return;
            const suggestions = new Gio.Menu();
            for (const suggestion of field.suggestions.get(field.selected.word) ?? []) {
                const item = Gio.MenuItem.new(suggestion, null);
                item.set_action_and_target_value('spelling.correct', new GLib.Variant('s', suggestion));
                suggestions.append_item(item);
            }
            if (!suggestions.get_n_items())
                suggestions.append('No suggestions', null);
            menu.append_section(`Spelling (${this.dictionary ?? 'system'})`, suggestions);
        };
        const clear = () => {
            field.errors = [];
            field.suggestions.clear();
            if (multiline)
                buffer.remove_tag(tag, buffer.get_start_iter(), buffer.get_end_iter());
            else
                widget.set_attributes(attributes?.copy() ?? new Pango.AttrList());
            updateMenu();
        };
        field.render = (text, errors, suggestions) => {
            clear();
            field.text = text;
            field.errors = errors;
            field.suggestions = suggestions;
            const [found, color] = widget.get_style_context().lookup_color('error_color');
            if (!found)
                throw new Error('Could not resolve the spell-check underline color.');
            if (multiline) {
                tag.underline_rgba = color;
                for (const word of errors) {
                    buffer.apply_tag(tag, buffer.get_iter_at_offset(word.start),
                        buffer.get_iter_at_offset(word.end));
                }
            } else {
                spellingAttributes(widget, attributes, errors, color);
            }
            updateMenu();
        };
        correct.connect('activate', (_action, parameter) => {
            if (!field.selected || field.read() !== field.text) {
                this.onError(new Error('The text changed before the spelling correction could be applied.'));
                return;
            }
            const {start, end} = field.selected;
            const replacement = parameter.get_string()[0];
            if (multiline) {
                const startIter = buffer.get_iter_at_offset(start);
                const endIter = buffer.get_iter_at_offset(end);
                const originalTags = startIter.get_tags().filter(item => item !== tag);
                buffer.begin_user_action();
                buffer.delete(startIter, endIter);
                buffer.insert(startIter, replacement, -1);
                for (const original of originalTags) {
                    buffer.apply_tag(original, buffer.get_iter_at_offset(start),
                        buffer.get_iter_at_offset(start + [...replacement].length));
                }
                buffer.end_user_action();
            } else {
                widget.delete_text(start, end);
                widget.insert_text(replacement, -1, start);
                widget.set_position(start + [...replacement].length);
            }
        });
        const changed = () => {
            clear();
            this.queue(field);
        };
        (buffer ?? widget).connect('changed', changed);
        if (multiline)
            buffer.connect('mark-set', () => updateMenu());
        else
            widget.connect('notify::cursor-position', () => updateMenu());
        const contextClick = new Gtk.GestureClick({
            button: Gdk.BUTTON_SECONDARY, propagation_phase: Gtk.PropagationPhase.CAPTURE,
        });
        contextClick.connect('pressed', (_gesture, _count, x, y) => {
            if (multiline) {
                const [bx, by] = widget.window_to_buffer_coords(Gtk.TextWindowType.WIDGET, Math.floor(x), Math.floor(y));
                const [, iter] = widget.get_iter_at_location(bx, by);
                updateMenu(iter.get_offset());
            } else {
                const delegate = widget.get_delegate();
                const [, point] = widget.compute_point(delegate, new Graphene.Point({x, y}));
                let nearest = 0;
                let distance = Infinity;
                const length = [...widget.text].length;
                for (let i = 0; i <= length; i++) {
                    const [rect] = delegate.compute_cursor_extents(i);
                    const delta = Math.abs(point.x - rect.get_x());
                    if (delta < distance) {
                        nearest = i;
                        distance = delta;
                    }
                }
                updateMenu(nearest);
            }
        });
        widget.add_controller(contextClick);
        widget.connect('map', () => this.queue(field));
        widget.connect('unmap', () => this.pending.delete(field));
        this.queue(field);
    }

    close() {
        this.closed = true;
        if (this.timer)
            GLib.source_remove(this.timer);
        this.timer = 0;
        this.pending.clear();
        this.cancellable.cancel();
        this.process?.force_exit();
    }
}
