/**
 * Checks a TypeScript monorepo against the shared project standards and reports drift as SARIF.
 *
 * @packageDocumentation
 */
export type { Check, Finding } from './check.js';
export { checks } from './checks/index.js';
export { formatText, runChecks, runDoctor } from './doctor.js';
export type { DoctorOptions, DoctorReport } from './doctor.js';
export { loadWorkspace } from './workspace.js';
export type {
  Manifest,
  OptOut,
  StandardsConfig,
  Workspace,
  WorkspacePackage,
} from './workspace.js';
