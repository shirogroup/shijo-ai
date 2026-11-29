import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { learnModuleSubscribers } from '@/db/schema';
import { clientIpFrom, consumeRateLimit } from '@/lib/rate-limit';
import { parseUnsubscribePost } from '@/lib/learn/unsubscribe-request';

export const runtime = 'nodejs';

const JSON_IP_LIMIT = 10;
const ONE_CLICK_IP_LIMIT = 200;
const IP_WINDOW_MS = 60 * 60 * 1000;

function genericOk() {
  return NextResponse.json({ success: true });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const parsed = parseUnsubscribePost({
    contentType: req.headers.get('content-type'),
    rawBody,
    queryToken: req.nextUrl.searchParams.get('token'),
  });

  if (parsed.action === 'honeypot') return genericOk();

  const ip = clientIpFrom(req.headers);
  const oneClick = parsed.action === 'unsubscribe' && parsed.oneClick;
  const throttle = await consumeRateLimit(
    oneClick ? `learn-unsubscribe-one-click:ip:${ip}` : `learn-unsubscribe:ip:${ip}`,
    oneClick ? ONE_CLICK_IP_LIMIT : JSON_IP_LIMIT,
    IP_WINDOW_MS
  );
  if (!throttle.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many attempts from this network. Try again later.' },
      { status: 429 }
    );
  }

  if (parsed.action === 'reject') {
    return NextResponse.json(
      { success: false, error: 'Use the unsubscribe link from the email.' },
      { status: 400 }
    );
  }

  if (parsed.action === 'generic') return genericOk();

  try {
    await db
      .update(learnModuleSubscribers)
      .set({ unsubscribedAt: new Date(), updatedAt: new Date() })
      .where(eq(learnModuleSubscribers.unsubscribeToken, parsed.token));
    return genericOk();
  } catch {
    console.error('[learn-unsubscribe] store failed');
    return NextResponse.json(
      { success: false, error: 'We could not update that just now. Please try again in a little while.' },
      { status: 503 }
    );
  }
}
