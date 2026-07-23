/**
 * Purchase receipts + deliverable emails via Resend HTTP API.
 * Workers-safe: fetch only, no nodemailer/SMTP.
 *
 * Env:
 *   RESEND_API_KEY  — required to actually send
 *   EMAIL_FROM      — e.g. "Digital Market <orders@example.com>"
 */

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
}

export interface SendEmailResult {
  ok: boolean;
  /** Provider id or error reason for logs — never show raw to user. */
  detail?: string;
}

/**
 * Send an email. Returns { ok: false } when unconfigured or on API error —
 * callers still complete the order and tell the user admin will follow up.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const key =
    typeof process !== "undefined" ? process.env.RESEND_API_KEY : undefined;
  const from =
    typeof process !== "undefined"
      ? process.env.EMAIL_FROM ?? "Digital Market <onboarding@resend.dev>"
      : "Digital Market <onboarding@resend.dev>";

  if (!key) {
    return { ok: false, detail: "RESEND_API_KEY not configured" };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, detail: `HTTP ${res.status} ${body.slice(0, 200)}` };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, detail: data.id };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : "network error",
    };
  }
}

export function receiptEmailBody(opts: {
  orderId: string;
  title: string;
  price: string;
  currency: string;
  status: string;
}): string {
  return [
    "Digital Market — purchase receipt",
    "",
    `Item: ${opts.title}`,
    `Price: ${opts.price} ${opts.currency}`,
    `Order: ${opts.orderId}`,
    `Status: ${opts.status}`,
    "",
    "Admin will deliver your item or confirm payment shortly.",
    "Reply via the bot (Contact Admin) if you need help.",
  ].join("\n");
}
