// Help topics. Text supports **bold** for button and menu names.
// A topic is {id, title, icon, sections: [[heading, text, icon?]]}; a chapter adds children.

export const HELP = [
    {
        id: 'start', title: 'Getting started', icon: 'push-pin', children: [
            {
                id: 'start-overview', title: 'Overview', icon: 'list-bullets', sections: [
                    ['What is Boardwalk?', 'A pinnable desktop companion for developers that combines a **task board** and **notes** in one window, so planning and quick thoughts live side by side.'],
                    ['Board', 'Organise work in lists and cards. Cards can have descriptions, start and due dates, labels, checklists, attachments, comments, and a colour or photo header. Lists can be reordered and pinned; lists and cards can be archived, restored, or permanently deleted.', 'list'],
                    ['Notes', 'Keep free-form notes alongside your boards. Notes support rich-text formatting and can optionally be encrypted with a passphrase.', 'lock-open'],
                    ['Boards, lists, cards', 'A board contains lists (columns), and lists contain cards. Create multiple boards, start from a template, or clone a board structure. Changes save automatically.'],
                    ['Where to begin', 'Open the boards sidebar with **Show boards**. Click **+** beside Boards to make a board. Use **+** above the lists to add a list, and a list\'s **+** to add cards.', 'plus'],
                    ['Boards and notes', 'Use the sidebar toggle (top left) to show your boards and notes.', 'sidebar-simple'],
                ],
            },
            {
                id: 'start-window', title: 'Window and pinning', icon: 'push-pin', sections: [
                    ['Keep above other windows', 'Click the **pin** in the header to keep the board above other windows. It turns upright when pinned and is remembered next time.'],
                    ['Resize', 'Drag the grip in the window\'s bottom-right corner to resize it.'],
                    ['Text size', 'Use **−** and **+** in the header to make text smaller or larger. The number between them shows the current size; click it to reset to **100%**. You can also change the size in Open extension preferences. The size is remembered.'],
                    ['Show or hide boards', 'Click **Show boards** at the top-left to open the sidebar with your boards and notes. Click **Hide boards** to give the board more room.'],
                    ['Closing', 'Closing the board window keeps your data. Click the extension\'s panel icon to reopen it. Disabling the extension closes the board.'],
                ],
            },
            {
                id: 'start-saving', title: 'Saving and appearance', icon: 'check', sections: [
                    ['Automatic saving', 'Board and note changes save automatically. Most choices save immediately; titles, descriptions, checklist names, and label names save when you leave the field or pause typing. The editor keeps invalid or failed changes open so you can correct, retry, or explicitly discard them.'],
                    ['Your data', 'Boards, lists, cards, labels, comments, and notes are stored locally. Attachments and custom header pictures are copied into Boardwalk\'s data folder; the original files are not changed.'],
                    ['Light and dark', 'The board follows the system light or dark appearance.', 'eye'],
                    ['Dates and times', 'Dates are shown like Nov 12, 2026. Due times use your local time and a 24-hour clock. Boardwalk does not send reminders. Completed cards are not marked overdue.', 'calendar'],
                ],
            },
            {
                id: 'start-spelling', title: 'Spell checking', icon: 'text-align-left', sections: [
                    ['What is checked', 'Boardwalk checks board, list, and card titles; descriptions; comments; labels; checklist text; and archived card titles. Protected notes, URLs, and date fields are skipped.'],
                    ['Suggestions', 'Misspelled words receive a coloured double underline. Right-click an underlined word in an editable field to see spelling suggestions.'],
                    ['Local requirements', 'Checking runs locally with **enchant-2** and an installed dictionary. It prefers US English (**en_US**), then your system language, then another English dictionary. Boardwalk does not download dictionaries; missing tools or dictionaries are reported.'],
                ],
            },
        ],
    },
    {
        id: 'boards', title: 'Boards', icon: 'sidebar-simple', children: [
            {
                id: 'boards-create', title: 'Create and switch', icon: 'plus', sections: [
                    ['Start creating', 'Open the sidebar with **Show boards**, then click **+** beside Boards. Choose **Empty board**, **Clone existing board**, or **Use a template**. Enter a board name and, optionally, a brief description; click **Create**. The new board opens straight away.'],
                    ['Empty board', 'Creates a board with no lists or cards. Add lists later with **+** above the board.'],
                    ['Clone existing board', 'Choose one of your boards to copy its active list names and order. The new board starts with no cards and does not copy archived lists. Its name defaults to **Original name (copy)**; you can change the name and add an optional description before creating it.'],
                    ['Very simple board', 'Creates three empty lists in order: **To do**, **Doing**, and **Done**.'],
                    ['Basic SCRUM board', 'Creates seven empty lists: **Backlog**, **Next sprint**, **Sprint backlog**, **In development**, **Code review**, **Testing**, and **Done <Sprint date>**. The sprint-date text is a placeholder in the list title; Boardwalk does not fill in a date for you.'],
                    ['Basic KANBAN board', 'Creates five empty lists: **Backlog**, **To do**, **In progress**, **Review**, and **Done**.'],
                    ['Switch boards', 'Click a board in the sidebar to make it active. Its lists and cards appear in the main area. You can keep multiple boards and switch between them at any time.'],
                ],
            },
            {
                id: 'boards-manage', title: 'Rename, describe, delete', icon: 'pencil-simple', sections: [
                    ['Board menu', 'Click the **three dots** beside a board in the sidebar to move it up or down, rename it, edit its description, restore archived items, or delete it.', 'dots-three'],
                    ['Name and description', 'Rename a board without changing its lists or cards. Edit or clear its optional description; it appears beneath the board name in the sidebar and after a dot in the active board header.'],
                    ['Delete', '**Delete board** asks for confirmation before permanently removing the board, its lists, active and archived cards, and managed attachments. This cannot be undone.', 'x'],
                ],
            },
        ],
    },
    {
        id: 'lists', title: 'Lists', icon: 'list-bullets', children: [
            {
                id: 'lists-basics', title: 'Add and rename', icon: 'plus', sections: [
                    ['Add a list', 'Click **+** above the lists, or choose **Add list** from the adjacent **three-dot** menu. Give the list a name and confirm. New lists are added to the board; you can drag their headers to change their order.', 'plus'],
                    ['Rename', 'Double-click the list title or choose **Edit title** from that list\'s **three-dot** menu. Press **Enter** or leave the field to save, or press **Escape** to cancel. A list title cannot be empty.'],
                    ['Card count and scrolling', 'The count beside the list menu includes its cards. When cards overflow the visible list, use its scroll area and the up/down controls to reach them.'],
                ],
            },
            {
                id: 'lists-order', title: 'Reorder and pin', icon: 'push-pin', sections: [
                    ['Reorder lists', 'Drag an unpinned list by its header left or right. A raised preview follows the pointer and a dashed slot marks where the column will land. The order saves automatically.', 'dots-six'],
                    ['Pin a list', 'Choose **Pin list** from a list\'s menu to keep that column in place and prevent it from being dragged or deleted. Other lists cannot be dragged across a pinned list. Click the pin or choose **Unpin list** to unlock it. Pin state is remembered.'],
                    ['Order cards', 'Choose **Order list** in the list menu to sort cards by title (A–Z), due date (earliest first, undated cards last), or creation date (oldest first). The chosen order is saved. Cards added later go to the bottom until you order the list again.', 'sort-ascending'],
                ],
            },
            {
                id: 'lists-delete', title: 'Delete and archive', icon: 'archive', sections: [
                    ['Delete list', '**Delete list** asks for confirmation before permanently removing the list, all its active and archived cards, and their managed attachments. A pinned list must be unpinned before it can be deleted.', 'trash'],
                    ['Archive list', '**Archive** hides the entire list from the board after confirmation. The list and all its cards remain together in the archive and can be restored.'],
                    ['Archive all cards', '**Archive all cards** archives each card separately after confirmation but leaves the list active and empty. Restore individual cards later from the archive.'],
                ],
            },
        ],
    },
    {
        id: 'cards', title: 'Cards', icon: 'pencil-simple', children: [
            {
                id: 'cards-add', title: 'Add a card', icon: 'plus', sections: [
                    ['Create', 'Click a list\'s round **+** (**Add card**), enter a title, then choose **Add**. The title is required; new cards are appended to the bottom of the list.'],
                    ['Open and edit', 'Click a card to open its editor. The editor groups title, description, dates, labels, checklist, attachments, and comments. Use the shortcuts near the top to jump to a section.'],
                    ['Rename quickly', 'Double-click a card title on the board to edit it in place. Press **Enter** or leave the field to save, or press **Escape** to cancel. Card titles cannot be empty.'],
                    ['Created date', 'Each card records when it was created. Its creation date appears at the top-right of the editor and is used by **Order list** when sorting by creation date.', 'calendar'],
                ],
            },
            {
                id: 'cards-complete', title: 'Mark complete', icon: 'check', sections: [
                    ['Complete toggle', 'Hover a card to reveal the circle beside its title. Click it to mark the card complete; click again to reopen it. The change saves immediately.'],
                    ['In the editor', 'Use the circle next to the card title to toggle completion there as well. This saves independently of other unsaved edits.'],
                    ['Overdue', 'A card becomes overdue after its due time, or at the end of its due date when no time is set. Completing the card clears its overdue state. No reminder is sent.'],
                ],
            },
            {
                id: 'cards-drag', title: 'Drag and drop', icon: 'dots-six', sections: [
                    ['Reorder within a list', 'Drag a card by its title area up or down. The card lifts into a preview and a dashed slot shows its insertion position. Drop it to save the new order.'],
                    ['Move to another list', 'Drag a card into another list and drop it at the desired position. The destination list highlights and shows a dashed slot. You can also use **Move card** when you need to choose a board, list, and numbered position.'],
                ],
            },
            {
                id: 'cards-move', title: 'Move, copy, archive', icon: 'arrow-bend-up-right', sections: [
                    ['Card menu', 'Right-click a card or open it and use the editor\'s **three-dot** menu. Available actions include **Add/Edit header**, **Move card**, **Copy card**, **Archive**, and **Delete**.', 'dots-three'],
                    ['Move card', 'Choose a destination board, an active list, and a numbered position (**1** inserts first; choosing the last position appends). A move keeps the card and attachment IDs. Moving to another board removes its board-specific labels.'],
                    ['Copy card', 'Choose a destination board, an active list, and a position. The copy includes the card\'s details, comments, checklist, dates, header, and attachments; copied attachments have independent files. Labels are kept within the same board but removed when copying to another board.'],
                    ['Archive or delete', '**Archive** hides the card but keeps it and its details in the archive. **Delete** asks for confirmation and permanently removes the card and its managed attachment files.', 'archive'],
                ],
            },
            {
                id: 'cards-header', title: 'Card header', icon: 'image', sections: [
                    ['Add a header', 'From the card\'s right-click menu or editor menu, choose **Add header**. A header appears as a shallow strip above the card content.'],
                    ['Choose a colour', 'Pick one of ten colours. The selection saves immediately and can be changed later.'],
                    ['Choose a picture', '**Select image** opens a file picker for a local picture up to 10 MB. **Use these images** offers 27 bundled photos that work offline. Boardwalk copies the selected image into managed storage; your original file is never changed.'],
                    ['Edit or remove', 'After adding a header, the action is called **Edit header**. Choose another colour or picture, or select **Remove header** to return the card to its plain appearance. Header images are copied independently when a card is copied.'],
                ],
            },
            {
                id: 'details', title: 'Card details', icon: 'text-align-left', children: [
                    {
                        id: 'details-text', title: 'Title and description', icon: 'pencil-simple', sections: [
                            ['Title', 'Edit the title at the top of the editor, or double-click the title on the board for a quick edit. It cannot be empty.'],
                            ['Description', 'Write or paste longer card details in the description field. It starts at two lines; drag its bottom-right grip down to show more lines or up to show fewer. Reopening the editor starts at two lines again. Longer descriptions remain scrollable. Cards with a description show a text-lines badge.', 'text-align-left'],
                            ['Saving and errors', 'Title and description save after a short pause in typing or when focus leaves the field. **Close** saves valid pending edits. If a change is invalid or cannot be saved, the editor stays open and offers a way to correct or discard it.'],
                        ],
                    },
                    {
                        id: 'details-dates', title: 'Dates', icon: 'calendar', sections: [
                            ['Open date editor', 'Click the **Dates** shortcut to open the date editor. Enable **Start date** or **Due date**, select that date field, then choose a day in the calendar.'],
                            ['Optional due time', 'Enable **Time (24-hour)** to set an hour and minute for the due date. Times use your local time zone.'],
                            ['Rules and saving', 'A due date cannot be earlier than the start date. Valid date changes save immediately; an invalid selection stays available for correction. Choose **Done** to close the editor or **Remove dates** to clear the card dates.'],
                            ['Overdue', 'An incomplete card becomes overdue after its due time, or after the due day ends if no time is set. Completing the card clears the overdue state. Boardwalk does not send reminders.', 'check'],
                        ],
                    },
                    {
                        id: 'details-labels', title: 'Labels', icon: 'tag', sections: [
                            ['Assign labels', 'Click **Label** to find and select labels belonging to the current board. When labels are already assigned, use the **+** beside them to add more. Selecting or clearing a label saves immediately.'],
                            ['Create and edit labels', 'In the label picker, create a label with a name and colour, or edit an existing label. Label names save when you leave the field or pause typing. Deleting a label requires confirmation and removes it from every card on that board.'],
                            ['On the card', 'Assigned labels appear as coloured lines above the card title. Hover a line to see the label name. Labels belong to a board, so they are not carried when moving or copying a card to a different board.'],
                        ],
                    },
                    {
                        id: 'details-checklist', title: 'Checklist', icon: 'list', sections: [
                            ['Add items', 'Click **Checklist** to jump to the section. Enter an item name and choose **Add**. Names save after a short pause or when focus leaves the field.'],
                            ['Track progress', 'Use each item\'s circle to mark it complete or incomplete. The progress bar and percentage update as you check items off.'],
                            ['Item due dates', 'Open an item\'s date control to assign or remove its due date. Item due dates have no reminders. Removing an item asks you to confirm.'],
                            ['On the card', 'Cards with checklist items show a progress badge. Completing checklist items does not automatically complete the card.'],
                        ],
                    },
                    {
                        id: 'details-attachments', title: 'Attachments', icon: 'paperclip', sections: [
                            ['Add files', 'Choose local files up to 25 MB each. Boardwalk copies them into its managed attachments folder, leaving the originals unchanged.'],
                            ['Manage files', 'Open, download, or remove an attachment. Boardwalk asks for confirmation before opening potentially active files such as scripts, HTML, and SVG.'],
                            ['Retry or discard', 'If an attachment cannot be saved, the editor stays open and shows **Retry attachments**. Retry the failed save, or explicitly discard the unsaved attachment changes.'],
                            ['Removal', 'Removing an attachment, or permanently deleting its card, list, or board, deletes the managed copy. Archiving keeps attachments intact.'],
                        ],
                    },
                    {
                        id: 'details-comments', title: 'Comments', icon: 'chat-circle', sections: [
                            ['Post a comment', 'In the editor\'s right-hand **Comments** column, click **Add a comment here...**, write your comment, and choose **Post**. Posted comments save immediately and remain saved when the editor closes.'],
                            ['Formatting', 'Use the toolbar for **Bold**, **Italic**, **Underline**, **Strikethrough**, bulleted or numbered lists, links, and emoji. Links can use web addresses or email addresses.', 'smiley'],
                            ['Comment details and deletion', 'Each comment shows its local date and time and your system user name. Choose its **Delete** link and confirm to permanently remove it.'],
                            ['On the card', 'Cards with comments show a comment badge and the number of comments.'],
                        ],
                    },
                ],
            },
        ],
    },
    {
        id: 'archive', title: 'Archive', icon: 'archive', children: [
            {
                id: 'archive-restore', title: 'Restore and delete', icon: 'arrow-line-down', sections: [
                    ['Open the archive', 'Choose **Restore archived items** from the menu above the active board\'s lists or a board\'s sidebar **three-dot** menu. The archive is opened for that board without switching your active board.'],
                    ['Browse archived cards and lists', 'The archive opens with cards. Search the archived cards, or use **Lists** to see archived lists. Choose **Cards** or **Back** to return to the card view. Archived list entries show their card count and archive status.'],
                    ['Restore cards', 'Choose **Restore** to return a card to its original board and list with its details and attachments unchanged. If its original list is archived, Boardwalk offers to restore the list and card together. Other individually archived cards in that list stay archived.'],
                    ['Restore lists', 'Restoring an archived list returns the list with its cards. Cards that were individually archived remain archived; restoring the list does not unarchive them.'],
                    ['Delete permanently', 'Choose **Delete** and confirm to permanently remove an archived card or list. Deleting a list also deletes its cards and managed attachments. This cannot be undone.', 'trash'],
                ],
            },
        ],
    },
    {
        id: 'notes', title: 'Notes', icon: 'lock', children: [
            {
                id: 'notes-basic', title: 'Create notes', icon: 'plus', sections: [
                    ['Create a note', 'Open the sidebar and click **+** beside **Notes**. Enter a required note name and, optionally, a description. The new note opens ready for writing.'],
                    ['Write and format', 'Write or paste in the note area. Use the formatting toolbar for bold, italic, underline, strikethrough, font and background colours, bulleted or numbered lists, links, and emoji. Select text to change its colour, or choose a colour before typing. Use **Default** to remove a colour. Text and formatting save automatically with your workspace.', 'text-align-left'],
                    ['Select and manage notes', 'Choose a note in the sidebar to open it. Its **three-dot** menu lets you move it up or down, rename it, edit its description, or delete it. Deleting a note requires confirmation.'],
                    ['Description', 'A note description is optional and appears beneath its name in the sidebar. You can edit or clear it from the note menu.'],
                ],
            },
            {
                id: 'notes-protect', title: 'Protect a note', icon: 'lock', sections: [
                    ['Protect a note', 'Choose **Protect** from the note menu and set a master passphrase. The note\'s text and formatting are encrypted; its title and description remain visible in the sidebar.'],
                    ['Unlock and lock', 'Select a protected note and enter its passphrase to read or edit it. Choose **Lock protected notes** in a note menu to lock them now. They also lock after 15 minutes without activity in Boardwalk or when the app closes.', 'lock-open'],
                    ['Passphrase and recovery', 'The passphrase and encryption key are not saved. If you forget the passphrase, the encrypted note content cannot be recovered. Keep the passphrase somewhere safe.', 'x'],
                ],
            },
        ],
    },
    {
        id: 'search', title: 'Search', icon: 'magnifying-glass', children: [
            {
                id: 'search-boards', title: 'Search all boards', icon: 'magnifying-glass', sections: [
                    ['Start a search', 'Click the header **magnifier** to open the search field, type your query, and press **Enter** to search. Typing alone does not run the search. Press **Escape** to close the field.'],
                    ['What is searched', 'Search checks board names and descriptions, list names, and card titles and descriptions, comments, checklist text, and assigned labels across boards. Archived lists and cards are included and marked.'],
                    ['Read results', 'Matching results appear in separate **Boards**, **Lists**, and **Cards** columns; columns with no matches are hidden. Each column initially shows up to eight matches and the total count. Choose **Load more** within a column to reveal its next eight results without changing the others.'],
                    ['Open a result', 'Select a board result to switch to that board, a list result to reveal its list, or a card result to open its editor. Selecting an archived result opens a preview; it does not restore the item.'],
                    ['No matches', 'If there are no results for a query, try a shorter word or a different phrase. Search uses the text present in board and card content; it does not search note text or attachment file contents.'],
                ],
            },
            {
                id: 'search-help', title: 'Search this help', icon: 'question', sections: [
                    ['Find a topic', 'Type a word or phrase into the search box at the top of Help. Results include matching section text and topic names; matching words are highlighted.'],
                    ['Open a result', 'Click a result\'s title to open that topic. Clear the search box to return to the chapter list.'],
                    ['Navigate help', 'Choose a chapter on the left to browse its topics. Use the topic links to move between related help pages. Click the header **?** again or press **Escape** to leave Help and return to the board.'],
                    ['About Boardwalk', 'Click the information icon next to **Help** in the header to see the version and license.'],
                ],
            },
        ],
    },
    {
        id: 'help-controls', title: 'Help and controls', icon: 'question', children: [
            {
                id: 'help-controls-basics', title: 'Using the interface', icon: 'question', sections: [
                    ['Help view', 'Click the **?** in the board header to show Help in the main board area. Chapters appear on the left, the selected topic appears on the right, and the search box is at the top. Click **?** again or press **Escape** to close Help.'],
                    ['Confirmations', 'Permanent deletion of boards, lists, cards, notes, labels, comments, and checklist items asks for confirmation. **Cancel** or **Escape** leaves the item unchanged. Archive and restore actions keep the item recoverable.'],
                    ['Keyboard actions', '**Enter** submits valid name and form fields and saves inline title edits. **Escape** cancels an inline edit or closes search and Help. When a confirmation is open, use its buttons to choose the action or cancel.'],
                    ['Window resizing', 'Drag the grip in the bottom-right corner of the window to resize it. The board and its lists can also be scrolled horizontally and vertically when their contents do not fit.'],
                ],
            },
        ],
    },
];

export function helpTopics(nodes = HELP, trail = []) {
    return nodes.flatMap(node => {
        const path = [...trail, node];
        return node.sections ? [{node, path}] : helpTopics(node.children, path);
    });
}

export function searchHelp(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length)
        return [];
    return helpTopics().map(({node, path}) => {
        const titleText = path.map(item => item.title).join(' ').toLowerCase();
        const sections = node.sections.filter(([heading, text]) => {
            const haystack = `${titleText} ${heading} ${text}`.toLowerCase();
            return words.every(word => haystack.includes(word));
        });
        return {node, path, sections};
    }).filter(result => result.sections.length);
}
