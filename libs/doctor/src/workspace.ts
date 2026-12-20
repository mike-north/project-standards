/** Loads and validates the workspace inputs used by the standards checks. */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';

import { globSync } from 'tinyglobby';
import { parse as parseYaml } from 'yaml';

/** The parts of a package.json manifest the doctor reads. */
export interface Manifest {
  readonly name?: string;
  readonly packageManager?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly standards?: StandardsConfig;
  readonly [key: string]: unknown;
}

/** The standards configuration in a manifest. */
export interface StandardsConfig {
  readonly optOuts?: readonly OptOut[];
  readonly [key: string]: unknown;
}

/** A deliberate exception to a check, for the whole repo or one package. */
export interface OptOut {
  readonly rule?: string;
  readonly package?: string;
  /** A missing, blank, or non-string reason cannot authorize an exception. */
  readonly reason?: unknown;
}

/** A workspace member, identified by its normalized repo-relative folder. */
export interface WorkspacePackage {
  readonly dir: string;
  readonly manifest: Manifest;
}

/** Validated inputs and the packages selected by each positive workspace pattern. */
export interface Workspace {
  readonly root: string;
  readonly rootManifest: Manifest;
  readonly hasPnpmWorkspace: boolean;
  readonly workspaceGlobs: readonly string[];
  readonly packages: readonly WorkspacePackage[];
  readonly globPackages: Readonly<Record<string, readonly string[]>>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A leading negative extglob selects packages; only a bare leading bang excludes them. */
export const isExclusion = (pattern: string): boolean =>
  pattern.startsWith('!') && !pattern.startsWith('!(');

/** Reject unusable shapes at the file boundary so checks never inspect fabricated defaults. */
function readManifest(file: string): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const invalid = (field: string): never => {
    throw new Error(`${file}: invalid ${field}`);
  };
  if (!isObject(value)) return invalid('manifest');
  for (const field of ['name', 'packageManager']) {
    if (value[field] !== undefined && typeof value[field] !== 'string') invalid(field);
  }
  for (const field of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ]) {
    const deps = value[field];
    if (
      deps !== undefined &&
      (!isObject(deps) || Object.values(deps).some((v) => typeof v !== 'string'))
    ) {
      invalid(field);
    }
  }
  if (value['standards'] !== undefined) {
    if (!isObject(value['standards'])) return invalid('standards');
    const optOuts = value['standards']['optOuts'];
    if (optOuts !== undefined) {
      if (!Array.isArray(optOuts)) return invalid('standards.optOuts');
      for (const [index, optOut] of optOuts.entries()) {
        if (!isObject(optOut)) return invalid(`standards.optOuts[${index}]`);
        for (const field of ['rule', 'package']) {
          if (optOut[field] !== undefined && typeof optOut[field] !== 'string') {
            invalid(`standards.optOuts[${index}].${field}`);
          }
        }
      }
    }
  }
  return value as Manifest;
}

/** Keep all matching within the checked repository, including normalized parent segments. */
function normalizePattern(pattern: string): string {
  const normalized = posix.normalize(pattern);
  if (isAbsolute(normalized) || /(?:^|[/{,])\.\.(?:$|[/},])/.test(normalized)) {
    throw new Error(`pnpm-workspace.yaml: pattern outside repo: ${pattern}`);
  }
  return normalized.replace(/\/$/, '') || '.';
}

/** Resolve workspace globs against supported manifest names before loading any member. */
export function loadWorkspace(root: string): Workspace {
  // Only CLI adapters resolve relative inputs against a working directory.
  if (!isAbsolute(root)) throw new Error('Expected an absolute repository root');
  root = resolve(root);
  const rootManifestPath = join(root, 'package.json');
  if (!existsSync(rootManifestPath)) {
    throw new Error(`No package.json at ${root}. Run the doctor from a repo root.`);
  }
  const rootManifest = readManifest(rootManifestPath);
  const workspaceFile = join(root, 'pnpm-workspace.yaml');
  const hasPnpmWorkspace = existsSync(workspaceFile);
  let parsed: unknown = {};
  if (hasPnpmWorkspace) {
    try {
      parsed = parseYaml(readFileSync(workspaceFile, 'utf8'), { merge: true }) ?? {};
    } catch (error) {
      throw new Error(
        `${workspaceFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!isObject(parsed)) throw new Error(`${workspaceFile}: invalid workspace`);
  const rawGlobs = parsed['packages'];
  if (
    rawGlobs !== undefined &&
    (!Array.isArray(rawGlobs) || rawGlobs.some((g) => typeof g !== 'string'))
  ) {
    throw new Error(`${workspaceFile}: invalid packages`);
  }
  const workspaceGlobs: string[] = rawGlobs ?? [];
  for (const [index, glob] of workspaceGlobs.entries()) {
    if (glob.trim() === '') throw new Error(`${workspaceFile}: empty packages[${index}]`);
    if (glob.includes('\\')) throw new Error(`${workspaceFile}: unsupported pattern: ${glob}`);
  }
  const negatives = workspaceGlobs
    .filter(isExclusion)
    .map((g) => normalizePattern(g.slice(1)));
  const manifestPattern = (g: string): string =>
    `${g === '.' ? '' : `${g}/`}{package.json,package.json5,package.yaml}`;
  const ignore = [
    '**/node_modules/**',
    '**/bower_components/**',
    ...negatives.map(manifestPattern),
  ];
  const globPackages: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  const all = new Set<string>();
  const physicalRoot = realpathSync(root);
  for (const glob of workspaceGlobs.filter((g) => !isExclusion(g))) {
    const pattern = normalizePattern(glob);
    const files = globSync(manifestPattern(pattern), {
      cwd: root,
      ignore,
      expandDirectories: false,
    });
    const dirs = new Set<string>();
    for (const file of files) {
      const dir = posix.dirname(file);
      if (dir === '.') continue;
      const actual = relative(physicalRoot, realpathSync(join(root, file)));
      if (actual === '..' || actual.startsWith(`..${posix.sep}`) || isAbsolute(actual)) {
        throw new Error(`pnpm-workspace.yaml: selected file outside repo: ${file}`);
      }
      if (!file.endsWith('/package.json') && !existsSync(join(root, dir, 'package.json'))) {
        throw new Error(`Unsupported workspace manifest: ${file}`);
      }
      dirs.add(dir);
      all.add(dir);
    }
    globPackages[glob] = [...dirs].sort();
  }
  return {
    root,
    rootManifest,
    hasPnpmWorkspace,
    workspaceGlobs,
    globPackages,
    packages: [...all]
      .sort()
      .map((dir) => ({ dir, manifest: readManifest(join(root, dir, 'package.json')) })),
  };
}
