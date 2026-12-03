// Small node:test target for the knuth-eye CLI test: run it with
//   node bin/knuth-eye.mjs run -- node --test bench/smoke.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

function smokeBurn(iterations) {
  let state = 0;
  for (let index = 0; index < iterations; index += 1) state = (state + index * 11) % 1000003;
  return state;
}

test('burns enough cpu to be sampled', () => {
  let total = 0;
  for (let round = 0; round < 30; round += 1) total += smokeBurn(300000);
  assert.ok(total >= 0);
});
