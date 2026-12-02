import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CROSS_REVIEW_MODES, POLICY, decideCrossReview, resolvePolicy } from '../src/policy.js';

test('policy: la revisión cruzada está desactivada por defecto', () => {
  assert.equal(POLICY.crossReview, 'off');
  assert.equal(POLICY.crossReviewer, 'antigravity');
  assert.deepEqual(CROSS_REVIEW_MODES, ['off', 'selective', 'always']);
});

test('policy: decideCrossReview cubre los tres modos', () => {
  const task = { complexity: 'normal' };

  const off = resolvePolicy({});
  assert.equal(decideCrossReview(off, task, { changedFiles: 3 }).run, false);

  const always = resolvePolicy({ policy: { crossReview: 'always' } });
  assert.equal(decideCrossReview(always, task, { changedFiles: 1 }).run, true);
  assert.equal(decideCrossReview(always, task, { changedFiles: 0 }).run, false);

  const selective = resolvePolicy({ policy: { crossReview: 'selective' } });
  const compleja = decideCrossReview(selective, { complexity: 'complex' }, { changedFiles: 1 });
  assert.equal(compleja.run, true);
  assert.match(compleja.reason, /compleja/);
  assert.equal(decideCrossReview(selective, task, { changedFiles: 5 }).run, true);
  assert.equal(decideCrossReview(selective, task, { changedFiles: 4 }).run, false);
  assert.equal(decideCrossReview(selective, task, { changedFiles: 0 }).run, false);

  const desconocida = resolvePolicy({ policy: { crossReview: 'siempre' } });
  assert.equal(decideCrossReview(desconocida, task, { changedFiles: 9 }).run, false);
});
