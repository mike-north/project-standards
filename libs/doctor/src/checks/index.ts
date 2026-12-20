/** Defines the shared rule inventory and report order. */
import type { Check } from '../check.js';
import { noTsup, optOutReason, packageLayout } from './packages.js';
import { noLerna, packageManager, pnpmWorkspace, workspaceFolders } from './repo.js';

/** Freeze both levels so a consumer cannot change the defaults for subsequent runs. */
export const checks: readonly Check[] = Object.freeze([
  pnpmWorkspace,
  packageManager,
  workspaceFolders,
  noLerna,
  noTsup,
  packageLayout,
  optOutReason,
].map((check) => Object.freeze(check)));
