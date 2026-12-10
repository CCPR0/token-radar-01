// Token Radar entry point.
//
// Reads one sealed DefiLlama snapshot, ranks its genuine pre-token protocols with
// the radar-2 model, and writes everything the bounty scores into an output
// directory:
//
//   board.json     the ranked board, 198 rows, strongest implied value first
//   data.js        the dashboard's data, as window.RADAR
//   dashboard/     the page, copied from the repository
//   screenshots/   the page's screenshots, copied from the repository
//   dossier.json   the dossier buildDossier writes from dashboard/ and
//                  screenshots/, byte for byte what the scorer compares
//
// Usage, from the repository root:
//
//   node main.ts [--input <snapshot.json or a directory holding one>]
//
// The snapshot defaults to /input/snapshot.json. The output directory comes
// from MAKEFUN_OUTPUT_DIR and defaults to /output. Node 22, standard library
// only; there is nothing to install and nothing to build.

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildRadar } from './lib/model.ts';
import type { Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The repository root: this file sits in it, next to dashboard/ and vendor/. */
const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

const DEFAULT_INPUT = '/input/snapshot.json';
const DEFAULT_OUTPUT = '/output';
const DOSSIER_TEXT_MAX_BYTES = 65536;

/**
 * The --input flag: a snapshot file, or the directory that holds one.
 * Anything else is the sealed snapshot's own path.
 */
function snapshotPathFromArgs(argv: string[]): string {
  const at = argv.indexOf('--input');
  if (at === -1) return DEFAULT_INPUT;
  const given = argv[at + 1];
  if (given === undefined) throw new Error('main: --input needs a path after it');
  return given;
}

/**
 * Resolve the snapshot path: when it names a directory, the snapshot.json
 * inside it; when it names a file, that file.
 */
function resolveSnapshotPath(given: string): string {
  if (existsSync(given) && lstatSync(given).isDirectory()) return join(given, 'snapshot.json');
  return given;
}

/** The snapshot, read and parsed, with a loud failure when it is not one. */
function readSnapshot(path: string): Snapshot {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as { protocols?: unknown }).protocols) ||
    !Array.isArray((parsed as { watchlist?: unknown }).watchlist)
  ) {
    throw new Error(`main: ${path} is not a snapshot: it needs protocols and a watchlist`);
  }
  return parsed as Snapshot;
}

/** Copy a directory from the repository into the output, replacing what is there. */
function copyIntoOutput(name: 'dashboard' | 'screenshots', outputDir: string): void {
  const from = join(REPO_ROOT, name);
  const to = join(outputDir, name);
  if (!existsSync(from)) throw new Error(`main: the repository has no ${name}/ to copy`);
  cpSync(from, to, { recursive: true });
}

function main(): void {
  const snapshotPath = resolveSnapshotPath(snapshotPathFromArgs(process.argv.slice(2)));
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? DEFAULT_OUTPUT;
  mkdirSync(outputDir, { recursive: true });

  const snapshot = readSnapshot(snapshotPath);
  const { rows, data } = buildRadar(snapshot);

  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows })}\n`, 'utf8');
  writeFileSync(join(outputDir, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`, 'utf8');

  copyIntoOutput('dashboard', outputDir);
  copyIntoOutput('screenshots', outputDir);

  // The dossier is built from what now sits in the output directory, so it is
  // written last, after the page and the screenshots are in place.
  const dossier = buildDossier(outputDir, { text_max_bytes: DOSSIER_TEXT_MAX_BYTES });
  writeFileSync(join(outputDir, 'dossier.json'), dossier);

  const watchlist = new Set(snapshot.watchlist);
  const covered = rows.filter((row) => watchlist.has(row.slug)).length;
  const top = rows.slice(0, 4).map((row) => `${row.name} $${row.implied_value_usd.toLocaleString('en-US')}`);
  console.log(`board: ${rows.length} rows, watchlist ${covered}/${watchlist.size}`);
  console.log(`top: ${top.join(' | ')}`);
  console.log(`output: ${outputDir}`);
}

main();
