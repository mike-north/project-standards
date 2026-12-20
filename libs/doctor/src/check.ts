import type { Workspace } from './workspace.js';

/** One piece of drift a check found. */
export interface Finding {
  /** What is wrong and how to fix it, in one or two sentences. */
  readonly message: string;
  /** File the finding points at, relative to the repo root, with forward slashes. */
  readonly file: string;
  /** Name of the package the finding is about, if it is about one package. */
  readonly packageName?: string;
}

/** A single standards check. */
export interface Check {
  /** Stable id, used as the SARIF rule id and in opt-outs. */
  readonly id: string;
  /** One line on what the standard is. */
  readonly description: string;
  /** How serious a finding is. `error` fails the run. */
  readonly level: 'error' | 'warning';
  readonly run: (workspace: Workspace) => readonly Finding[];
}
