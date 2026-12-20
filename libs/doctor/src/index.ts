/**
 * Checks a TypeScript monorepo against the shared project standards and reports drift as SARIF.
 *
 * @packageDocumentation
 */
export type { Check, Finding } from './check.js';
export { checks } from './checks/index.js';
export { formatText, runChecks, runDoctor, serializeSarif } from './doctor.js';
export type { DoctorFinding, DoctorOptions, DoctorReport } from './doctor.js';
export { loadWorkspace } from './workspace.js';
export type {
  Manifest,
  OptOut,
  StandardsConfig,
  Workspace,
  WorkspacePackage,
} from './workspace.js';
