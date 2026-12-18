const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const files = [
  'student/study-zone.html',
  'student/leaderboard.html',
  'student/submit-question.html',
  'student/my-questions.html',
  'teacher/study-questions.html',
  'owner/study-questions.html'
];

test('all six pages use the central Worker API configuration', () => {
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');

    assert.match(
      html,
      /<script src="\.\.\/config\/api-config\.js"><\/script>/,
      `${file}: central API config script is missing`
    );

    const configIndex = html.indexOf('../config/api-config.js');
    const inlineScriptIndex = html.search(/<script>/);

    assert.ok(configIndex >= 0 && inlineScriptIndex >= 0);
    assert.ok(
      configIndex < inlineScriptIndex,
      `${file}: API config must load before inline scripts`
    );

    assert.match(
      html,
      /const API = \(window\.KIST_API_BASE_URL \|\| ''\)\.replace/,
      `${file}: central API base variable is missing`
    );

    assert.doesNotMatch(
      html,
      /https:\/\/kist-college-portal\.malikhemanta297\.workers\.dev/,
      `${file}: hardcoded Worker URL remains`
    );
  }
});
