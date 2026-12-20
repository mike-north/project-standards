/** Runs standards checks and translates their findings into report formats. */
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

/** Convert findings and their uniquely identified rules into a portable SARIF log. */
export function serializeSarif(
  findings: readonly DoctorFinding[],
  checks: readonly Check[] = defaultChecks,
): Log {
  return createLog(findings, describeRules(checks));
}

/** Rule IDs identify a single definition in SARIF and a single check for opt-outs. */
function describeRules(checks: readonly Check[]): ReportingDescriptor[] {
  const ids = new Set<string>();
  return checks.map((check) => {
    if (check.id.trim() === '') throw new Error('Check ID must not be blank');
    if (ids.has(check.id)) throw new Error(`Duplicate check ID: ${check.id}`);
    ids.add(check.id);
    return toRule(check);
  });
}

/** Assemble a single scan using the validated rule definitions. */
function createLog(findings: readonly DoctorFinding[], rules: ReportingDescriptor[]): Log {
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: { driver: { name: toolName, rules } },
        results: findings.map(toResult),
        originalUriBaseIds: { '%SRCROOT%': { description: { text: 'Root of the checked repo.' } } },
      },
    ],
  };
}

/** Runs the checks against an already loaded workspace. */
export function runChecks(workspace: Workspace, options: DoctorOptions = {}): DoctorReport {
  const checks = options.checks ?? defaultChecks;
  const rules = describeRules(checks);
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
  const log = createLog(findings, rules);
  const results = log.runs[0]?.results ?? [];
  return {
    findings,
    results,
    log,
    failed: findings.some((finding) => finding.severity === 'error'),
  };
}

/** Checks the monorepo at an absolute root, independent of the working directory. */
export function runDoctor(rootDir: string, options: DoctorOptions = {}): DoctorReport {
  return runChecks(loadWorkspace(rootDir), options);
}

/** Preserve visible text while keeping embedded controls from changing report layout. */
export function escapeReportField(value: string): string {
  return value.replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu, (char) =>
    char === '\n' || char === '\r' || char === '\t'
      ? JSON.stringify(char).slice(1, -1)
      : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Renders text from SARIF results so the two representations cannot drift. */
export function formatText(results: readonly Result[]): string {
  if (results.length === 0) return 'doctor: no drift found';
  const lines = results.map((r) => {
    const mark = r.level === 'error' ? '✖' : '⚠';
    const uri = r.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '';
    const file = uri.split('/').map(decodeURIComponent).join('/');
    return `${mark} [${escapeReportField(r.ruleId ?? 'unknown')}] ${escapeReportField(file)}\n    ${escapeReportField(r.message.text ?? '')}`;
  });
  const errors = results.filter((r) => r.level === 'error').length;
  const warnings = results.length - errors;
  return `${lines.join('\n')}\n\ndoctor: ${errors} error(s), ${warnings} warning(s)`;
}
