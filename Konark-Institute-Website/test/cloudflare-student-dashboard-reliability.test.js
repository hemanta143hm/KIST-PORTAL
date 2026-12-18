import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../student/dashboard.html', import.meta.url), 'utf8');

test('student dashboard obtains its bearer token from the shared auth/API helpers', () => {
  assert.match(dashboard, /const token = window\.auth\.getToken\(\) \|\| api\.getToken\(\);/);
  assert.match(dashboard, /Authorization:\s*`Bearer \$\{token\}`/);
});

test('student dashboard keeps the error panel visible when profile loading fails', () => {
  assert.match(dashboard, /let dashboardLoaded = false;/);
  assert.match(dashboard, /document\.getElementById\('card4-batch'\)[^\n]*\n\s*dashboardLoaded = true;/);
  assert.match(dashboard, /if \(dashboardLoaded\) \{[\s\S]*?loadingEl\.style\.display = 'none';[\s\S]*?contentEl\.style\.display = 'block';[\s\S]*?\} else \{[\s\S]*?contentEl\.style\.display = 'none';[\s\S]*?loadingEl\.style\.display = 'block';/);
});

test('student dashboard renders profile API errors as text, not interpolated HTML', () => {
  assert.match(dashboard, /message\.textContent = String\(msg \|\|/);
  assert.doesNotMatch(dashboard, /<p[^>]*>\$\{msg\}<\/p>/);
});
