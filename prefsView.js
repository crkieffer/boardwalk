import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';

export function fillPreferencesWindow(window, settings) {
    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup({title: 'Appearance'});
    const row = new Adw.ActionRow({
        title: 'Text size',
        subtitle: 'Size of text in the board window',
    });
    const spin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({
            lower: 80, upper: 160, step_increment: 10, page_increment: 10,
        }),
        numeric: true, snap_to_ticks: true, valign: Gtk.Align.CENTER,
    });
    const control = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    control.append(spin);
    control.append(new Gtk.Label({label: '%'}));
    row.add_suffix(control);
    row.activatable_widget = spin;
    group.add(row);
    page.add(group);
    window.add(page);

    spin.set_value(settings.get_double('text-scale') * 100);
    spin.connect('value-changed', () => settings.set_double('text-scale', spin.get_value() / 100));
    const changedId = settings.connect('changed::text-scale', () =>
        spin.set_value(settings.get_double('text-scale') * 100));
    window.connect('destroy', () => settings.disconnect(changedId));
}
