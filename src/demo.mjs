import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_US = 1000;

function v8Frame(name, url, displayLine) {
  return { name, url, line: displayLine - 1 };
}

const HOT = [
  { function: 'normalizeFixtures', file: 'test/helpers/fixtures.mjs', line: 118, samples: 1300, suite: 'suite: snapshot fixtures' },
  { function: 'deepEqual', file: 'test/helpers/assert.mjs', line: 64, samples: 1000, suite: 'suite: snapshot diffs' },
  { function: 'parseSnapshot', file: 'test/helpers/snapshot.mjs', line: 203, samples: 720, suite: 'suite: snapshot parse' },
  { function: 'renderMarkup', file: 'src/render/markup.mjs', line: 51, samples: 500, suite: 'suite: render' },
];

const TAIL_GROUPS = [
  { prefix: 'fixtureParse', suite: 'suite: fixtures', samples: 8, count: 40 },
  { prefix: 'fixtureSort', suite: 'suite: sorting', samples: 4, count: 40 },
  { prefix: 'fixtureDiff', suite: 'suite: diffs', samples: 2, count: 40 },
];

export function buildDemoProfile() {
  let seed = 0x2f6e2b1 >>> 0;
  const nextWeight = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return SAMPLE_US - 150 + (seed % 301);
  };

  const root = {
    id: 1,
    callFrame: { functionName: '(root)', scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 },
    hitCount: 0,
    children: [],
  };
  const nodes = [root];
  const byId = new Map([[1, root]]);
  const childIndex = new Map();
  let nextId = 2;
  const samples = [];
  const timeDeltas = [];

  const childOf = (parentId, frame) => {
    const key = `${parentId}\u0000${frame.name}\u0000${frame.url}\u0000${frame.line}`;
    const existing = childIndex.get(key);
    if (existing !== undefined) return existing;
    const node = {
      id: nextId,
      callFrame: {
        functionName: frame.name,
        scriptId: '1',
        url: frame.url,
        lineNumber: frame.line,
        columnNumber: 0,
      },
      hitCount: 0,
      children: [],
    };
    nextId += 1;
    nodes.push(node);
    byId.set(node.id, node);
    byId.get(parentId).children.push(node.id);
    childIndex.set(key, node.id);
    return node.id;
  };

  const emit = (frames, count) => {
    let parent = 1;
    for (const frame of frames) parent = childOf(parent, frame);
    for (let index = 0; index < count; index += 1) {
      samples.push(parent);
      timeDeltas.push(nextWeight());
      byId.get(parent).hitCount += 1;
    }
  };

  const runTests = v8Frame('runTests', 'file:///C:/demo/test/run-tests.mjs', 27);
  emit([v8Frame('(idle)', '', 0)], 25);

  for (const hot of HOT) {
    const suite = v8Frame(hot.suite, 'file:///C:/demo/test/run-tests.mjs', 41);
    emit([runTests, suite, v8Frame(hot.function, `file:///C:/demo/${hot.file}`, hot.line)], hot.samples);
  }

  for (const group of TAIL_GROUPS) {
    const suite = v8Frame(group.suite, 'file:///C:/demo/test/run-tests.mjs', 58);
    for (let index = 0; index < group.count; index += 1) {
      const leaf = v8Frame(`${group.prefix}${index}`, `file:///C:/demo/test/helpers/${group.prefix}-${index}.mjs`, 12);
      emit([runTests, suite, leaf], group.samples);
    }
  }

  emit(
    [
      runTests,
      v8Frame('compileForInternalLoader', 'node:internal/bootstrap/realm', 424),
      v8Frame('finalizeResolution', 'node:internal/modules/esm/resolve', 194),
    ],
    120,
  );

  const startTime = 1000000;
  const endTime = startTime + timeDeltas.reduce((total, delta) => total + delta, 0);

  return { nodes, startTime, endTime, samples, timeDeltas };
}

export function createDemoProfile(outDir) {
  const directory = path.resolve(outDir);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'demo.cpuprofile');
  fs.writeFileSync(file, `${JSON.stringify(buildDemoProfile())}\n`, 'utf8');
  return file;
}
