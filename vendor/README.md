The selected modules in `noble-ciphers` and `noble-hashes` are vendored from
`@noble/ciphers` 2.4.0 and `@noble/hashes` 2.4.0. Their MIT licenses are
included in each directory. They provide XChaCha20-Poly1305 and scrypt for
protected note content without a runtime dependency on Node.js or OpenSSL.
The local identifiers in `noble-ciphers/_poly1305.js` and
`noble-hashes/_u64.js` have been renamed for readability; their operations and
public interfaces are unchanged.
