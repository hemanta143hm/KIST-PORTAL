const stamp = () => new Date().toISOString();
const makeId = () => `KISTFOL${crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
const clean = (value, max = 120) => String(value ?? '').trim().slice(0, max);
const json = (data, status, cors) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
});
const pageArgs = url => {
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 20) || 20));
  return { page, limit, offset: (page - 1) * limit };
};

/**
 * Phase 13 / Patch 13: secure student social graph foundation.
 * Student accounts only. Profiles default to PRIVATE until the student opts in.
 */
export async function handleStep15({ request, env, path, url, corsHeaders, verifyAuthToken }) {
  if (!path.startsWith('/api/social/')) return null;

  // Public, read-only profile. Only explicitly PUBLIC student profiles are exposed.
  const publicProfileMatch = path.match(/^\/api\/social\/public-profile\/([^/]+)$/);
  if (publicProfileMatch && request.method === 'GET') {
    let studentCode;
    try {
      studentCode = decodeURIComponent(publicProfileMatch[1]);
    } catch {
      return json({ success: false, message: 'Public profile not found.' }, 404, corsHeaders);
    }

    const db = env.DB;
    const student = await db.prepare(`
      SELECT s.id, s.student_id, s.name, s.program, s.branch, s.profile_photo
      FROM d1_student s
      JOIN d1_user u ON u.id = s.user_id
        AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
      JOIN d1_student_social_settings ss ON ss.student_id = s.id
        AND ss.visibility = 'PUBLIC'
      WHERE s.student_id = ?
        AND s.status = 'ACTIVE'
        AND s.student_status = 'ACTIVE'
      LIMIT 1
    `).bind(studentCode).first();

    // Same response for private, missing and inactive profiles.
    if (!student) {
      return json({ success: false, message: 'Public profile not found.' }, 404, corsHeaders);
    }

    const stats = await db.prepare(`
      SELECT
        COALESCE(SUM(a.points_awarded), 0) AS points,
        COUNT(a.id) AS attempts,
        COALESCE(SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correctAnswers
      FROM d1_study_attempt a
      WHERE a.student_id = ? AND a.submitted_at IS NOT NULL
    `).bind(student.id).first();

    return json({
      success: true,
      data: {
        studentId: student.student_id,
        name: student.name,
        program: student.program,
        branch: student.branch,
        profilePhoto: student.profile_photo || '',
        points: Number(stats?.points || 0),
        attempts: Number(stats?.attempts || 0),
        correctAnswers: Number(stats?.correctAnswers || 0)
      }
    }, 200, corsHeaders);
  }

  const user = await verifyAuthToken(
    request.headers.get('Authorization') || request.headers.get('x-kist-token'), env
  );
  if (!user) return json({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
  if (user.role !== 'STUDENT') {
    return json({ success: false, message: 'Active student account required.' }, 403, corsHeaders);
  }

  const db = env.DB;
  const me = await db.prepare(`
    SELECT s.id, s.user_id, s.student_id, s.name, s.program, s.branch,
      s.profile_photo, s.status, s.student_status
    FROM d1_student s
    JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
    WHERE s.user_id = ? AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
    LIMIT 1
  `).bind(user.userId).first();
  if (!me) return json({ success: false, message: 'Active student profile required.' }, 403, corsHeaders);

  const settingsFor = async studentId => db.prepare(
    "SELECT visibility FROM d1_student_social_settings WHERE student_id = ? LIMIT 1"
  ).bind(studentId).first();
  const findStudent = async identifier => db.prepare(`
    SELECT s.id, s.user_id, s.student_id, s.name, s.program, s.branch, s.profile_photo
    FROM d1_student s
    JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
    WHERE (s.id = ? OR s.student_id = ?)
      AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
    LIMIT 1
  `).bind(identifier, identifier).first();
  const relationship = async (followerId, followedId) => db.prepare(
    'SELECT id, status FROM d1_student_follow WHERE follower_student_id = ? AND followed_student_id = ? LIMIT 1'
  ).bind(followerId, followedId).first();
  const canView = async target => {
    if (target.id === me.id) return true;
    const settings = await settingsFor(target.id);
    if ((settings?.visibility || 'PRIVATE') === 'PUBLIC') return true;
    const edge = await relationship(me.id, target.id);
    return edge?.status === 'ACCEPTED';
  };
  const safeStudent = row => ({
    studentId: row.student_id,
    name: row.name,
    program: row.program,
    branch: row.branch,
    profilePhoto: row.profile_photo || '',
  });

  const postId = () => `KISTPOST${crypto.randomUUID().replace(/-/g, '').slice(0, 18).toUpperCase()}`;
  const commentId = () => `KISTCMT${crypto.randomUUID().replace(/-/g, '').slice(0, 18).toUpperCase()}`;
  const likeId = () => `KISTLIKE${crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
  const postAccess = async post => {
    if (!post) return false;
    const author = await findStudent(post.student_id);
    return Boolean(author && await canView(author));
  };
  const postSummary = async row => {
    const counts = await db.prepare(`
      SELECT (SELECT COUNT(*) FROM d1_student_post_likes WHERE post_id = ?) AS likes,
             (SELECT COUNT(*) FROM d1_student_post_comments WHERE post_id = ?) AS comments,
             EXISTS(SELECT 1 FROM d1_student_post_likes WHERE post_id = ? AND student_id = ?) AS likedByMe
    `).bind(row.id, row.id, row.id, me.id).first();
    return {
      id: row.id, content: row.content, createdAt: row.created_at, updatedAt: row.updated_at,
      author: { studentId: row.author_student_id, name: row.author_name, program: row.program, branch: row.branch, profilePhoto: row.profile_photo || '' },
      likes: Number(counts?.likes || 0), comments: Number(counts?.comments || 0), likedByMe: Boolean(counts?.likedByMe),
    };
  };
  const countsFor = async studentId => {
    const row = await db.prepare(`
      SELECT
        SUM(CASE WHEN followed_student_id = ? AND status = 'ACCEPTED' THEN 1 ELSE 0 END) AS followers,
        SUM(CASE WHEN follower_student_id = ? AND status = 'ACCEPTED' THEN 1 ELSE 0 END) AS following,
        SUM(CASE WHEN followed_student_id = ? AND status = 'REQUESTED' THEN 1 ELSE 0 END) AS pendingRequests
      FROM d1_student_follow
      WHERE followed_student_id = ? OR follower_student_id = ?
    `).bind(studentId, studentId, studentId, studentId, studentId).first();
    return {
      followers: Number(row?.followers || 0),
      following: Number(row?.following || 0),
      pendingRequests: studentId === me.id ? Number(row?.pendingRequests || 0) : undefined,
    };
  };

  if (path === '/api/social/me' && request.method === 'GET') {
    const settings = await settingsFor(me.id);
    return json({
      success: true,
      data: {
        profile: safeStudent(me),
        visibility: settings?.visibility || 'PRIVATE',
        counts: await countsFor(me.id),
      },
    }, 200, corsHeaders);
  }

  if (path === '/api/social/privacy' && request.method === 'PATCH') {
    const body = await request.json().catch(() => null);
    const visibility = clean(body?.visibility, 20).toUpperCase();
    if (!['PUBLIC', 'PRIVATE'].includes(visibility)) {
      return json({ success: false, message: 'Visibility must be PUBLIC or PRIVATE.' }, 400, corsHeaders);
    }
    const now = stamp();
    await db.prepare(`
      INSERT INTO d1_student_social_settings (student_id, visibility, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(student_id) DO UPDATE SET visibility = excluded.visibility, updated_at = excluded.updated_at
    `).bind(me.id, visibility, now, now).run();
    return json({ success: true, message: 'Social privacy updated.', visibility }, 200, corsHeaders);
  }

  let match = path.match(/^\/api\/social\/follow\/([^/]+)$/);
  if (match && request.method === 'POST') {
    const target = await findStudent(decodeURIComponent(match[1]));
    if (!target) return json({ success: false, message: 'Student not found.' }, 404, corsHeaders);
    if (target.id === me.id) return json({ success: false, message: 'You cannot follow your own account.' }, 400, corsHeaders);

    const existing = await relationship(me.id, target.id);
    if (existing?.status === 'ACCEPTED' || existing?.status === 'REQUESTED') {
      return json({ success: false, message: existing.status === 'ACCEPTED' ? 'You already follow this student.' : 'Follow request is already pending.', status: existing.status }, 409, corsHeaders);
    }
    const settings = await settingsFor(target.id);
    const status = (settings?.visibility || 'PRIVATE') === 'PUBLIC' ? 'ACCEPTED' : 'REQUESTED';
    const now = stamp();
    if (existing?.status === 'REJECTED') {
      await db.prepare('UPDATE d1_student_follow SET status = ?, updated_at = ? WHERE id = ? AND follower_student_id = ?')
        .bind(status, now, existing.id, me.id).run();
    } else {
      await db.prepare(`
        INSERT INTO d1_student_follow (id, follower_student_id, followed_student_id, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(makeId(), me.id, target.id, status, now, now).run();
    }
    return json({ success: true, message: status === 'ACCEPTED' ? 'Student followed.' : 'Follow request sent.', status, target: safeStudent(target) }, 201, corsHeaders);
  }

  if (match && request.method === 'DELETE') {
    const target = await findStudent(decodeURIComponent(match[1]));
    if (!target) return json({ success: false, message: 'Student not found.' }, 404, corsHeaders);
    if (target.id === me.id) return json({ success: false, message: 'Invalid follow target.' }, 400, corsHeaders);
    const result = await db.prepare('DELETE FROM d1_student_follow WHERE follower_student_id = ? AND followed_student_id = ?')
      .bind(me.id, target.id).run();
    return json({ success: true, message: Number(result?.meta?.changes || 0) ? 'Follow removed or request cancelled.' : 'No follow relationship existed.', following: false }, 200, corsHeaders);
  }

  if (path === '/api/social/discover' && request.method === 'GET') {
    const { page, limit, offset } = pageArgs(url);
    const query = clean(url.searchParams.get('q'), 80);
    if (query.length < 2) return json({ success: true, data: [], page, limit, total: 0 }, 200, corsHeaders);
    const term = `%${query.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
    const totalRow = await db.prepare(`
      SELECT COUNT(*) AS total FROM d1_student s
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
      WHERE s.id <> ? AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
        AND (s.name LIKE ? ESCAPE '\\' OR s.student_id LIKE ? ESCAPE '\\' OR s.program LIKE ? ESCAPE '\\' OR s.branch LIKE ? ESCAPE '\\')
    `).bind(me.id, term, term, term, term).first();
    const rows = await db.prepare(`
      SELECT s.id, s.student_id AS studentId, s.name, s.program, s.branch, s.profile_photo AS profilePhoto
      FROM d1_student s
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
      WHERE s.id <> ? AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
        AND (s.name LIKE ? ESCAPE '\\' OR s.student_id LIKE ? ESCAPE '\\' OR s.program LIKE ? ESCAPE '\\' OR s.branch LIKE ? ESCAPE '\\')
      ORDER BY s.name COLLATE NOCASE LIMIT ? OFFSET ?
    `).bind(me.id, term, term, term, term, limit, offset).all();
    const data = await Promise.all((rows.results || []).map(async row => {
      const edge = await relationship(me.id, row.id);
      const settings = await settingsFor(row.id);
      return { ...safeStudent(row), visibility: settings?.visibility || 'PRIVATE', followStatus: edge?.status || 'NONE' };
    }));
    return json({ success: true, data, page, limit, total: Number(totalRow?.total || 0) }, 200, corsHeaders);
  }

  if (path === '/api/social/requests' && request.method === 'GET') {
    const { page, limit, offset } = pageArgs(url);
    const totalRow = await db.prepare("SELECT COUNT(*) AS total FROM d1_student_follow WHERE followed_student_id = ? AND status = 'REQUESTED'")
      .bind(me.id).first();
    const rows = await db.prepare(`
      SELECT f.id AS relationshipId, f.created_at AS requestedAt,
        s.student_id AS studentId, s.name, s.program, s.branch, s.profile_photo AS profilePhoto
      FROM d1_student_follow f
      JOIN d1_student s ON s.id = f.follower_student_id
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE'
      WHERE f.followed_student_id = ? AND f.status = 'REQUESTED'
        AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
      ORDER BY f.created_at DESC LIMIT ? OFFSET ?
    `).bind(me.id, limit, offset).all();
    return json({ success: true, data: rows.results || [], page, limit, total: Number(totalRow?.total || 0) }, 200, corsHeaders);
  }

  match = path.match(/^\/api\/social\/requests\/([^/]+)$/);
  if (match && request.method === 'PATCH') {
    const body = await request.json().catch(() => null);
    const action = clean(body?.action, 20).toUpperCase();
    if (!['ACCEPT', 'REJECT'].includes(action)) return json({ success: false, message: 'Action must be ACCEPT or REJECT.' }, 400, corsHeaders);
    const result = await db.prepare(`
      UPDATE d1_student_follow SET status = ?, updated_at = ?
      WHERE id = ? AND followed_student_id = ? AND status = 'REQUESTED'
    `).bind(action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED', stamp(), decodeURIComponent(match[1]), me.id).run();
    if (!Number(result?.meta?.changes || 0)) return json({ success: false, message: 'Pending follow request not found.' }, 404, corsHeaders);
    return json({ success: true, message: action === 'ACCEPT' ? 'Follow request accepted.' : 'Follow request rejected.', status: action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED' }, 200, corsHeaders);
  }

  match = path.match(/^\/api\/social\/profile\/([^/]+)$/);
  if (match && request.method === 'GET') {
    const target = await findStudent(decodeURIComponent(match[1]));
    if (!target) return json({ success: false, message: 'Student not found.' }, 404, corsHeaders);
    const settings = await settingsFor(target.id);
    const edge = target.id === me.id ? null : await relationship(me.id, target.id);
    const visible = await canView(target);
    if (!visible) {
      return json({ success: false, profilePrivate: true, message: 'This student profile is private.', followStatus: edge?.status || 'NONE' }, 403, corsHeaders);
    }
    return json({ success: true, data: {
      profile: safeStudent(target),
      visibility: settings?.visibility || 'PRIVATE',
      isFollowing: edge?.status === 'ACCEPTED',
      followStatus: edge?.status || 'NONE',
      counts: await countsFor(target.id),
    } }, 200, corsHeaders);
  }

  match = path.match(/^\/api\/social\/students\/([^/]+)\/(followers|following)$/);
  if (match && request.method === 'GET') {
    const target = await findStudent(decodeURIComponent(match[1]));
    if (!target) return json({ success: false, message: 'Student not found.' }, 404, corsHeaders);
    if (!await canView(target)) return json({ success: false, profilePrivate: true, message: 'This student profile is private.' }, 403, corsHeaders);
    const direction = match[2];
    const { page, limit, offset } = pageArgs(url);
    const ownerColumn = direction === 'followers' ? 'f.followed_student_id' : 'f.follower_student_id';
    const joinedColumn = direction === 'followers' ? 'f.follower_student_id' : 'f.followed_student_id';
    const totalRow = await db.prepare(`SELECT COUNT(*) AS total FROM d1_student_follow f WHERE ${ownerColumn} = ? AND f.status = 'ACCEPTED'`)
      .bind(target.id).first();
    const rows = await db.prepare(`
      SELECT s.student_id AS studentId, s.name, s.program, s.branch, s.profile_photo AS profilePhoto
      FROM d1_student_follow f
      JOIN d1_student s ON s.id = ${joinedColumn}
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE'
      WHERE ${ownerColumn} = ? AND f.status = 'ACCEPTED'
        AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
      ORDER BY f.created_at DESC LIMIT ? OFFSET ?
    `).bind(target.id, limit, offset).all();
    return json({ success: true, data: rows.results || [], page, limit, total: Number(totalRow?.total || 0), type: direction }, 200, corsHeaders);
  }

  // Student activity feed: only own posts and posts from accepted followed students.
  if (path === '/api/social/feed' && request.method === 'GET') {
    const { page, limit, offset } = pageArgs(url);
    const rows = await db.prepare(`
      SELECT p.id, p.content, p.created_at, p.updated_at,
        s.student_id AS author_student_id, s.name AS author_name, s.program, s.branch, s.profile_photo
      FROM d1_student_posts p
      JOIN d1_student s ON s.id = p.student_id
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE' AND u.role = 'STUDENT'
      WHERE s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
        AND (
          p.student_id = ?
          OR EXISTS (
            SELECT 1 FROM d1_student_follow f
            WHERE f.follower_student_id = ? AND f.followed_student_id = p.student_id AND f.status = 'ACCEPTED'
          )
          OR EXISTS (
            SELECT 1 FROM d1_student_social_settings ss
            WHERE ss.student_id = p.student_id AND ss.visibility = 'PUBLIC'
          )
        )
      ORDER BY p.created_at DESC LIMIT ? OFFSET ?
    `).bind(me.id, me.id, limit, offset).all();
    const visible = [];
    for (const row of rows.results || []) {
      const author = await findStudent(row.author_student_id);
      if (author && await canView(author)) visible.push(await postSummary(row));
    }
    return json({ success: true, data: visible, page, limit }, 200, corsHeaders);
  }

  if (path === '/api/social/posts' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const content = clean(body?.content, 2000);
    if (!content) return json({ success: false, message: 'Post content is required.' }, 400, corsHeaders);
    const id = postId(), now = stamp();
    await db.prepare('INSERT INTO d1_student_posts (id, student_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, me.id, content, now, now).run();
    return json({ success: true, message: 'Post created.', id }, 201, corsHeaders);
  }

  let activityMatch = path.match(/^\/api\/social\/posts\/([^/]+)$/);
  if (activityMatch && ['PATCH', 'DELETE'].includes(request.method)) {
    const id = decodeURIComponent(activityMatch[1]);
    const post = await db.prepare('SELECT id, student_id FROM d1_student_posts WHERE id = ? LIMIT 1').bind(id).first();
    if (!post) return json({ success: false, message: 'Post not found.' }, 404, corsHeaders);
    if (post.student_id !== me.id) return json({ success: false, message: 'You can only manage your own posts.' }, 403, corsHeaders);
    if (request.method === 'DELETE') {
      await db.prepare('DELETE FROM d1_student_posts WHERE id = ? AND student_id = ?').bind(id, me.id).run();
      return json({ success: true, message: 'Post deleted.' }, 200, corsHeaders);
    }
    const body = await request.json().catch(() => null);
    const content = clean(body?.content, 2000);
    if (!content) return json({ success: false, message: 'Post content is required.' }, 400, corsHeaders);
    await db.prepare('UPDATE d1_student_posts SET content = ?, updated_at = ? WHERE id = ? AND student_id = ?')
      .bind(content, stamp(), id, me.id).run();
    return json({ success: true, message: 'Post updated.' }, 200, corsHeaders);
  }

  activityMatch = path.match(/^\/api\/social\/posts\/([^/]+)\/like$/);
  if (activityMatch && ['POST', 'DELETE'].includes(request.method)) {
    const id = decodeURIComponent(activityMatch[1]);
    const post = await db.prepare('SELECT id, student_id FROM d1_student_posts WHERE id = ? LIMIT 1').bind(id).first();
    if (!post) return json({ success: false, message: 'Post not found.' }, 404, corsHeaders);
    if (!await postAccess(post)) return json({ success: false, message: 'This post is not available to you.' }, 403, corsHeaders);
    if (request.method === 'POST') {
      await db.prepare('INSERT OR IGNORE INTO d1_student_post_likes (id, post_id, student_id, created_at) VALUES (?, ?, ?, ?)')
        .bind(likeId(), id, me.id, stamp()).run();
      return json({ success: true, liked: true }, 200, corsHeaders);
    }
    await db.prepare('DELETE FROM d1_student_post_likes WHERE post_id = ? AND student_id = ?').bind(id, me.id).run();
    return json({ success: true, liked: false }, 200, corsHeaders);
  }

  activityMatch = path.match(/^\/api\/social\/posts\/([^/]+)\/comments$/);
  if (activityMatch && ['GET', 'POST'].includes(request.method)) {
    const id = decodeURIComponent(activityMatch[1]);
    const post = await db.prepare('SELECT id, student_id FROM d1_student_posts WHERE id = ? LIMIT 1').bind(id).first();
    if (!post) return json({ success: false, message: 'Post not found.' }, 404, corsHeaders);
    if (!await postAccess(post)) return json({ success: false, message: 'This post is not available to you.' }, 403, corsHeaders);
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const content = clean(body?.content, 1000);
      if (!content) return json({ success: false, message: 'Comment content is required.' }, 400, corsHeaders);
      const comment = commentId(), now = stamp();
      await db.prepare('INSERT INTO d1_student_post_comments (id, post_id, student_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(comment, id, me.id, content, now, now).run();
      return json({ success: true, message: 'Comment added.', id: comment }, 201, corsHeaders);
    }
    const rows = await db.prepare(`
      SELECT c.id, c.content, c.created_at AS createdAt, s.student_id AS studentId,
        s.name, s.program, s.branch, s.profile_photo AS profilePhoto
      FROM d1_student_post_comments c
      JOIN d1_student s ON s.id = c.student_id
      JOIN d1_user u ON u.id = s.user_id AND u.status = 'ACTIVE'
      WHERE c.post_id = ? AND s.status = 'ACTIVE' AND s.student_status = 'ACTIVE'
      ORDER BY c.created_at ASC LIMIT 100
    `).bind(id).all();
    const visibleComments = [];
    for (const row of rows.results || []) {
      const commenter = await findStudent(row.studentId);
      if (commenter && await canView(commenter)) visibleComments.push(row);
    }
    return json({ success: true, data: visibleComments }, 200, corsHeaders);
  }

  activityMatch = path.match(/^\/api\/social\/comments\/([^/]+)$/);
  if (activityMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(activityMatch[1]);
    const comment = await db.prepare(`
      SELECT c.id, c.student_id, p.student_id AS post_owner_id
      FROM d1_student_post_comments c JOIN d1_student_posts p ON p.id = c.post_id
      WHERE c.id = ? LIMIT 1
    `).bind(id).first();
    if (!comment) return json({ success: false, message: 'Comment not found.' }, 404, corsHeaders);
    if (comment.student_id !== me.id && comment.post_owner_id !== me.id) {
      return json({ success: false, message: 'You cannot delete this comment.' }, 403, corsHeaders);
    }
    await db.prepare('DELETE FROM d1_student_post_comments WHERE id = ?').bind(id).run();
    return json({ success: true, message: 'Comment deleted.' }, 200, corsHeaders);
  }

  return json({ success: false, message: 'Social route or method not found.' }, 404, corsHeaders);
}
