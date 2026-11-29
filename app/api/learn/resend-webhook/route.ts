import { NextRequest, NextResponse } from 'next/server';
import { Webhook } from 'svix';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { learnModuleSubscribers } from '@/db/schema';
import { applySuppressionPlans, suppressionPlans } from '@/lib/learn/suppress';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() ?? '';
  if (!secret) {
    console.warn('[learn-webhook] RESEND_WEBHOOK_SECRET unset');
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const payload = await req.text();
  const headers = {
    'svix-id': req.headers.get('svix-id') ?? '',
    'svix-timestamp': req.headers.get('svix-timestamp') ?? '',
    'svix-signature': req.headers.get('svix-signature') ?? '',
  };
  if (!headers['svix-id'] || !headers['svix-timestamp'] || !headers['svix-signature']) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 400 });
  }

  let event: { type?: unknown; data?: unknown };
  try {
    event = new Webhook(secret).verify(payload, headers) as { type?: unknown; data?: unknown };
  } catch {
    return NextResponse.json({ error: 'invalid signature' }, { status: 400 });
  }

  const plans = suppressionPlans(event);
  try {
    await applySuppressionPlans(plans, {
      markFull: async (email, reason) => {
        await db
          .update(learnModuleSubscribers)
          .set({
            unsubscribedAt: new Date(),
            suppressedAt: new Date(),
            suppressionReason: reason,
            updatedAt: new Date(),
          })
          .where(eq(learnModuleSubscribers.email, email));
      },
      markUnsubscribed: async (email) => {
        await db
          .update(learnModuleSubscribers)
          .set({ unsubscribedAt: new Date(), updatedAt: new Date() })
          .where(eq(learnModuleSubscribers.email, email));
      },
    });
  } catch {
    console.error('[learn-webhook] update failed');
    return NextResponse.json({ error: 'update failed' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
