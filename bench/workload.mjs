// A small "test suite" that is slow on purpose, for knuth-eye.
//
//   node bin/knuth-eye.mjs run -- node bench/workload.mjs
//   node bin/knuth-eye.mjs run -- node bench/workload.mjs 8     (heavier)
//
// Four hot functions, a long cold tail and node internals: enough for the
// critical-3% ranking to say something real. The default scale is 5, which is
// roughly 0.8 s on a laptop; 1 is a quick smoke run.

const scale = Math.max(0.1, Number(process.argv[2] ?? 5) || 5);

function buildFixtures(count) {
  const fixtures = [];
  for (let index = 0; index < count; index += 1) {
    fixtures.push({
      id: `fixture-${index}`,
      name: `fixture ${index}`,
      tags: ['alpha', 'beta', 'gamma'],
      score: (index * 17 + 3) % 97,
      nested: { depth: index % 5, weight: index % 11 },
    });
  }
  return fixtures;
}

function normalizeFixtures(fixtures, passes) {
  let checksum = 0;
  for (let pass = 0; pass < passes; pass += 1) {
    for (const fixture of fixtures) {
      for (let inner = 0; inner < 64; inner += 1) {
        checksum = (checksum + fixture.score * 3 + fixture.nested.weight + inner) % 1000003;
      }
      fixture.score = (fixture.score + pass + checksum) % 97;
    }
  }
  return checksum;
}

function deepEqual(left, right) {
  if (left.length !== right.length) return 0;
  let matched = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a.id !== b.id || a.name !== b.name) continue;
    matched += 1;
    for (let tag = 0; tag < a.tags.length; tag += 1) {
      if (a.tags[tag] === b.tags[tag]) matched += 1;
      if (a.nested.depth === b.nested.depth) matched += 1;
    }
  }
  return matched;
}

function buildSnapshot(count) {
  const lines = [];
  for (let index = 0; index < count; index += 1) {
    lines.push(`fixture ${index}: alpha,beta,gamma: ${(index * 31) % 97}`);
  }
  return lines.join('\n');
}

function parseSnapshot(text) {
  const rows = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      const line = text.slice(start, index);
      if (line) rows.push({ line, colon: line.indexOf(':'), width: line.length });
      start = index + 1;
    }
  }
  return rows;
}

function renderMarkup(rows) {
  let markup = '';
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const label = row.line.slice(0, row.colon).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    markup += `<li data-width="${row.width}">${label}</li>`;
  }
  return markup;
}

function main() {
  const fixtureCount = Math.round(900 * scale);
  const snapshotLines = Math.round(9000 * scale);
  const rounds = Math.round(10 * scale);
  const snapshot = buildSnapshot(snapshotLines);
  const fixtures = buildFixtures(fixtureCount);

  let checksum = 0;
  for (let round = 0; round < rounds; round += 1) {
    checksum += normalizeFixtures(fixtures, 8);
    checksum += deepEqual(buildFixtures(Math.round(700 * scale)), buildFixtures(Math.round(700 * scale)));
    checksum += renderMarkup(parseSnapshot(snapshot)).length;
  }
  console.log(checksum);
}

main();
