// A throwaway git repo per run, with none of your own git config, hooks or CI variables in it.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');

export const setups = [
  'husky',
  'husky-committed',
  'lefthook',
  'lefthook-hardened',
  'githooks',
] as const;
export type Setup = (typeof setups)[number];
export type Result = { code: number; output: string };

export class Sandbox {
  readonly dir = mkdtempSync(path.join(tmpdir(), 'hooks-'));
  readonly repo = path.join(this.dir, 'repo');
  readonly env: NodeJS.ProcessEnv;

  constructor() {
    const home = path.join(this.dir, 'home');
    mkdirSync(home);
    writeFileSync(
      path.join(home, '.gitconfig'),
      '[user]\n\tname = example\n\temail = example@example.com\n[init]\n\tdefaultBranch = main\n',
    );
    // Built from scratch: CI=true alone stops Lefthook's postinstall adding its hook, and
    // this repo's node_modules/.bin holds npm 12 and lefthook, which the sandbox must not find.
    this.env = {
      PATH: process.env.PATH?.split(path.delimiter)
        .filter((dir) => !dir.includes('node_modules'))
        .join(path.delimiter),
      HOME: home,
      GIT_CONFIG_NOSYSTEM: '1',
      npm_config_cache: path.join(tmpdir(), 'hooks-npm-cache'),
      npm_config_update_notifier: 'false',
    };
  }

  run(cmd: string, args: string[], cwd = this.repo, env = this.env): Promise<Result> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        output += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code: code ?? 1, output }));
    });
  }

  async ok(cmd: string, args: string[], cwd = this.repo) {
    const result = await this.run(cmd, args, cwd);
    if (result.code) throw new Error(`${cmd} ${args.join(' ')}: ${result.output}`);
    return result.output.trim();
  }

  async create(setup: Setup) {
    cpSync(path.join(root, 'setups', setup), this.repo, { recursive: true });
    await this.ok('git', ['init', '-q']);
    await this.install(this.repo, ['--package-lock-only', '--ignore-scripts']);
    if (setup === 'husky-committed') {
      // The fix for Husky: commit the folder it generates, which it tells git to ignore.
      await this.install();
      await this.ok('git', ['add', '-f', '.husky/_']);
      await this.ok('git', ['config', '--unset', 'core.hooksPath']);
      rmSync(path.join(this.repo, 'node_modules'), { recursive: true });
    }
    await this.ok('git', ['add', '-A']);
    await this.ok('git', ['commit', '-qm', 'init']);
  }

  install(cwd = this.repo, args: string[] = []) {
    return this.ok('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', ...args], cwd);
  }

  /** npm 12 doesn't run a dependency's install scripts until you approve them. */
  installWithNpm12() {
    const npm12 = path.join(path.dirname(require.resolve('npm-12/package.json')), 'bin/npm-cli.js');
    return this.ok('node', [npm12, 'install', '--no-audit', '--no-fund', '--prefer-offline']);
  }

  async worktree(name: string) {
    const dir = path.join(this.dir, name);
    await this.ok('git', ['worktree', 'add', '-q', dir, '-b', name]);
    return dir;
  }

  removeWorktree(dir: string) {
    return this.ok('git', ['worktree', 'remove', '--force', dir]);
  }

  /** Claude Code makes the worktree before its first request, so this needs no key and no network. */
  async claudeWorktree(name: string) {
    const env = {
      ...this.env,
      ANTHROPIC_API_KEY: 'none',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
      CLAUDE_CODE_MAX_RETRIES: '0',
    };
    const claude = path.join(root, 'node_modules/.bin/claude');
    const { output } = await this.run(claude, ['-p', '--worktree', name, 'ok'], this.repo, env);
    const dir = path.join(this.repo, '.claude/worktrees', name);
    const made = await this.run('git', ['rev-parse', '--show-toplevel'], dir).catch(() => null);
    if (!made?.output.trim().endsWith(name)) throw new Error(`no Claude worktree: ${output}`);
    return dir;
  }

  hooksPath() {
    return this.run('git', ['config', 'core.hooksPath']).then((r) => r.output.trim());
  }

  /** Break src/app.js, which the hook's check refuses, and commit it. */
  async badCommit(cwd: string, flags: string[] = []): Promise<Result & { blocked: boolean }> {
    writeFileSync(path.join(cwd, 'src/app.js'), 'export const total = (items => ;\n');
    await this.ok('git', ['add', '-A'], cwd);
    return this.commit(cwd, flags);
  }

  async commit(cwd: string, flags: string[] = []): Promise<Result & { blocked: boolean }> {
    const before = await this.ok('git', ['rev-parse', 'HEAD'], cwd);
    const result = await this.run('git', ['commit', '-m', 'change', ...flags], cwd);
    const landed = before !== (await this.ok('git', ['rev-parse', 'HEAD'], cwd));
    if (landed === result.code > 0) throw new Error(`exit ${result.code}, landed ${landed}`);
    return { ...result, blocked: !landed };
  }

  [Symbol.dispose]() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
