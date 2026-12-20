import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';
import { checks, runDoctor, serializeSarif } from '@mike-north/standards-doctor';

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
  expect(log.runs[0]?.tool.driver.rules?.map((rule) => rule.id)).toContain('pnpm-workspace');
  expect(log.runs[0]?.results?.[0]).toEqual({
    ruleId: 'pnpm-workspace', level: 'error',
    message: { text: 'pnpm-workspace.yaml not found. Add one at the repo root listing libs/* and apps/*.' },
    locations: [{ physicalLocation: { artifactLocation: { uri: 'package.json', uriBaseId: '%SRCROOT%' } } }],
  });
});
