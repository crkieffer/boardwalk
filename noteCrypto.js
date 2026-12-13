import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {xchacha20poly1305} from './vendor/noble-ciphers/chacha.js';
import {scrypt} from './vendor/noble-hashes/scrypt.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const NONCE_LENGTH = 24;
const SCRYPT_OPTIONS = {N: 2 ** 15, r: 8, p: 1, dkLen: KEY_LENGTH};

function randomBytes(length) {
    const stream = Gio.File.new_for_path('/dev/urandom').read(null);
    try {
        const data = stream.read_bytes(length, null).get_data();
        if (data.length !== length)
            throw new Error('Could not generate cryptographic randomness.');
        return Uint8Array.from(data);
    } finally {
        stream.close(null);
    }
}

function encodeBytes(bytes) {
    return GLib.base64_encode(bytes);
}

function decodeBytes(value, length, label, minimumLength = false) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        throw new Error(`Invalid protected note ${label}.`);
    const bytes = GLib.base64_decode(value);
    if (minimumLength ? bytes.length < length : bytes.length !== length)
        throw new Error(`Invalid protected note ${label}.`);
    return bytes;
}

function deriveKey(passphrase, salt) {
    if (typeof passphrase !== 'string' || !passphrase)
        throw new Error('A passphrase is required.');
    return scrypt(encoder.encode(passphrase), salt, SCRYPT_OPTIONS);
}

function associatedData(noteId, version) {
    if (typeof noteId !== 'string' || !noteId)
        throw new Error('Invalid note ID.');
    return encoder.encode(`scrumboard-note-v${version}:${noteId}`);
}

export function createNoteProtection(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 12)
        throw new Error('The passphrase must be at least 12 characters.');
    const salt = randomBytes(SALT_LENGTH);
    return {
        metadata: {
            version: 1,
            kdf: 'scrypt',
            cipher: 'xchacha20poly1305',
            salt: encodeBytes(salt),
        },
        key: deriveKey(passphrase, salt),
    };
}

export function deriveNoteProtectionKey(passphrase, metadata) {
    if (!metadata || metadata.version !== 1 || metadata.kdf !== 'scrypt' ||
        metadata.cipher !== 'xchacha20poly1305')
        throw new Error('Unsupported protected note format.');
    return deriveKey(passphrase, decodeBytes(metadata.salt, SALT_LENGTH, 'salt'));
}

export function encryptNoteContent(content, noteId, key, version = 1) {
    if (typeof content !== 'string' || ![1, 2].includes(version))
        throw new Error('Invalid note content.');
    const nonce = randomBytes(NONCE_LENGTH);
    const encrypted = xchacha20poly1305(key, nonce, associatedData(noteId, version))
        .encrypt(encoder.encode(content));
    return {version, nonce: encodeBytes(nonce), ciphertext: encodeBytes(encrypted)};
}

export function decryptNoteContent(record, noteId, key) {
    if (!record || ![1, 2].includes(record.version))
        throw new Error('Unsupported protected note content.');
    const nonce = decodeBytes(record.nonce, NONCE_LENGTH, 'nonce');
    const ciphertext = decodeBytes(record.ciphertext, 16, 'ciphertext', true);
    return decoder.decode(xchacha20poly1305(key, nonce, associatedData(noteId, record.version)).decrypt(ciphertext));
}
