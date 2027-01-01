import './style.css'
import { Clerk } from '@clerk/clerk-js'
import { ClerkUI } from '@clerk/ui/entry'

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY
const app = document.querySelector('#app')

function showMessage(title, message, detail = '') {
  app.innerHTML = `
    <section class="panel">
      <p class="eyebrow">Clerk sign-in test</p>
      <h1>${title}</h1>
      <p class="message">${message}</p>
      ${detail ? `<pre class="detail">${detail}</pre>` : ''}
    </section>
  `
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char])
}

if (!publishableKey) {
  showMessage(
    'Add your Clerk key',
    'Create a file named .env in the clerk-javascript folder and add your Clerk Publishable Key.',
    'VITE_CLERK_PUBLISHABLE_KEY=pk_test_your_key_here',
  )
} else {
  start().catch((error) => {
    console.error(error)
    showMessage(
      'Clerk could not start',
      'Check that VITE_CLERK_PUBLISHABLE_KEY is a valid Clerk Publishable Key and that this origin is allowed in Clerk.',
      error?.message || String(error),
    )
  })
}

async function start() {
  const clerk = new Clerk(publishableKey)
  await clerk.load({ ui: { ClerkUI } })

  let mountedState = ''

  const render = () => {
    const signedIn = Boolean(clerk.isSignedIn)
    const nextState = signedIn ? `in:${clerk.user?.id || ''}` : 'out'
    if (nextState === mountedState) return
    mountedState = nextState

    if (signedIn) {
      const user = clerk.user
      const email = user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || ''
      const name = user?.fullName || user?.username || email || 'your account'
      app.innerHTML = `
        <section class="panel">
          <p class="eyebrow">Clerk sign-in test</p>
          <h1>Signed in</h1>
          <div class="account">
            <div id="user-button"></div>
            <div>
              <strong>${escapeHtml(name)}</strong>
              ${email ? `<p class="email">${escapeHtml(email)}</p>` : ''}
            </div>
          </div>
          <p class="message">Your Clerk session is active. Sign out below to test another provider.</p>
          <button id="sign-out" class="sign-out" type="button">Sign out</button>
        </section>
      `
      const userButtonDiv = document.querySelector('#user-button')
      if (userButtonDiv) clerk.mountUserButton(userButtonDiv)
      document.querySelector('#sign-out')?.addEventListener('click', async () => {
        await clerk.signOut()
        render()
      })
      return
    }

    app.innerHTML = `
      <section class="panel">
        <p class="eyebrow">Clerk sign-in test</p>
        <h1>Sign in</h1>
        <p class="message">Use Apple, Google, GitHub or Microsoft. Enable each provider in Clerk Dashboard &rarr; SSO connections first.</p>
        <div id="sign-in"></div>
      </section>
    `
    clerk.mountSignIn(document.querySelector('#sign-in'), {
      fallbackRedirectUrl: window.location.origin,
    })
  }

  render()
  clerk.addListener(() => render())
}
