import { existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import type { Check, Finding } from '../check.js';
import type { WorkspacePackage } from '../workspace.js';

const label = (pkg: WorkspacePackage): string => pkg.manifest.name ?? pkg.dir;

const forPackage = (pkg: WorkspacePackage, message: string, file?: string): Finding => ({
  message: `${label(pkg)}: ${message}`,
  file: file ?? posix.join(pkg.dir, 'package.json'),
  ...(pkg.manifest.name === undefined ? {} : { packageName: pkg.manifest.name }),
});

const tsupConfigs = [
  'tsup.config.ts',
  'tsup.config.mts',
  'tsup.config.cts',
  'tsup.config.js',
  'tsup.config.mjs',
  'tsup.config.cjs',
  'tsup.config.json',
];

/** tsdown, not tsup, builds packages. */
export const noTsup: Check = {
  id: 'no-tsup',
  description: 'Packages build with tsdown; tsup is its predecessor.',
  level: 'error',
  run: (ws) => {
    const findings: Finding[] = [];
    for (const pkg of [{ dir: '.', manifest: ws.rootManifest }, ...ws.packages]) {
      const deps = {
        ...pkg.manifest.dependencies,
        ...pkg.manifest.devDependencies,
        ...pkg.manifest.optionalDependencies,
      };
      if ('tsup' in deps || 'tsup' in pkg.manifest) {
        findings.push(forPackage(pkg, 'tsup found, move to tsdown.'));
      }
      for (const config of tsupConfigs) {
        if (existsSync(join(ws.root, pkg.dir, config))) {
          findings.push(
            forPackage(pkg, `${config} found, move to tsdown.`, posix.join(pkg.dir, config)),
          );
        }
      }
    }
    return findings;
  },
};

const isDir = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/** Every package keeps source in src/ and tests in tests/. */
export const packageLayout: Check = {
  id: 'package-layout',
  description: 'Each package keeps its source in src/ and its tests in tests/.',
  level: 'error',
  run: (ws) =>
    ws.packages.flatMap((pkg) =>
      ['src', 'tests']
        .filter((sub) => !isDir(join(ws.root, pkg.dir, sub)))
        .map((sub) =>
          forPackage(
            pkg,
            sub === 'src'
              ? 'no src/ folder. Move the source into src/.'
              : 'no tests/ folder. Move the tests into tests/ ' +
                '(a package with no tests yet gets an empty tests/ with a .gitkeep).',
          ),
        ),
    ),
};

/** Every opt-out in the standards config says why. */
export const optOutReason: Check = {
  id: 'opt-out-reason',
  description: 'Every opt-out in the standards key of the root package.json carries a reason.',
  level: 'error',
  run: (ws) =>
    (ws.rootManifest.standards?.optOuts ?? [])
      .filter((o) => typeof o.reason !== 'string' || o.reason.trim() === '')
      .map((o) => ({
        message: `Opt-out of "${o.rule ?? '(no rule)'}"` +
          `${o.package === undefined ? '' : ` for ${o.package}`} has no reason. ` +
          'Add a reason saying why the repo opts out.',
        file: 'package.json',
      })),
};
