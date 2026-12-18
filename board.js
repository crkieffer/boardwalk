export function createBoard() {
    return {version: 1, createdAt: new Date().toISOString(), lists: []};
}

function isValidTimestamp(value) {
    return typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
        !value.startsWith('0000-') && Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value;
}

function requireTitle(title) {
    if (typeof title !== 'string' || !title.trim())
        throw new Error('A title cannot be empty.');
    return title.trim();
}

export function validateBoard(board) {
    if (!board || board.version !== 1)
        throw new Error('Unsupported or invalid board data.');
    return validateLists(board);
}

export function validateAttachment(attachment) {
    if (!attachment || typeof attachment.id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(attachment.id) ||
        typeof attachment.name !== 'string' || !attachment.name.trim() ||
        attachment.name === '.' || attachment.name === '..' || /[\/\0]/.test(attachment.name) ||
        !isValidTimestamp(attachment.addedAt) ||
        typeof attachment.contentType !== 'string' || !attachment.contentType)
        throw new Error('Invalid attachment.');
    return attachment;
}

export function cardFiles(card) {
    return [...(card.attachments ?? []), ...(card.headerImage ? [card.headerImage] : [])];
}

function validateHeaderImage(image) {
    validateAttachment(image);
    if (image.contentType !== 'image/png' ||
        ['width', 'height', 'size', 'sourceWidth', 'sourceHeight', 'sourceSize']
            .some(key => !Number.isSafeInteger(image[key]) || image[key] <= 0))
        throw new Error('Invalid card header image.');
}

export const COMMENT_STYLES = ['bold', 'italic', 'underline', 'strikethrough', 'link', 'foreground', 'background'];

export function isValidCommentLink(url) {
    return typeof url === 'string' &&
        /^(https?:\/\/[^\s/?#]+[^\s]*|mailto:[^\s@]+@[^\s@]+)$/i.test(url);
}

export function validateRichText(text, formats) {
    if (typeof text !== 'string' || !Array.isArray(formats))
        throw new Error('Invalid rich text.');
    const length = [...text].length;
    for (const format of formats) {
        if (!format || !COMMENT_STYLES.includes(format.style) ||
            !Number.isInteger(format.start) || !Number.isInteger(format.end) ||
            format.start < 0 || format.start >= format.end || format.end > length ||
            (format.style === 'link' && !isValidCommentLink(format.url)) ||
            (['foreground', 'background'].includes(format.style) &&
                (typeof format.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(format.color))))
            throw new Error('Invalid text formatting.');
    }
}

export function validateComment(comment) {
    if (!comment || typeof comment.id !== 'string' || !comment.id ||
        typeof comment.author !== 'string' || !comment.author.trim() ||
        !isValidTimestamp(comment.createdAt) ||
        typeof comment.text !== 'string' || !comment.text.trim() ||
        !Array.isArray(comment.formats))
        throw new Error('Invalid comment.');
    validateRichText(comment.text, comment.formats);
    return comment;
}

function validateLists(board) {
    if (!Array.isArray(board?.lists))
        throw new Error('Unsupported or invalid board data.');
    if (board.createdAt !== undefined && !isValidTimestamp(board.createdAt))
        throw new Error('Invalid board creation date.');
    const labels = board.labels ?? [];
    if (!Array.isArray(labels))
        throw new Error('Invalid board labels.');
    const labelIds = new Set();
    for (const label of labels) {
        if (!label || typeof label.id !== 'string' || !label.id || labelIds.has(label.id) ||
            !LABEL_COLORS.includes(label.color))
            throw new Error('Invalid or duplicate label.');
        requireTitle(label.title);
        labelIds.add(label.id);
    }
    const ids = new Set();
    const attachmentIds = new Set();
    const commentIds = new Set();
    const checkItem = item => {
        if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id))
            throw new Error('Invalid or duplicate board item ID.');
        ids.add(item.id);
        requireTitle(item.title);
    };
    for (const list of board.lists) {
        checkItem(list);
        if (list.archived !== undefined && typeof list.archived !== 'boolean')
            throw new Error('Invalid list archive status.');
        if (list.pinned !== undefined && typeof list.pinned !== 'boolean')
            throw new Error('Invalid list pin status.');
        if (!Array.isArray(list.cards))
            throw new Error('Invalid card list.');
        for (const card of list.cards) {
            checkItem(card);
            if (card.createdAt !== undefined && !isValidTimestamp(card.createdAt))
                throw new Error('Invalid card creation date.');
            if (card.description !== undefined && typeof card.description !== 'string')
                throw new Error('Invalid card description.');
            if (card.headerColor !== undefined &&
                (typeof card.headerColor !== 'string' || !Object.hasOwn(CARD_HEADER_COLORS, card.headerColor)))
                throw new Error('Invalid card header color.');
            if (card.headerImage !== undefined) {
                validateHeaderImage(card.headerImage);
                if (card.headerColor !== undefined)
                    throw new Error('A card cannot have both a color and an image header.');
            }
            if (card.completed !== undefined && typeof card.completed !== 'boolean')
                throw new Error('Invalid card status.');
            if (card.archived !== undefined && typeof card.archived !== 'boolean')
                throw new Error('Invalid card archive status.');
            if (card.labelIds !== undefined &&
                (!Array.isArray(card.labelIds) ||
                new Set(card.labelIds).size !== card.labelIds.length ||
                card.labelIds.some(id => !labelIds.has(id))))
                throw new Error('Invalid card labels.');
            if ((card.startDate !== undefined && !isValidDate(card.startDate)) ||
                (card.dueDate !== undefined && !isValidDate(card.dueDate)) ||
                (card.startDate && card.dueDate && card.startDate > card.dueDate))
                throw new Error('Invalid card dates.');
            if (card.dueTime !== undefined &&
                (typeof card.dueTime !== 'string' ||
                (card.dueTime !== '' && (!card.dueDate || !/^([01]\d|2[0-3]):[0-5]\d$/.test(card.dueTime)))))
                throw new Error('Invalid due time.');
            if (card.checklist !== undefined) {
                if (!Array.isArray(card.checklist))
                    throw new Error('Invalid checklist.');
                for (const item of card.checklist) {
                    checkItem(item);
                    if (typeof item.completed !== 'boolean')
                        throw new Error('Invalid checklist status.');
                    if (item.dueDate !== undefined && !isValidDate(item.dueDate))
                        throw new Error('Invalid checklist due date.');
                }
            }
            if (card.attachments !== undefined && !Array.isArray(card.attachments))
                throw new Error('Invalid attachments.');
            for (const attachment of cardFiles(card)) {
                validateAttachment(attachment);
                if (attachmentIds.has(attachment.id))
                    throw new Error('Duplicate attachment ID.');
                attachmentIds.add(attachment.id);
            }
            if (card.comments !== undefined) {
                if (!Array.isArray(card.comments))
                    throw new Error('Invalid comments.');
                for (const comment of card.comments) {
                    validateComment(comment);
                    if (commentIds.has(comment.id))
                        throw new Error('Duplicate comment ID.');
                    commentIds.add(comment.id);
                }
            }
        }
    }
    return board;
}

export const LABEL_COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'pink', 'gray'];

export const CARD_HEADER_COLORS = {
    green: '#276b36', yellow: '#795800', orange: '#995000', red: '#a51d2d',
    purple: '#704396', blue: '#1c71b8', pink: '#a53775', gray: '#5e646c',
    teal: '#218c8d', brown: '#865e3c',
};

export function isValidDate(value) {
    if (value === '')
        return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const [year, month, day] = value.split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function findList(board, id) {
    const list = board.lists.find(item => item.id === id);
    if (!list)
        throw new Error('This list no longer exists.');
    return list;
}

export function addList(board, id, title) {
    board.lists.push({id, title: requireTitle(title), cards: []});
}

export function renameList(board, id, title) {
    findList(board, id).title = requireTitle(title);
}

export function archiveList(board, id) {
    findList(board, id).archived = true;
}

export function restoreList(board, id) {
    const list = findList(board, id);
    if (!list.archived)
        throw new Error('This list is not archived.');
    delete list.archived;
}

export function setListPinned(board, id, pinned) {
    if (typeof pinned !== 'boolean')
        throw new Error('Invalid list pin status.');
    findList(board, id).pinned = pinned;
}

export function listMoveRange(board, id) {
    const list = findList(board, id);
    const lists = board.lists.filter(item => !item.archived);
    const index = lists.indexOf(list);
    if (list.pinned)
        return {first: index, last: index};
    let first = index;
    let last = index;
    while (first > 0 && !lists[first - 1].pinned)
        first--;
    while (last < lists.length - 1 && !lists[last + 1].pinned)
        last++;
    return {first, last};
}

export function moveList(board, id, position) {
    const list = findList(board, id);
    if (list.archived)
        throw new Error('Archived lists cannot be moved.');
    if (list.pinned)
        throw new Error('Unpin this list before moving it.');
    const visibleLists = board.lists.filter(item => !item.archived);
    if (!Number.isInteger(position) || position < 0 || position >= visibleLists.length)
        throw new Error('Invalid list position.');
    const {first, last} = listMoveRange(board, id);
    if (position < first || position > last)
        throw new Error('Lists cannot be moved past a pinned list.');
    const index = visibleLists.indexOf(list);
    if (index === position)
        return;
    board.lists.splice(board.lists.indexOf(list), 1);
    const remaining = visibleLists.filter(item => item !== list);
    const targetIndex = position === remaining.length ? board.lists.length :
        board.lists.indexOf(remaining[position]);
    board.lists.splice(targetIndex, 0, list);
}

export function orderList(board, id, by) {
    const list = findList(board, id);
    if (by === 'title') {
        list.cards.sort((a, b) => a.title.localeCompare(b.title, undefined, {sensitivity: 'base'}));
    } else if (by === 'dueDate' || by === 'createdAt') {
        list.cards.sort((a, b) => {
            if (!a[by])
                return b[by] ? 1 : 0;
            if (!b[by])
                return -1;
            return a[by].localeCompare(b[by]);
        });
    } else {
        throw new Error('Unsupported list order.');
    }
}

export function removeList(board, id) {
    if (findList(board, id).pinned)
        throw new Error('Unpin this list before deleting it.');
    board.lists = board.lists.filter(list => list.id !== id);
}

export function addCard(board, listId, id, title) {
    findList(board, listId).cards.push({
        id, title: requireTitle(title), description: '', createdAt: new Date().toISOString(),
    });
}

function findCard(board, listId, id) {
    const card = findList(board, listId).cards.find(item => item.id === id);
    if (!card)
        throw new Error('This card no longer exists.');
    return card;
}

export function renameCard(board, listId, id, title) {
    findCard(board, listId, id).title = requireTitle(title);
}

export function setCardDescription(board, listId, id, description) {
    const card = findCard(board, listId, id);
    if (typeof description !== 'string')
        throw new Error('Invalid card description.');
    card.description = description;
}

export function setCardHeaderColor(board, listId, id, color) {
    if (color !== null && (typeof color !== 'string' || !Object.hasOwn(CARD_HEADER_COLORS, color)))
        throw new Error('Invalid card header color.');
    const card = findCard(board, listId, id);
    if (color === null)
        delete card.headerColor;
    else
        card.headerColor = color;
    delete card.headerImage;
}

export function setCardHeaderImage(board, listId, id, image) {
    validateHeaderImage(image);
    const card = findCard(board, listId, id);
    card.headerImage = {...image};
    delete card.headerColor;
}

export function setCardCompleted(board, listId, id, completed) {
    findCard(board, listId, id).completed = completed === true;
}

export function addComment(board, listId, id, comment) {
    const card = findCard(board, listId, id);
    validateComment(comment);
    if (board.lists.some(list => list.cards.some(item =>
        item.comments?.some(existing => existing.id === comment.id))))
        throw new Error('Duplicate comment ID.');
    card.comments ??= [];
    card.comments.push(JSON.parse(JSON.stringify(comment)));
}

export function removeComment(board, listId, id, commentId) {
    const card = findCard(board, listId, id);
    if (!card.comments?.some(comment => comment.id === commentId))
        throw new Error('This comment no longer exists.');
    card.comments = card.comments.filter(comment => comment.id !== commentId);
}

export function setCardDetails(board, listId, id, labels, {labelIds, startDate, dueDate, dueTime = '', checklist, attachments}) {
    const next = JSON.parse(JSON.stringify(board));
    next.labels = labels;
    const validIds = new Set(labels.map(label => label.id));
    for (const list of next.lists) {
        for (const card of list.cards) {
            if (card.labelIds)
                card.labelIds = card.labelIds.filter(labelId => validIds.has(labelId));
        }
    }
    const card = findCard(next, listId, id);
    Object.assign(card, {labelIds, startDate, dueDate, dueTime, checklist});
    if (attachments !== undefined)
        card.attachments = attachments;
    validateLists(next);
    board.labels = next.labels;
    board.lists = next.lists;
}

export function removeCard(board, listId, id) {
    const list = findList(board, listId);
    if (!list.cards.some(card => card.id === id))
        throw new Error('This card no longer exists.');
    list.cards = list.cards.filter(card => card.id !== id);
}

export function archiveCard(board, listId, id) {
    findCard(board, listId, id).archived = true;
}

export function archiveAllCards(board, listId) {
    for (const card of findList(board, listId).cards)
        card.archived = true;
}

export function restoreCard(board, listId, id) {
    const list = findList(board, listId);
    const card = findCard(board, listId, id);
    if (!card.archived)
        throw new Error('This card is not archived.');
    if (list.archived)
        throw new Error(`Restore the original list "${list.title}" first.`);
    delete card.archived;
}

export function moveCard(board, sourceListId, targetListId, id, position) {
    const source = findList(board, sourceListId);
    const target = findList(board, targetListId);
    if (source.archived || target.archived)
        throw new Error('Cards cannot be moved to or from archived lists.');
    const visibleSource = source.cards.filter(card => !card.archived);
    const visibleTarget = target.cards.filter(card => !card.archived);
    const index = visibleSource.findIndex(card => card.id === id);
    if (index === -1)
        throw new Error('This card no longer exists or is archived.');
    const destination = position === undefined ? (source === target ? index : visibleTarget.length) : position;
    const lastPosition = visibleTarget.length - (source === target ? 1 : 0);
    if (!Number.isInteger(destination) || destination < 0 || destination > lastPosition)
        throw new Error('Invalid card position.');
    if (source === target && destination === index)
        return;
    const card = visibleSource[index];
    source.cards.splice(source.cards.indexOf(card), 1);
    const remaining = target.cards.filter(item => !item.archived);
    const targetIndex = destination === remaining.length ? target.cards.length :
        target.cards.indexOf(remaining[destination]);
    target.cards.splice(targetIndex, 0, card);
}

export function createWorkspace(id, title = 'My Board') {
    return {version: 2, activeBoardId: id, boards: [{
        id, title, createdAt: new Date().toISOString(), lists: [],
    }], notes: []};
}

export function transferCard(workspace, sourceBoardId, sourceListId, id,
    targetBoardId, targetListId, position, createId = null) {
    const next = JSON.parse(JSON.stringify(workspace));
    const sourceBoard = findBoard(next, sourceBoardId);
    const targetBoard = findBoard(next, targetBoardId);
    const source = findList(sourceBoard, sourceListId);
    const target = findList(targetBoard, targetListId);
    const original = findCard(sourceBoard, sourceListId, id);
    if (source.archived || target.archived || original.archived)
        throw new Error('Archived cards and lists cannot be moved or copied.');
    const copying = createId !== null;
    const visible = target.cards.filter(card => !card.archived &&
        (copying || source !== target || card.id !== id));
    if (!Number.isInteger(position) || position < 0 || position > visible.length)
        throw new Error('Invalid card position.');
    const card = copying ? JSON.parse(JSON.stringify(original)) : original;
    if (copying) {
        card.id = createId();
        card.createdAt = new Date().toISOString();
        for (const item of [...(card.checklist ?? []), ...(card.comments ?? []), ...cardFiles(card)])
            item.id = createId();
    } else {
        source.cards.splice(source.cards.indexOf(original), 1);
    }
    if (sourceBoard !== targetBoard)
        delete card.labelIds;
    const index = position === visible.length ? target.cards.length : target.cards.indexOf(visible[position]);
    target.cards.splice(index, 0, card);
    validateWorkspace(next);
    workspace.boards = next.boards;
    return card;
}

export function migrateBoard(board, id, title = 'My Board') {
    validateBoard(board);
    return {version: 2, activeBoardId: id, boards: [{
        id, title, lists: board.lists, ...(board.labels ? {labels: board.labels} : {}),
        ...(board.createdAt !== undefined ? {createdAt: board.createdAt} : {}),
    }], notes: []};
}

export function validateWorkspace(workspace) {
    if (!workspace || workspace.version !== 2 || !Array.isArray(workspace.boards) ||
        !workspace.boards.length)
        throw new Error('Unsupported or invalid board data.');
    const ids = new Set();
    const attachmentIds = new Set();
    for (const board of workspace.boards) {
        if (typeof board?.id !== 'string' || !board.id || ids.has(board.id))
            throw new Error('Invalid or duplicate board ID.');
        ids.add(board.id);
        requireTitle(board.title);
        if (board.description !== undefined && typeof board.description !== 'string')
            throw new Error('Invalid board description.');
        validateLists(board);
        for (const list of board.lists) {
            for (const card of list.cards) {
                for (const attachment of cardFiles(card)) {
                    if (attachmentIds.has(attachment.id))
                        throw new Error('Duplicate attachment ID.');
                    attachmentIds.add(attachment.id);
                }
            }
        }
    }
    if (workspace.noteProtection !== undefined) {
        const protection = workspace.noteProtection;
        if (protection?.version !== 1 || protection.kdf !== 'scrypt' ||
            protection.cipher !== 'xchacha20poly1305' ||
            typeof protection.salt !== 'string' ||
            !/^[A-Za-z0-9+/]{22}==$/.test(protection.salt))
            throw new Error('Invalid note protection settings.');
    }
    if (workspace.notes !== undefined) {
        if (!Array.isArray(workspace.notes))
            throw new Error('Invalid notes.');
        const noteIds = new Set();
        for (const note of workspace.notes) {
            if (typeof note?.id !== 'string' || !note.id || noteIds.has(note.id))
                throw new Error('Invalid or duplicate note ID.');
            noteIds.add(note.id);
            requireTitle(note.title);
            if (typeof note.description !== 'string')
                throw new Error('Invalid note data.');
            if (note.protected === true) {
                const encrypted = note.encryptedContent;
                if (!workspace.noteProtection || 'content' in note || 'formats' in note ||
                    ![1, 2].includes(encrypted?.version) ||
                    typeof encrypted.nonce !== 'string' ||
                    !/^[A-Za-z0-9+/]{32}$/.test(encrypted.nonce) ||
                    typeof encrypted.ciphertext !== 'string' ||
                    encrypted.ciphertext.length < 24 ||
                    encrypted.ciphertext.length % 4 !== 0 ||
                    !/^[A-Za-z0-9+/]+={0,2}$/.test(encrypted.ciphertext))
                    throw new Error('Invalid protected note data.');
            } else if (note.protected !== undefined || typeof note.content !== 'string' ||
                note.encryptedContent !== undefined) {
                throw new Error('Invalid note data.');
            } else if (note.formats !== undefined) {
                validateRichText(note.content, note.formats);
            }
        }
    }
    if (workspace.noteProtection !== undefined &&
        !(workspace.notes ?? []).some(note => note.protected === true))
        throw new Error('Note protection settings require a protected note.');
    if (!ids.has(workspace.activeBoardId))
        throw new Error('Invalid active board.');
    return workspace;
}

function findBoard(workspace, id) {
    const board = workspace.boards.find(item => item.id === id);
    if (!board)
        throw new Error('This board no longer exists.');
    return board;
}

export function activeBoard(workspace) {
    return findBoard(workspace, workspace.activeBoardId);
}

export function addBoard(workspace, id, title, description = '') {
    if (typeof description !== 'string')
        throw new Error('Invalid board description.');
    workspace.boards.push({
        id, title: requireTitle(title), description: description.trim(),
        createdAt: new Date().toISOString(), lists: [],
    });
    workspace.activeBoardId = id;
}

function moveSidebarItem(items, id, direction) {
    const index = items.findIndex(item => item.id === id);
    if (index < 0)
        throw new Error('This item no longer exists.');
    if (direction !== -1 && direction !== 1)
        throw new Error('Invalid move direction.');
    const destination = index + direction;
    if (destination < 0 || destination >= items.length)
        throw new Error('Cannot move this item farther.');
    [items[index], items[destination]] = [items[destination], items[index]];
}

export function moveBoard(workspace, id, direction) {
    moveSidebarItem(workspace.boards, id, direction);
}

export function moveNote(workspace, id, direction) {
    moveSidebarItem(workspace.notes ?? [], id, direction);
}

export function renameBoard(workspace, id, title) {
    findBoard(workspace, id).title = requireTitle(title);
}

export function setBoardDescription(workspace, id, description) {
    const board = findBoard(workspace, id);
    if (typeof description !== 'string')
        throw new Error('Invalid board description.');
    board.description = description.trim();
}

function findNote(workspace, id) {
    const note = (workspace.notes ?? []).find(item => item.id === id);
    if (!note)
        throw new Error('This note no longer exists.');
    return note;
}

export function addNote(workspace, id, title, description = '') {
    if (typeof description !== 'string')
        throw new Error('Invalid note description.');
    if (workspace.notes === undefined)
        workspace.notes = [];
    if (!Array.isArray(workspace.notes))
        throw new Error('Invalid notes.');
    workspace.notes.push({
        id, title: requireTitle(title), description: description.trim(), content: '',
    });
}

export function protectNote(workspace, id, encryptedContent) {
    const note = findNote(workspace, id);
    if (note.protected || typeof note.content !== 'string' || !encryptedContent)
        throw new Error('This note cannot be protected.');
    note.protected = true;
    note.encryptedContent = encryptedContent;
    delete note.content;
    delete note.formats;
}

export function setProtectedNoteContent(workspace, id, encryptedContent) {
    const note = findNote(workspace, id);
    if (!note.protected || !encryptedContent)
        throw new Error('This note is not protected.');
    note.encryptedContent = encryptedContent;
}

export function unprotectNote(workspace, id, content, formats = []) {
    const note = findNote(workspace, id);
    if (!note.protected || typeof content !== 'string')
        throw new Error('This note cannot be unprotected.');
    validateRichText(content, formats);
    note.content = content;
    note.formats = formats;
    delete note.protected;
    delete note.encryptedContent;
    if (!(workspace.notes ?? []).some(item => item.protected === true))
        delete workspace.noteProtection;
}

export function renameNote(workspace, id, title) {
    findNote(workspace, id).title = requireTitle(title);
}

export function setNoteDescription(workspace, id, description) {
    if (typeof description !== 'string')
        throw new Error('Invalid note description.');
    findNote(workspace, id).description = description.trim();
}

export function setNoteContent(workspace, id, content, formats = []) {
    if (typeof content !== 'string')
        throw new Error('Invalid note content.');
    const note = findNote(workspace, id);
    if (note.protected)
        throw new Error('Protected note content must be encrypted.');
    validateRichText(content, formats);
    note.content = content;
    note.formats = formats;
}

export function removeNote(workspace, id) {
    const notes = workspace.notes ?? [];
    const index = notes.findIndex(item => item.id === id);
    if (index < 0)
        throw new Error('This note no longer exists.');
    notes.splice(index, 1);
    if (!notes.some(note => note.protected === true))
        delete workspace.noteProtection;
}

export function selectBoard(workspace, id) {
    workspace.activeBoardId = findBoard(workspace, id).id;
}

export function searchWorkspace(workspace, text) {
    const query = text.trim().normalize('NFC').toLocaleLowerCase();
    const results = {boards: [], lists: [], cards: []};
    if (!query)
        return results;
    const match = fields => fields.find(([, value]) =>
        value?.normalize('NFC').toLocaleLowerCase().includes(query));
    const reference = (board, item, fields, extra = {}) => {
        const found = match(fields);
        if (!found)
            return null;
        const [field, value] = found;
        const normalized = value.normalize('NFC');
        const offset = normalized.toLocaleLowerCase().indexOf(query);
        const start = Math.max(0, offset - 40);
        const snippet = normalized.slice(start, offset + query.length + 80).replace(/\s+/g, ' ');
        return {
            boardId: board.id, title: item.title, boardTitle: board.title,
            field, snippet: `${start ? '\u2026' : ''}${snippet}`, ...extra,
        };
    };
    for (const board of workspace.boards) {
        const boardResult = reference(board, board, [['Title', board.title], ['Description', board.description]],
            {description: board.description ?? ''});
        if (boardResult)
            results.boards.push(boardResult);
        for (const list of board.lists) {
            const listResult = reference(board, list, [['Title', list.title]],
                {listId: list.id, archived: !!list.archived});
            if (listResult)
                results.lists.push(listResult);
            for (const card of list.cards) {
                const fields = [
                    ['Title', card.title], ['Description', card.description],
                    ...(card.comments ?? []).map(comment => ['Comment', comment.text]),
                    ...(card.checklist ?? []).map(item => ['Checklist', item.title]),
                    ...(board.labels ?? []).filter(label => card.labelIds?.includes(label.id))
                        .map(label => ['Label', label.title]),
                ];
                const cardResult = reference(board, card, fields, {
                    listId: list.id, cardId: card.id, listTitle: list.title,
                    archived: !!(list.archived || card.archived),
                });
                if (cardResult)
                    results.cards.push(cardResult);
            }
        }
    }
    return results;
}

export function removeBoard(workspace, id) {
    const index = workspace.boards.indexOf(findBoard(workspace, id));
    if (workspace.boards.length === 1)
        throw new Error('At least one board is required.');
    workspace.boards.splice(index, 1);
    if (workspace.activeBoardId === id)
        workspace.activeBoardId = workspace.boards[Math.max(0, index - 1)].id;
}
