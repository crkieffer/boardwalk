import Gtk from 'gi://Gtk?version=4.0';

import {appIcon} from './icons.js';

export function createPopupManager() {
    const anchoredMenus = new Set();
    const dismissAnchored = menu => {
        for (const child of [...anchoredMenus]) {
            if (child !== menu && child.is_ancestor(menu)) {
                child.popdown();
                dismissAnchored(child);
            }
        }
        if (menu.get_parent())
            menu.unparent();
        anchoredMenus.delete(menu);
    };
    const closeAnchoredMenus = () => {
        for (const menu of anchoredMenus) {
            menu.popdown();
            dismissAnchored(menu);
        }
    };
    const presentAnchored = (anchor, menu) => {
        menu.connect('closed', () => dismissAnchored(menu));
        menu.set_parent(anchor);
        anchoredMenus.add(menu);
        const content = menu.get_child();
        if (!menu.has_css_class('scrumboard-search-popup'))
            content.add_css_class('scrumboard-popup-content');
        if (!menu.has_css_class('scrumboard-search-popup') &&
            Gtk.Settings.get_default().gtk_enable_animations) {
            content.add_css_class('scrumboard-popup-opening');
            let frames = 0;
            content.add_tick_callback(() => {
                if (++frames < 2)
                    return true;
                content.remove_css_class('scrumboard-popup-opening');
                return false;
            });
        }
        menu.popup();
    };
    function showMenu(parent, items, pointingTo = null) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        const menu = new Gtk.Popover({child: box, has_arrow: false, css_classes: ['menu']});
        if (pointingTo)
            menu.set_pointing_to(pointingTo);
        for (const {iconName, gicon, label, onActivate, sensitive = true} of items) {
            const content = new Gtk.Box({spacing: 8});
            content.append(new Gtk.Image({
                gicon: gicon ?? appIcon(iconName), valign: Gtk.Align.CENTER,
            }));
            content.append(new Gtk.Label({label, xalign: 0}));
            const item = new Gtk.Button({
                css_classes: ['flat'],
                child: content,
                sensitive,
            });
            item.connect('clicked', () => {
                if (!item.sensitive)
                    return;
                menu.popdown();
                dismissAnchored(menu);
                onActivate();
            });
            box.append(item);
        }
        presentAnchored(parent, menu);
    }
    const dismissWithin = widget => {
        for (const menu of [...anchoredMenus]) {
            if (menu.is_ancestor(widget)) {
                menu.popdown();
                dismissAnchored(menu);
            }
        }
    };
    return {dismissAnchored, dismissWithin, closeAnchoredMenus, presentAnchored, showMenu};
}
