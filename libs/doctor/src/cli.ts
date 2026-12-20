#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { formatText, runDoctor } from './doctor.js';

const usage = `Usage: standards-doctor [dir] [--sarif <file>]

Checks the monorepo at dir (default: the current folder) against the shared project standards.

Options:
  --sarif <file>  Also write the findings as SARIF 2.1.0 to <file>.
  -h, --help      Show this help.

Exits 1 when any finding is an error, 2 on invalid usage or an operational error.`;

function main(): number {
  try {
    return run();
  } catch (error) {
    console.error(
      `doctor: ${error instanceof Error ? error.message.replace(/\s*\n\s*/g, ' ') : String(error)}`,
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
  if (positionals.length > 1) {
    console.error(usage);
    return 2;
  }
  const report = runDoctor(positionals[0] ?? process.cwd());
  console.log(formatText(report.results));
  if (values.sarif !== undefined) {
    writeFileSync(values.sarif, `${JSON.stringify(report.log, null, 2)}\n`);
  }
  return report.failed ? 1 : 0;
}

process.exitCode = main();
