#!/usr/bin/env node
/**
 * iOS release: pick the version, commit + tag it, then build and submit to TestFlight.
 *
 *   pnpm release:ios            # build + submit
 *   pnpm release:ios --dry-run  # only print the version it would use
 *
 * Versioning (expo.version in app.json; runtimeVersion policy appVersion, so every
 * version is its own OTA runtime):
 * - Only a change that needs a new build (native module, Expo SDK, native config)
 *   bumps the minor version, in the commit that makes it (`pnpm version:minor`);
 *   its first release ships that version as is. Everything else, features
 *   included, goes out with `eas update` and keeps the version (docs/IOS.md).
 * - Releasing a version that already shipped (git tag ios-v<version> exists) bumps
 *   the patch first: 1.2.0 → 1.2.1.
 * The build number is separate and auto-incremented by EAS (eas.json autoIncrement).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appJsonPath = path.join(appDir, 'app.json');
const dryRun = process.argv.includes('--dry-run');
const bumpOnly = process.argv.find((a) => ['major', 'minor', 'patch'].includes(a));

const git = (...args) => execFileSync('git', args, { cwd: appDir, encoding: 'utf8' }).trim();
const tagFor = (v) => `ios-v${v}`;
const tagExists = (v) => git('tag', '--list', tagFor(v)) !== '';

function bump(version, part) {
  const [major, minor, patch] = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function setVersion(version) {
  const raw = readFileSync(appJsonPath, 'utf8');
  const json = JSON.parse(raw);
  json.expo.version = version;
  writeFileSync(appJsonPath, `${JSON.stringify(json, null, 2)}\n`);
}

const current = JSON.parse(readFileSync(appJsonPath, 'utf8')).expo.version;

// `pnpm version:minor` etc.: just bump app.json (commit it with the native change).
if (bumpOnly) {
  const next = bump(current, bumpOnly);
  setVersion(next);
  console.log(`app.json version ${current} → ${next}`);
  process.exit(0);
}

const version = tagExists(current) ? bump(current, 'patch') : current;
console.log(
  version === current
    ? `Releasing ${version} (not released yet).`
    : `${current} already released (tag ${tagFor(current)}); releasing ${version}.`,
);
if (dryRun) process.exit(0);

if (git('status', '--porcelain') !== '') {
  console.error('Working tree is not clean: commit or stash first, so the build matches a commit.');
  process.exit(1);
}

if (version !== current) {
  setVersion(version);
  git('add', appJsonPath);
  git('commit', '-m', `iOS: release ${version}`);
}

execFileSync(
  'eas',
  ['build', '--profile', 'production', '--platform', 'ios', '--auto-submit', '--non-interactive'],
  { cwd: appDir, stdio: 'inherit' },
);

git('tag', tagFor(version));
console.log(`Tagged ${tagFor(version)}. Push with: git push origin main --tags`);
