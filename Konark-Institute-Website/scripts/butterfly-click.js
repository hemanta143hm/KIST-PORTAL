(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;

    const positions = [
      { x: -13, y: -8, symbol: '🦋', className: '' },
      { x: 12, y: 5, symbol: '🦋', className: 'second' }
    ];

    positions.forEach((item) => {
      const butterfly = document.createElement('span');
      butterfly.className = `butterfly-click ${item.className}`;
      butterfly.textContent = item.symbol;
      butterfly.setAttribute('aria-hidden', 'true');
      butterfly.style.left = `${event.clientX + item.x}px`;
      butterfly.style.top = `${event.clientY + item.y}px`;
      butterfly.style.setProperty('--fly-x', `${item.x * 1.8}px`);

      document.body.appendChild(butterfly);
      butterfly.addEventListener('animationend', () => butterfly.remove(), { once: true });
    });
  }, { passive: true });
})();
