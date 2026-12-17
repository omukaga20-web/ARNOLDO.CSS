# MySupermarket authentication email setup

The HTML files in this folder are copy-ready Supabase Auth templates. They keep Supabase's required `{{ .ConfirmationURL }}` action link intact and use the MySupermarket name and green storefront style. Registration confirmation and email verification use Supabase's confirmation template. Password-reset and account-security notifications are sent by the site's server-side Resend handlers; configure the Resend sending domain and SMTP prerequisites below before expecting production delivery.

## Resend delivery configuration

The application sends account-confirmation, password-reset, password-changed, and new-sign-in emails from server-side API handlers using the connected Resend integration. The API key is read only by the server from `RESEND_API_KEY`; never expose it in browser code or logs. `RESEND_EMAIL_DOMAIN` must be the exact domain verified in Resend. The sender is `MySupermarket <no-reply@${RESEND_EMAIL_DOMAIN}>`. The support link defaults to the existing support address `faidiagrostores@gmail.com`. The application generates Supabase confirmation and recovery links server-side, then sends them through Resend; users' passwords are never included in email content.

Supabase custom SMTP is only needed for any Supabase-managed email actions that are later enabled outside the application's confirmation and recovery handlers. To use Resend SMTP for those actions, configure `smtp.resend.com`, port `465` (SSL) or `587` (STARTTLS), username `resend`, and the Resend SMTP credential as the password. Use a sender address on the verified domain and publish Resend's requested SPF/DKIM DNS records first. Do not use a free `@gmail.com` sender. Keep credentials in provider secret settings and never commit them.

The configured sender domain must remain verified in Resend. A connected integration and populated environment variables do not by themselves prove that sending is enabled; check the domain status in Resend if delivery fails.

## Supabase-managed email templates

The application's account confirmation and password recovery links are rendered and sent by its server-side Resend handlers, so these Supabase templates are not used for those two flows. Install templates only for Supabase-managed email actions that remain enabled (such as changing an email address). In Supabase open **Authentication → Email Templates** and paste the matching file contents into the HTML/template field:

| Supabase template | File |
| --- | --- |
| Confirm signup (account registration and email verification) | `confirm-signup.html` |
| Reset password | `reset-password.html` |
| Change email address | `confirm-email-change.html` |
| Magic link, if enabled in the project | `magic-link.html` |

Keep each template's `{{ .ConfirmationURL }}` placeholder unchanged. The app sends signup confirmations to `/account` and recovery links to `/reset-password`; verify those redirect destinations are present in **Authentication → URL Configuration → Redirect URLs** for the production storefront and its preview hosts before testing. Do not disable email confirmation or weaken the redirect allowlist.

The application sends password-changed and new-sign-in notifications from authenticated server-side handlers through Resend. `password-changed-notification.html`, `security-alert.html`, and `login-security-notification.html` are branded template references; the runtime messages are rendered by `lib/auth-email.js`. Do not paste security-notification templates into a one-time action template.

## Auth rate limiting

The server-side auth endpoints use the app's Neon database table `public.auth_email_rate_limits` for cross-instance throttling. The schema migration is `migrations/202612160002_auth_email_rate_limits.sql`; it was applied to the connected database. Rate-limit keys are HMAC hashes, and only attempt counters and expiry timestamps are stored.

## Safe end-to-end check

After SMTP credentials are saved and the templates installed, register with an inbox you own, open the confirmation email, and verify it returns to the storefront. Then request a password reset for that same account and complete the flow. Check the sender name/address, mobile rendering, link destinations, expiration, and spam folder. Never test by sharing SMTP credentials or sending to an address you do not control.
