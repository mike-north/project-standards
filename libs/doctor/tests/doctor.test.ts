import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { formatText, runDoctor } from '@mike-north/standards-doctor';

type Tree = Record<string, string | object>;

const roots: string[] = [];

/** Writes a throwaway repo. Values ending in "/" make an empty folder; objects are written as JSON. */
function repo(tree: Tree): string {
  const root = mkdtempSync(join(tmpdir(), 'doctor-'));
  roots.push(root);
  for (const [path, content] of Object.entries(tree)) {
    const full = join(root, path);
    if (path.endsWith('/')) {
      mkdirSync(full, { recursive: true });
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const clean: Tree = {
  'package.json': { name: 'r', private: true, packageManager: 'pnpm@10.28.0' },
  'pnpm-workspace.yaml': 'packages:\n  - libs/*\n  - apps/*\n',
  'libs/a/package.json': { name: '@r/a' },
  'libs/a/src/': '',
  'libs/a/tests/': '',
  'apps/b/package.json': { name: '@r/b' },
  'apps/b/src/': '',
  'apps/b/tests/': '',
};

const ruleIds = (root: string): string[] => runDoctor(root).results.map((r) => r.ruleId ?? '');

describe('runDoctor', () => {
  it('finds no drift in a repo that meets the standards', () => {
    const report = runDoctor(repo(clean));
    expect(report.results).toEqual([]);
    expect(report.failed).toBe(false);
  });

  it('flags a repo with no pnpm-workspace.yaml', () => {
    const { 'pnpm-workspace.yaml': _, ...rest } = clean;
    expect(ruleIds(repo(rest))).toEqual(['pnpm-workspace']);
  });

  it('flags a missing or non-pnpm packageManager', () => {
    expect(ruleIds(repo({ ...clean, 'package.json': { name: 'r' } }))).toEqual(['package-manager']);
    expect(
      ruleIds(repo({ ...clean, 'package.json': { name: 'r', packageManager: 'yarn@4.0.0' } })),
    ).toEqual(['package-manager']);
  });

  it('flags workspace globs outside libs/ and apps/', () => {
    const root = repo({
      ...clean,
      'pnpm-workspace.yaml': 'packages:\n  - libs/*\n  - tools/*\n  - "!tools/skip"\n',
    });
    const report = runDoctor(root);
    expect(report.results.map((r) => r.ruleId)).toEqual(['workspace-folders']);
    expect(report.results[0]?.message.text).toContain('"tools/*"');
  });

  it('flags lerna.json and a lerna dependency', () => {
    const root = repo({
      ...clean,
      'lerna.json': {},
      'package.json': {
        name: 'r',
        packageManager: 'pnpm@10.28.0',
        devDependencies: { lerna: '^8.0.0' },
      },
    });
    expect(ruleIds(root)).toEqual(['no-lerna', 'no-lerna']);
  });

  it('flags tsup as a dependency and as a config file', () => {
    const root = repo({
      ...clean,
      'libs/a/package.json': { name: '@r/a', devDependencies: { tsup: '^8.0.0' } },
      'libs/a/tsup.config.ts': 'export default {}',
    });
    const results = runDoctor(root).results;
    expect(results.map((r) => r.ruleId)).toEqual(['no-tsup', 'no-tsup']);
    expect(results[1]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri).toBe(
      'libs/a/tsup.config.ts',
    );
  });

  it('flags packages without src/ or tests/', () => {
    const { 'libs/a/tests/': _t, 'apps/b/src/': _s, ...rest } = clean;
    const results = runDoctor(repo(rest)).results;
    expect(results.map((r) => r.message.text)).toEqual([
      '@r/b: no src/ folder. Move the source into src/.',
      '@r/a: no tests/ folder. Move the tests into tests/ (a package with no tests yet gets an empty tests/ with a .gitkeep).',
    ]);
  });

  it('expands recursive globs and skips node_modules', () => {
    const root = repo({
      ...clean,
      'pnpm-workspace.yaml': 'packages:\n  - libs/**\n',
      'libs/group/c/package.json': { name: '@r/c' },
      'libs/node_modules/x/package.json': { name: 'x' },
    });
    const files = runDoctor(root).results.map(
      (r) => r.locations?.[0]?.physicalLocation?.artifactLocation?.uri,
    );
    expect(files).toEqual(['libs/group/c/package.json', 'libs/group/c/package.json']);
  });

  describe('opt-outs', () => {
    const withOptOuts = (optOuts: object[]): Tree => ({
      ...clean,
      'libs/a/package.json': { name: '@r/a', devDependencies: { tsup: '^8.0.0' } },
      'package.json': { name: 'r', packageManager: 'pnpm@10.28.0', standards: { optOuts } },
    });

    it('hides findings an opt-out with a reason covers', () => {
      const root = repo(withOptOuts([{ rule: 'no-tsup', package: '@r/a', reason: 'Migrating.' }]));
      expect(ruleIds(root)).toEqual([]);
    });

    it('does not cover other packages', () => {
      const root = repo(withOptOuts([{ rule: 'no-tsup', package: '@r/b', reason: 'Migrating.' }]));
      expect(ruleIds(root)).toEqual(['no-tsup']);
    });

    it('fails an opt-out with no reason and does not apply it', () => {
      const root = repo(withOptOuts([{ rule: 'no-tsup', reason: ' ' }]));
      expect(ruleIds(root)).toEqual(['no-tsup', 'opt-out-reason']);
    });
  });

  it('builds a SARIF log with a rule per check', () => {
    const { log } = runDoctor(repo({ ...clean, 'lerna.json': {} }));
    expect(log.version).toBe('2.1.0');
    const run = log.runs[0];
    expect(run?.tool.driver.name).toBe('standards-doctor');
    expect(run?.tool.driver.rules?.map((r) => r.id)).toContain('no-lerna');
    expect(run?.results).toHaveLength(1);
  });

  it('throws when there is no package.json', () => {
    expect(() => runDoctor(repo({ 'README.md': '' }))).toThrow(/No package.json/);
  });

  it('passes on this repo', () => {
    const here = fileURLToPath(new URL('../../..', import.meta.url));
    expect(JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).name).toBe(
      'project-standards',
    );
    expect(runDoctor(here).results).toEqual([]);
  });
});

describe('formatText', () => {
  it('says so when there is no drift', () => {
    expect(formatText([])).toBe('doctor: no drift found');
  });

  it('lists each finding with its rule and file', () => {
    const { results } = runDoctor(repo({ ...clean, 'lerna.json': {} }));
    expect(formatText(results)).toBe(
      '✖ [no-lerna] lerna.json\n    lerna.json found. Remove it; Nx runs tasks and Changesets handles versions.\n\ndoctor: 1 error(s), 0 warning(s)',
    );
  });
});
