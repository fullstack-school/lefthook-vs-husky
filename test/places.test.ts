import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runPlaces } from '../src/run-places.ts';
import { setups } from '../src/sandbox.ts';

// true: the broken commit was blocked. Same column order as `setups`.
const expected: Record<string, boolean[]> = {
  'main checkout': [true, true, true, true, true],
  'installed with npm 12': [true, true, false, true, true],
  'installed with --ignore-scripts': [false, false, false, false, false],
  'fresh worktree': [false, true, true, true, true],
  'worktree after npm install': [true, true, true, true, true],
  'fresh worktree, last installer deleted': [false, true, false, true, true],
  "Claude Code's worktree": [true, true, true, true, true],
  "Claude Code's, after an install in another": [false, true, true, true, true],
  'git commit --no-verify': [false, false, false, false, false],
};

test('which of five setups blocks a broken commit from each of nine places', async (t) => {
  const grid = await runPlaces();
  assert.deepEqual(Object.keys(grid), Object.keys(expected));
  for (const [place, cells] of Object.entries(grid))
    await t.test(place, () => {
      assert.deepEqual(
        setups.map((setup) => cells[setup].blocked),
        expected[place],
      );
      for (const setup of setups) {
        const { blocked, output } = cells[setup];
        // Blocked by the check itself, except where Lefthook's binary is gone.
        const noBinary = setup === 'lefthook-hardened' && place.endsWith('deleted');
        if (blocked && !noBinary) assert.match(output, /SyntaxError/);
        if (!blocked) assert.doesNotMatch(output, /SyntaxError/);
      }
      if (place === 'fresh worktree') assert.doesNotMatch(cells.husky.output, /husky|hook/i);
    });
});
