import { Prisma, type PrismaClient } from "@prisma/client";
import { sendEmail } from "./email";

/** When false, skip outbound email (in-app AppNotification still used). */
export function isTicketEmailOutboundEnabled(): boolean {
  if (process.env.TICKET_NOTIFY_EMAIL === "0" || process.env.TICKET_NOTIFY_EMAIL === "false") return false;
  return Boolean(process.env.MAILTRAP_API_TOKEN?.trim() || process.env.RESEND_API_KEY?.trim());
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildTicketEmailHtml(opts: { title: string; body: string; link?: string }): { html: string; text: string } {
  const { title, body, link } = opts;
  const textParts = [title, "", body];
  if (link) {
    textParts.push("", "View ticket details:", link);
  }
  const text = textParts.join("\n");
  const html = `<!doctype html>
<html>
  <body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111827;max-width:560px">
    <h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(title)}</h1>
    <p style="margin:0 0 16px;white-space:pre-wrap">${escapeHtml(body).replace(/\n/g, "<br/>")}</p>
    ${
      link
        ? `<p style="margin:0 0 8px">
            <a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-weight:600">View ticket details</a>
          </p>
          <p style="margin:0;font-size:13px;color:#6b7280;word-break:break-all">${escapeHtml(link)}</p>`
        : ""
    }
  </body>
</html>`;
  return { html, text };
}

export async function loadUserEmailByIds(prisma: PrismaClient, userIds: number[]): Promise<Map<number, string>> {
  const ids = Array.from(new Set(userIds.filter((n) => Number.isFinite(n) && n > 0)));
  const map = new Map<number, string>();
  if (ids.length === 0) return map;
  try {
    const rows = await prisma.$queryRaw<{ Id: number; Email: string | null }[]>(
      Prisma.sql`SELECT Id, Email FROM dbo.PZ_User WHERE Id IN (${Prisma.join(ids)})`,
    );
    for (const r of rows ?? []) {
      const em = typeof r.Email === "string" ? r.Email.trim() : "";
      if (em.length > 3 && em.includes("@")) map.set(Number(r.Id), em);
    }
  } catch (e) {
    console.warn("[ticketEmail] loadUserEmailByIds:", e instanceof Error ? e.message : String(e));
  }
  return map;
}

/**
 * Public origin for links in emails (ticket detail = `/tickets/:id`).
 * Prefer explicit env in production; in development falls back to http://localhost:{PORT}.
 */
function resolvePublicAppBaseUrl(): string | undefined {
  const fromEnv = [
    process.env.APP_PUBLIC_URL,
    process.env.PUBLIC_APP_URL,
    process.env.TICKET_EMAIL_APP_BASE_URL,
  ]
    .map((s) => String(s ?? "").trim().replace(/\/$/, ""))
    .find((s) => s.length > 0);
  if (fromEnv) return fromEnv;

  if (process.env.NODE_ENV === "development") {
    const port = Number(process.env.PORT) || 4000;
    if (Number.isFinite(port) && port > 0) return `http://localhost:${port}`;
  }
  return undefined;
}

function ticketDetailLink(ticketId: number): string | undefined {
  const base = resolvePublicAppBaseUrl();
  if (!base) return undefined;
  try {
    return new URL(`/tickets/${ticketId}`, base).toString();
  } catch {
    return `${base}/tickets/${ticketId}`;
  }
}

/** Fire-and-forget friendly: awaits sequential sends (small batches). */
export async function sendTicketAssignmentEmails(
  prisma: PrismaClient,
  opts: { userIds: number[]; ticketId: number; ticketNumber: string; title: string; body: string },
): Promise<void> {
  if (!isTicketEmailOutboundEnabled()) return;
  const emailByUser = await loadUserEmailByIds(prisma, opts.userIds);
  const link = ticketDetailLink(opts.ticketId);
  const { html, text } = buildTicketEmailHtml({ title: opts.title, body: opts.body, link });

  for (const uid of opts.userIds) {
    const to = emailByUser.get(uid);
    if (!to) continue;
    try {
      const r = await sendEmail({ to, subject: opts.title, html, text });
      if (!r.success) {
        console.warn(`[ticketEmail] assignment email failed userId=${uid}:`, r.error ?? "unknown");
      }
    } catch (e) {
      console.warn(`[ticketEmail] assignment email error userId=${uid}:`, e instanceof Error ? e.message : String(e));
    }
  }
}

export async function sendTicketEscalationEmailsToAdmins(
  prisma: PrismaClient,
  opts: { adminUserIds: number[]; ticketId: number; title: string; body: string },
): Promise<void> {
  if (!isTicketEmailOutboundEnabled()) return;
  const uniqueAdmins = Array.from(new Set(opts.adminUserIds.filter((n) => Number.isFinite(n) && n > 0)));
  const emailByUser = await loadUserEmailByIds(prisma, uniqueAdmins);
  const link = ticketDetailLink(opts.ticketId);
  const { html, text } = buildTicketEmailHtml({ title: opts.title, body: opts.body, link });

  for (const adminId of uniqueAdmins) {
    const to = emailByUser.get(adminId);
    if (!to) continue;
    try {
      const r = await sendEmail({ to, subject: opts.title, html, text });
      if (!r.success) {
        console.warn(`[ticketEmail] escalation email failed adminId=${adminId}:`, r.error ?? "unknown");
      }
    } catch (e) {
      console.warn(`[ticketEmail] escalation email error adminId=${adminId}:`, e instanceof Error ? e.message : String(e));
    }
  }
}
