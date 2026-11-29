import assert from 'node:assert/strict';
import test from 'node:test';
import { Webhook } from 'svix';
import {
  buildWelcomeMessage,
  formatFrom,
  listUnsubscribeHeaders,
  readLearnMailConfig,
  sendLearnWelcome,
  WELCOME_SUBJECT,
  welcomeIdempotencyKey,
} from './mail';
import { applySuppressionPlans, isMissingSuppressionColumn, suppressionPlans } from './suppress';
import { parseUnsubscribePost } from './unsubscribe-request';

const TOKEN = 'ab'.repeat(32);
const SECRET = 'whsec_' + Buffer.from('learn-mail-test-secret').toString('base64');

test('welcome idempotency key is subscriber id plus welcome', () => {
  assert.equal(welcomeIdempotencyKey('sub-1'), 'sub-1/welcome');
});

test('from address gets the SHIJO.AI display name when the env value is bare', () => {
  assert.equal(formatFrom('learn@shijo.ai'), 'SHIJO.AI <learn@shijo.ai>');
  assert.equal(formatFrom('SHIJO.AI <learn@shijo.ai>'), 'SHIJO.AI <learn@shijo.ai>');
});

test('welcome message has the lesson, the check, the $79 note, and the page unsubscribe link', () => {
  const message = buildWelcomeMessage({
    name: null,
    token: TOKEN,
    postalAddress: '5080 Spectrum Drive\nAddison, TX 75001',
  });
  assert.equal(message.subject, WELCOME_SUBJECT);
  assert.match(message.text, /https:\/\/learn\.shijo\.ai\n/);
  assert.match(message.text, /https:\/\/shijo\.ai\/geo/);
  assert.match(message.text, /\$79 SHIJO\.AI course/);
  assert.match(message.text, /not open yet/);
  assert.match(message.text, /no checkout today/);
  assert.match(message.text, /does not promise that any answer engine will name your business/);
  assert.match(message.text, new RegExp(`https://learn\\.shijo\\.ai/unsubscribe\\?token=${TOKEN}`));
  assert.match(message.text, /5080 Spectrum Drive/);
  assert.doesNotMatch(message.text, /SHIRO Technologies/);
  assert.doesNotMatch(message.text, /Claude|Anthropic|OpenAI|ChatGPT/);
  assert.doesNotMatch(message.text, /hurry|countdown|limited time/i);
  assert.match(message.html, /https:\/\/learn\.shijo\.ai/);
});

test('list-unsubscribe header is the one-click API plus mailto, with the post header', () => {
  const message = buildWelcomeMessage({ name: 'Ada', token: TOKEN, postalAddress: 'Line' });
  const headers = listUnsubscribeHeaders(message.oneClickUrl, 'SHIJO.AI <learn@shijo.ai>');
  assert.equal(
    headers['List-Unsubscribe'],
    `<https://learn.shijo.ai/api/learn/unsubscribe?token=${TOKEN}>, <mailto:learn@shijo.ai?subject=unsubscribe>`
  );
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(message.text, /^Hello Ada,/);
});

test('missing key skips the send and does not call fetch', async () => {
  let called = false;
  const result = await sendLearnWelcome(
    { subscriberId: 'id-1', to: 'person@example.com', name: null, token: TOKEN },
    {
      env: {},
      fetchImpl: async () => {
        called = true;
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(result.sent, false);
  assert.deepEqual(result.skipped?.sort(), [
    'LEARN_MAIL_FROM',
    'LEARN_MAIL_POSTAL_ADDRESS',
    'LEARN_MAIL_REPLY_TO',
    'LEARN_RESEND_API_KEY',
  ]);
  assert.equal(called, false);
  assert.equal('missing' in readLearnMailConfig({ LEARN_MAIL_POSTAL_ADDRESS: '' }), true);
});

test('send posts the idempotency key and both unsubscribe headers', async () => {
  let seen: { idempotency: string | null; body: Record<string, unknown> } | null = null;
  const result = await sendLearnWelcome(
    { subscriberId: 'id-9', to: 'person@example.com', name: null, token: TOKEN },
    {
      env: {
        LEARN_RESEND_API_KEY: 're_test_not_real',
        LEARN_MAIL_FROM: 'learn@shijo.ai',
        LEARN_MAIL_REPLY_TO: 'learn@shijo.ai',
        LEARN_MAIL_POSTAL_ADDRESS: '5080 Spectrum Drive, Addison, TX 75001',
      },
      fetchImpl: async (_url, init) => {
        const headers = new Headers(init?.headers);
        seen = {
          idempotency: headers.get('Idempotency-Key'),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        };
        return new Response('{"id":"email_1"}', { status: 200 });
      },
    }
  );
  assert.equal(result.sent, true);
  if (!seen) throw new Error('fetch was not called');
  assert.equal(seen.idempotency, 'id-9/welcome');
  assert.equal(seen.body.from, 'SHIJO.AI <learn@shijo.ai>');
  assert.equal(seen.body.reply_to, 'learn@shijo.ai');
  assert.equal(seen.body.subject, WELCOME_SUBJECT);
  const headers = seen.body.headers as Record<string, string>;
  assert.match(headers['List-Unsubscribe'], /\/api\/learn\/unsubscribe\?token=/);
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(String(seen.body.text), /Unsubscribe:/);
});

test('svix signature accepts a signed payload and rejects a bad one', () => {
  const payload = JSON.stringify({
    type: 'email.bounced',
    data: { to: ['person@example.com'] },
  });
  const wh = new Webhook(SECRET);
  const id = 'msg_test_1';
  const timestamp = new Date();
  const signature = wh.sign(id, timestamp, payload);
  const headers = {
    'svix-id': id,
    'svix-timestamp': String(Math.floor(timestamp.getTime() / 1000)),
    'svix-signature': signature,
  };
  assert.doesNotThrow(() => wh.verify(payload, headers));
  assert.throws(() => wh.verify(payload, { ...headers, 'svix-signature': 'v1,bad' }));
});

test('suppression plans cover bounce, complaint, suppressed, and suppression.added only', () => {
  assert.deepEqual(
    suppressionPlans({ type: 'email.bounced', data: { to: ['Ada@Example.com'] } }),
    [{ email: 'ada@example.com', reason: 'bounce' }]
  );
  assert.deepEqual(
    suppressionPlans({ type: 'email.complained', data: { to: ['ada@example.com'] } }),
    [{ email: 'ada@example.com', reason: 'complaint' }]
  );
  assert.deepEqual(
    suppressionPlans({ type: 'email.suppressed', data: { to: ['ada@example.com'] } }),
    [{ email: 'ada@example.com', reason: 'suppressed' }]
  );
  assert.deepEqual(
    suppressionPlans({ type: 'suppression.added', data: { email: 'ada@example.com', reason: 'hard_bounce' } }),
    [{ email: 'ada@example.com', reason: 'hard_bounce' }]
  );
  assert.deepEqual(suppressionPlans({ type: 'email.delivered', data: { to: ['ada@example.com'] } }), []);
  assert.deepEqual(suppressionPlans({ type: 'contact.updated', data: { email: 'ada@example.com' } }), []);
  assert.deepEqual(suppressionPlans({ type: 'suppression.removed', data: { email: 'ada@example.com' } }), []);
});

test('suppression update is repeatable and falls back when the new columns are missing', async () => {
  const full: string[] = [];
  await applySuppressionPlans([{ email: 'ada@example.com', reason: 'bounce' }], {
    markFull: async (email) => {
      full.push(email);
    },
    markUnsubscribed: async () => {
      throw new Error('should not fallback');
    },
  });
  await applySuppressionPlans([{ email: 'ada@example.com', reason: 'bounce' }], {
    markFull: async (email) => {
      full.push(email);
    },
    markUnsubscribed: async () => {
      throw new Error('should not fallback');
    },
  });
  assert.deepEqual(full, ['ada@example.com', 'ada@example.com']);

  const fallback: string[] = [];
  await applySuppressionPlans([{ email: 'ada@example.com', reason: 'complaint' }], {
    markFull: async () => {
      const err = new Error('column suppressed_at does not exist') as Error & { code?: string };
      err.code = '42703';
      throw err;
    },
    markUnsubscribed: async (email) => {
      fallback.push(email);
    },
  });
  assert.deepEqual(fallback, ['ada@example.com']);
  assert.equal(isMissingSuppressionColumn({ cause: { code: '42703' } }), true);
});

test('email alone is rejected and a one-click POST uses the query token', () => {
  assert.deepEqual(
    parseUnsubscribePost({
      contentType: 'application/json',
      rawBody: JSON.stringify({ email: 'person@example.com' }),
      queryToken: null,
    }),
    { action: 'reject' }
  );
  assert.deepEqual(
    parseUnsubscribePost({
      contentType: 'application/x-www-form-urlencoded',
      rawBody: 'List-Unsubscribe=One-Click',
      queryToken: TOKEN,
    }),
    { action: 'unsubscribe', token: TOKEN, oneClick: true }
  );
  assert.deepEqual(
    parseUnsubscribePost({
      contentType: 'application/x-www-form-urlencoded',
      rawBody: 'List-Unsubscribe=One-Click',
      queryToken: 'nope',
    }),
    { action: 'generic' }
  );
  assert.equal(
    parseUnsubscribePost({
      contentType: 'application/json',
      rawBody: JSON.stringify({ token: 'nope', email: 'person@example.com' }),
      queryToken: null,
    }).action,
    'generic'
  );
});
