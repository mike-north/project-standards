import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { formatText, loadWorkspace, runDoctor } from '@mike-north/standards-doctor';

const roots: string[] = [];
/** Creates a repository whose files are independent of the checkout. */
function fixture(patterns: string[], files: Record<string, string | object> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'doctor-regression-'));
  roots.push(root);
  const tree = {
    'package.json': { name: 'root', private: true, packageManager: 'pnpm@10.28.0' },
    'pnpm-workspace.yaml': `packages: ${JSON.stringify(patterns)}\n`,
    ...files,
  };
  for (const [name, contents] of Object.entries(tree)) {
    const path = join(root, name);
    if (name.endsWith('/')) mkdirSync(path, { recursive: true });
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof contents === 'string' ? contents : JSON.stringify(contents));
    }
  }
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const member = (dir: string): Record<string, object | string> => ({
  [`${dir}/package.json`]: { name: dir.replaceAll('/', '-') },
  [`${dir}/src/`]: '',
  [`${dir}/tests/`]: '',
});

/** pnpm includes the root implicitly; compare only child package identities. */
function pnpmMembers(root: string): string[] {
  const pnpm = spawnSync('pnpm', ['-r', 'list', '--depth', '-1', '--json'], {
    cwd: root,
    encoding: 'utf8',
  });
  expect(pnpm.status, pnpm.stderr).toBe(0);
  return JSON.parse(pnpm.stdout)
    .map((p: { path: string }) => relative(realpathSync(root), p.path).replaceAll('\\', '/'))
    .filter(Boolean)
    .sort();
}

describe('workspace discovery', () => {
  const cases = [
    {
      patterns: ['libs/*/plugins/**'],
      dirs: ['libs/group/plugins/a'],
      expected: ['libs/group/plugins/a'],
    },
    { patterns: ['libs/{a,b}'], dirs: ['libs/a'], expected: ['libs/a'] },
    { patterns: ['libs/{1..2}'], dirs: ['libs/1', 'libs/2'], expected: ['libs/1', 'libs/2'] },
    {
      patterns: ['libs/*', '!libs/{ignored,other}'],
      dirs: ['libs/good', 'libs/ignored'],
      expected: ['libs/good'],
    },
    { patterns: ['libs/**'], dirs: ['libs', 'libs/good'], expected: ['libs', 'libs/good'] },
    { patterns: ['libs/*', 'libs/./a'], dirs: ['libs/a'], expected: ['libs/a'] },
    { patterns: ['.', '**', '!tools/**'], dirs: ['libs/a', 'tools/a'], expected: ['libs/a'] },
    { patterns: ['{libs,apps}/*'], dirs: ['libs/a', 'apps/b'], expected: ['apps/b', 'libs/a'] },
    { patterns: ['libs/../tools/a'], dirs: ['tools/a'], expected: ['tools/a'] },
  ];
  it.each(cases)('matches pnpm for $patterns', ({ patterns, dirs, expected }) => {
    const files = Object.assign({}, ...dirs.map((dir) => member(dir)));
    const root = fixture(patterns, files);
    expect(pnpmMembers(root)).toEqual(expected);
    expect(loadWorkspace(root).packages.map((p) => p.dir)).toEqual(expected);
  });
  it('excludes a real dirty package and reports included dirty packages', () => {
    const root = fixture(['libs/*', '!libs/ignored'], {
      'libs/ignored/package.json': { name: 'ignored' },
      'libs/good/package.json': { name: 'good' },
    });
    expect(pnpmMembers(root)).toEqual(['libs/good']);
    expect(loadWorkspace(root).packages.map((p) => p.dir)).toEqual(['libs/good']);
    expect(runDoctor(root).results.map((r) => r.message.text)).toEqual([
      'good: no src/ folder. Move the source into src/.',
      'good: no tests/ folder. Move the tests into tests/ ' +
        '(a package with no tests yet gets an empty tests/ with a .gitkeep).',
    ]);
  });
  it('treats a leading negative extglob as a positive pattern', () => {
    const root = fixture(['!(tools)/*'], {
      'libs/a/package.json': { name: 'a' },
      'tools/s/package.json': { name: 's' },
    });
    expect(pnpmMembers(root)).toEqual(['libs/a']);
    expect(loadWorkspace(root).packages.map((p) => p.dir)).toEqual(['libs/a']);
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual([
      'package-layout',
      'package-layout',
    ]);
  });
  it('checks the folder of packages selected by a leading negative extglob', () => {
    const root = fixture(['!(libs)/*'], member('tools/a'));
    expect(pnpmMembers(root)).toEqual(['tools/a']);
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual(['workspace-folders']);
  });
  it('loads a merged package list', () => {
    const root = fixture([], {
      'pnpm-workspace.yaml': 'defaults: &workspace\n  packages: [libs/*]\n<<: *workspace\n',
      'libs/a/package.json': { name: 'a' },
    });
    expect(pnpmMembers(root)).toEqual(['libs/a']);
    expect(loadWorkspace(root).packages.map((p) => p.dir)).toEqual(['libs/a']);
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual([
      'package-layout',
      'package-layout',
    ]);
  });
  it('treats both root spellings equally', () => {
    const dot = fixture(['.', 'libs/*/'], member('libs/a'));
    const slash = fixture(['./', 'libs/*/'], member('libs/a'));
    expect(pnpmMembers(dot)).toEqual(['libs/a']);
    expect(pnpmMembers(slash)).toEqual(['libs/a']);
    expect(loadWorkspace(slash).packages.map((p) => p.dir)).toEqual(['libs/a']);
    expect(runDoctor(dot).results).toEqual([]);
    expect(runDoctor(slash).results).toEqual([]);
  });
  it.each(['package.json5', 'package.yaml'])('rejects selected %s', (name) => {
    const root = fixture(['libs/*'], { [`libs/a/${name}`]: '{}' });
    expect(pnpmMembers(root)).toEqual(['libs/a']);
    expect(() => loadWorkspace(root)).toThrow(name);
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const proc = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
    expect(proc.status).toBe(2);
    expect(proc.stderr).toContain(name);
  });
  it('ignores dependency directories and refuses paths outside the root', () => {
    const root = fixture(['**'], {
      ...member('libs/a'),
      ...member('node_modules/a'),
      ...member('bower_components/a'),
    });
    expect(pnpmMembers(root)).toEqual(['libs/a']);
    expect(loadWorkspace(root).packages.map((p) => p.dir)).toEqual(['libs/a']);
    const outside = fixture(['../*']);
    expect(() => loadWorkspace(outside)).toThrow();
    const expandedOutside = fixture(['{../outside,libs}/*']);
    expect(() => loadWorkspace(expandedOutside)).toThrow();
  });
  it('requires an explicit absolute root', () => {
    expect(() => loadWorkspace('.')).toThrow('Expected an absolute repository root');
  });
  it.each(['/', '!/'])('rejects the filesystem root pattern %s', (pattern) => {
    expect(() => loadWorkspace(fixture([pattern]))).toThrow(`pattern outside repo: ${pattern.replace(/^!/, '')}`);
  });
});

describe('input validation', () => {
  it.each(['libs/\\[tenant\\]', 'libs\\*'])('refuses backslash pattern %s', (pattern) => {
    const root = fixture([pattern], { 'libs/a/package.json': { name: 'a' } });
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const proc = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
    expect(proc.status).toBe(2);
    expect(proc.stderr).toContain('pnpm-workspace.yaml');
    expect(proc.stderr).toContain(pattern);
  });
  it.each(['', '   '])('rejects blank pattern %j by index', (pattern) => {
    const root = fixture(['libs/*', pattern]);
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const proc = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
    expect(proc.status).toBe(2);
    expect(proc.stderr).toContain('pnpm-workspace.yaml');
    expect(proc.stderr).toContain('packages[1]');
  });
  it('accepts an empty package list', () => {
    const root = fixture([]);
    expect(pnpmMembers(root)).toEqual([]);
    expect(loadWorkspace(root).packages).toEqual([]);
    expect(runDoctor(root).results).toEqual([]);
  });
  it.each([
    ['package.json', '[]', 'package.json'],
    ['package.json', { standards: 'bad' }, 'standards'],
    ['package.json', { standards: { optOuts: null } }, 'optOuts'],
    ['package.json', { standards: { optOuts: [null] } }, 'optOuts'],
    ['package.json', { standards: { optOuts: [{ rule: 1 }] } }, 'rule'],
    ['package.json', { standards: { optOuts: [{ package: 1 }] } }, 'package'],
    ['pnpm-workspace.yaml', 'packages: libs/*', 'packages'],
    ['pnpm-workspace.yaml', 'packages: [42]', 'packages'],
    ['libs/a/package.json', '"not a manifest"', 'libs/a/package.json'],
  ])('rejects malformed %s', (file, value, field) => {
    const root = fixture(['libs/*'], { [file]: value });
    expect(() => loadWorkspace(root)).toThrow(field);
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const proc = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
    expect(proc.status).toBe(2);
    expect(proc.stderr).toContain(field);
  });
  it('treats a non-string reason as a finding without suppressing drift', () => {
    const root = fixture([], {
      'package.json': {
        name: 'root',
        packageManager: 'pnpm@10.28.0',
        devDependencies: { tsup: '8' },
        standards: { optOuts: [{ rule: 'no-tsup', reason: 7 }] },
      },
    });
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual(['no-tsup', 'opt-out-reason']);
  });
});

describe('reported drift', () => {
  it.each([
    'pnpm@', 'pnpm@1', 'pnpm@1.2', 'pnpm@1.2.3 junk', 'pnpm@01.2.3', 'pnpm@1.2.3-01', 'pnpm@1.2.3-rc..1',
  ])('rejects %s', (pin) => {
    const root = fixture([], { 'package.json': { packageManager: pin } });
    expect(runDoctor(root).results.map((r) => r.ruleId)).toContain('package-manager');
  });
  it.each(['pnpm@10.28.0', 'pnpm@10.28.0-rc.1', 'pnpm@10.28.0+sha512.abc'])('accepts %s', (pin) => {
    expect(runDoctor(fixture([], { 'package.json': { packageManager: pin } })).results).toEqual([]);
  });
  it.each(['dependencies', 'devDependencies', 'optionalDependencies'])(
    'finds tsup in %s at root and member',
    (key) => {
      const root = fixture(['libs/*'], {
        'package.json': { name: 'root', packageManager: 'pnpm@10.28.0', [key]: { tsup: '8' } },
        ...member('libs/a'),
        'libs/a/package.json': { name: 'a', [key]: { tsup: '8' } },
      });
      expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual(['no-tsup', 'no-tsup']);
    },
  );
  it('finds root and member tsup keys and configs, but ignores peers and aliases', () => {
    const root = fixture(['libs/*'], {
      'package.json': { name: 'root', packageManager: 'pnpm@10.28.0', tsup: {} },
      'tsup.config.ts': '',
      ...member('libs/a'),
      'libs/a/package.json': {
        name: 'a',
        tsup: {},
        peerDependencies: { tsup: '8' },
        devDependencies: { builder: 'npm:tsup@8' },
      },
      'libs/a/tsup.config.mjs': '',
    });
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual(Array(4).fill('no-tsup'));
  });
  it('applies a named root opt-out', () => {
    const root = fixture([], {
      'package.json': {
        name: 'root',
        packageManager: 'pnpm@10.28.0',
        devDependencies: { tsup: '8' },
        standards: { optOuts: [{ rule: 'no-tsup', package: 'root', reason: 'Migrating' }] },
      },
    });
    expect(runDoctor(root).results).toEqual([]);
  });
  it('does not apply a child opt-out to root tsup drift', () => {
    const root = fixture(['libs/*'], {
      'package.json': {
        name: 'root',
        packageManager: 'pnpm@10.28.0',
        devDependencies: { tsup: '8' },
        standards: { optOuts: [{ rule: 'no-tsup', package: 'child', reason: 'Migrating' }] },
      },
      ...member('libs/a'),
      'libs/a/package.json': { name: 'child', devDependencies: { tsup: '8' } },
    });
    expect(runDoctor(root).results.map((r) => [r.ruleId, r.message.text])).toEqual([
      ['no-tsup', 'root: tsup found, move to tsdown.'],
    ]);
  });
  it('flags a broad glob selecting a package outside the allowed folders', () => {
    const root = fixture(['**'], member('tools/a'));
    expect(pnpmMembers(root)).toEqual(['tools/a']);
    expect(runDoctor(root).results.map((r) => [r.ruleId, r.message.text])).toEqual([
      [
        'workspace-folders',
        'Workspace glob "**" is outside libs/ and apps/. ' +
          'Move published packages to libs/ and deployed ones to apps/.',
      ],
    ]);
  });
  it('flags a package at the container folder itself', () => {
    const root = fixture(['libs/**'], member('libs'));
    expect(pnpmMembers(root)).toEqual(['libs']);
    expect(runDoctor(root).results.map((r) => r.ruleId)).toEqual(['workspace-folders']);
  });
  it('ignores peer dependencies and npm aliases on their own', () => {
    const root = fixture(['libs/*'], {
      ...member('libs/a'),
      'libs/a/package.json': {
        name: 'a',
        peerDependencies: { tsup: '8' },
        devDependencies: { builder: 'npm:tsup@8' },
      },
    });
    expect(runDoctor(root).results).toEqual([]);
  });
  it('uses selected paths for folder policy and flags empty literal patterns', () => {
    const root = fixture(['{libs,apps}/*', '**', '!tools/**', 'lib/*', 'libs/../tools/a', '.'], {
      ...member('libs/a'),
      ...member('apps/b'),
      ...member('tools/a'),
    });
    const messages = runDoctor(root).results.filter((r) => r.ruleId === 'workspace-folders');
    expect(messages.map((r) => r.message.text)).toEqual([
      'Workspace glob "lib/*" is outside libs/ and apps/. ' +
        'Move published packages to libs/ and deployed ones to apps/.',
      'Workspace glob "libs/../tools/a" is outside libs/ and apps/. ' +
        'Move published packages to libs/ and deployed ones to apps/.',
    ]);
  });
  it('writes encoded, rooted SARIF for drift while text keeps the real path', () => {
    const root = fixture(['libs/*'], {
      'libs/a space #tag/package.json': { name: 'a' },
      'libs/a space #tag/src/': '',
    });
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const report = join(root, 'report.sarif');
    const proc = spawnSync(process.execPath, [cli, root, '--sarif', report], { encoding: 'utf8' });
    expect(proc.status).toBe(1);
    expect(proc.stdout).toContain('libs/a space #tag/package.json');
    const run = JSON.parse(readFileSync(report, 'utf8')).runs[0];
    expect(run.originalUriBaseIds['%SRCROOT%']).toEqual({
      description: { text: 'Root of the checked repo.' },
    });
    expect(run.results).toEqual([
      {
        ruleId: 'package-layout',
        level: 'error',
        message: {
          text:
            'a: no tests/ folder. Move the tests into tests/ ' +
            '(a package with no tests yet gets an empty tests/ with a .gitkeep).',
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: {
                uri: 'libs/a%20space%20%23tag/package.json',
                uriBaseId: '%SRCROOT%',
              },
            },
          },
        ],
      },
    ]);
    expect(formatText(run.results)).toBe(proc.stdout.trimEnd());
  });
  it('anchors a missing workspace file to the root manifest', () => {
    const root = fixture([]);
    rmSync(join(root, 'pnpm-workspace.yaml'));
    expect(
      runDoctor(root).results[0]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri,
    ).toBe('package.json');
  });
});
