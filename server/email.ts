interface EmailConfig {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendEmail(config: EmailConfig): Promise<SendEmailResult> {
  const mailtrapToken = process.env.MAILTRAP_API_TOKEN;
  const resendApiKey = process.env.RESEND_API_KEY;

  // Prefer Mailtrap (requested), fall back to Resend, otherwise log.
  if (!mailtrapToken && !resendApiKey) {
    console.log("Email service not configured - logging email content:");
    console.log(`To: ${config.to}`);
    console.log(`Subject: ${config.subject}`);
    console.log(`Content: ${config.text || config.html}`);
    return {
      success: true,
      messageId: "dev-mode",
      error: "Email service not configured - email logged to console",
    };
  }

  try {
    if (mailtrapToken) {
      const response = await fetch("https://send.api.mailtrap.io/api/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${mailtrapToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: {
            email: process.env.MAILTRAP_FROM_EMAIL || "noreply@denialflow.app",
            name: process.env.MAILTRAP_FROM_NAME || "DenialFlow",
          },
          to: [{ email: config.to }],
          subject: config.subject,
          html: config.html,
          text: config.text,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error("Mailtrap API error:", data);
        return {
          success: false,
          error: (data as any)?.message || "Failed to send email via Mailtrap",
        };
      }

      return {
        success: true,
        messageId: (data as any)?.message_id || (data as any)?.id || "mailtrap",
      };
    }

    // Fallback: Resend
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.FROM_EMAIL || "noreply@denialflow.app",
        to: config.to,
        subject: config.subject,
        html: config.html,
        text: config.text,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Resend API error:", data);
      return {
        success: false,
        error: (data as any)?.message || "Failed to send email",
      };
    }

    return {
      success: true,
      messageId: (data as any)?.id,
    };
  } catch (error: any) {
    console.error("Email sending error:", error);
    return { 
      success: false, 
      error: error.message || "Failed to send email" 
    };
  }
}

export function buildPasswordResetEmail(resetLink: string, userName?: string): { html: string; text: string } {
  const safeName = (userName ?? "").trim();

  // Table-based layout for better email client compatibility.
  const html = `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>Reset your password</title>
  </head>
  <body style="margin:0; padding:0; background:#f3f4f6;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background:#f3f4f6;">
      <tr>
        <td align="center" style="padding:24px 12px;">

          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="600" style="width:600px; max-width:600px;">
            <tr>
              <td style="padding:0 0 12px 0;">
                <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#6b7280; text-align:center;">
                  DenialFlow
                </div>
              </td>
            </tr>

            <tr>
              <td style="background:#ffffff; border:1px solid #e5e7eb; border-radius:14px; overflow:hidden;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                  <tr>
                    <td style="padding:22px 22px 6px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:20px; font-weight:700; color:#111827;">
                        Reset your password
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 12px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#374151; line-height:1.6;">
                        ${safeName ? `Hi <b>${safeName}</b>,` : "Hi,"}
                        <br />
                        We received a request to reset your password. Use the button below to set a new one.
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td align="center" style="padding:10px 22px 16px 22px;">
                      <a href="${resetLink}"
                        style="display:inline-block; background:#2563eb; color:#ffffff; text-decoration:none; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; font-weight:700; padding:12px 18px; border-radius:10px;">
                        Reset password
                      </a>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 18px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; line-height:1.6;">
                        This link expires in <b>1 hour</b>.
                        If you didn’t request this, you can safely ignore this email.
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 22px 22px;">
                      <div style="border-top:1px solid #e5e7eb; height:1px; margin:0 0 14px 0;"></div>
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; line-height:1.6;">
                        If the button doesn’t work, copy and paste this link:
                        <br />
                        <a href="${resetLink}" style="color:#2563eb; word-break:break-all;">${resetLink}</a>
                      </div>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:12px 0 0 0;">
                <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:11px; color:#9ca3af; text-align:center; line-height:1.6;">
                  DenialFlow • Medical Denial Management
                </div>
              </td>
            </tr>
          </table>

        </td>
      </tr>
    </table>
  </body>
</html>
  `.trim();

  const text = `
Reset Your Password

Hi${userName ? ` ${userName}` : ''},

We received a request to reset your password. Click the link below to create a new password:

${resetLink}

This link will expire in 1 hour for security reasons.

If you didn't request this password reset, you can safely ignore this email.

---
DenialFlow - Medical Denial Management
  `.trim();

  return { html, text };
}

export function buildForgotPasswordEmail(params: {
  resetLink: string;
  code: string;
  userName?: string;
}): { html: string; text: string } {
  const safeName = (params.userName ?? "").trim();
  const code = params.code;
  const resetLink = params.resetLink;

  const html = `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>Password reset code</title>
  </head>
  <body style="margin:0; padding:0; background:#f3f4f6;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background:#f3f4f6;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="600" style="width:600px; max-width:600px;">
            <tr>
              <td style="padding:0 0 12px 0;">
                <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#6b7280; text-align:center;">
                  DenialFlow
                </div>
              </td>
            </tr>
            <tr>
              <td style="background:#ffffff; border:1px solid #e5e7eb; border-radius:14px; overflow:hidden;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                  <tr>
                    <td style="padding:22px 22px 6px 22px;">
                      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:20px; font-weight:800; color:#111827;">
                        Reset your password
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 22px 12px 22px;">
                      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#374151; line-height:1.6;">
                        ${safeName ? `Hi <b>${safeName}</b>,` : "Hi,"}
                        <br />
                        Use the code below to reset your password. This code expires in <b>1 hour</b>.
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 22px 16px 22px;">
                      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; margin:0 0 6px 0;">
                        Your 6-digit code
                      </div>
                      <div style="font-family: ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace; font-size:22px; font-weight:800; letter-spacing:4px; color:#111827; background:#f9fafb; border:1px solid #e5e7eb; padding:14px 12px; border-radius:12px; text-align:center;">
                        ${code}
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:0 22px 16px 22px;">
                      <a href="${resetLink}"
                        style="display:inline-block; background:#2563eb; color:#ffffff; text-decoration:none; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; font-weight:800; padding:12px 18px; border-radius:10px;">
                        Open reset page
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 22px 22px 22px;">
                      <div style="border-top:1px solid #e5e7eb; height:1px; margin:0 0 14px 0;"></div>
                      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; line-height:1.6;">
                        If the button doesn’t work, copy and paste this link:
                        <br />
                        <a href="${resetLink}" style="color:#2563eb; word-break:break-all;">${resetLink}</a>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 0 0 0;">
                <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:11px; color:#9ca3af; text-align:center; line-height:1.6;">
                  If you did not request this reset, you can ignore this email.
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
  `.trim();

  const text = `
Reset your password

${safeName ? `Hi ${safeName},` : "Hi,"}

Your 6-digit code: ${code}

Open reset page: ${resetLink}

This code expires in 1 hour. If you didn't request this, ignore this email.
  `.trim();

  return { html, text };
}

export function buildTemporaryPasswordEmail(params: {
  userName: string;
  temporaryPassword: string;
  loginUrl: string;
}): { html: string; text: string } {
  const { userName, temporaryPassword, loginUrl } = params;

  // Table-based layout for better email client compatibility.
  const html = `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>Your temporary password</title>
  </head>
  <body style="margin:0; padding:0; background:#f3f4f6;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background:#f3f4f6;">
      <tr>
        <td align="center" style="padding:24px 12px;">

          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="600" style="width:600px; max-width:600px;">
            <tr>
              <td style="padding:0 0 12px 0;">
                <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#6b7280; text-align:center;">
                  DenialFlow
                </div>
              </td>
            </tr>

            <tr>
              <td style="background:#ffffff; border:1px solid #e5e7eb; border-radius:14px; overflow:hidden;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                  <tr>
                    <td style="padding:22px 22px 6px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:20px; font-weight:800; color:#111827;">
                        Your account is ready
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 12px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; color:#374151; line-height:1.6;">
                        Use the credentials below to sign in. For security, please change your password after logging in.
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 10px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; margin:0 0 6px 0;">
                        User name
                      </div>
                      <div style="font-family: ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace; font-size:14px; color:#111827; background:#f9fafb; border:1px solid #e5e7eb; padding:10px 12px; border-radius:10px;">
                        ${userName}
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 16px 22px;">
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; margin:0 0 6px 0;">
                        Temporary password
                      </div>
                      <div style="font-family: ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace; font-size:15px; color:#111827; background:#111827; color:#ffffff; border:1px solid #111827; padding:12px 12px; border-radius:10px; letter-spacing:0.3px;">
                        ${temporaryPassword}
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td align="center" style="padding:0 22px 16px 22px;">
                      <a href="${loginUrl}"
                        style="display:inline-block; background:#2563eb; color:#ffffff; text-decoration:none; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:14px; font-weight:800; padding:12px 18px; border-radius:10px;">
                        Sign in
                      </a>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 22px 22px 22px;">
                      <div style="border-top:1px solid #e5e7eb; height:1px; margin:0 0 14px 0;"></div>
                      <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:12px; color:#6b7280; line-height:1.6;">
                        If the button doesn’t work, copy and paste this link:
                        <br />
                        <a href="${loginUrl}" style="color:#2563eb; word-break:break-all;">${loginUrl}</a>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:12px 0 0 0;">
                <div style="font-family: -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; font-size:11px; color:#9ca3af; text-align:center; line-height:1.6;">
                  If you did not expect this email, contact your administrator.
                </div>
              </td>
            </tr>
          </table>

        </td>
      </tr>
    </table>
  </body>
</html>
  `.trim();

  const text = `
Your account is ready

Username: ${userName}
Temporary password: ${temporaryPassword}

Sign in: ${loginUrl}

For security, please change your password after logging in.
  `.trim();

  return { html, text };
}
