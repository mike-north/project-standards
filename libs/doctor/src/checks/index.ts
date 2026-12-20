import type { Check } from '../check.js';
import { noTsup, optOutReason, packageLayout } from './packages.js';
import { noLerna, packageManager, pnpmWorkspace, workspaceFolders } from './repo.js';

/** Every check the doctor runs, in report order. */
export const checks: readonly Check[] = [
  pnpmWorkspace,
  packageManager,
  workspaceFolders,
  noLerna,
  noTsup,
  packageLayout,
  optOutReason,
];
