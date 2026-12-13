import Gdk from 'gi://Gdk?version=4.0';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';

export function createDragPreview(widget) {
    const width = widget.get_width();
    const height = widget.get_height();
    if (width <= 0 || height <= 0)
        throw new Error('Cannot create a drag preview for a widget with no size.');
    const image = Gtk.WidgetPaintable.new(widget).get_current_image();
    const snapshot = new Gtk.Snapshot();
    snapshot.translate(new Graphene.Point({x: 32 + width / 2, y: 32 + height / 2}));
    snapshot.rotate(-3);
    snapshot.translate(new Graphene.Point({x: -width / 2, y: -height / 2}));
    snapshot.push_shadow([new Gsk.Shadow({
        color: new Gdk.RGBA({red: 0, green: 0, blue: 0, alpha: 0.25}),
        dx: 0, dy: 8, radius: 20,
    })]);
    const bounds = new Graphene.Rect({
        origin: new Graphene.Point({x: 0, y: 0}),
        size: new Graphene.Size({width, height}),
    });
    const clip = new Gsk.RoundedRect();
    clip.init_from_rect(bounds, widget.has_css_class('scrumboard-list') ? 16 : 8);
    snapshot.push_rounded_clip(clip);
    const [found, background] = widget.get_style_context().lookup_color('window_bg_color');
    if (!found)
        throw new Error('Could not resolve the drag preview background color.');
    snapshot.append_color(background, bounds);
    image.snapshot(snapshot, width, height);
    snapshot.pop();
    snapshot.pop();
    return snapshot.to_paintable(new Graphene.Size({width: width + 64, height: height + 64}));
}



export function createMotionController(window, windowOverlay, motionLayer, listWidgets) {
    let cancelCurrentMotion = () => {};
    window.connect('destroy', () => cancelCurrentMotion());
    function captureMotion(before, after) {
        if (!Gtk.Settings.get_default().gtk_enable_animations || !window.get_mapped() ||
            before.id !== after.id)
            return [];
        const oldLists = before.lists.filter(list => !list.archived);
        const newLists = after.lists.filter(list => !list.archived);
        const oldIds = oldLists.map(list => list.id);
        const newIds = newLists.map(list => list.id);
        const reorderLists = oldIds.length === newIds.length &&
            oldIds.every(id => newIds.includes(id)) &&
            oldIds.some((id, index) => newIds[index] !== id);
        const oldCards = new Map();
        const newCards = new Map();
        for (const [lists, positions] of [[oldLists, oldCards], [newLists, newCards]]) {
            for (const list of lists) {
                list.cards.filter(card => !card.archived).forEach((card, index) =>
                    positions.set(card.id, {list: list.id, index}));
            }
        }
        const captured = [];
        const capture = (kind, id, widget) => {
            if (!widget.get_mapped() || !widget.get_width() || !widget.get_height())
                return;
            const [measured, bounds] = widget.compute_bounds(windowOverlay);
            if (!measured)
                return;
            const image = Gtk.WidgetPaintable.new(widget).get_current_image();
            const snapshot = new Gtk.Snapshot();
            image.snapshot(snapshot, bounds.get_width(), bounds.get_height());
            if (!snapshot.to_node()) {
                console.warn(`Boardwalk: could not capture ${kind} for animation.`);
                return;
            }
            captured.push({
                kind, id, x: bounds.get_x(), y: bounds.get_y(),
                width: bounds.get_width(), height: bounds.get_height(),
                image,
            });
        };
        for (const list of listWidgets) {
            if (reorderLists) {
                if (oldIds.indexOf(list.id) !== newIds.indexOf(list.id))
                    capture('list', list.id, list.widget);
                continue;
            }
            for (const card of list.cards) {
                const oldPosition = oldCards.get(card.id);
                const newPosition = newCards.get(card.id);
                if (oldPosition && (!newPosition || oldPosition.list !== newPosition.list ||
                    oldPosition.index !== newPosition.index))
                    capture('card', card.id, card.widget);
            }
        }
        return captured;
    }
    function playMotion(captured) {
        if (!captured.length)
            return;
        const ghosts = [];
        let tick = 0;
        let start = 0;
        let allocationFrames = 0;
        const cleanup = () => {
            if (tick) {
                window.remove_tick_callback(tick);
                tick = 0;
            }
            for (const {picture, target} of ghosts) {
                if (target)
                    target.opacity = 1;
                if (picture.get_parent() === motionLayer)
                    motionLayer.remove(picture);
            }
            cancelCurrentMotion = () => {};
        };
        cancelCurrentMotion = cleanup;
        tick = window.add_tick_callback((_widget, clock) => {
            if (!start) {
                const targets = captured.map(item => item.kind === 'list' ?
                    listWidgets.find(list => list.id === item.id)?.widget :
                    listWidgets.flatMap(list => list.cards).find(card => card.id === item.id)?.widget);
                if (allocationFrames++ < 4 && targets.some(target =>
                    target && (!target.get_width() || !target.get_height())))
                    return true;
                start = clock.get_frame_time();
                for (const [index, item] of captured.entries()) {
                    const target = targets[index];
                    const [measured, bounds] = target ? target.compute_bounds(windowOverlay) : [false, null];
                    if (target && (!measured || !target.get_width() || !target.get_height()))
                        continue;
                    const picture = Gtk.Picture.new_for_paintable(item.image);
                    picture.set_size_request(Math.round(item.width), Math.round(item.height));
                    picture.set_can_target(false);
                    motionLayer.put(picture, item.x, item.y);
                    if (target)
                        target.opacity = 0;
                    ghosts.push({
                        ...item, picture, target,
                        endX: target ? bounds.get_x() : item.x,
                        endY: target ? bounds.get_y() : item.y - 4,
                    });
                }
            }
            const progress = Gtk.Settings.get_default().gtk_enable_animations ?
                Math.min(1, (clock.get_frame_time() - start) / 450000) : 1;
            const eased = 1 - (1 - progress) ** 3;
            for (const ghost of ghosts) {
                motionLayer.move(ghost.picture,
                    ghost.x + (ghost.endX - ghost.x) * eased,
                    ghost.y + (ghost.endY - ghost.y) * eased);
                if (!ghost.target)
                    ghost.picture.opacity = 1 - eased;
            }
            if (progress === 1) {
                tick = 0;
                cleanup();
                return false;
            }
            return true;
        });
    }
    return {captureMotion, playMotion, cancelMotion: () => cancelCurrentMotion()};
}
