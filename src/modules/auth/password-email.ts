import type { Logger } from "pino";
import type { Env } from "../../config/env.js";

export const resetMinutes = 30;

export function passwordEmails(env: Env, logger?: Logger) {
  const { RESEND_API_KEY: key, RESEND_FROM_EMAIL: from } = env;
  if (!key || !from) return {};

  const send = mailer(key, from, logger);

  // Provider latency and failures must not disclose which addresses have an account.
  function failed() {
    logger?.error("Could not deliver a password email through Resend");
  }

  return {
    sendResetPassword({ user, token }: { user: { email: string }; token: string }) {
      // A fragment keeps the token out of HTTP request URLs, logs and referrer headers.
      const link = new URL("/reset-password", env.CLIENT_ORIGIN);
      link.hash = new URLSearchParams({ token }).toString();
      void send(
        user.email,
        "Reset your FeastWeave password",
        `Use this one-time link to choose a new password. It expires in ${resetMinutes} minutes.`,
        link.href,
      ).catch(failed);
      return Promise.resolve();
    },
    onPasswordReset({ user }: { user: { email: string } }) {
      void send(
        user.email,
        "Your FeastWeave password was changed",
        "Your password was updated and all devices were signed out. Sign in with your new password.",
      ).catch(failed);
      return Promise.resolve();
    },
  };
}

function mailer(key: string, from: string, logger?: Logger) {
  async function send(
    to: string,
    subject: string,
    message: string,
    link?: string,
    action = "Reset password",
  ) {
    const help = link
      ? "If you didn't request this, you can ignore this email."
      : "If you didn't change your password, request a new reset immediately and contact FeastWeave support.";
    // The only interpolated URL comes from the configured origin and Better Auth token.
    const html = `<div style="background:#f7f5ef;padding:28px 12px;font:16px/1.6 Arial,sans-serif;color:#253c32">
      <div style="max-width:480px;margin:auto;background:#fff;border-radius:18px;padding:32px">
        <strong style="color:#184533;font: bold 24px Georgia,serif">FeastWeave</strong>
        <h1 style="font-size:22px;line-height:1.3">${subject}</h1>
        <p>${message}</p>
        ${
          link
            ? `<p style="margin:28px 0"><a href="${link}" style="display:inline-block;background:#184533;color:#fff;font-weight:bold;padding:12px 24px;border-radius:28px;text-decoration:none">${action}</a></p>
        <p style="font-size:13px">Or copy this link into your browser<br><a href="${link}" style="color:#184533;word-break:break-all">${link}</a></p>`
            : ""
        }
        <p style="border-top:1px solid #e0e6e3;padding-top:16px;font-size:14px;color:#52645a">${help}</p>
      </div></div>`;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "FeastWeave <" + from + ">",
        to: [to],
        subject,
        html,
        text: [message, link, help].filter(Boolean).join("\n\n"),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (!response.ok) {
      logger?.error({ status: response.status }, "Resend rejected an account email");
    }
  }

  return send;
}

// Verification links use fragments. The browser must explicitly confirm via POST,
// keeping verification secrets out of request paths, analytics and referrers.
export function verificationEmails(env: Env, logger?: Logger) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return {};
  const send = mailer(env.RESEND_API_KEY, env.RESEND_FROM_EMAIL, logger);
  type Mail = { user: { email: string }; token: string };
  async function deliver({ user, token }: Mail, current = false) {
    const link = new URL("/verify-email", env.CLIENT_ORIGIN);
    link.hash = new URLSearchParams({ token }).toString();
    const subject = current ? "Approve your email change" : "Verify your FeastWeave email";
    const message = current
      ? "Approve this request to send a second verification link to your new address. This link expires in 30 minutes."
      : "Confirm your email for FeastWeave within 30 minutes.";
    try {
      await send(
        user.email,
        subject,
        message,
        link.href,
        current ? "Review request" : "Verify email",
      );
    } catch {
      logger?.error("Could not send a verification email");
    }
  }
  return {
    emailVerification: {
      autoSignInAfterVerification: false,
      sendOnSignUp: false,
      expiresIn: 1800,
      sendVerificationEmail: (mail: Mail) => deliver(mail),
    },
    user: {
      changeEmail: {
        enabled: true,
        updateEmailWithoutVerification: false,
        sendChangeEmailConfirmation: (mail: Mail) => deliver(mail, true),
      },
    },
  };
}
