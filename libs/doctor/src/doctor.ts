/** Runs standards checks and translates their findings into report formats. */
import { resolve } from 'node:path';

import type { Log, ReportingDescriptor, Result } from 'sarif';

import type { Check, Finding } from './check.js';
import { checks as defaultChecks } from './checks/index.js';
import { loadWorkspace, type OptOut, type Workspace } from './workspace.js';

/** Options for {@link runDoctor}. */
export interface DoctorOptions {
  /** Checks to run. Defaults to every built-in check. */
  readonly checks?: readonly Check[];
}

/** What a doctor run found. */
export interface DoctorReport {
  /** Findings after applying valid opt-outs, independent of output format. */
  readonly findings: readonly DoctorFinding[];
  /** One SARIF result per finding that no opt-out covers. */
  readonly results: readonly Result[];
  /** The full SARIF log, ready to write to a file or upload to code scanning. */
  readonly log: Log;
  /** Whether any result is an error. */
  readonly failed: boolean;
}

/** A reported violation with a stable rule identity and a repo-relative location. */
export interface DoctorFinding {
  /** Stable identifier shared with the check and its opt-outs. */
  readonly ruleId: string;
  /** Error findings make the report fail; warnings do not. */
  readonly severity: 'error' | 'warning';
  /** Explanation of the drift and its remedy. */
  readonly message: string;
  /** Repository-relative path to the affected file. */
  readonly location: { readonly file: string };
  /** Package identity used to apply scoped opt-outs, when available. */
  readonly packageName?: string;
}

const toolName = 'standards-doctor';

/** The opt-out check can't be opted out of, or a reasonless opt-out could hide itself. */
const covers = (optOut: OptOut, check: Check, finding: Finding): boolean =>
  check.id !== 'opt-out-reason' &&
  optOut.rule === check.id &&
  typeof optOut.reason === 'string' &&
  optOut.reason.trim() !== '' &&
  (optOut.package === undefined || optOut.package === finding.packageName);

const toResult = (finding: DoctorFinding): Result => ({
  ruleId: finding.ruleId,
  level: finding.severity,
  message: { text: finding.message },
  locations: [
    {
      physicalLocation: {
        artifactLocation: {
          uri: finding.location.file.split('/').map(encodeURIComponent).join('/'),
          uriBaseId: '%SRCROOT%',
        },
      },
    },
  ],
});

const toRule = (check: Check): ReportingDescriptor => ({
  id: check.id,
  shortDescription: { text: check.description },
  defaultConfiguration: { level: check.level },
});

/** Convert findings and their rule definitions into a portable SARIF log. */
export function serializeSarif(
  findings: readonly DoctorFinding[],
  checks: readonly Check[] = defaultChecks,
): Log {
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: { driver: { name: toolName, rules: checks.map(toRule) } },
        results: findings.map(toResult),
        originalUriBaseIds: { '%SRCROOT%': { description: { text: 'Root of the checked repo.' } } },
      },
    ],
  };
}

/** Runs the checks against an already loaded workspace. */
export function runChecks(workspace: Workspace, options: DoctorOptions = {}): DoctorReport {
  const checks = options.checks ?? defaultChecks;
  const optOuts = workspace.rootManifest.standards?.optOuts ?? [];
  const findings = checks.flatMap((check) =>
    check
      .run(workspace)
      .filter((finding) => !optOuts.some((o) => covers(o, check, finding)))
      .map((finding): DoctorFinding => ({
        ruleId: check.id,
        severity: check.level,
        message: finding.message,
        location: { file: finding.file },
        ...(finding.packageName === undefined ? {} : { packageName: finding.packageName }),
      })),
  );
  const log = serializeSarif(findings, checks);
  const results = log.runs[0]?.results ?? [];
  return {
    findings,
    results,
    log,
    failed: findings.some((finding) => finding.severity === 'error'),
  };
}

/** Checks the monorepo at `rootDir` against the standards. */
export function runDoctor(rootDir: string, options: DoctorOptions = {}): DoctorReport {
  return runChecks(loadWorkspace(resolve(rootDir)), options);
}

/** Renders text from SARIF results so the two representations cannot drift. */
export function formatText(results: readonly Result[]): string {
  if (results.length === 0) return 'doctor: no drift found';
  const lines = results.map((r) => {
    const mark = r.level === 'error' ? '✖' : '⚠';
    const uri = r.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '';
    const file = uri.split('/').map(decodeURIComponent).join('/');
    return `${mark} [${r.ruleId ?? 'unknown'}] ${file}\n    ${r.message.text ?? ''}`;
  });
  const errors = results.filter((r) => r.level === 'error').length;
  const warnings = results.length - errors;
  return `${lines.join('\n')}\n\ndoctor: ${errors} error(s), ${warnings} warning(s)`;
}
