# Clerk sign-in test page

A small Vite page to test Clerk social login: Apple, Google, GitHub and Microsoft.

## Setup

1. In Clerk Dashboard -> **API keys**, copy the **Publishable Key**.
2. Put it in `clerk-javascript/.env`:

   ```
   VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
   ```

   Do not use `pk_live_` keys for local tests. Do not commit `.env`.
3. In Clerk Dashboard -> **SSO connections**, enable **Apple**, **Google**, **GitHub** and **Microsoft**.
   Each provider needs its own setup in Clerk (for example OAuth client ID and secret).
4. In Clerk Dashboard, add the test page origin (for example `http://localhost:5173`) to the allowed origins.

## Run

```
cd clerk-javascript
npx vite
```

Open `http://localhost:5173/`.

The page uses its own port 5173 so the main Sakura server can keep port 3000.
If the key is missing, the page shows "Add your Clerk key".

## What to test

- The sign-in form shows buttons for the enabled social providers.
- Sign in with each provider.
- The signed-in view shows your name and email.
- The user button menu opens.
- Sign out returns to the sign-in form.

## Note

The preview panel uses only port 3000. To see this page in the preview panel, stop the Sakura server on port 3000 first.
