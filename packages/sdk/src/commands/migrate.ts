import { migrateV1Package } from '../engine-functions/migrate-v1.ts';
import { formatToolchainReport, migrateToolchain } from '../migrate/toolchain.ts';

const USAGE =
  'Usage: s2s migrate engine-functions [plugin-dir] [--force]\n' +
  '       s2s migrate toolchain [dir] [--dry-run]';

/** `s2s migrate <what>`: one-shot conversions of an existing project to the current SDK. */
export async function run(argv: string[]): Promise<void> {
  if (argv[0] === 'toolchain') return runToolchain(argv.slice(1));
  if (argv[0] === 'engine-functions') return runEngineFunctions(argv);
  throw new Error(USAGE);
}

/** Analyze the complete v1 declaration and source references before publishing v2 authoring. */
function runEngineFunctions(argv: string[]): void {
  const force = argv.includes('--force');
  const args = argv.filter(a => a !== '--force');
  if (args.length > 2 || args.some(a => a.startsWith('-'))) throw new Error(USAGE);
  const report = migrateV1Package(args[1] ?? process.cwd(), { force });
  const { output: _output, ...publicReport } = report;
  console.log(JSON.stringify(publicReport, null, 2));
  if (report.ambiguities.length) process.exitCode = 1;
}

/** Move a project's own tooling files (ESLint config, tsconfig, devDependencies) to oxlint and
 *  TypeScript 7. Prints every change; `--dry-run` prints them without writing. */
function runToolchain(argv: string[]): void {
  const dryRun = argv.includes('--dry-run');
  const args = argv.filter(a => a !== '--dry-run');
  if (args.length > 1 || args.some(a => a.startsWith('-'))) throw new Error(USAGE);
  console.log(formatToolchainReport(migrateToolchain(args[0] ?? process.cwd(), { dryRun })));
}
