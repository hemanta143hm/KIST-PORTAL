(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const butterflies = [
    { colour: '#ff39d0', size: 17, x: -55, y: -220 },
    { colour: '#00eaff', size: 27, x: 45, y: -280 },
    { colour: '#a855ff', size: 21, x: -25, y: -250 },
    { colour: '#39ff88', size: 32, x: 65, y: -300 },
    { colour: '#ffe44d', size: 19, x: 10, y: -235 }
  ];

  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;

    butterflies.forEach((item, index) => {
      const butterfly = document.createElement('span');
      butterfly.className = 'butterfly-click';
      butterfly.textContent = '🦋';
      butterfly.setAttribute('aria-hidden', 'true');

      butterfly.style.left = `${event.clientX}px`;
      butterfly.style.top = `${event.clientY}px`;
      butterfly.style.fontSize = `${item.size}px`;
      butterfly.style.setProperty('--fly-x', `${item.x}px`);
      butterfly.style.setProperty('--fly-y', `${item.y}px`);
      butterfly.style.setProperty('--neon-colour', item.colour);
      butterfly.style.animationDelay = `${index * 0.035}s`;

      document.body.appendChild(butterfly);
      butterfly.addEventListener('animationend', () => butterfly.remove(), { once: true });
    });
  }, { passive: true });
})();
