import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const AUTO_START = '<!-- AUTO:START -->';
const AUTO_END = '<!-- AUTO:END -->';

function runGit(args, cwd = REPO_ROOT) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

export function renderAutoBlock(meta = {}) {
  const branch = meta.branch || 'main';
  const headShort = meta.headShort || 'unknown';
  const headDate = meta.headDate || 'unknown';
  const demoTag = meta.demoTag ? `\`${meta.demoTag}\`` : '尚未打标（运行 `git tag -a demo-v0.1.0` 锁定）';
  const testSummary = meta.testSummary || '运行 `node --test tests\\*.test.mjs` 验证';
  const updatedAt = meta.updatedAt || new Date().toISOString();
  const commits = Array.isArray(meta.recentCommits) ? meta.recentCommits.filter(Boolean) : [];
  const commitLines = commits.length > 0
    ? commits.map(line => `- \`${line}\``).join('\n')
    : '- （暂无提交记录）';

  return [
    '| 项目状态字段 | 当前值 |',
    '| :--- | :--- |',
    `| 仓库远端 | \`https://github.com/studioj2y/3d-ball-desktop.git\` |`,
    `| 当前分支 | \`${branch}\` |`,
    `| 最新提交 | \`${headShort}\` (${headDate}) |`,
    `| 锁定试玩版 Tag | ${demoTag} |`,
    `| 最近验证结果 | ${testSummary} |`,
    `| 自动刷新时间 (UTC) | \`${updatedAt}\` |`,
    '',
    '### 最近提交记录',
    commitLines,
  ].join('\n');
}

export function spliceAutoBlock(markdown, autoBlock) {
  const startIdx = markdown.indexOf(AUTO_START);
  const endIdx = markdown.indexOf(AUTO_END);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(`Missing or malformed ${AUTO_START} / ${AUTO_END} markers in handoff document`);
  }
  const before = markdown.slice(0, startIdx + AUTO_START.length);
  const after = markdown.slice(endIdx);
  return `${before}\n${autoBlock.trim()}\n${after}`;
}

export function collectGitMeta(cwd = REPO_ROOT, opts = {}) {
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd) || 'main';
  const headShort = runGit(['rev-parse', '--short', 'HEAD'], cwd) || 'unknown';
  const headDate = runGit(['show', '-s', '--format=%ci', 'HEAD'], cwd) || 'unknown';
  const tagsRaw = runGit(['tag', '-l', 'demo-*', '--sort=-creatordate'], cwd);
  const demoTag = opts.demoTag || (tagsRaw ? tagsRaw.split(/\r?\n/)[0].trim() : '');
  const logRaw = runGit(['log', '-n', '8', '--oneline'], cwd);
  const recentCommits = logRaw ? logRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
  return {
    branch,
    headShort,
    headDate,
    demoTag,
    recentCommits,
    testSummary: opts.testSummary || '',
    updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

function parseArgs(argv) {
  const out = { file: path.join(REPO_ROOT, 'HANDOFF.md'), testSummary: '', demoTag: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' && argv[i + 1]) {
      out.file = path.resolve(REPO_ROOT, argv[++i]);
    } else if (a === '--test-summary' && argv[i + 1]) {
      out.testSummary = argv[++i];
    } else if (a === '--demo-tag' && argv[i + 1]) {
      out.demoTag = argv[++i];
    }
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const raw = fs.readFileSync(args.file, 'utf8');
  const meta = collectGitMeta(REPO_ROOT, {
    testSummary: args.testSummary,
    demoTag: args.demoTag,
  });
  const next = spliceAutoBlock(raw, renderAutoBlock(meta));
  fs.writeFileSync(args.file, next, 'utf8');
  console.log(`Updated handoff snapshot: ${args.file} (HEAD=${meta.headShort}, demoTag=${meta.demoTag || 'none'})`);
}
