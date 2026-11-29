# Module 1 email setup

Srikanth does these steps. This file does not change Resend, DNS, or Vercel.

The app sends the Module 1 welcome with a **sending-only** Resend key, separate from `RESEND_API_KEY`. That existing key is already used by product mail in `lib/email.ts`. Do not replace it.

Stay on the Resend **Free** plan. The pricing page lists **100 emails per day** and **3,000 per month** for transactional email. The Free plan includes **one webhook endpoint**. A 429 from the API means that request was not sent. This code does not retry it.

## 1. Confirm the domain

In Resend, confirm `shijo.ai` is verified (SPF, DKIM, and DMARC as Resend shows them). The welcome `from` address has to be on that domain.

## 2. Create a sending-only API key

In Resend, create an API key that can **send** and is restricted to the `shijo.ai` domain. Free plan. Do not give it permission to change the account.

## 3. Mailbox for replies

`learn@shijo.ai` needs a real mailbox or forwarding that someone reads. The welcome sets Reply-To to that address. The app does not create the mailbox.

## 4. Add env vars in Vercel

Add these yourself for **Production** and **Preview**. Leave preview protection on. Do not paste the values into git.

| Name | What to put |
| --- | --- |
| `LEARN_RESEND_API_KEY` | The sending-only key from step 2 |
| `LEARN_MAIL_FROM` | `learn@shijo.ai` (the app adds the display name `SHIJO.AI`), or `SHIJO.AI <learn@shijo.ai>` |
| `LEARN_MAIL_REPLY_TO` | `learn@shijo.ai` |
| `LEARN_MAIL_POSTAL_ADDRESS` | The postal address that must appear in the email. The app does not invent one. If this is empty, the welcome is not sent. |
| `RESEND_WEBHOOK_SECRET` | The webhook signing secret (`whsec_...`) from step 5 |

`DATABASE_URL` is already the existing database. No new database.

If any of the four `LEARN_*` values is missing, signup still succeeds and the welcome is skipped. A missing postal address is logged as the env var name only. Addresses, tokens, and keys are not logged.

## 5. Register the webhook

Free plan: one webhook endpoint. If one already exists, add these events to it instead of creating a second endpoint.

URL: `https://learn.shijo.ai/api/learn/resend-webhook`

The same route also answers on `https://www.shijo.ai/api/learn/resend-webhook`. Use the learn host.

Events, and only these (names from Resend's event list):

- `email.bounced`
- `email.complained`
- `email.suppressed`
- `suppression.added`

`email.delivery_delayed` is a soft bounce. Resend retries those. This app does not suppress on it.

`suppression.removed` does not turn mail back on.

`contact.updated` is not an unsubscribe. It fires for any contact edit, and this list is not a Resend contact list.

Copy the signing secret into `RESEND_WEBHOOK_SECRET`. A missing or bad signature is rejected. The route does not use the sending API key.

## 6. Run the database SQL

The app does not run migrations.

If `learn_module_subscribers` is not in the database yet, run `db/migrations/learn-module-subscribers.sql` first.

Then run `db/migrations/learn-module-subscribers-suppression.sql`. It adds `suppressed_at` and `suppression_reason`.

Until that second file is applied, a bounce or complaint still sets `unsubscribed_at`, so we stop treating the row as a new signup. The extra columns are filled after the SQL is applied. Running the webhook before the SQL does not fail the Resend delivery.

## 7. What the welcome does

A welcome is sent only when a row is **inserted**. An address that is already on the list does not get another one. An address that unsubscribed and signs up again is the same row, so it does not get another welcome. The first message still has their link.

The message links to `https://learn.shijo.ai` and `https://shijo.ai/geo`. It says Modules 2–6 are planned as a $79 SHIJO.AI course, that the course is not open, and that there is no checkout. It says they will get an email when it opens. It does not promise that an answer engine will name the business.

The visible unsubscribe link opens `https://learn.shijo.ai/unsubscribe?token=...`. The `List-Unsubscribe` header points at `https://learn.shijo.ai/api/learn/unsubscribe?token=...`, which accepts the one-click POST (`List-Unsubscribe=One-Click`) with the token in the query. `List-Unsubscribe-Post: List-Unsubscribe=One-Click` is set. A mailto to the reply-to address is included when that value is an email address.

Resend idempotency key: `{subscriber id}/welcome`.
