import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Check, Finding } from '../check.js';

/** The repo is a pnpm monorepo. */
export const pnpmWorkspace: Check = {
  id: 'pnpm-workspace',
  description: 'Every repo is a pnpm monorepo with a pnpm-workspace.yaml at the root.',
  level: 'error',
  run: (ws) =>
    ws.hasPnpmWorkspace
      ? []
      : [
          {
            message:
              'pnpm-workspace.yaml not found. Add one at the repo root listing libs/* and apps/*.',
            file: 'pnpm-workspace.yaml',
          },
        ],
};

/** The root manifest pins pnpm as the package manager. */
export const packageManager: Check = {
  id: 'package-manager',
  description: 'The root package.json pins pnpm in its packageManager field.',
  level: 'error',
  run: (ws) => {
    const value = ws.rootManifest.packageManager;
    if (typeof value === 'string' && value.startsWith('pnpm@')) return [];
    const found = typeof value === 'string' ? `is "${value}"` : 'is missing';
    return [
      {
        message: `packageManager ${found}. Set it to pnpm@<version>, for example with \`corepack use pnpm@latest\`.`,
        file: 'package.json',
      },
    ];
  },
};

const allowedFolders = new Set(['libs', 'apps']);

/** Workspace packages live under libs/ or apps/. */
export const workspaceFolders: Check = {
  id: 'workspace-folders',
  description:
    'Workspace packages live under libs/ (published packages) or apps/ (deployed things).',
  level: 'error',
  run: (ws) =>
    ws.workspaceGlobs
      .filter((glob) => !glob.startsWith('!'))
      .filter((glob) => !allowedFolders.has(glob.replace(/^\.\//, '').split('/')[0] ?? ''))
      .map(
        (glob): Finding => ({
          message: `Workspace glob "${glob}" is outside libs/ and apps/. Move published packages to libs/ and deployed ones to apps/.`,
          file: 'pnpm-workspace.yaml',
        }),
      ),
};

const lernaFiles = ['lerna.json'];

/** No Lerna: Nx plus Changesets cover it. */
export const noLerna: Check = {
  id: 'no-lerna',
  description: 'Lerna is not used; Nx and Changesets cover it.',
  level: 'error',
  run: (ws) => {
    const findings: Finding[] = lernaFiles
      .filter((f) => existsSync(join(ws.root, f)))
      .map((file) => ({
        message: `${file} found. Remove it; Nx runs tasks and Changesets handles versions.`,
        file,
      }));
    const deps = { ...ws.rootManifest.dependencies, ...ws.rootManifest.devDependencies };
    if ('lerna' in deps) {
      findings.push({
        message: 'lerna is a root dependency. Remove it; Nx and Changesets cover it.',
        file: 'package.json',
      });
    }
    return findings;
  },
};
