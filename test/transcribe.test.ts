import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['AUTH_SECRET'] ??= 'x';
process.env['MODE'] = 'echo';
const { cleanSummary, parseTurns } = await import('../src/agent/transcribe.js');

test('well-formed turns are kept, trimmed, and empty ones dropped', () => {
  assert.deepEqual(
    parseTurns(JSON.stringify([
      { role: 'bot', text: ' שלום ' },
      { role: 'caller', text: 'שיחזרו אליי.' },
      { role: 'caller', text: '  ' },
    ])),
    [
      { role: 'bot', text: 'שלום' },
      { role: 'caller', text: 'שיחזרו אליי.' },
    ],
  );
});

test('anything else means "keep the live transcript"', () => {
  assert.equal(parseTurns(undefined), null);
  assert.equal(parseTurns('not json'), null);
  assert.equal(parseTurns('[]'), null);
  assert.equal(parseTurns(JSON.stringify([{ role: 'narrator', text: 'x' }])), null);
  assert.equal(parseTurns(JSON.stringify({ role: 'bot', text: 'x' })), null);
});

test('a summary is cut down to a bare headline', () => {
  assert.equal(cleanSummary('תיאום פגישה'), 'תיאום פגישה');
  assert.equal(cleanSummary(' "בקשת חזרה". \nהסבר: המתקשר ביקש'), 'בקשת חזרה');
  assert.equal(cleanSummary('סיכום: בירור חשבונית'), 'בירור חשבונית');
  assert.equal(cleanSummary('המתקשר ביקש שיחזרו אליו בהקדם האפשרי'), 'המתקשר ביקש שיחזרו');
  assert.equal(cleanSummary('בקשת דו"ח'), 'בקשת דו"ח');
  assert.equal(cleanSummary(undefined), null);
  assert.equal(cleanSummary(' \n "" '), null);
});
