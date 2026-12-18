(() => {
  const root = document.getElementById('home-leaderboard-list');
  if (!root) return;

  const escapeHTML = value =>
    String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]);

  async function loadHomeLeaderboard() {
    try {
      const response = await fetch('/api/study/leaderboard', {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });

      if (!response.ok) {
        throw new Error('Leaderboard service unavailable');
      }

      const result = await response.json();
      const rows = result.data || result.leaderboard || [];

      if (!Array.isArray(rows) || !rows.length) {
        root.innerHTML =
          '<div class="lb-status">No leaderboard entries yet. Start learning in Study Zone to appear here!</div>';
        return;
      }

      root.innerHTML = rows.slice(0, 10).map(student => {
        const rawName = String(student.name || 'Student');
        const name = escapeHTML(rawName);
        const program = escapeHTML(student.program || 'KIST Student');
        const branch = escapeHTML(student.branch || '');
        const points = Number(student.points || 0);
        const rank = Number(student.rank || 0);

        const initials = escapeHTML(
          rawName.trim().split(/\s+/)
            .slice(0, 2)
            .map(part => part[0] || '')
            .join('')
            .toUpperCase()
        );

        const profileLink = student.studentId
          ? 'student/public-profile.html?studentId=' +
            encodeURIComponent(String(student.studentId))
          : '';

        const rankLabel = rank > 0 && rank <= 3
          ? ['🥇', '🥈', '🥉'][rank - 1]
          : '#' + (rank || '-');

        return `
          <article class="lb-item">
            <div class="lb-rank">${rankLabel}</div>
            <div class="lb-avatar" aria-hidden="true">${initials || '👤'}</div>
            <div class="lb-info">
              <strong>${name}</strong>
              <small>${program}${branch ? ' · ' + branch : ''}</small>
              ${profileLink
                ? `<a class="lb-profile" href="${profileLink}">View Profile →</a>`
                : ''}
            </div>
            <div class="lb-points">
              <strong>${Number.isFinite(points) ? points.toLocaleString('en-IN') : '0'}</strong>
              <small>Points</small>
            </div>
          </article>`;
      }).join('');
    } catch (error) {
      root.innerHTML =
        '<div class="lb-status">Leaderboard is temporarily unavailable. Please try again later.</div>';
      console.error('Home leaderboard:', error);
    }
  }

  loadHomeLeaderboard();
})();
