#!/usr/bin/env node
/** Owns process I/O and resolves CLI paths before calling the library. */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { escapeReportField, formatText, runDoctor } from './doctor.js';

const usage = `Usage: standards-doctor [dir] [--sarif <file>]

Checks the monorepo at dir (default: the current folder) against the shared project standards.

Options:
  --sarif <file>  Also write the findings as SARIF 2.1.0 to <file>.
  -h, --help      Show this help.

Exits 1 when any finding is an error, 2 on invalid usage or an operational error.`;

/** Maps usage and operational errors to a single diagnostic and exit status. */
function main(): number {
  try {
    return run();
  } catch (error) {
    console.error(
      `doctor: ${escapeReportField(error instanceof Error ? error.message : String(error))}`,
    );
    return 2;
  }
}

/** Runs the command; failures are reported by the CLI boundary. */
function run(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { sarif: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help === true) {
    console.log(usage);
    return 0;
  }
  const dir = positionals[0];
  if (positionals.length > 1 || dir === '') {
    console.error(usage);
    return 2;
  }
  const report = runDoctor(resolve(process.cwd(), dir ?? '.'));
  if (values.sarif !== undefined) {
    writeFileSync(values.sarif, `${JSON.stringify(report.log, null, 2)}\n`);
  }
  console.log(formatText(report.results));
  return report.failed ? 1 : 0;
}

process.exitCode = main();
