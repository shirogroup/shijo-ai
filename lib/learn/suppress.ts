/**
 * Resend events that mean we should stop mailing this address.
 * Names are from Resend's event-type list (dashboard docs, Nov 2026):
 * email.bounced, email.complained, email.suppressed, suppression.added.
 * contact.updated is not included. It fires for any contact edit.
 * suppression.removed is not included. We do not turn mail back on from it.
 */
export const STOP_MAIL_EVENTS = [
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'suppression.added',
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SuppressionPlan = { email: string; reason: string };

export function suppressionPlans(event: { type?: unknown; data?: unknown }): SuppressionPlan[] {
  if (typeof event.type !== 'string' || !STOP_MAIL_EVENTS.includes(event.type as (typeof STOP_MAIL_EVENTS)[number])) {
    return [];
  }
  const reason = reasonFor(event.type, event.data);
  const emails = addressesFrom(event.data);
  return emails.map((email) => ({ email, reason }));
}

export function isMissingSuppressionColumn(err: unknown): boolean {
  const codes = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== 'object' || depth > 4) return;
    const record = value as { code?: unknown; cause?: unknown };
    if (typeof record.code === 'string') codes.add(record.code);
    walk(record.cause, depth + 1);
  };
  walk(err, 0);
  return codes.has('42703');
}

/**
 * Sets suppressed_at when the columns exist. If they do not, sets
 * unsubscribed_at only and still resolves. Repeating the same event is safe.
 */
export async function applySuppressionPlans(
  plans: SuppressionPlan[],
  dbOps: {
    markFull: (email: string, reason: string) => Promise<void>;
    markUnsubscribed: (email: string) => Promise<void>;
  }
): Promise<void> {
  for (const plan of plans) {
    try {
      await dbOps.markFull(plan.email, plan.reason);
    } catch (err) {
      if (!isMissingSuppressionColumn(err)) throw err;
      console.warn('[learn-webhook] suppression columns missing — set unsubscribed_at only');
      await dbOps.markUnsubscribed(plan.email);
    }
  }
}

function reasonFor(type: string, data: unknown): string {
  if (type === 'email.bounced') return 'bounce';
  if (type === 'email.complained') return 'complaint';
  if (type === 'suppression.added') {
    const raw = data && typeof data === 'object' ? (data as { reason?: unknown }).reason : undefined;
    if (typeof raw === 'string') {
      const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40);
      if (cleaned) return cleaned;
    }
  }
  return 'suppressed';
}

function addressesFrom(data: unknown): string[] {
  if (!data || typeof data !== 'object') return [];
  const record = data as { to?: unknown; email?: unknown; recipient?: unknown };
  const found: string[] = [];
  pushAddress(found, record.email);
  pushAddress(found, record.recipient);
  if (Array.isArray(record.to)) {
    for (const item of record.to) pushAddress(found, item);
  } else {
    pushAddress(found, record.to);
  }
  return [...new Set(found)];
}

function pushAddress(out: string[], value: unknown) {
  if (typeof value !== 'string') return;
  const email = value.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return;
  out.push(email);
}
