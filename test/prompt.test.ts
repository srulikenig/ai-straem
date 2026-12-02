import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeSystemPrompt, DEFAULT_GLOBAL_PROMPT, DEFAULT_OFF_SCRIPT, identityOf, openingNudge } from '../src/agent/prompt.js';
import type { Contact, User } from '../src/db.js';

const owner: User = {
  id: 1,
  email: 'a@b.c',
  name: 'ישראל',
  role: 'user',
  active: true,
  passwordHash: '',
  channelKey: 'k',
  channelSecret: 's',
  instructions: 'שאל מה המתקשר רוצה למסור.',
  greeting: 'שלום, הגעתם לשירות ההודעות של ישראל',
  greetByName: true,
  notifyEmail: '',
  voice: 'Charon',
  knowledge: '',
  offScript: '',
  identity: '',
  createdAt: '',
};
const contact: Contact = { id: 1, userId: 1, name: 'שלמה', phone: '0501234567', notes: 'ספק' };

test('global rules come before the owner instructions and are declared binding', () => {
  const p = composeSystemPrompt('כלל גלובלי', owner, { caller: '0501234567', contact: null });
  assert.ok(p.indexOf('כלל גלובלי') < p.indexOf('שאל מה המתקשר רוצה למסור.'));
  assert.match(p, /הכללים שלמעלה גוברים תמיד/);
  assert.match(p, /0501234567/);
});

test('voice gender sets the grammatical gender', () => {
  assert.match(composeSystemPrompt('g', owner, { caller: null, contact: null }), /לשון זכר/);
  assert.match(composeSystemPrompt('g', { ...owner, voice: 'Kore' }, { caller: null, contact: null }), /לשון נקבה/);
});

test('a known contact is named only when the owner allows it', () => {
  const ctx = { caller: contact.phone, contact };
  assert.match(openingNudge(owner, ctx), /בשמו \(שלמה\)/);
  assert.match(composeSystemPrompt('g', owner, ctx), /אפשר לפנות אליו בשמו/);

  const quiet = { ...owner, greetByName: false };
  assert.doesNotMatch(openingNudge(quiet, ctx), /שלמה/);
  assert.match(composeSystemPrompt('g', quiet, ctx), /אל תפנה אליו בשמו/);
});

test('the greeting is spoken when set, otherwise the instructions decide', () => {
  assert.match(openingNudge(owner, { caller: null, contact: null }), /שלום, הגעתם לשירות ההודעות של ישראל/);
  assert.match(openingNudge({ ...owner, greeting: '' }, { caller: null, contact: null }), /לפי ההנחיות/);
});

test('the bot is only the owner\'s personal assistant, in the voice\'s gender', () => {
  assert.equal(identityOf(owner), 'העוזר האישי של ישראל');
  assert.equal(identityOf({ ...owner, voice: 'Kore' }), 'העוזרת האישית של ישראל');
  assert.equal(identityOf({ ...owner, identity: ' המזכירות של המשרד ' }), 'המזכירות של המשרד');
  const p = composeSystemPrompt('g', owner, { caller: null, contact: null });
  assert.match(p, /ענה רק: "אני העוזר האישי של ישראל"/);
  assert.match(p, /לעולם אל תאמר שאתה בן אדם/);
});

test('anything outside the script gets the refusal line, the owner\'s own when set', () => {
  const ctx = { caller: null, contact: null };
  assert.ok(composeSystemPrompt('g', owner, ctx).includes(`אמור רק: "${DEFAULT_OFF_SCRIPT}"`));
  const custom = composeSystemPrompt('g', { ...owner, offScript: 'בזה לא אוכל לעזור.' }, ctx);
  assert.ok(custom.includes('אמור רק: "בזה לא אוכל לעזור."'));
  assert.ok(!custom.includes(DEFAULT_OFF_SCRIPT));
});

test('only information the owner wrote may be given, and none when nothing was written', () => {
  const ctx = { caller: null, contact: null };
  assert.match(composeSystemPrompt('g', owner, ctx), /לא הוגדר מידע\. אל תמסור למתקשר שום מידע/);
  const p = composeSystemPrompt('g', { ...owner, knowledge: 'שעות פעילות: 9 עד 17.' }, ctx);
  assert.match(p, /המידע היחיד שמותר לך למסור/);
  assert.ok(p.indexOf('שאל מה המתקשר רוצה למסור.') < p.indexOf('שעות פעילות: 9 עד 17.'));
});

test('the boundaries hold even under an old saved set of rules', () => {
  const p = composeSystemPrompt('כללים ישנים בלי שום גבול', owner, { caller: null, contact: null });
  assert.match(p, /גבולות \(קבועים/);
  assert.ok(p.indexOf('כללים ישנים') < p.indexOf('גבולות (קבועים'));
  assert.match(DEFAULT_GLOBAL_PROMPT, /כל מה שלא הוגדר שם — אסור/);
});
