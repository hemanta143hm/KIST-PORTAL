(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const colours = [
    '#ff39d0', '#00eaff', '#a855ff', '#39ff88',
    '#ffe44d', '#ff6b35', '#4d7cff', '#ff4f9a'
  ];

  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;

    colours.forEach((colour, index) => {
      const butterfly = document.createElement('span');

      butterfly.className = 'butterfly-click';
      butterfly.textContent = '🦋';
      butterfly.setAttribute('aria-hidden', 'true');

      const angle = (index / colours.length) * Math.PI * 2;
      const distance = 25 + (index % 3) * 13;

      butterfly.style.left = `${event.clientX}px`;
      butterfly.style.top = `${event.clientY}px`;
      butterfly.style.setProperty('--fly-x', `${Math.cos(angle) * distance}px`);
      butterfly.style.setProperty('--fly-y', `${-110 - (index % 3) * 20}px`);
      butterfly.style.setProperty('--fly-rotate', `${-35 + index * 10}deg`);
      butterfly.style.setProperty('--neon-colour', colour);
      butterfly.style.animationDelay = `${index * 0.045}s`;

      document.body.appendChild(butterfly);

      butterfly.addEventListener('animationend', () => {
        butterfly.remove();
      }, { once: true });
    });
  }, { passive: true });
})();
