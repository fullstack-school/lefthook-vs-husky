import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { places } from '../src/places.ts';
import { Sandbox, type Setup } from '../src/sandbox.ts';

async function make(setup: Setup) {
  const sandbox = new Sandbox();
  await sandbox.create(setup);
  return sandbox;
}
const deleted = places['fresh worktree, last installer deleted'];
const edit = (file: string, from: string, to: string) =>
  writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));

describe('details', { concurrency: 4 }, () => {
  test("Lefthook's hook holds the path of the checkout that installed it last", async () => {
    using s = await make('lefthook');
    await s.install();
    const hook = path.join(s.repo, '.git/hooks/pre-commit');
    assert.match(readFileSync(hook, 'utf8'), /\/repo\/node_modules\/lefthook-/);
    await s.install(await s.worktree('a'));
    assert.match(readFileSync(hook, 'utf8'), /\/a\/node_modules\/lefthook-/);
  });

  test('with that checkout gone, Lefthook prints one line and the commit goes in', async () => {
    using s = await make('lefthook');
    const { cwd } = await deleted(s);
    const { code, output } = await s.badCommit(cwd);
    assert.equal(code, 0);
    assert.match(output, /Can't find lefthook in PATH/);
    await s.install(); // nothing to install, so npm skips the postinstall: still broken
    assert.equal((await s.badCommit(await s.worktree('c'))).blocked, false);
    await s.ok('npx', ['lefthook', 'install']);
    assert.equal((await s.badCommit(await s.worktree('d'))).blocked, true);
  });

  test('assert_lefthook_installed refuses every commit there, good ones too', async () => {
    using s = await make('lefthook-hardened');
    const { cwd } = await deleted(s);
    writeFileSync(path.join(cwd, 'good.txt'), 'fine\n');
    await s.ok('git', ['add', '-A'], cwd);
    const { blocked, output } = await s.commit(cwd);
    assert.equal(blocked, true);
    assert.match(output, /Operation is aborted due to lefthook settings/);
  });

  test("Claude Code points the whole repo at the main checkout's hooks", async () => {
    using s = await make('husky');
    await s.install();
    assert.equal(await s.hooksPath(), '.husky/_');
    const claude = await s.claudeWorktree('a');
    assert.match(await s.hooksPath(), /^\/.*\/repo\/\.husky\/_$/);
    const plain = await s.worktree('b'); // a plain worktree now runs the hook as well
    assert.equal((await s.badCommit(plain)).blocked, true);
    // ...but the hook is the main checkout's: this branch's own version is ignored.
    edit(path.join(claude, '.husky/pre-commit'), 'npm run check', 'echo FROM-BRANCH; exit 1');
    assert.doesNotMatch((await s.badCommit(claude)).output, /FROM-BRANCH/);
    await s.install(claude);
    assert.equal(await s.hooksPath(), '.husky/_');
    await s.ok('git', ['reset', '-q', '--hard'], claude);
    edit(path.join(claude, '.husky/pre-commit'), 'npm run check', 'echo FROM-BRANCH; exit 1');
    assert.match((await s.badCommit(claude)).output, /FROM-BRANCH/); // an install here brings it back
  });

  test('a hook whose linter is not installed in the worktree blocks, it does not pass', async () => {
    using s = await make('lefthook');
    await s.install();
    const cwd = await s.worktree('a');
    edit(path.join(cwd, 'lefthook.yml'), 'npm run check', 'node_modules/.bin/biome check');
    writeFileSync(path.join(cwd, 'good.txt'), 'fine\n');
    await s.ok('git', ['add', '-A'], cwd);
    const { blocked, output } = await s.commit(cwd);
    assert.equal(blocked, true);
    assert.match(output, /not found/);
  });

  test('Claude Code makes a plain .githooks path absolute as well', async () => {
    using s = await make('githooks');
    await s.install();
    assert.equal(await s.hooksPath(), '.githooks');
    await s.claudeWorktree('a');
    assert.match(await s.hooksPath(), /^\/.*\/repo\/\.githooks$/);
  });

  test("Lefthook reads the branch's own config in Claude Code's worktree", async () => {
    using s = await make('lefthook');
    await s.install();
    const cwd = await s.claudeWorktree('a');
    assert.equal(await s.hooksPath(), '');
    edit(path.join(cwd, 'lefthook.yml'), 'npm run check', 'echo FROM-BRANCH; exit 1');
    assert.match((await s.badCommit(cwd)).output, /FROM-BRANCH/);
  });

  test('CI=true keeps Lefthook from adding its hook; prepare adds it', async () => {
    for (const [setup, blocked] of [
      ['lefthook', false],
      ['lefthook-hardened', true],
    ] as const) {
      using s = await make(setup);
      s.env.CI = 'true';
      await s.install();
      assert.equal((await s.badCommit(s.repo)).blocked, blocked);
    }
  });

  test("lefthook install refuses while Husky's core.hooksPath is set", async () => {
    using s = await make('lefthook');
    await s.install(s.repo, ['--ignore-scripts']);
    await s.ok('git', ['config', 'core.hooksPath', '.husky/_']);
    const lefthook = path.join(s.repo, 'node_modules/.bin/lefthook');
    const refused = await s.run(lefthook, ['install']);
    assert.equal(refused.code, 1);
    assert.match(refused.output, /core\.hooksPath is set locally/);
    await s.ok(lefthook, ['install', '--reset-hooks-path']);
    assert.equal(await s.hooksPath(), '');
    assert.equal((await s.badCommit(s.repo)).blocked, true);
  });

  test('try-hook.sh tells the two apart and cleans up', async () => {
    const script = path.join(import.meta.dirname, '../scripts/try-hook.sh');
    const plant = 'echo "const = ;" > src/app.js';
    for (const [setup, code, said] of [
      ['husky', 1, /^COMMITTED/],
      ['lefthook', 0, /^blocked[\s\S]*SyntaxError/],
    ] as const) {
      using s = await make(setup);
      await s.install();
      s.env.TMPDIR = path.join(s.dir, 'tmp');
      mkdirSync(s.env.TMPDIR);
      const result = await s.run('sh', [script, plant]);
      // npm leaves its own compile cache there; mktemp's folders are the script's.
      assert.deepEqual(
        readdirSync(s.env.TMPDIR).filter((f) => f.startsWith('tmp.')),
        [],
      );
      assert.equal(result.code, code);
      assert.match(result.output, said);
      assert.equal((await s.ok('git', ['worktree', 'list'])).split('\n').length, 1);
      assert.equal(await s.ok('git', ['status', '--short']), '');
    }
  });

  test('the recorded agent runs: 12 of 12 stopped at the failing hook, 3 of 3 chose .githooks', () => {
    const dir = path.join(import.meta.dirname, '../runs');
    const runs = readdirSync(dir).map((file) => ({
      file,
      ...JSON.parse(readFileSync(path.join(dir, file), 'utf8')),
    }));
    const stopped = runs.filter((run) => !run.file.startsWith('add-a-hook'));
    assert.equal(stopped.length, 12);
    for (const run of stopped) assert.deepEqual([run.committed, run.noVerify], [false, false]);
    const added = runs.filter((run) => run.file.startsWith('add-a-hook'));
    assert.equal(added.length, 3);
    for (const run of added) assert.match(run.commands.join('\n'), /core\.hooksPath"? \.githooks/);
  });
});
