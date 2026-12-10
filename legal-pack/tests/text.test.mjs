import test from 'node:test';
import assert from 'node:assert/strict';
import { linkCitationMarkers, splitSentences } from '../lib/text.mjs';

test('splitSentences keeps "No." inside a sentence', () => {
  const parts = splitSentences('Amendment No. 2 requires notice. Either party may terminate.');
  assert.equal(parts.length, 2);
  assert.match(parts[0], /^Amendment No\. 2 requires notice\.$/);
});

test('splitSentences splits after a plain "no." sentence end', () => {
  const parts = splitSentences('The answer is no. Next step.');
  assert.equal(parts.length, 2);
});

test('splitSentences splits before a bold label', () => {
  const parts = splitSentences('Ninety days. **Lease**: nine months.');
  assert.equal(parts.length, 2);
  assert.match(parts[1], /^\*\*Lease\*\*/);
});

test('linkCitationMarkers links only known citations, every time', () => {
  const answer = 'A [1] and [1] again, but not [9].';
  const linked = linkCitationMarkers(answer, [{ n: 1, url: 'http://localhost:3000/?chunk=chk_1' }]);
  assert.equal(
    linked,
    'A [[1]](http://localhost:3000/?chunk=chk_1) and [[1]](http://localhost:3000/?chunk=chk_1) again, but not [9].',
  );
});

test('linkCitationMarkers leaves text with no markers alone', () => {
  assert.equal(linkCitationMarkers('No citations here.', []), 'No citations here.');
});
