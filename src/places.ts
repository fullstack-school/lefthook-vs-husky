// The nine places a commit can come from, each tried with the same broken file.
import type { Sandbox } from './sandbox.ts';

type Commit = { cwd: string; flags?: string[] };
export const places: Record<string, (s: Sandbox) => Promise<Commit>> = {
  'main checkout': async (s) => {
    await s.install();
    return { cwd: s.repo };
  },
  'installed with npm 12': async (s) => {
    await s.installWithNpm12();
    return { cwd: s.repo };
  },
  'installed with --ignore-scripts': async (s) => {
    await s.install(s.repo, ['--ignore-scripts']);
    return { cwd: s.repo };
  },
  'fresh worktree': async (s) => {
    await s.install();
    return { cwd: await s.worktree('a') };
  },
  'worktree after npm install': async (s) => {
    await s.install();
    const cwd = await s.worktree('a');
    await s.install(cwd);
    return { cwd };
  },
  // #region deleted
  'fresh worktree, last installer deleted': async (s) => {
    await s.install();
    const a = await s.worktree('a');
    await s.install(a); // the last install ran here
    await s.removeWorktree(a);
    return { cwd: await s.worktree('b') };
  },
  // #endregion
  "Claude Code's worktree": async (s) => {
    await s.install();
    return { cwd: await s.claudeWorktree('a') };
  },
  "Claude Code's, after an install in another": async (s) => {
    await s.install();
    const a = await s.claudeWorktree('a');
    const b = await s.claudeWorktree('b');
    await s.install(a);
    return { cwd: b };
  },
  'git commit --no-verify': async (s) => {
    await s.install();
    return { cwd: s.repo, flags: ['--no-verify'] };
  },
};
