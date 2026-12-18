import {
    createNoteProtection, decryptNoteContent, deriveNoteProtectionKey, encryptNoteContent,
} from '../noteCrypto.js';
import {poly1305} from '../vendor/noble-ciphers/_poly1305.js';
import {sha512} from '../vendor/noble-hashes/sha2.js';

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

const fromHex = hex => Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16));
const toHex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
assert(toHex(poly1305(new TextEncoder().encode('Cryptographic Forum Research Group'),
    fromHex('85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b'))) ===
    'a8061dc1305136c6c22b8baf0c0127a9', 'Poly1305 matches the RFC 8439 test vector');
assert(toHex(sha512(new TextEncoder().encode('abc'))) ===
    'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a' +
    '2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
'SHA-512 matches the standard test vector');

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
