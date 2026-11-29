import { learnOneClickUnsubscribeUrl, learnUnsubscribeUrl } from './links';

/**
 * Learn mail uses its own Resend key. lib/email.ts already sends product
 * mail with RESEND_API_KEY. A sending-only key for shijo.ai must not replace
 * that key.
 */
export const LEARN_MAIL_ENV = {
  apiKey: 'LEARN_RESEND_API_KEY',
  from: 'LEARN_MAIL_FROM',
  replyTo: 'LEARN_MAIL_REPLY_TO',
  postalAddress: 'LEARN_MAIL_POSTAL_ADDRESS',
} as const;

export const WELCOME_SUBJECT = 'Thanks for starting Module 1';

export type LearnMailConfig = {
  apiKey: string;
  from: string;
  replyTo: string;
  postalAddress: string;
};

type EnvLike = Record<string, string | undefined>;

export function readLearnMailConfig(env: EnvLike): { config: LearnMailConfig } | { missing: string[] } {
  const missing: string[] = [];
  const apiKey = env.LEARN_RESEND_API_KEY?.trim() ?? '';
  const fromRaw = env.LEARN_MAIL_FROM?.trim() ?? '';
  const replyTo = env.LEARN_MAIL_REPLY_TO?.trim() ?? '';
  const postalAddress = env.LEARN_MAIL_POSTAL_ADDRESS?.trim() ?? '';
  if (!apiKey) missing.push(LEARN_MAIL_ENV.apiKey);
  if (!fromRaw) missing.push(LEARN_MAIL_ENV.from);
  if (!replyTo) missing.push(LEARN_MAIL_ENV.replyTo);
  if (!postalAddress) missing.push(LEARN_MAIL_ENV.postalAddress);
  if (missing.length > 0) return { missing };
  return {
    config: {
      apiKey,
      from: formatFrom(fromRaw),
      replyTo,
      postalAddress,
    },
  };
}

/** Bare addresses get the SHIJO.AI display name. A full "Name <addr>" value is kept. */
export function formatFrom(fromRaw: string): string {
  if (fromRaw.includes('<') && fromRaw.includes('>')) return fromRaw;
  return `SHIJO.AI <${fromRaw}>`;
}

export function mailboxAddress(value: string): string | null {
  const wrapped = value.match(/<([^>]+)>/);
  const candidate = (wrapped ? wrapped[1] : value).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) return null;
  return candidate;
}

export function welcomeIdempotencyKey(subscriberId: string): string {
  return `${subscriberId}/welcome`;
}

export function buildWelcomeMessage(input: {
  name: string | null;
  token: string;
  postalAddress: string;
}): { subject: string; text: string; html: string; oneClickUrl: string; pageUrl: string } {
  const pageUrl = learnUnsubscribeUrl(input.token);
  const oneClickUrl = learnOneClickUnsubscribeUrl(input.token);
  const greeting = input.name ? `Hello ${input.name},` : 'Hello,';
  const text = [
    greeting,
    '',
    'Thanks for starting Module 1, Does AI name your business?, on SHIJO.AI.',
    '',
    'The lesson is here:',
    'https://learn.shijo.ai',
    '',
    'The free check is here:',
    'https://shijo.ai/geo',
    '',
    'Modules 2–6 are planned as a $79 SHIJO.AI course. That course is not open yet. There is no checkout today. We will email you when it opens.',
    '',
    'This message does not promise that any answer engine will name your business.',
    '',
    'Unsubscribe:',
    pageUrl,
    '',
    input.postalAddress,
    '',
    'SHIJO.AI',
  ].join('\n');

  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    '<p>Thanks for starting Module 1, Does AI name your business?, on SHIJO.AI.</p>',
    '<p>The lesson is here:<br><a href="https://learn.shijo.ai">https://learn.shijo.ai</a></p>',
    '<p>The free check is here:<br><a href="https://shijo.ai/geo">https://shijo.ai/geo</a></p>',
    '<p>Modules 2–6 are planned as a $79 SHIJO.AI course. That course is not open yet. There is no checkout today. We will email you when it opens.</p>',
    '<p>This message does not promise that any answer engine will name your business.</p>',
    `<p>Unsubscribe:<br><a href="${escapeHtml(pageUrl)}">${escapeHtml(pageUrl)}</a></p>`,
    `<p>${escapeHtml(input.postalAddress).replace(/\n/g, '<br>')}</p>`,
    '<p>SHIJO.AI</p>',
  ].join('\n');

  return { subject: WELCOME_SUBJECT, text, html, oneClickUrl, pageUrl };
}

export function listUnsubscribeHeaders(oneClickUrl: string, replyTo: string): Record<string, string> {
  const parts = [`<${oneClickUrl}>`];
  const mailbox = mailboxAddress(replyTo);
  if (mailbox) parts.push(`<mailto:${mailbox}?subject=unsubscribe>`);
  return {
    'List-Unsubscribe': parts.join(', '),
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export type WelcomeSendResult = { sent: boolean; skipped?: string[] };

/**
 * Sends the Module 1 welcome message. Never throws.
 * Missing config skips the send. A Resend error does not throw.
 */
export async function sendLearnWelcome(
  input: { subscriberId: string; to: string; name: string | null; token: string },
  deps?: { fetchImpl?: typeof fetch; env?: EnvLike }
): Promise<WelcomeSendResult> {
  const env = deps?.env ?? process.env;
  const read = readLearnMailConfig(env);
  if ('missing' in read) {
    console.warn('[learn-mail] welcome email skipped, missing %s', read.missing.join(', '));
    return { sent: false, skipped: read.missing };
  }

  const message = buildWelcomeMessage({
    name: input.name,
    token: input.token,
    postalAddress: read.config.postalAddress,
  });
  const headers = listUnsubscribeHeaders(message.oneClickUrl, read.config.replyTo);
  const fetchImpl = deps?.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${read.config.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': welcomeIdempotencyKey(input.subscriberId),
      },
      body: JSON.stringify({
        from: read.config.from,
        to: [input.to],
        reply_to: read.config.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers,
      }),
    });
    if (!response.ok) {
      console.error('[learn-mail] welcome send failed status=%s', response.status);
      return { sent: false };
    }
    return { sent: true };
  } catch {
    console.error('[learn-mail] welcome send failed');
    return { sent: false };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
