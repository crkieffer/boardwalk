import Gio from 'gi://Gio';

const icons = Gio.File.new_for_uri(import.meta.url).get_parent().resolve_relative_path('icons');
const directory = icons.resolve_relative_path('lucide');
const iconNames = {
    'arrow-bend-up-right': 'corner-up-right',
    'arrow-line-down': 'download',
    'caret-down': 'chevron-down',
    'caret-left': 'chevron-left',
    'caret-up': 'chevron-up',
    'chat-circle': 'message-circle',
    'dots-six': 'grip',
    'dots-three': 'ellipsis',
    'list-bullets': 'list',
    'list-numbers': 'list-ordered',
    'magnifying-glass': 'search',
    'pencil-simple': 'pencil',
    'push-pin': 'pin',
    'question': 'circle-help',
    'sidebar-simple': 'panel-left',
    'smiley': 'smile',
    'sort-ascending': 'arrow-down-a-z',
    'text-align-left': 'align-left',
    'text-b': 'bold',
    'text-italic': 'italic',
    'text-strikethrough': 'strikethrough',
    'text-underline': 'underline',
};

export function appIcon(name) {
    return new Gio.FileIcon({
        file: directory.get_child(`${iconNames[name] ?? name}-symbolic.svg`),
    });
}

export function scrumboardIcon() {
    return new Gio.FileIcon({file: icons.get_child('scrumboard-symbolic.svg')});
}

export function aboutIcon() {
    return appIcon('info');
}

export function boardwalkArtwork() {
    return scrumboardIcon();
}

export function resizeGripIcon() {
    return appIcon('grip');
}
