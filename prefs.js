import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {fillPreferencesWindow} from './prefsView.js';

export default class BoardwalkPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        fillPreferencesWindow(window, this.getSettings());
    }
}
