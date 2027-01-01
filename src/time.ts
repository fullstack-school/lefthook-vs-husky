// What each setup adds to one `git commit`. The checks are the same, so the difference is the tool.
// Rounds are interleaved: every setup commits once per round, in a rotating order.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { Sandbox } from './sandbox.ts';

const ROUNDS = Number(process.env.ROUNDS ?? 40);
const deps: Record<string, Record<string, string>> = {
  husky: { husky: '9.1.7' },
  lefthook: { lefthook: '2.3.3' },
  biome: { '@biomejs/biome': '2.6.10' },
  'lint-staged': { 'lint-staged': '17.7.1' },
};
const biome = 'biome check --write --no-errors-on-unmatched';
type Setup = { name: string; packages: string[]; files: Record<string, string> };
const yml = (run: string, extra = '') =>
  `pre-commit:\n  jobs:\n    - name: check\n      run: ${run}\n${extra}`;
const setups: Setup[] = [
  { name: 'no hook', packages: [], files: {} },
  {
    name: 'plain .githooks, hook runs true',
    packages: [],
    files: { '.githooks/pre-commit': '#!/bin/sh\ntrue\n' },
  },
  {
    name: 'Husky, hook runs true',
    packages: ['husky'],
    files: { '.husky/pre-commit': 'true\n' },
  },
  {
    name: 'Lefthook, hook runs true',
    packages: ['lefthook'],
    files: { 'lefthook.yml': yml('"true"') },
  },
  {
    name: 'Husky + lint-staged, Biome',
    packages: ['husky', 'lint-staged', 'biome'],
    files: {
      '.husky/pre-commit': 'lint-staged\n',
      '.lintstagedrc.json': JSON.stringify({ '*.js': biome }),
    },
  },
  {
    name: 'Lefthook, Biome',
    packages: ['lefthook', 'biome'],
    files: {
      'lefthook.yml': yml(
        `npx ${biome} {staged_files}`,
        '      glob: "*.js"\n      stage_fixed: true\n',
      ).replace('npx biome', 'node_modules/.bin/biome'),
    },
  },
];

const boxes = await Promise.all(
  setups.map(async ({ name, packages, files }) => {
    const box = new Sandbox();
    mkdirSync(path.join(box.repo, 'src'), { recursive: true });
    const devDependencies = Object.assign({}, ...packages.map((id) => deps[id]));
    const scripts = packages.includes('husky') ? { prepare: 'husky' } : {};
    const all = {
      '.gitignore': 'node_modules\n',
      'package.json': JSON.stringify({ private: true, type: 'module', scripts, devDependencies }),
      ...files,
    };
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(box.repo, file)), { recursive: true });
      writeFileSync(path.join(box.repo, file), text, { mode: 0o755 });
    }
    await box.ok('git', ['init', '-q']);
    if (files['.githooks/pre-commit'])
      await box.ok('git', ['config', 'core.hooksPath', '.githooks']);
    await box.ok('git', ['add', '-A']);
    await box.ok('git', ['commit', '-qm', 'init']);
    await box.install();
    return { name, box, ms: [] as number[] };
  }),
);

for (let round = 0; round <= ROUNDS; round++) {
  for (let i = 0; i < boxes.length; i++) {
    const { box, ms, name } = boxes[(i + round) % boxes.length];
    writeFileSync(path.join(box.repo, 'src/app.js'), `export const n=${round}\n`);
    const options = { cwd: box.repo, env: box.env, encoding: 'utf8' } as const;
    spawnSync('git', ['add', '-A'], options);
    const start = performance.now();
    const { status, stderr } = spawnSync('git', ['commit', '-qm', 'x'], options);
    const took = performance.now() - start;
    if (status) throw new Error(`${name}: ${stderr}`);
    if (round > 0) ms.push(took); // round 0 warms the caches
    if (name.endsWith('Biome')) {
      const { stdout } = spawnSync('git', ['show', 'HEAD:src/app.js'], options);
      if (stdout !== `export const n = ${round};\n`) throw new Error(`${name}: not formatted`);
    }
  }
}

const at = (sorted: number[], q: number) => sorted[Math.round((sorted.length - 1) * q)];
const rows = boxes.map(({ name, ms }) => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { name, median: at(sorted, 0.5), p10: at(sorted, 0.1), p90: at(sorted, 0.9) };
});
console.log(`${ROUNDS} commits each, Node ${process.version}, ${cpus()[0].model}`);
for (const { name, median, p10, p90 } of rows)
  console.log(
    `${name.padEnd(34)}${median.toFixed(0).padStart(5)} ms  (p10 ${p10.toFixed(0)}, p90 ${p90.toFixed(0)})  +${(median - rows[0].median).toFixed(0)} ms`,
  );
for (const { box } of boxes) box[Symbol.dispose]();
