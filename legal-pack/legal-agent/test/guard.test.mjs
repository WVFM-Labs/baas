import assert from "node:assert/strict";
import test from "node:test";
import { guardReply } from "../agent/lib/guard.ts";

const PACK =
  "Lease: 9 months' notice. [[1]](https://pack.test/lease) MSA: 90 days' notice. [[2]](https://pack.test/msa)";
const REFUSAL = "The corpus does not contain the answer.";

const keeps = [
  ["a matching subset", "Lease: 9 months' notice. [[1]](https://pack.test/lease)", PACK],
  ["an exact no-link refusal", REFUSAL, REFUSAL],
];

for (const [name, reply, pack] of keeps) {
  test(`keeps ${name}`, () => {
    assert.deepEqual(guardReply(reply, pack), { reply, corrected: false });
  });
}

const replaces = [
  ["a wrong URL", "Lease: 9 months' notice. [[1]](https://evil.test/lease)", PACK],
  ["an unknown link number", "Lease: 9 months' notice. [[9]](https://pack.test/lease)", PACK],
  ["a bare marker", "Lease: 9 months' notice. [1]", PACK],
  ["an empty reply", "", PACK],
  ["a different no-link reply when the pack has no links", "The termination notice period is 60 days.", REFUSAL],
  ["a linked reply when the pack has no links", "Lease: 9 months' notice. [[1]](https://pack.test/lease)", REFUSAL],
  ["a plain no-link reply when the pack has links", "The termination notice period is 60 days.", PACK],
  [
    "a valid link plus a bare marker",
    "Lease: 9 months' notice. [[1]](https://pack.test/lease) [1]",
    PACK,
  ],
];

for (const [name, reply, pack] of replaces) {
  test(`replaces ${name}`, () => {
    assert.deepEqual(guardReply(reply, pack), { reply: pack, corrected: true });
  });
}
