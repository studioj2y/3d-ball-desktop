import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAutoBlock, spliceAutoBlock } from '../scripts/update_handoff.mjs';

test('spliceAutoBlock replaces only AUTO region, preserves manual notes, and is idempotent', () => {
  const initial = [
    '# HANDOFF',
    '<!-- AUTO:START -->',
    'old stale metadata',
    '<!-- AUTO:END -->',
    '',
    '## 手动进度记录',
    '- 这一段人工内容必须原样保留',
  ].join('\n');

  const auto = renderAutoBlock({
    branch: 'main',
    headShort: 'abc1234',
    headDate: '2026-12-23 16:00:00 +0800',
    demoTag: 'demo-v0.1.0',
    recentCommits: ['abc1234 feat: test', 'def5678 fix: prev'],
    testSummary: '145/145 pass',
    updatedAt: '2026-12-23T08:00:00Z',
  });

  const updated = spliceAutoBlock(initial, auto);
  assert.match(updated, /`abc1234`/);
  assert.match(updated, /`demo-v0\.1\.0`/);
  assert.match(updated, /145\/145 pass/);
  assert.match(updated, /- 这一段人工内容必须原样保留/);
  assert.doesNotMatch(updated, /old stale metadata/);

  // Idempotent on repeated splice
  assert.equal(spliceAutoBlock(updated, auto), updated);
});

test('renderAutoBlock handles missing demoTag gracefully without throwing', () => {
  const auto = renderAutoBlock({
    branch: 'main',
    headShort: '111aaaa',
    headDate: '2026-12-23',
    demoTag: '',
    recentCommits: [],
    testSummary: '',
    updatedAt: '2026-12-23T08:00:00Z',
  });
  assert.match(auto, /尚未打标/);
});

test('spliceAutoBlock throws when AUTO markers are missing or inverted', () => {
  assert.throws(() => spliceAutoBlock('# no markers', 'x'), /AUTO:START/);
  assert.throws(() => spliceAutoBlock('<!-- AUTO:END -->\n<!-- AUTO:START -->', 'x'), /AUTO:START/);
});
