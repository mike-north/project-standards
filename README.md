# project-standards

Shared standards for Mike North's TypeScript monorepos: shared config and the `doctor` command that checks a repo against them.

## Packages

| Package | What it does |
| --- | --- |
| [`@mike-north/standards-doctor`](libs/doctor) | Reports where a monorepo drifts from the standards, as text or SARIF. |

## Doctor library

The package exports its ESM API and TypeScript declarations at `@mike-north/standards-doctor`; its package metadata is available at `@mike-north/standards-doctor/package.json`. Node versions ^22.18.0, ^24.11.0, and >=26 are supported.

```ts
import { runDoctor, serializeSarif } from '@mike-north/standards-doctor';

const report = runDoctor('/path/to/repo');
for (const finding of report.findings) {
  console.log(finding.ruleId, finding.severity, finding.location.file, finding.message);
}
const sarif = serializeSarif(report.findings);
```

`runDoctor(root, options?)` reads the specified repository and returns findings, an error flag, and SARIF results and log. It does not write files or print. Input and filesystem errors throw. Finding paths are forward-slash-separated and relative to the root; `packageName` is present when the finding identifies a named package. `serializeSarif(findings, checks?)` returns a SARIF 2.1.0 log, using the built-in rule definitions by default. Supply the same custom checks used for a run when serializing custom findings. `checks`, `runChecks`, `loadWorkspace`, and `formatText` are also exported, along with their TypeScript types. `formatText` accepts the SARIF results in `report.results`.

The built-in rule IDs are stable:

| Rule | Requirement |
| --- | --- |
| `pnpm-workspace` | A root pnpm-workspace.yaml exists. |
| `package-manager` | The root manifest pins a pnpm version. |
| `workspace-folders` | Workspace packages live under libs/ or apps/. |
| `no-lerna` | The root does not use Lerna. |
| `no-tsup` | Root and workspace packages do not use tsup. |
| `package-layout` | Workspace packages have src/ and tests/ directories. |
| `opt-out-reason` | Each root standards opt-out provides a nonblank reason. |

All built-in findings are errors. Root `package.json` may specify `standards.optOuts` entries with a `rule`, a nonblank `reason`, and optionally a `package` name. An entry without a package applies across the repo; the opt-out reason rule itself cannot be suppressed.

The `standards-doctor [dir] [--sarif file]` command prints a text report and optionally writes SARIF. It exits 0 for a clean report, 1 for errors, and 2 for invalid usage or an operational failure.
