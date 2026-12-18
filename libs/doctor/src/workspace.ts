import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parse as parseYaml } from 'yaml';

/** The parts of a package.json manifest the doctor reads. */
export interface Manifest {
  readonly name?: string;
  readonly packageManager?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly standards?: StandardsConfig;
  readonly [key: string]: unknown;
}

/** The `standards` key in a monorepo's root package.json. */
export interface StandardsConfig {
  readonly optOuts?: readonly OptOut[];
  readonly [key: string]: unknown;
}

/** A deliberate exception to one check, for the whole repo or one package. */
export interface OptOut {
  /** The check id, such as `no-tsup`. */
  readonly rule?: string;
  /** The package name the opt-out covers. Leave out to cover the whole repo. */
  readonly package?: string;
  /** Why the repo opts out. Required. */
  readonly reason?: string;
}

/** One package in the workspace. */
export interface WorkspacePackage {
  /** Folder relative to the repo root, with forward slashes. */
  readonly dir: string;
  readonly manifest: Manifest;
}

/** What the doctor knows about a repo after reading its manifests. */
export interface Workspace {
  /** Absolute path of the repo root. */
  readonly root: string;
  readonly rootManifest: Manifest;
  /** Whether pnpm-workspace.yaml exists at the root. */
  readonly hasPnpmWorkspace: boolean;
  /** The `packages` globs from pnpm-workspace.yaml, as written. */
  readonly workspaceGlobs: readonly string[];
  readonly packages: readonly WorkspacePackage[];
}

const readJson = (file: string): Manifest => JSON.parse(readFileSync(file, 'utf8')) as Manifest;

const isDir = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/**
 * Expands one workspace glob to package folders. Handles the shapes pnpm repos use in practice:
 * a literal folder, `folder/*` and `folder/**`.
 */
function expandGlob(root: string, glob: string): string[] {
  const pattern = glob.replace(/^\.\//, '').replace(/\/$/, '');
  const recursive = pattern.endsWith('/**');
  const shallow = pattern.endsWith('/*');
  if (!recursive && !shallow) {
    return existsSync(join(root, pattern, 'package.json')) ? [pattern] : [];
  }
  const base = pattern.slice(0, pattern.lastIndexOf('/'));
  if (!isDir(join(root, base))) return [];
  const found: string[] = [];
  const walk = (rel: string, deep: boolean): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue;
      }
      const child = posix.join(rel, entry.name);
      if (existsSync(join(root, child, 'package.json'))) found.push(child);
      if (deep) walk(child, deep);
    }
  };
  walk(base, recursive);
  return found;
}

/** Reads the root manifest, pnpm-workspace.yaml and every workspace package's manifest. */
export function loadWorkspace(root: string): Workspace {
  const rootManifestPath = join(root, 'package.json');
  if (!existsSync(rootManifestPath)) {
    throw new Error(`No package.json at ${root}. Run the doctor from a repo root.`);
  }
  const rootManifest = readJson(rootManifestPath);
  const workspaceFile = join(root, 'pnpm-workspace.yaml');
  const hasPnpmWorkspace = existsSync(workspaceFile);
  const parsed: unknown = hasPnpmWorkspace ? parseYaml(readFileSync(workspaceFile, 'utf8')) : {};
  const rawGlobs =
    parsed !== null && typeof parsed === 'object' && 'packages' in parsed ? parsed.packages : [];
  const workspaceGlobs = Array.isArray(rawGlobs)
    ? rawGlobs.filter((g): g is string => typeof g === 'string')
    : [];

  const excluded = new Set(
    workspaceGlobs.filter((g) => g.startsWith('!')).flatMap((g) => expandGlob(root, g.slice(1))),
  );
  const dirs = [
    ...new Set(
      workspaceGlobs.filter((g) => !g.startsWith('!')).flatMap((g) => expandGlob(root, g)),
    ),
  ]
    .filter((d) => !excluded.has(d))
    .sort();

  return {
    root,
    rootManifest,
    hasPnpmWorkspace,
    workspaceGlobs,
    packages: dirs.map((dir) => ({ dir, manifest: readJson(join(root, dir, 'package.json')) })),
  };
}
