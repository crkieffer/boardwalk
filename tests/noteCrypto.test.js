import {
    createNoteProtection, decryptNoteContent, deriveNoteProtectionKey, encryptNoteContent,
} from '../noteCrypto.js';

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

throws(() => createNoteProtection('too short'),
    'New protected notes reject passphrases shorter than 12 characters');
const protection = createNoteProtection('a sufficiently long test passphrase');
const key = deriveNoteProtectionKey('a sufficiently long test passphrase', protection.metadata);
const encrypted = encryptNoteContent('Secret note\nwith multiple lines', 'note-1', key);
assert(decryptNoteContent(encrypted, 'note-1', key) === 'Secret note\nwith multiple lines',
    'Protected note text round-trips');
assert(encrypted.nonce !== encryptNoteContent('Secret note\nwith multiple lines', 'note-1', key).nonce,
    'Each encryption uses a fresh nonce');
const wrongKey = deriveNoteProtectionKey('a different test passphrase', protection.metadata);
throws(() => decryptNoteContent(encrypted, 'note-1', wrongKey),
    'A wrong passphrase cannot decrypt protected note content');
throws(() => decryptNoteContent(encrypted, 'note-2', key),
    'Protected note content cannot be moved to another note');
const rich = encryptNoteContent('{"text":"secret","formats":[]}', 'note-1', key, 2);
assert(decryptNoteContent(rich, 'note-1', key) === '{"text":"secret","formats":[]}',
    'Versioned rich text decrypts');
throws(() => decryptNoteContent({...rich, version: 1}, 'note-1', key),
    'Protected note content version is authenticated');
throws(() => decryptNoteContent({
    ...encrypted,
    ciphertext: `${encrypted.ciphertext.slice(0, -4)}AAAA`,
}, 'note-1', key), 'Modified protected note content is rejected');
console.log('Protected note cryptography tests passed');
