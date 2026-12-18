import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const step=fs.readFileSync(new URL('../src/step15.js',import.meta.url),'utf8');
const page=fs.readFileSync(new URL('../student/social.html',import.meta.url),'utf8');
test('social discovery API requires active authenticated student and parameterized search',()=>{
 assert.match(step,/path === '\/api\/social\/discover'/);
 assert.match(step,/s\.status = 'ACTIVE' AND s\.student_status = 'ACTIVE'/);
 assert.match(step,/s\.id <> \?/);
 assert.match(step,/\.bind\(me\.id, term, term, term, term/);
});
test('social frontend covers privacy, discovery, requests, followers and following',()=>{
 for(const x of ['/api/social/me','/api/social/privacy','/api/social/discover','/api/social/requests','/api/social/profile/','loadConnections','followers','following','/api/social/follow/']) assert.ok(page.includes(x),x);
 assert.match(page,/textContent=msg/);
 assert.match(page,/data-accept/);
 assert.match(page,/data-reject/);
});
test('student navigation links to social page without removing profile routes',()=>{
 for(const f of ['dashboard.html','profile.html','settings.html']){const s=fs.readFileSync(new URL('../student/'+f,import.meta.url),'utf8');assert.match(s,/href="social\.html"/);}
});
