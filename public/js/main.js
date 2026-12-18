// Image fallback for cards. Inline onerror handlers are blocked by the page CSP,
// so the listener does the swap from the data-fallback attribute instead.
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img && img.tagName === 'IMG' && img.dataset && img.dataset.fallback && !img.dataset.fallbackApplied) {
    img.dataset.fallbackApplied = '1';
    img.src = img.dataset.fallback;
  }
}, true);

document.addEventListener('DOMContentLoaded', () => {
  initScrollReveal();
  initSmoothScroll();
});

function initScrollReveal() {
  const elements = document.querySelectorAll('[data-reveal]');
  if (!elements.length || !('IntersectionObserver' in window)) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('animate-fade-up');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
  );

  elements.forEach((el) => {
    el.style.opacity = '0';
    observer.observe(el);
  });
}

function initSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const target = document.querySelector(anchor.getAttribute('href'));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}
