import {
    addCard, addComment, addList, archiveAllCards, archiveCard, archiveList, createBoard, moveCard, moveList, orderList, removeCard, removeList, renameCard, renameList,
    isValidDate, setCardCompleted, setCardDescription, setCardDetails, validateBoard,
    activeBoard, addBoard, addNote, createWorkspace, migrateBoard, moveBoard, moveNote, protectNote, removeBoard, removeNote, renameBoard, selectBoard,
    CARD_HEADER_COLORS, setCardHeaderColor, setCardHeaderImage, setListPinned, transferCard, validateWorkspace,
    validateComment, removeComment, restoreCard, restoreList, setBoardDescription, searchWorkspace,
    renameNote, setNoteContent, setNoteDescription, setProtectedNoteContent, unprotectNote,
} from '../board.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function throws(action, message) {
    let threw = false;
    try {
        action();
    } catch {
        threw = true;
    }
    assert(threw, message);
}

const board = createBoard();
const searchable = createWorkspace('search-board');
const searchBoard = activeBoard(searchable);
searchBoard.description = 'Project roadmaps';
addList(searchBoard, 'search-list', 'Upcoming');
addCard(searchBoard, 'search-list', 'search-card', 'Delivery');
const searchCard = searchBoard.lists[0].cards[0];
searchCard.description = 'Plan the caf\u00e9 launch';
searchCard.comments = [{text: 'Discussed the RELEASE', author: 'tester'}];
searchCard.checklist = [{title: 'Checklist detail'}];
searchBoard.labels = [{id: 'search-label', title: 'Customer feedback', color: 'green'}];
searchCard.labelIds = ['search-label'];
const beforeSearch = JSON.stringify(searchable);
assert(searchWorkspace(searchable, ' roadMAP ').boards[0]?.boardId === 'search-board',
    'Search matches board descriptions case-insensitively and trims the query');
assert(searchWorkspace(searchable, 'Upcoming').lists[0]?.listId === 'search-list',
    'Search returns list references');
for (const query of ['delivery', 'cafe\u0301', 'release', 'checklist detail', 'feedback'])
    assert(searchWorkspace(searchable, query).cards[0]?.cardId === 'search-card',
        `Search finds card text: ${query}`);
assert(searchWorkspace(searchable, 'release').cards[0].field === 'Comment' &&
    searchWorkspace(searchable, 'release').cards.length === 1,
'Matching comments produce one card reference with matching context');
assert(Object.values(searchWorkspace(searchable, ' ')).every(items => !items.length) &&
    Object.values(searchWorkspace(searchable, 'no match')).every(items => !items.length),
'Blank and unmatched searches return empty columns');
assert(JSON.stringify(searchable) === beforeSearch, 'Search never modifies saved content');
searchBoard.lists[0].archived = true;
assert(searchWorkspace(searchable, 'upcoming').lists[0].archived &&
    searchWorkspace(searchable, 'delivery').cards[0].archived,
'Cards in archived lists inherit archive status in results');
delete searchBoard.lists[0].archived;
searchCard.archived = true;
assert(searchWorkspace(searchable, 'delivery').cards[0].archived,
    'Individually archived cards are included and marked');
const headerBoard = createBoard();
addList(headerBoard, 'headers', 'Headers');
addCard(headerBoard, 'headers', 'header-card', 'Card');
for (const color of Object.keys(CARD_HEADER_COLORS)) {
    setCardHeaderColor(headerBoard, 'headers', 'header-card', color);
    assert(validateBoard(JSON.parse(JSON.stringify(headerBoard))).lists[0].cards[0].headerColor === color,
        'Each supported header color survives validation and serialization');
}
for (const color of ['', 'unknown', 'toString', ['blue'], 1, {}]) {
    const before = JSON.stringify(headerBoard);
    throws(() => setCardHeaderColor(headerBoard, 'headers', 'header-card', color),
        'Invalid header colors are rejected');
    assert(JSON.stringify(headerBoard) === before, 'Rejected colors do not modify the card');
    const invalid = JSON.parse(before);
    invalid.lists[0].cards[0].headerColor = color;
    throws(() => validateBoard(invalid), 'Invalid saved header colors are rejected');
}
setCardHeaderColor(headerBoard, 'headers', 'header-card', null);
assert(!Object.hasOwn(headerBoard.lists[0].cards[0], 'headerColor'),
    'Removing a header restores the original card data shape');
setCardHeaderColor(headerBoard, 'headers', 'header-card', 'blue');
archiveCard(headerBoard, 'headers', 'header-card');
restoreCard(headerBoard, 'headers', 'header-card');
assert(headerBoard.lists[0].cards[0].headerColor === 'blue',
    'Archiving and restoring a card preserves its color header');
const headerImage = {
    id: '00000000-0000-0000-0000-000000000001', name: 'header.png', contentType: 'image/png',
    addedAt: '2026-01-01T10:00:00.000Z', width: 320, height: 160, size: 1024,
    sourceWidth: 1200, sourceHeight: 600, sourceSize: 4096,
};
setCardHeaderImage(headerBoard, 'headers', 'header-card', headerImage);
assert(!headerBoard.lists[0].cards[0].headerColor &&
    validateBoard(JSON.parse(JSON.stringify(headerBoard))).lists[0].cards[0].headerImage.size === 1024,
'Image headers replace colors and survive serialization');
for (const image of [null, {...headerImage, height: -1}, {...headerImage, sourceSize: NaN},
    {...headerImage, name: '../header.png'}, {...headerImage, contentType: 'text/plain'}]) {
    const before = JSON.stringify(headerBoard);
    throws(() => setCardHeaderImage(headerBoard, 'headers', 'header-card', image),
        'Invalid image headers are rejected');
    assert(JSON.stringify(headerBoard) === before, 'Rejected image headers leave the card unchanged');
}
const duplicateHeader = JSON.parse(JSON.stringify(headerBoard));
duplicateHeader.lists[0].cards[0].attachments = [headerImage];
throws(() => validateBoard(duplicateHeader), 'Image and attachment file IDs must be unique');
const conflictingHeader = JSON.parse(JSON.stringify(headerBoard));
conflictingHeader.lists[0].cards[0].headerColor = 'blue';
throws(() => validateBoard(conflictingHeader), 'Image and color headers cannot coexist');
setCardHeaderColor(headerBoard, 'headers', 'header-card', 'red');
assert(!headerBoard.lists[0].cards[0].headerImage, 'Choosing a color removes the image reference');
setCardHeaderImage(headerBoard, 'headers', 'header-card', headerImage);
setCardHeaderColor(headerBoard, 'headers', 'header-card', null);
assert(!headerBoard.lists[0].cards[0].headerImage && !headerBoard.lists[0].cards[0].headerColor,
    'Removing an image header removes both header fields');
const orderedBoard = createBoard();
addList(orderedBoard, 'ordered', 'Ordered');
orderedBoard.lists[0].cards = [
    {id: 'z', title: 'Zulu', dueDate: '', createdAt: '2026-01-01T10:00:00.000Z'},
    {id: 'b', title: 'Bravo', dueDate: '2026-12-01', createdAt: '2026-01-02T10:00:00.000Z'},
    {id: 'a', title: 'alpha', dueDate: '2026-01-01', createdAt: '2026-01-01T11:00:00.000Z'},
    {id: 'c', title: 'Charlie', dueDate: '2026-01-01', createdAt: '2026-01-01T11:00:00.000Z'},
    {id: 'd', title: 'Delta'},
];
orderList(orderedBoard, 'ordered', 'dueDate');
assert(orderedBoard.lists[0].cards.map(card => card.id).join(',') === 'a,c,b,z,d',
    'Dates sort earliest first, preserve equal dates, and put empty or missing dates last');
orderList(orderedBoard, 'ordered', 'title');
assert(orderedBoard.lists[0].cards.map(card => card.id).join(',') === 'a,b,c,d,z',
    'Titles sort alphabetically regardless of case');
orderList(orderedBoard, 'ordered', 'createdAt');
assert(orderedBoard.lists[0].cards.map(card => card.id).join(',') === 'z,a,c,b,d',
    'Creation dates sort oldest first including time, preserve ties, and put missing dates last');
throws(() => orderList(orderedBoard, 'missing', 'title'), 'Missing list cannot be ordered');
throws(() => orderList(orderedBoard, 'ordered', 'other'), 'Unsupported ordering rejected');
orderList(orderedBoard, 'ordered', 'dueDate');
validateBoard(orderedBoard);
const reorderedBoard = createBoard();
addList(reorderedBoard, 'reorder', 'Reorder');
for (const id of ['a', 'b', 'c', 'd'])
    addCard(reorderedBoard, 'reorder', id, id);
setCardDescription(reorderedBoard, 'reorder', 'd', 'Keep these details');
const originalD = JSON.stringify(reorderedBoard.lists[0].cards[3]);
moveCard(reorderedBoard, 'reorder', 'reorder', 'd', 1);
assert(reorderedBoard.lists[0].cards.map(card => card.id).join(',') === 'a,d,b,c' &&
    JSON.stringify(reorderedBoard.lists[0].cards[1]) === originalD,
    'Moving a card up inserts it between others without changing its details');
moveCard(reorderedBoard, 'reorder', 'reorder', 'a', 3);
assert(reorderedBoard.lists[0].cards.map(card => card.id).join(',') === 'd,b,c,a',
    'Moving down can place a card at the end');
moveCard(reorderedBoard, 'reorder', 'reorder', 'c', 0);
assert(reorderedBoard.lists[0].cards.map(card => card.id).join(',') === 'c,d,b,a',
    'A card can be moved to the first position');
const beforeInvalidMove = JSON.stringify(reorderedBoard);
for (const position of [-1, 4, 1.5, null])
    throws(() => moveCard(reorderedBoard, 'reorder', 'reorder', 'd', position),
        'Invalid insertion positions are rejected');
moveCard(reorderedBoard, 'reorder', 'reorder', 'd', 1);
assert(JSON.stringify(reorderedBoard) === beforeInvalidMove,
    'Invalid and unchanged-position moves preserve every card and its order');
addList(reorderedBoard, 'middle', 'Middle');
addList(reorderedBoard, 'end', 'End');
const originalList = JSON.stringify(reorderedBoard.lists[0]);
moveList(reorderedBoard, 'reorder', 2);
assert(reorderedBoard.lists.map(list => list.id).join(',') === 'middle,end,reorder' &&
    JSON.stringify(reorderedBoard.lists[2]) === originalList,
    'Moving a list right preserves its cards, their order, and all their details');
moveList(reorderedBoard, 'reorder', 0);
moveList(reorderedBoard, 'end', 1);
assert(reorderedBoard.lists.map(list => list.id).join(',') === 'reorder,end,middle',
    'Lists can move to the first position and between other lists');
const beforeInvalidListMove = JSON.stringify(reorderedBoard);
for (const position of [-1, 3, 0.5, null])
    throws(() => moveList(reorderedBoard, 'reorder', position), 'Invalid list positions rejected');
throws(() => moveList(reorderedBoard, 'missing', 0), 'Unknown lists cannot be moved');
moveList(reorderedBoard, 'reorder', 0);
assert(JSON.stringify(reorderedBoard) === beforeInvalidListMove,
    'Failed and same-position list moves do not change the board');
const pinnedBoard = createBoard();
for (const id of ['left', 'left-next', 'fixed', 'right', 'right-next'])
    addList(pinnedBoard, id, id);
setListPinned(pinnedBoard, 'fixed', true);
const beforePinMoves = JSON.stringify(pinnedBoard);
for (const [id, position] of [['fixed', 0], ['left', 4], ['right', 0]])
    throws(() => moveList(pinnedBoard, id, position), 'Pinned lists cannot move or be crossed');
throws(() => removeList(pinnedBoard, 'fixed'), 'Pinned lists cannot be deleted');
assert(JSON.stringify(pinnedBoard) === beforePinMoves,
    'Rejected moves and deletion preserve pinned lists and the saved order');
moveList(pinnedBoard, 'left', 1);
moveList(pinnedBoard, 'right-next', 3);
assert(pinnedBoard.lists.map(list => list.id).join(',') === 'left-next,left,fixed,right-next,right',
    'Unpinned lists can reorder on either side without shifting the pinned column');
const invalidPinBoard = JSON.parse(JSON.stringify(pinnedBoard));
invalidPinBoard.lists[2].pinned = 'yes';
throws(() => validateBoard(invalidPinBoard), 'Non-boolean saved pin states are rejected');
setListPinned(pinnedBoard, 'fixed', false);
moveList(pinnedBoard, 'fixed', 0);
removeList(pinnedBoard, 'fixed');
assert(!pinnedBoard.lists.some(list => list.id === 'fixed'),
    'Unpinning restores list movement and deletion');
const archiveBoard = createBoard();
addList(archiveBoard, 'source', 'Source');
addList(archiveBoard, 'target', 'Target');
for (const id of ['a', 'b', 'c', 'd'])
    addCard(archiveBoard, 'source', id, id);
const archivedCard = archiveBoard.lists[0].cards[1];
Object.assign(archivedCard, {
    description: 'Keep all details', completed: true,
    checklist: [{id: 'task', title: 'Keep this task', completed: false}],
    comments: [{
        id: 'archived-comment', author: 'tester', createdAt: '2026-11-16T10:00:00.000Z',
        text: 'Keep this comment', formats: [{style: 'bold', start: 0, end: 4}],
    }],
    attachments: [{
        id: '00000000-0000-0000-0000-000000000001', name: 'notes.txt',
        contentType: 'text/plain', addedAt: '2026-11-16T10:00:00.000Z',
    }],
});
const originalArchivedCard = JSON.parse(JSON.stringify(archivedCard));
archiveCard(archiveBoard, 'source', 'b');
assert(JSON.stringify(archivedCard) === JSON.stringify({...originalArchivedCard, archived: true}),
    'Archiving preserves the card identity, original list, details, comments, checklist, and attachments');
validateBoard(JSON.parse(JSON.stringify(archiveBoard)));
throws(() => archiveCard(archiveBoard, 'missing', 'b'), 'Archiving requires an existing list');
throws(() => archiveCard(archiveBoard, 'source', 'missing'), 'Archiving requires an existing card');
throws(() => validateBoard({...archiveBoard, lists: [{
    id: 'list', title: 'List', cards: [{id: 'card', title: 'Card', archived: 'yes'}],
}]}), 'Invalid stored archive status is rejected');
moveCard(archiveBoard, 'source', 'source', 'd', 1);
moveCard(archiveBoard, 'source', 'source', 'a', 2);
assert(archiveBoard.lists[0].cards.filter(card => !card.archived).map(card => card.id).join(',') === 'd,c,a',
    'Upward and downward card positions ignore archived cards');
throws(() => moveCard(archiveBoard, 'source', 'target', 'b'), 'Archived cards cannot be dragged');
throws(() => moveCard(archiveBoard, 'source', 'source', 'd', 3),
    'Archived cards do not increase the valid visible insertion range');
addCard(archiveBoard, 'target', 'hidden', 'Hidden target card');
archiveCard(archiveBoard, 'target', 'hidden');
moveCard(archiveBoard, 'source', 'target', 'c', 0);
assert(archiveBoard.lists[1].cards.filter(card => !card.archived).map(card => card.id).join(',') === 'c' &&
    JSON.stringify(archiveBoard.lists[0].cards.find(card => card.id === 'b')) ===
        JSON.stringify({...originalArchivedCard, archived: true}),
    'Moving into a list containing only archived cards preserves all archived data');
const beforeBulkArchive = JSON.parse(JSON.stringify(archiveBoard));
archiveAllCards(archiveBoard, 'source');
assert(JSON.stringify(archiveBoard.lists[0]) === JSON.stringify({
    ...beforeBulkArchive.lists[0],
    cards: beforeBulkArchive.lists[0].cards.map(card => ({...card, archived: true})),
}) && JSON.stringify(archiveBoard.lists[1]) === JSON.stringify(beforeBulkArchive.lists[1]),
    'Archiving all cards preserves each card and its origin, leaves the list active, and does not affect other lists');
const afterBulkArchive = JSON.stringify(archiveBoard);
archiveAllCards(archiveBoard, 'source');
throws(() => archiveAllCards(archiveBoard, 'missing'), 'Bulk archiving requires an existing list');
assert(JSON.stringify(archiveBoard) === afterBulkArchive,
    'Already archived cards and failed bulk archiving remain unchanged');
validateBoard(JSON.parse(afterBulkArchive));
const originalArchivedList = JSON.parse(JSON.stringify(archiveBoard.lists[0]));
archiveList(archiveBoard, 'source');
assert(JSON.stringify(archiveBoard.lists[0]) === JSON.stringify({...originalArchivedList, archived: true}),
    'Archiving a list preserves all cards, their individual archive statuses, and all their contents');
validateBoard(JSON.parse(JSON.stringify(archiveBoard)));
throws(() => archiveList(archiveBoard, 'missing'), 'Archiving requires an existing list');
throws(() => validateBoard({version: 1, lists: [
    {id: 'bad', title: 'Bad', cards: [], archived: 'yes'},
]}), 'Invalid stored list archive status is rejected');
throws(() => moveList(archiveBoard, 'source', 0), 'Archived lists cannot be dragged');
throws(() => moveCard(archiveBoard, 'source', 'target', 'a'),
    'Cards cannot be dragged out of an archived list');
throws(() => moveCard(archiveBoard, 'target', 'source', 'c'),
    'Cards cannot be dropped into an archived list');
addList(archiveBoard, 'middle', 'Middle');
addList(archiveBoard, 'end', 'End');
moveList(archiveBoard, 'end', 0);
assert(archiveBoard.lists.filter(list => !list.archived).map(list => list.id).join(',') === 'end,target,middle',
    'Moving a list left ignores archived columns');
moveList(archiveBoard, 'end', 2);
moveList(archiveBoard, 'middle', 0);
assert(archiveBoard.lists.filter(list => !list.archived).map(list => list.id).join(',') === 'middle,target,end' &&
    JSON.stringify(archiveBoard.lists.find(list => list.id === 'source')) ===
        JSON.stringify({...originalArchivedList, archived: true}),
    'Moving lists right and between columns preserves hidden archived lists and their contents');
throws(() => moveList(archiveBoard, 'end', 3),
    'Archived lists do not increase the valid visible insertion range');
const beforeBlockedRestore = JSON.stringify(archiveBoard);
let restoreMessage = '';
try {
    restoreCard(archiveBoard, 'source', 'b');
} catch (error) {
    restoreMessage = error.message;
}
assert(restoreMessage.includes('Restore the original list "Source" first') &&
    JSON.stringify(archiveBoard) === beforeBlockedRestore,
    'Restoring a card in an archived list explains the prerequisite without changing any data');
const archivedListIndex = archiveBoard.lists.findIndex(list => list.id === 'source');
restoreList(archiveBoard, 'source');
assert(archiveBoard.lists[archivedListIndex].id === 'source' &&
    JSON.stringify(archiveBoard.lists[archivedListIndex]) === JSON.stringify(originalArchivedList),
    'Restoring a list preserves its original location, identity, all contents, and individual card archive flags');
restoreCard(archiveBoard, 'source', 'b');
assert(JSON.stringify(archiveBoard.lists[archivedListIndex].cards.find(card => card.id === 'b')) ===
    JSON.stringify(originalArchivedCard),
    'Restoring a card preserves its original list and all details, comments, checklist, attachments, and completion');
archiveList(archiveBoard, 'source');
restoreList(archiveBoard, 'source');
assert(!archiveBoard.lists[archivedListIndex].cards.find(card => card.id === 'b').archived &&
    archiveBoard.lists[archivedListIndex].cards.find(card => card.id === 'a').archived,
    'Restoring a list reveals active cards but does not restore individually archived cards');
for (const action of [
    () => restoreList(archiveBoard, 'missing'),
    () => restoreList(archiveBoard, 'source'),
    () => restoreCard(archiveBoard, 'missing', 'b'),
    () => restoreCard(archiveBoard, 'source', 'missing'),
    () => restoreCard(archiveBoard, 'source', 'b'),
])
    throws(action, 'Restoration rejects missing or already active items');
validateBoard(JSON.parse(JSON.stringify(archiveBoard)));
addList(board, 'todo', '  To Do  ');
addList(board, 'done', 'Done');
addCard(board, 'todo', 'card-1', '  Build the popup  ');
renameList(board, 'todo', 'Backlog');
assert(board.lists[0].title === 'Backlog', 'List can be renamed');
assert(board.lists[0].cards[0].title === 'Build the popup', 'Card title is trimmed');
validateBoard(JSON.parse(JSON.stringify(board)));
setCardDescription(board, 'todo', 'card-1', 'First line\nSecond line');
renameCard(board, 'todo', 'card-1', '  Updated title  ');
assert(board.lists[0].cards[0].title === 'Updated title' &&
    board.lists[0].cards[0].description === 'First line\nSecond line',
    'Renaming trims the title and preserves the description');
throws(() => renameCard(board, 'todo', 'card-1', '  '), 'Blank card rename rejected');
assert(board.lists[0].cards[0].title === 'Updated title', 'Invalid rename preserves title');
throws(() => renameCard(board, 'todo', 'missing', 'Title'), 'Missing card rename rejected');
moveCard(board, 'todo', 'done', 'card-1');
assert(board.lists[0].cards.length === 0 &&
    board.lists[1].cards[0].description === 'First line\nSecond line',
    'Moving a card preserves its description and removes it from the source');
moveCard(board, 'done', 'done', 'card-1');
assert(board.lists[1].cards.length === 1, 'Same-list move does not duplicate cards');
throws(() => moveCard(board, 'done', 'missing', 'card-1'), 'Unknown target rejected');
assert(board.lists[1].cards.length === 1, 'Failed move preserves source card');
throws(() => moveCard(board, 'done', 'todo', 'missing'), 'Unknown card rejected');
moveCard(board, 'done', 'todo', 'card-1');
assert(board.lists[0].cards[0].description === 'First line\nSecond line',
    'Multiline description is preserved');
throws(() => setCardDescription(board, 'todo', 'missing', 'Text'), 'Missing card rejected');
throws(() => setCardDescription(board, 'todo', 'card-1', null), 'Invalid description rejected');
const comment = {
    id: 'comment-1', author: 'tester', createdAt: '2026-11-16T10:00:00.000Z',
    text: '\u{1f600}Hello <team>',
    formats: [{style: 'bold', start: 1, end: 6},
        {style: 'link', start: 1, end: 6, url: 'https://example.com'}],
};
addComment(board, 'todo', 'card-1', comment);
validateBoard(JSON.parse(JSON.stringify(board)));
throws(() => addComment(board, 'todo', 'card-1', comment), 'Duplicate comment rejected');
throws(() => addComment(board, 'todo', 'missing', {...comment, id: 'comment-2'}),
    'Comments require an existing card');
for (const invalid of [
    {text: ' \n '}, {author: ''}, {createdAt: 'yesterday'}, {formats: null},
    {formats: [{style: 'script', start: 0, end: 1}]},
    {formats: [{style: 'bold', start: 2, end: 1}]},
    {formats: [{style: 'bold', start: -1, end: 1}]},
    {formats: [{style: 'bold', start: 0, end: [...comment.text].length + 1}]},
    {formats: [{style: 'bold', start: 0.5, end: 1}]},
    {formats: [{style: 'link', start: 0, end: 1, url: 'javascript:alert(1)'}]},
    {formats: [{style: 'link', start: 0, end: 1, url: 'file:///etc/passwd'}]},
]) {
    throws(() => validateComment({...comment, ...invalid}), 'Malformed comment or format rejected');
}
assert(board.lists[0].cards[0].comments.length === 1, 'Rejected comments do not change the card');
moveCard(board, 'todo', 'done', 'card-1');
assert(board.lists[1].cards[0].comments[0].formats[0].start === 1,
    'Moving a card preserves comment formatting and Unicode character offsets');
moveCard(board, 'done', 'todo', 'card-1');
throws(() => removeComment(board, 'todo', 'card-1', 'missing'), 'Unknown comment cannot be deleted');
assert(board.lists[0].cards[0].comments.length === 1, 'Failed deletion preserves comments');
removeComment(board, 'todo', 'card-1', comment.id);
assert(board.lists[0].cards[0].comments.length === 0, 'The last comment can be deleted');
validateBoard(JSON.parse(JSON.stringify(board)));
const legacyBoard = {version: 1, lists: [
    {id: 'legacy-list', title: 'List', cards: [{id: 'legacy-card', title: 'Card'}]},
]};
validateBoard(legacyBoard);
setCardDescription(legacyBoard, 'legacy-list', 'legacy-card', 'Added later');
validateBoard(JSON.parse(JSON.stringify(legacyBoard)));
setCardDescription(board, 'todo', 'card-1', '');
assert(board.lists[0].cards[0].description === '', 'Description can be cleared');
setCardCompleted(board, 'todo', 'card-1', true);
assert(board.lists[0].cards[0].completed === true, 'Card can be completed');
setCardCompleted(board, 'todo', 'card-1', false);
assert(board.lists[0].cards[0].completed === false, 'Card can be reopened');
throws(() => setCardCompleted(board, 'todo', 'missing', true), 'Missing card cannot be completed');
throws(() => validateBoard({version: 1, lists: [
    {id: 'list', title: 'List', cards: [{id: 'card', title: 'Card', completed: 'yes'}]},
]}), 'Invalid stored status rejected');
throws(() => validateBoard({version: 1, lists: [
    {id: 'list', title: 'List', cards: [{id: 'card', title: 'Card', description: 42}]},
]}), 'Invalid stored description rejected');
throws(() => addList(board, 'empty', '   '), 'Blank list title rejected');
throws(() => addCard(board, 'todo', 'empty-card', ''), 'Blank card title rejected');
throws(() => renameList(board, 'todo', ''), 'Blank rename rejected');
assert(board.lists[0].title === 'Backlog', 'Failed rename preserves title');
throws(() => addCard(board, 'missing', 'card-2', 'Task'), 'Missing list rejected');
throws(() => validateBoard({version: 2, lists: []}), 'Unknown storage version rejected');
throws(() => validateBoard({version: 1, lists: [
    {id: 'same', title: 'A', cards: [{id: 'same', title: 'B'}]},
]}), 'Duplicate IDs rejected');
throws(() => validateBoard({version: 1, lists: [
    {id: 'bad', title: 'A', cards: null},
]}), 'Malformed cards rejected');
removeCard(board, 'todo', 'card-1');
assert(board.lists[0].cards.length === 0, 'Card can be deleted');
addCard(board, 'todo', 'card-3', 'Task');
removeList(board, 'todo');
assert(board.lists.length === 1 && board.lists[0].id === 'done',
    'Removing a list removes its cards and preserves other lists');
print('Board tests passed');

const workspace = migrateBoard({version: 1, lists: [{id: 'l', title: 'L', cards: []}]}, 'b1');
assert(validateWorkspace(workspace) && activeBoard(workspace).lists[0].id === 'l' &&
    activeBoard(workspace).title === 'My Board', 'Version 1 board migrates into a workspace');
addBoard(workspace, 'b2', ' Sprint 2 ', ' Brief description ');
assert(activeBoard(workspace).description === 'Brief description',
    'Board creation trims and preserves its description');
setBoardDescription(workspace, 'b2', ' Updated description ');
assert(activeBoard(workspace).description === 'Updated description', 'Board descriptions can be edited');
throws(() => setBoardDescription(workspace, 'b2', null), 'Description editing rejects invalid values');
throws(() => setBoardDescription(workspace, 'missing', 'Description'), 'Description editing requires an existing board');
setBoardDescription(workspace, 'b2', '   ');
assert(activeBoard(workspace).description === '', 'Board descriptions can be cleared');
throws(() => addBoard(workspace, 'bad-description', 'Bad', null), 'Invalid board descriptions are rejected');
throws(() => validateWorkspace({...workspace, boards: workspace.boards.map(board => ({
    ...board, description: 123,
}))}), 'Invalid stored board descriptions are rejected');
assert(activeBoard(workspace).title === 'Sprint 2', 'New board is trimmed and becomes active');
renameBoard(workspace, 'b2', 'Release');
selectBoard(workspace, 'b1');
assert(activeBoard(workspace).id === 'b1', 'Boards can be selected');
selectBoard(workspace, 'b2');
removeBoard(workspace, 'b2');
assert(workspace.boards.length === 1 && workspace.activeBoardId === 'b1',
    'Removing the active board selects a neighbour');
throws(() => removeBoard(workspace, 'b1'), 'Last board cannot be removed');
throws(() => validateWorkspace({...createWorkspace('x'), activeBoardId: 'missing'}),
    'Missing active board rejected');
const legacyWorkspace = {
    version: 2, activeBoardId: 'legacy', boards: [{id: 'legacy', title: 'Board', lists: []}],
};
const ordering = createWorkspace('board-a');
addBoard(ordering, 'board-b', 'Second');
addNote(ordering, 'note-a', 'First');
addNote(ordering, 'note-b', 'Second');
moveBoard(ordering, 'board-b', -1);
moveNote(ordering, 'note-a', 1);
assert(ordering.boards.map(item => item.id).join(',') === 'board-b,board-a' &&
    ordering.notes.map(item => item.id).join(',') === 'note-b,note-a' &&
    ordering.activeBoardId === 'board-b' && validateWorkspace(ordering),
'Sidebar items reorder independently without changing the active board');
for (const action of [
    () => moveBoard(ordering, 'board-b', -1), () => moveNote(ordering, 'note-a', 1),
    () => moveBoard(ordering, 'missing', 1), () => moveNote(ordering, 'note-a', 0),
]) {
    const before = JSON.stringify(ordering);
    throws(action, 'Invalid sidebar moves are rejected');
    assert(JSON.stringify(ordering) === before, 'Rejected sidebar moves do not change the workspace');
}
setNoteContent(ordering, 'note-a', 'A😀B', [
    {style: 'foreground', color: '#123abc', start: 1, end: 2},
    {style: 'background', color: '#FEDCBA', start: 0, end: 3},
]);
assert(validateWorkspace(JSON.parse(JSON.stringify(ordering))), 'Note colors survive workspace validation');
for (const color of ['red', '#1234', '#12345678', '#zzzzzz', null]) {
    throws(() => setNoteContent(ordering, 'note-a', 'Text',
        [{style: 'foreground', color, start: 0, end: 2}]), 'Invalid text colors are rejected');
}
assert(validateWorkspace(legacyWorkspace), 'Workspaces saved before Notes remain valid');
addNote(legacyWorkspace, 'note-1', '  Meeting  ', '  Follow-up  ');
assert(legacyWorkspace.notes[0].title === 'Meeting' &&
    legacyWorkspace.notes[0].description === 'Follow-up' &&
    legacyWorkspace.notes[0].content === '',
'Notes are created with trimmed names and descriptions and empty content');
setNoteContent(legacyWorkspace, 'note-1', 'First line\nSecond line');
renameNote(legacyWorkspace, 'note-1', '  Sprint notes  ');
setNoteDescription(legacyWorkspace, 'note-1', '  Decisions  ');
assert(legacyWorkspace.notes[0].title === 'Sprint notes' &&
    legacyWorkspace.notes[0].description === 'Decisions' &&
    legacyWorkspace.notes[0].content === 'First line\nSecond line',
'Note name, description, and multiline content can be updated independently');
throws(() => addNote(legacyWorkspace, 'note-2', '   '), 'Blank note names are rejected');
throws(() => addNote(legacyWorkspace, 'note-2', 'Another', null), 'Invalid note descriptions are rejected');
throws(() => setNoteContent(legacyWorkspace, 'note-1', null), 'Invalid note content is rejected');
throws(() => validateWorkspace({...legacyWorkspace, notes: [{...legacyWorkspace.notes[0], content: null}]}),
    'Invalid stored note content is rejected');
const encryptedNote = {
    version: 1,
    nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA==',
};
legacyWorkspace.noteProtection = {
    version: 1, kdf: 'scrypt', cipher: 'xchacha20poly1305', salt: 'AAAAAAAAAAAAAAAAAAAAAA==',
};
protectNote(legacyWorkspace, 'note-1', encryptedNote);
assert(!('content' in legacyWorkspace.notes[0]) &&
    legacyWorkspace.notes[0].encryptedContent === encryptedNote &&
    validateWorkspace(legacyWorkspace),
'Protected notes store ciphertext instead of plaintext and validate with workspace protection settings');
setProtectedNoteContent(legacyWorkspace, 'note-1', {...encryptedNote, ciphertext: 'BBBBBBBBBBBBBBBBBBBBBB=='});
throws(() => setNoteContent(legacyWorkspace, 'note-1', 'plain text'),
    'Protected note content cannot be written in plaintext');
throws(() => validateWorkspace({
    ...legacyWorkspace,
    notes: [{...legacyWorkspace.notes[0], formats: []}],
}), 'Protected note formatting cannot remain in plaintext');
unprotectNote(legacyWorkspace, 'note-1', 'Recovered text', [{style: 'bold', start: 0, end: 9}]);
assert(legacyWorkspace.notes[0].content === 'Recovered text' &&
    !legacyWorkspace.notes[0].protected &&
    !legacyWorkspace.notes[0].encryptedContent &&
    legacyWorkspace.notes[0].formats[0].style === 'bold' &&
    validateWorkspace(legacyWorkspace),
'Unprotected notes return to the compatible plaintext format');
throws(() => setNoteContent(legacyWorkspace, 'note-1', 'text', [{style: 'bold', start: 0, end: 5}]),
    'Invalid note formatting ranges are rejected');
throws(() => validateWorkspace({
    ...legacyWorkspace,
    notes: [{...legacyWorkspace.notes[0], protected: true, encryptedContent: encryptedNote}],
}), 'A protected note without workspace key metadata is rejected');
throws(() => renameNote(legacyWorkspace, 'missing', 'Missing'), 'Renaming a missing note is rejected');
removeNote(legacyWorkspace, 'note-1');
assert(legacyWorkspace.notes.length === 0, 'Notes can be removed');
throws(() => removeNote(legacyWorkspace, 'note-1'), 'Removing a missing note is rejected');
console.log('Workspace tests passed');

const detailsBoard = createBoard();
addList(detailsBoard, 'list', 'List');
addCard(detailsBoard, 'list', 'first', 'First');
addCard(detailsBoard, 'list', 'second', 'Second');
const labels = [{id: 'label', title: 'Bug', color: 'red'}];
const details = {
    labelIds: ['label'], startDate: '2024-02-29', dueDate: '2024-03-01', dueTime: '23:59',
    checklist: [{id: 'item', title: 'Test', completed: true, dueDate: '2024-02-29'}],
};
setCardDetails(detailsBoard, 'list', 'first', labels, details);
setCardDetails(detailsBoard, 'list', 'second', labels, {...details, checklist: []});
validateBoard(JSON.parse(JSON.stringify(detailsBoard)));
assert(detailsBoard.lists[0].cards[0].checklist[0].completed &&
    detailsBoard.lists[0].cards[0].checklist[0].dueDate === '2024-02-29' &&
    detailsBoard.lists[0].cards[0].dueTime === '23:59', 'Checklist and due time are saved');
assert(isValidDate('2024-02-29') && !isValidDate('2023-02-29') &&
    !isValidDate('2024-13-01') && !isValidDate('0000-01-01'), 'Calendar dates are validated');
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, dueDate: '2024-02-28'}), 'Due date before start is rejected');
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, labelIds: ['missing']}), 'Unknown label is rejected');
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, checklist: [{id: 'item', title: '', completed: false}]}),
    'Blank checklist item is rejected');
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, checklist: [{id: 'item', title: 'Test', completed: false, dueDate: '2023-02-29'}]}),
    'Invalid checklist due date is rejected');
validateBoard({...detailsBoard, lists: detailsBoard.lists.map(list => ({
    ...list, cards: list.cards.map(card => ({
        ...card, checklist: card.checklist?.map(({dueDate, ...item}) => item),
    })),
}))});
throws(() => setCardDetails(detailsBoard, 'list', 'first',
    [{id: 'label', title: 'Bug', color: 'unknown'}], details), 'Invalid label color is rejected');
for (const color of ['pink', 'gray'])
    validateBoard({...detailsBoard, labels: [{...labels[0], color}]});
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, startDate: '2023-02-29'}), 'Invalid stored dates are rejected');
for (const dueTime of ['24:00', '12:60', '9:30', '12:30:00']) {
    throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
        {...details, dueTime}), 'Invalid due time is rejected');
}
throws(() => setCardDetails(detailsBoard, 'list', 'first', labels,
    {...details, dueDate: '', dueTime: '00:00'}), 'Time without a due date is rejected');
assert(detailsBoard.lists[0].cards[0].dueDate === '2024-03-01', 'Invalid edits leave data unchanged');
setCardDetails(detailsBoard, 'list', 'first', [],
    {labelIds: [], startDate: '', dueDate: '', checklist: []});
assert(detailsBoard.lists[0].cards[1].labelIds.length === 0,
    'Deleting a board label removes it from other cards');

const attachment = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    name: 'image.png',
    addedAt: '2025-01-16T07:51:00.000Z',
    contentType: 'image/png',
};
setCardDetails(detailsBoard, 'list', 'first', [],
    {labelIds: [], startDate: '', dueDate: '', checklist: [], attachments: [attachment]});
setCardDetails(detailsBoard, 'list', 'first', [],
    {labelIds: [], startDate: '', dueDate: '', checklist: []});
assert(detailsBoard.lists[0].cards[0].attachments[0].name === 'image.png',
    'Updating other details preserves attachments');
for (const invalid of [
    {...attachment, name: '../image.png'},
    {...attachment, id: '../other'},
    {...attachment, addedAt: '2025-02-31T07:51:00.000Z'},
]) {
    throws(() => setCardDetails(detailsBoard, 'list', 'first', [],
        {labelIds: [], startDate: '', dueDate: '', checklist: [], attachments: [invalid]}),
    'Unsafe or invalid attachment metadata is rejected');
}
throws(() => setCardDetails(detailsBoard, 'list', 'second', [],
    {labelIds: [], startDate: '', dueDate: '', checklist: [], attachments: [attachment]}),
'Duplicate attachment IDs are rejected');
const attachmentsWorkspace = createWorkspace('first-board');
attachmentsWorkspace.boards[0].lists = JSON.parse(JSON.stringify(detailsBoard.lists));
addBoard(attachmentsWorkspace, 'second-board', 'Second');
attachmentsWorkspace.boards[1].lists = JSON.parse(JSON.stringify(detailsBoard.lists));
throws(() => validateWorkspace(attachmentsWorkspace),
    'Attachment IDs cannot be shared between boards');

const beforeCreation = Date.now();
const datedWorkspace = createWorkspace('dated-board');
addList(activeBoard(datedWorkspace), 'source', 'Source');
addList(activeBoard(datedWorkspace), 'target', 'Target');
addCard(activeBoard(datedWorkspace), 'source', 'dated-card', 'Card');
addBoard(datedWorkspace, 'another-board', 'Another');
const afterCreation = Date.now();
const datedBoard = datedWorkspace.boards[0];
const cardCreatedAt = datedBoard.lists[0].cards[0].createdAt;
for (const timestamp of [datedBoard.createdAt, cardCreatedAt, activeBoard(datedWorkspace).createdAt])
    assert(Date.parse(timestamp) >= beforeCreation && Date.parse(timestamp) <= afterCreation,
        'New cards and both board creation paths capture the actual creation time');
renameBoard(datedWorkspace, datedBoard.id, 'Renamed');
renameCard(datedBoard, 'source', 'dated-card', 'Renamed');
moveCard(datedBoard, 'source', 'target', 'dated-card');
setCardDetails(datedBoard, 'target', 'dated-card', [],
    {labelIds: [], startDate: '', dueDate: '', checklist: []});
const restoredDated = validateWorkspace(JSON.parse(JSON.stringify(datedWorkspace)));
assert(restoredDated.boards[0].createdAt === datedBoard.createdAt &&
    restoredDated.boards[0].lists[1].cards[0].createdAt === cardCreatedAt,
'Creation timestamps survive edits, moves, detail updates, and serialization');
const migratedDated = migrateBoard(createBoard(), 'migrated-date');
assert(typeof activeBoard(migratedDated).createdAt === 'string',
    'Legacy migration preserves a recorded board creation date');
const migratedUndated = migrateBoard(legacyBoard, 'migrated-undated');
assert(activeBoard(migratedUndated).createdAt === undefined &&
    activeBoard(migratedUndated).lists[0].cards[0].createdAt === undefined,
'Migration does not fabricate creation dates for existing items');
for (const invalid of [null, 123, '', '2026-02-30T00:00:00.000Z', 'not-a-date']) {
    const invalidWorkspace = JSON.parse(JSON.stringify(datedWorkspace));
    invalidWorkspace.boards[0].createdAt = invalid;
    throws(() => validateWorkspace(invalidWorkspace), 'Invalid board creation timestamp rejected');
    const invalidCardWorkspace = JSON.parse(JSON.stringify(datedWorkspace));
    invalidCardWorkspace.boards[0].lists[1].cards[0].createdAt = invalid;
    throws(() => validateWorkspace(invalidCardWorkspace), 'Invalid card creation timestamp rejected');
}

const transferWorkspace = createWorkspace('transfer-source');
const transferSource = activeBoard(transferWorkspace);
addList(transferSource, 'source-list', 'Source');
addList(transferSource, 'other-list', 'Other');
addCard(transferSource, 'source-list', 'original-card', 'Original');
addCard(transferSource, 'source-list', 'source-sibling', 'Sibling');
addCard(transferSource, 'other-list', 'archived-card', 'Archived');
archiveCard(transferSource, 'other-list', 'archived-card');
transferSource.labels = [{id: 'transfer-label', title: 'Label', color: 'blue'}];
Object.assign(transferSource.lists[0].cards[0], {
    headerColor: 'pink',
    description: 'Details', completed: true, labelIds: ['transfer-label'],
    startDate: '2026-01-01', dueDate: '2026-02-01', dueTime: '12:30',
    checklist: [{id: 'check', title: 'Item', completed: true, dueDate: '2026-01-15'}],
    comments: [{
        id: 'comment', author: 'tester', createdAt: '2026-01-01T10:00:00.000Z',
        text: 'Hello', formats: [{style: 'bold', start: 0, end: 5}],
    }],
    attachments: [{
        id: '00000000-0000-0000-0000-000000000001', name: 'file.txt',
        addedAt: '2026-01-01T10:00:00.000Z', contentType: 'text/plain',
    }],
});
const originalTransferCard = JSON.parse(JSON.stringify(transferSource.lists[0].cards[0]));
addBoard(transferWorkspace, 'transfer-target', 'Target');
addList(activeBoard(transferWorkspace), 'target-list', 'Target');
let transferId = 100;
const freshId = () => `00000000-0000-0000-0000-${String(transferId++).padStart(12, '0')}`;
const copiedTransfer = transferCard(transferWorkspace, 'transfer-source', 'source-list', 'original-card',
    'transfer-source', 'source-list', 1, freshId);
assert(transferWorkspace.boards[0].lists[0].cards.map(card => card.id).join(',') ===
    `original-card,${copiedTransfer.id},source-sibling` &&
    copiedTransfer.id !== originalTransferCard.id &&
    copiedTransfer.checklist[0].id !== originalTransferCard.checklist[0].id &&
    copiedTransfer.comments[0].id !== originalTransferCard.comments[0].id &&
    copiedTransfer.attachments[0].id !== originalTransferCard.attachments[0].id &&
    copiedTransfer.labelIds[0] === 'transfer-label' &&
    copiedTransfer.description === 'Details' && copiedTransfer.completed &&
    copiedTransfer.headerColor === 'pink' &&
    copiedTransfer.dueTime === '12:30' &&
    copiedTransfer.comments[0].formats[0].style === 'bold',
'Same-list copies occupy the selected position, retain details and labels, and have independent IDs');
copiedTransfer.checklist[0].title = 'Changed copy';
assert(transferWorkspace.boards[0].lists[0].cards[0].checklist[0].title === 'Item',
    'Copying deeply separates nested card details');
transferCard(transferWorkspace, 'transfer-source', 'source-list', 'original-card',
    'transfer-source', 'source-list', 2);
assert(transferWorkspace.boards[0].lists[0].cards[2].id === 'original-card',
    'Moving within a list counts positions after removing the source card');
transferCard(transferWorkspace, 'transfer-source', 'source-list', 'original-card',
    'transfer-source', 'other-list', 0);
assert(transferWorkspace.boards[0].lists[1].cards.filter(card => !card.archived)[0].id === 'original-card',
    'Moving to another list ignores archived cards when counting positions');
const crossBoardCopy = transferCard(transferWorkspace, 'transfer-source', 'other-list', 'original-card',
    'transfer-target', 'target-list', 0, freshId);
assert(!crossBoardCopy.labelIds && crossBoardCopy.headerColor === 'pink' && crossBoardCopy.comments.length === 1 &&
    crossBoardCopy.attachments[0].id !== originalTransferCard.attachments[0].id,
'Cross-board copies remove board-specific labels but keep independent details');
const crossBoardMove = transferCard(transferWorkspace, 'transfer-source', 'other-list', 'original-card',
    'transfer-target', 'target-list', 0);
assert(!crossBoardMove.labelIds && crossBoardMove.id === originalTransferCard.id &&
    crossBoardMove.createdAt === originalTransferCard.createdAt &&
    crossBoardMove.attachments[0].id === originalTransferCard.attachments[0].id &&
    transferWorkspace.activeBoardId === 'transfer-target',
'Cross-board moves retain identities, creation dates, and attachments without switching boards');
for (const position of [-1, 3, 0.5]) {
    const before = JSON.stringify(transferWorkspace);
    throws(() => transferCard(transferWorkspace, 'transfer-target', 'target-list', 'original-card',
        'transfer-source', 'source-list', position), 'Invalid transfer positions are rejected');
    assert(JSON.stringify(transferWorkspace) === before, 'Invalid transfers do not mutate the workspace');
}
throws(() => transferCard(transferWorkspace, 'transfer-source', 'other-list', 'archived-card',
    'transfer-target', 'target-list', 0), 'Archived source cards cannot be transferred');
archiveList(transferWorkspace.boards[0], 'source-list');
throws(() => transferCard(transferWorkspace, 'transfer-target', 'target-list', 'original-card',
    'transfer-source', 'source-list', 0), 'Archived lists cannot receive transfers');
validateWorkspace(transferWorkspace);
