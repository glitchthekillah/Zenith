// npm run release: publishes v<version> with everything in dist/ for this version and release-notes/v<version>.md.
// The files go to the release-files branch under v<version>/, then the tag is pushed; GitHub (publish.yml) makes the release.
// Push your commit first: the release is made from what's on GitHub.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `v${version}`, out = path.join(root, 'dist'), notes = path.join(root, 'release-notes', `${tag}.md`);
const files = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.includes(version) || f === 'latest.json') : [];
if (!files.length) { console.error(`Nothing for ${version} in dist/. Run npm run dist first.`); process.exit(1); }
if (!fs.existsSync(notes)) { console.error(`Write the description first: release-notes/${tag}.md`); process.exit(1); }
const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const remote = git(['remote', 'get-url', 'origin']);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-release-'));
fs.mkdirSync(path.join(tmp, tag));
for (const f of files) fs.copyFileSync(path.join(out, f), path.join(tmp, tag, f));
git(['init', '-q', '-b', 'release-files'], tmp);
git(['config', 'user.name', git(['config', 'user.name'])], tmp);
git(['config', 'user.email', git(['config', 'user.email'])], tmp);
git(['add', '-A'], tmp);
git(['commit', '-q', '-m', `Release files for ${tag}`], tmp);
git(['push', '-q', '--force', remote, 'release-files'], tmp);
fs.rmSync(tmp, { recursive: true, force: true });
try { git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`]); } catch { git(['tag', tag]); }
git(['push', '-q', 'origin', tag]);
console.log(`\nSent ${files.join(', ')}. GitHub publishes ${tag} in about a minute.`);
