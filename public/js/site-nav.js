// Shared navigation behavior: the mobile menu toggle and the account link that
// changes from Sign in to Profile when the browser has an account session.
// Every page includes this through views/partials/nav.ejs.
(function () {
  function initMobileNav() {
    const toggle = document.getElementById('mobile-menu-toggle');
    const menu = document.getElementById('mobile-menu');
    if (!toggle || !menu) return;

    function setOpen(isOpen) {
      menu.hidden = !isOpen;
      toggle.setAttribute('aria-expanded', String(isOpen));
      toggle.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
      if (isOpen) {
        const firstLink = menu.querySelector('a');
        if (firstLink) firstLink.focus();
      } else {
        toggle.focus();
      }
    }

    toggle.addEventListener('click', () => {
      setOpen(menu.hidden);
    });

    menu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        setOpen(false);
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        setOpen(false);
      }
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
          link.setAttribute('aria-label', 'Profile');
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