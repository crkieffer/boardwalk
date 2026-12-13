import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

Gio._promisify(Gtk.FileDialog.prototype, 'open_multiple', 'open_multiple_finish');
Gio._promisify(Gtk.FileDialog.prototype, 'open', 'open_finish');
Gio._promisify(Gtk.FileDialog.prototype, 'save', 'save_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.File.prototype, 'read_async', 'read_finish');
Gio._promisify(GdkPixbuf.Pixbuf, 'get_file_info_async', 'get_file_info_finish');
Gio._promisify(GdkPixbuf.Pixbuf, 'new_from_stream_at_scale_async', 'new_from_stream_finish');

export const CARD_IMAGE_HEADER_HEIGHT = 140;
export const MAX_HEADER_IMAGE_SIZE = 10_000_000;
export const MAX_ATTACHMENT_SIZE = 25_000_000;

function isDialogCancelled(error) {
    return error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
        error.matches?.(Gtk.DialogError, Gtk.DialogError.CANCELLED) ||
        error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export async function chooseAttachmentFiles(window, cancellable) {
    const chooser = new Gtk.FileDialog({title: 'Add Attachments'});
    try {
        const files = await chooser.open_multiple(window, cancellable);
        return Array.from({length: files.get_n_items()}, (_, index) => files.get_item(index));
    } catch (error) {
        if (isDialogCancelled(error))
            return [];
        throw error;
    }
}

export async function chooseHeaderImage(window, cancellable) {
    const filter = new Gtk.FileFilter({name: 'Images'});
    filter.add_pixbuf_formats();
    const filters = new Gio.ListStore({item_type: Gtk.FileFilter});
    filters.append(filter);
    const chooser = new Gtk.FileDialog({title: 'Choose Header Image', filters, default_filter: filter});
    try {
        return await chooser.open(window, cancellable);
    } catch (error) {
        if (isDialogCancelled(error))
            return null;
        throw error;
    }
}

export async function prepareHeaderImage(file, cancellable = null) {
    const path = file.get_path();
    if (!path)
        throw new Error('Choose an image from local disk.');
    const info = await file.query_info_async('standard::size,standard::type',
        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
    if (info.get_file_type() !== Gio.FileType.REGULAR)
        throw new Error('Choose a regular image file.');
    const sourceSize = info.get_size();
    if (sourceSize > MAX_HEADER_IMAGE_SIZE)
        throw new Error('Header images must be 10 MB or smaller.');
    let format, sourceWidth, sourceHeight;
    try {
        [format, sourceWidth, sourceHeight] = await GdkPixbuf.Pixbuf.get_file_info_async(path, cancellable);
    } catch (error) {
        if (error.matches?.(GdkPixbuf.PixbufError, GdkPixbuf.PixbufError.UNKNOWN_TYPE))
            throw new Error('The selected file is not a supported image.');
        throw error;
    }
    if (!format || sourceWidth <= 0 || sourceHeight <= 0)
        throw new Error('The selected file is not a supported image.');
    const stream = await file.read_async(GLib.PRIORITY_DEFAULT, cancellable);
    let pixbuf;
    try {
        pixbuf = await GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, -1,
            Math.min(sourceHeight, CARD_IMAGE_HEADER_HEIGHT), true, cancellable);
    } finally {
        stream.close(null);
    }
    pixbuf = pixbuf.apply_embedded_orientation();
    if (pixbuf.get_height() > CARD_IMAGE_HEADER_HEIGHT) {
        pixbuf = pixbuf.scale_simple(Math.max(1, Math.round(pixbuf.get_width() *
            CARD_IMAGE_HEADER_HEIGHT / pixbuf.get_height())),
        CARD_IMAGE_HEADER_HEIGHT, GdkPixbuf.InterpType.BILINEAR);
    }
    const output = Gio.MemoryOutputStream.new_resizable();
    try {
        const encoded = await new Promise((resolve, reject) => {
            pixbuf.save_to_streamv_async(output, 'png', [], [], cancellable, (_source, result) => {
                try {
                    resolve(GdkPixbuf.Pixbuf.save_to_stream_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
        });
        if (!encoded)
            throw new Error('Could not encode the header image.');
    } finally {
        output.close(null);
    }
    const bytes = output.steal_as_bytes().toArray();
    return {
        bytes,
        image: {
            id: GLib.uuid_string_random(), name: 'header.png', contentType: 'image/png',
            addedAt: new Date().toISOString(), width: pixbuf.get_width(), height: pixbuf.get_height(),
            size: bytes.length, sourceWidth, sourceHeight, sourceSize,
        },
    };
}

export function drawHeaderImage(area, pixbuf) {
    area.set_draw_func((_area, cr, width, height) => {
        cr.moveTo(0, height);
        cr.lineTo(0, 8);
        cr.arc(8, 8, 8, Math.PI, Math.PI * 1.5);
        cr.arc(width - 8, 8, 8, Math.PI * 1.5, Math.PI * 2);
        cr.lineTo(width, height);
        cr.closePath();
        cr.clip();
        const scale = Math.max(width / pixbuf.get_width(), height / pixbuf.get_height());
        cr.translate((width - pixbuf.get_width() * scale) / 2,
            (height - pixbuf.get_height() * scale) / 2);
        cr.scale(scale, scale);
        Gdk.cairo_set_source_pixbuf(cr, pixbuf, 0, 0);
        cr.paint();
    });
}

export async function chooseAttachmentDestination(window, name, cancellable) {
    const chooser = new Gtk.FileDialog({title: 'Download Attachment', initial_name: name});
    try {
        return await chooser.save(window, cancellable);
    } catch (error) {
        if (isDialogCancelled(error))
            return null;
        throw error;
    }
}

