import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';
import { checks, formatText, runDoctor, serializeSarif, type Check } from '@mike-north/standards-doctor';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('returns stable, located findings for the documented repository rules without changing files', () => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-library-'));
  roots.push(root);
  const manifest = JSON.stringify({ name: 'sample', devDependencies: { lerna: '8', tsup: '8' } });
  writeFileSync(join(root, 'package.json'), manifest);
  writeFileSync(join(root, 'lerna.json'), '{}');
  const first = runDoctor(root);
  expect(first.findings.map(({ ruleId, severity, location }) => ({ ruleId, severity, location }))).toEqual([
    { ruleId: 'pnpm-workspace', severity: 'error', location: { file: 'package.json' } },
    { ruleId: 'package-manager', severity: 'error', location: { file: 'package.json' } },
    { ruleId: 'no-lerna', severity: 'error', location: { file: 'lerna.json' } },
    { ruleId: 'no-lerna', severity: 'error', location: { file: 'package.json' } },
    { ruleId: 'no-tsup', severity: 'error', location: { file: 'package.json' } },
  ]);
  expect(runDoctor(root).findings).toEqual(first.findings);
  expect(readdirSync(root).sort()).toEqual(['lerna.json', 'package.json']);
  expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(manifest);
});

it('serializes findings and rule metadata as SARIF 2.1.0', () => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-sarif-'));
  roots.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.28.0' }));
  const report = runDoctor(root);
  const log = serializeSarif(report.findings, checks);
  expect(log.version).toBe('2.1.0');
  expect(log.$schema).toBe('https://json.schemastore.org/sarif-2.1.0.json');
  expect(log.runs).toHaveLength(1);
  expect(log.runs[0]?.tool.driver.name).toBe('standards-doctor');
  expect(log.runs[0]?.tool.driver.rules?.map((rule) => rule.id)).toEqual([
    'pnpm-workspace', 'package-manager', 'workspace-folders', 'no-lerna',
    'no-tsup', 'package-layout', 'opt-out-reason',
  ]);
  expect(log.runs[0]?.results?.[0]).toEqual({
    ruleId: 'pnpm-workspace', level: 'error',
    message: { text: 'pnpm-workspace.yaml not found. Add one at the repo root listing libs/* and apps/*.' },
    locations: [{ physicalLocation: { artifactLocation: { uri: 'package.json', uriBaseId: '%SRCROOT%' } } }],
  });
});

/** A custom check isolates the library's public severity and rule identity contracts. */
const customWarning: Check = {
  id: 'custom-warning',
  description: 'Report a warning.',
  level: 'warning',
  run: () => [{ file: 'libs/a #%é/package.json', message: 'Review this file.' }],
};

it('rejects ambiguous custom rule identities before running checks', () => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-rules-'));
  roots.push(root);
  writeFileSync(join(root, 'package.json'), '{}');
  const run = vi.fn(customWarning.run);
  const duplicate = [{ ...customWarning, run }, customWarning];
  expect(() => runDoctor(root, { checks: duplicate })).toThrow('Duplicate check ID: custom-warning');
  expect(run).not.toHaveBeenCalled();
  expect(() => serializeSarif([], duplicate)).toThrow('Duplicate check ID: custom-warning');
  expect(() => serializeSarif([], [{ ...customWarning, id: ' ' }]))
    .toThrow('Check ID must not be blank');
});

it('keeps built-in rule identities immutable at runtime', () => {
  expect(Reflect.set(checks[0]!, 'id', 'changed')).toBe(false);
  expect(Reflect.set(checks, 'length', 0)).toBe(false);
});

it('runs an explicitly rooted check without reading cwd or touching process output', () => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-explicit-'));
  roots.push(root);
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: ["libs/*"]\n');
  const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => {
    throw new Error('Unexpected cwd read');
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(() => runDoctor('.')).toThrow('Expected an absolute repository root');
    const report = runDoctor(root, { checks: [customWarning] });
    expect(report.failed).toBe(false);
    expect(report.findings).toEqual([{
      ruleId: 'custom-warning', severity: 'warning', message: 'Review this file.',
      location: { file: 'libs/a #%é/package.json' },
    }]);
    expect(report.results[0]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri)
      .toBe('libs/a%20%23%25%C3%A9/package.json');
    expect(formatText(report.results)).toBe(
      '⚠ [custom-warning] libs/a #%é/package.json\n    Review this file.\n\n' +
      'doctor: 0 error(s), 1 warning(s)',
    );
    expect(runDoctor(root, { checks: [customWarning] })).toEqual(report);
    expect(cwd).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  } finally {
    cwd.mockRestore();
    log.mockRestore();
    error.mockRestore();
  }
});

it('keeps embedded terminal controls and newlines out of text report fields', () => {
  const log = serializeSarif([{
    ruleId: 'package-layout', severity: 'error',
    message: 'name\u001b[2J\nInjected line',
    location: { file: 'libs/a\nb/package.json' },
  }]);
  expect(formatText(log.runs[0]!.results!)).toBe(
    '✖ [package-layout] libs/a\\nb/package.json\n    name\\u001b[2J\\nInjected line\n\n' +
    'doctor: 1 error(s), 0 warning(s)',
  );
});
