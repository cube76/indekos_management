(() => {
  'use strict';

  // 1. Mobile Navigation Drawer
  const navToggle = document.querySelector('.nav-toggle');
  const mobileMenu = document.getElementById('mobile-menu');

  if (navToggle && mobileMenu) {
    const closeMenu = () => {
      navToggle.setAttribute('aria-expanded', 'false');
      navToggle.setAttribute('aria-label', 'Buka menu navigasi');
      mobileMenu.hidden = true;
    };

    navToggle.addEventListener('click', () => {
      const isOpen = navToggle.getAttribute('aria-expanded') === 'true';
      if (isOpen) {
        closeMenu();
      } else {
        navToggle.setAttribute('aria-expanded', 'true');
        navToggle.setAttribute('aria-label', 'Tutup menu navigasi');
        mobileMenu.hidden = false;
      }
    });

    mobileMenu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', closeMenu);
    });
  }

  // 2. Property Room-Type Tabs (Supports Multiple Independent Tab Groups)
  document.querySelectorAll('[role="tablist"]').forEach((tablist) => {
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const panels = tabs
      .map((tab) => document.getElementById(tab.getAttribute('aria-controls')))
      .filter(Boolean);

    const activateTab = (activeTab) => {
      const targetId = activeTab.getAttribute('aria-controls');
      tabs.forEach((btn) => {
        const selected = btn === activeTab;
        btn.classList.toggle('is-active', selected);
        btn.setAttribute('aria-selected', String(selected));
        btn.tabIndex = selected ? 0 : -1;
      });

      panels.forEach((panel) => {
        const match = panel.id === targetId;
        panel.hidden = !match;
        panel.classList.toggle('is-active', match);
      });
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activateTab(tab));

      tab.addEventListener('keydown', (event) => {
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = tabs.length - 1;

        if (nextIndex !== null) {
          event.preventDefault();
          tabs[nextIndex].focus();
          activateTab(tabs[nextIndex]);
        }
      });
    });
  });

  // 3. Accessible Photo Lightbox with Prev/Next, Keyboard & Touch Swipe
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const lightboxCounter = document.getElementById('lightbox-counter');
  const prevBtn = document.getElementById('lightbox-prev');
  const nextBtn = document.getElementById('lightbox-next');
  const closeBtn = lightbox ? lightbox.querySelector('.lightbox-close') : null;

  let lastFocused = null;
  let currentGroup = [];
  let currentIndex = 0;
  let touchStartX = null;

  const renderLightboxItem = () => {
    const item = currentGroup[currentIndex];
    if (!item || !lightboxImg || !lightboxCaption) return;
    lightboxImg.src = item.src;
    lightboxImg.alt = item.caption || 'Pratinjau foto kamar kos';
    lightboxCaption.textContent = item.caption || '';

    const hasMultiple = currentGroup.length > 1;
    if (prevBtn) prevBtn.hidden = !hasMultiple;
    if (nextBtn) nextBtn.hidden = !hasMultiple;
    if (lightboxCounter) {
      lightboxCounter.hidden = !hasMultiple;
      lightboxCounter.textContent = hasMultiple ? `${currentIndex + 1} / ${currentGroup.length}` : '';
    }
  };

  const stepLightbox = (delta) => {
    if (currentGroup.length <= 1) return;
    currentIndex = (currentIndex + delta + currentGroup.length) % currentGroup.length;
    renderLightboxItem();
  };

  const openLightbox = (trigger) => {
    if (!lightbox || !lightboxImg || !lightboxCaption) return;
    const container = trigger.closest('.panel-gallery, .hero-visual') || document;
    const triggers = Array.from(container.querySelectorAll('[data-lightbox]'));
    currentGroup = triggers.map((el) => ({
      src: el.dataset.lightbox,
      caption: el.dataset.caption || '',
    }));
    currentIndex = Math.max(0, triggers.indexOf(trigger));

    lastFocused = document.activeElement;
    renderLightboxItem();
    lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
    if (nextBtn && !nextBtn.hidden) {
      nextBtn.focus();
    } else if (closeBtn) {
      closeBtn.focus();
    }
  };

  const closeLightbox = () => {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    lightboxImg.src = '';
    document.body.style.overflow = '';
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
    }
  };

  document.querySelectorAll('[data-lightbox]').forEach((trigger) => {
    trigger.addEventListener('click', () => openLightbox(trigger));
  });

  if (prevBtn) prevBtn.addEventListener('click', () => stepLightbox(-1));
  if (nextBtn) nextBtn.addEventListener('click', () => stepLightbox(1));

  if (lightbox) {
    lightbox.querySelectorAll('[data-close-lightbox]').forEach((el) => {
      el.addEventListener('click', closeLightbox);
    });

    lightbox.addEventListener('touchstart', (event) => {
      if (event.changedTouches.length === 1) {
        touchStartX = event.changedTouches[0].clientX;
      }
    }, { passive: true });

    lightbox.addEventListener('touchend', (event) => {
      if (touchStartX === null || event.changedTouches.length !== 1) return;
      const diff = event.changedTouches[0].clientX - touchStartX;
      touchStartX = null;
      if (Math.abs(diff) > 40) {
        stepLightbox(diff < 0 ? 1 : -1);
      }
    }, { passive: true });

    document.addEventListener('keydown', (event) => {
      if (lightbox.hidden) return;
      if (event.key === 'Escape') closeLightbox();
      if (event.key === 'ArrowRight') stepLightbox(1);
      if (event.key === 'ArrowLeft') stepLightbox(-1);
    });
  }
})();
