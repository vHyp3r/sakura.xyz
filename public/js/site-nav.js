// Shared navigation behavior: the mobile menu toggle and the account link that
// changes from Sign in to Profile when the browser has an account session.
// Every page includes this through views/partials/nav.ejs.
(function () {
  function initMobileNav() {
    const toggle = document.getElementById('mobile-menu-toggle');
    const menu = document.getElementById('mobile-menu');
    if (!toggle || !menu) return;

    toggle.addEventListener('click', () => {
      const isOpen = menu.hidden;
      menu.hidden = !isOpen;
      toggle.setAttribute('aria-expanded', String(isOpen));
    });

    menu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  async function initAccountNavigation() {
    const links = document.querySelectorAll('[data-account-link]');
    if (!links.length) return;

    try {
      const response = await fetch('/api/account/me', { cache: 'no-store' });
      if (!response.ok) return;
      const result = await response.json();
      if (!result.authenticated) return;

      links.forEach((link) => {
        link.href = '/profile';
        if (link.classList.contains('nav-signin-link')) {
          link.textContent = '♙ Profile';
        } else {
          link.textContent = 'Profile';
        }
      });
    } catch (error) {
      console.warn('Unable to determine account navigation state.', error);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initMobileNav();
      initAccountNavigation();
    });
  } else {
    initMobileNav();
    initAccountNavigation();
  }
})();
