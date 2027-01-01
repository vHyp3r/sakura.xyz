# Live Clerk + Stripe check (Sakura)

Steps to check Sakura login with real Clerk keys and rank checkout with real
Stripe keys. Save the keys as Freebuff project secrets, not in a file.

## 1. Secrets to save

Freebuff Settings -> Project settings -> Secrets:

| Name | Where to find it |
| --- | --- |
| `CLERK_PUBLISHABLE_KEY` | Clerk Dashboard -> API keys -> Publishable key (`pk_test_...` or `pk_live_...`) |
| `CLERK_SECRET_KEY` | Clerk Dashboard -> API keys -> Secret keys (`sk_test_...` or `sk_live_...`) |
| `STRIPE_SECRET_KEY` | Stripe Dashboard -> Developers -> API keys -> Secret key (`sk_test_...` or `sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe Dashboard -> Developers -> Webhooks -> endpoint signing secret (`whsec_...`) |

Optional server settings (not secrets):

- `PUBLIC_BASE_URL`: the public origin of the running Sakura server, for
  example the Freebuff preview URL (`https://<preview-host>`). Stripe uses it
  for `success_url`, `cancel_url` and the webhook endpoint.
- `PAYMENTS_PROVIDER=stripe` is not needed when Stripe keys are set; the app
  selects Stripe automatically.
- `FEATURE_PAID_RANKS=1` turns on the paid rank buttons.

## 2. Dashboard setup

Clerk:

- Add the test origin (for example `https://<preview-host>` or
  `http://localhost:3000`) to Allowed origins.
- Enable the social connections to test (Apple, Google, GitHub, Microsoft).
- The Clerk user must have a verified email address. Sakura rejects
  unverified emails with 403 `email_unverified`.

Stripe:

- Add a webhook endpoint: `https://<preview-host>/api/webhooks/payments`.
- Select events: `checkout.session.completed` and
  `checkout.session.async_payment_succeeded`.
- The webhook path needs a public URL that Stripe can reach.

## 3. Checks to run

Start the Sakura server with the secrets in its environment, MongoDB running,
and `PUBLIC_BASE_URL` set to the public origin.

1. `GET /api/auth/config` returns `clerkEnabled: true` with the public key and
   frontend API host.
2. Open `/login`. The Clerk sign-in form shows the enabled providers.
3. Sign in with a provider. The browser calls `POST /api/account/clerk`, the
   account is created or linked, and the Sakura session cookie is set.
   Reload `/profile` and confirm the user is signed in.
4. Sign out. The browser goes to `/login?logout=1`.
5. As a signed-in user, open `/shop` and start a rank checkout
   (`POST /api/ranks/checkout`). Confirm a Stripe Checkout page opens with the
   correct amount.
6. Pay with the Stripe test card `4242 4242 4242 4242`, any future expiry and
   any CVC.
7. Confirm Stripe delivers `checkout.session.completed`, the order becomes
   `paid`, the account rank is upgraded, and `/shop/success?order=<id>` shows
   the paid state.
8. Re-send the same webhook event. Confirm it is ignored (idempotent).
9. Send a webhook with a bad signature. Confirm 401 `invalid_signature`.
10. As admin, refund the order. Confirm the Stripe refund succeeds and the
    account rank goes back to the previous rank.

## 4. Limits

- Clerk provider sign-in and Stripe card payment need a person to click
  through the provider and Stripe pages.
- A signed test webhook (HMAC with the real `STRIPE_WEBHOOK_SECRET`) can check
  signature handling, but it does not prove Stripe dashboard delivery.
