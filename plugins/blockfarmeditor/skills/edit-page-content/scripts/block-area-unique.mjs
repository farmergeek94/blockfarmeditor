#!/usr/bin/env node
// Prints the `unique` Block Farm Editor stores for a block area, given the
// identifier of its <block-area identifier="..."> tag.
//
//   node block-area-unique.mjs main container column-68ec88a5
//
// The unique is a version 5 (SHA-1, name based) UUID of the identifier in the
// Block Farm Editor namespace. Identifiers are case sensitive.

import { createHash } from 'node:crypto';

const NAMESPACE = '64d51b94-10c1-4225-9329-b2a54d0e47ce';

export function blockAreaUnique(identifier) {
  const namespace = Buffer.from(NAMESPACE.replaceAll('-', ''), 'hex');
  const hash = createHash('sha1').update(namespace).update(Buffer.from(identifier, 'utf8')).digest();

  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // RFC 4122 variant

  const hex = hash.subarray(0, 16).toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const identifiers = process.argv.slice(2);

if (identifiers.length === 0) {
  console.error('Usage: node block-area-unique.mjs <identifier> [<identifier> ...]');
  process.exit(1);
}

for (const identifier of identifiers) {
  console.log(`${identifier}\t${blockAreaUnique(identifier)}`);
}
