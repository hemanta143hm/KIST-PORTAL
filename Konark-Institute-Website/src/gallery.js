const ADMIN = (u) => ['OWNER', 'ADMIN'].includes(u?.role);

const CATEGORIES = [
  'CAMPUS',
  'ACHIEVEMENTS',
  'WINNERS',
  'EVENTS',
  'STUDENT_ACTIVITIES'
];

async function getDriveToken(env) {
  const { GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN } = env;

  if (!GOOGLE_DRIVE_CLIENT_ID || !GOOGLE_DRIVE_CLIENT_SECRET || !GOOGLE_DRIVE_REFRESH_TOKEN) {
    throw new Error('Google Drive credentials are not configured.');
  }

  const body = new URLSearchParams({
    client_id: GOOGLE_DRIVE_CLIENT_ID,
    client_secret: GOOGLE_DRIVE_CLIENT_SECRET,
    refresh_token: GOOGLE_DRIVE_REFRESH_TOKEN,
    grant_type: 'refresh_token'
  });

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });

  if (!response.ok) throw new Error('Google Drive authentication failed.');
  const data = await response.json();
  if (!data.access_token) throw new Error('Google Drive access token missing.');
  return data.access_token;
}

export async function handleGalleryRoutes({
  request, env, path, corsHeaders, verifyAuthToken, jsonResponse
}) {
  const imageMatch = path.match(/^\/api\/gallery\/images\/([^/]+)$/);
  const itemMatch = path.match(/^\/api\/gallery\/([^/]+)$/);

  // Public gallery: only published photos.
  if (path === '/api/gallery' && request.method === 'GET') {
    const rows = await env.DB.prepare(`
      SELECT id, title, description, category, sort_order, created_at
      FROM kist_home_gallery
      WHERE is_published = 1
      ORDER BY sort_order ASC, created_at DESC
    `).all();

    const data = (rows.results || []).map(row => ({
      ...row,
      imageUrl: `/api/gallery/images/${encodeURIComponent(row.id)}`
    }));

    return jsonResponse({ success: true, count: data.length, data }, 200, corsHeaders);
  }

  // Admin gallery management list.
  if (path === '/api/gallery/manage' && request.method === 'GET') {
    const user = await verifyAuthToken(request.headers.get('Authorization'), env);
    if (!ADMIN(user)) {
      return jsonResponse({ success: false, message: 'Owner/Admin authorization required.' }, user ? 403 : 401, corsHeaders);
    }

    const rows = await env.DB.prepare(`
      SELECT id, title, description, category, file_name, mime_type,
             sort_order, is_published, created_at, updated_at
      FROM kist_home_gallery
      ORDER BY sort_order ASC, created_at DESC
    `).all();

    const data = (rows.results || []).map(row => ({
      ...row,
      imageUrl: `/api/gallery/images/${encodeURIComponent(row.id)}`
    }));

    return jsonResponse({ success: true, count: data.length, data }, 200, corsHeaders);
  }

  // Stream image from Google Drive.
  if (imageMatch && request.method === 'GET') {
    const row = await env.DB.prepare(`
      SELECT drive_file_id, mime_type, is_published
      FROM kist_home_gallery WHERE id = ? LIMIT 1
    `).bind(imageMatch[1]).first();

    if (!row) {
      return jsonResponse({ success: false, message: 'Gallery image not found.' }, 404, corsHeaders);
    }

    if (!row.is_published) {
      const user = await verifyAuthToken(request.headers.get('Authorization'), env);
      if (!ADMIN(user)) {
        return jsonResponse({ success: false, message: 'Gallery image is not published.' }, user ? 403 : 404, corsHeaders);
      }
    }

    try {
      const token = await getDriveToken(env);
      const driveResponse = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.drive_file_id)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!driveResponse.ok) {
        return jsonResponse({ success: false, message: 'Unable to retrieve gallery image.' }, 502, corsHeaders);
      }

      return new Response(driveResponse.body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': row.mime_type,
          'Cache-Control': row.is_published ? 'public, max-age=300' : 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    } catch {
      return jsonResponse({ success: false, message: 'Gallery image storage is temporarily unavailable.' }, 502, corsHeaders);
    }
  }

  // Upload one image. Client can repeat this request for multiple photos.
  if (path === '/api/gallery/upload' && request.method === 'POST') {
    const user = await verifyAuthToken(request.headers.get('Authorization'), env);
    if (!ADMIN(user)) {
      return jsonResponse({ success: false, message: 'Owner/Admin authorization required.' }, user ? 403 : 401, corsHeaders);
    }

    try {
      const form = await request.formData();
      const file = form.get('image');
      const title = String(form.get('title') || '').trim();
      const description = String(form.get('description') || '').trim();
      const category = String(form.get('category') || '').toUpperCase();

      if (!file || typeof file.arrayBuffer !== 'function') {
        return jsonResponse({ success: false, message: 'Please select an image.' }, 400, corsHeaders);
      }
      if (!title || title.length > 150) {
        return jsonResponse({ success: false, message: 'Title is required (maximum 150 characters).' }, 400, corsHeaders);
      }
      if (!CATEGORIES.includes(category)) {
        return jsonResponse({ success: false, message: 'Invalid gallery category.' }, 400, corsHeaders);
      }
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        return jsonResponse({ success: false, message: 'Only PNG, JPEG and WebP images are allowed.' }, 400, corsHeaders);
      }
      if (!file.size || file.size > 10 * 1024 * 1024) {
        return jsonResponse({ success: false, message: 'Image must be smaller than 10 MB.' }, 413, corsHeaders);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const isPng = file.type === 'image/png' &&
        bytes.length >= 8 &&
        [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
      const isJpeg = file.type === 'image/jpeg' &&
        bytes.length >= 3 &&
        bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const isWebp = file.type === 'image/webp' &&
        bytes.length >= 12 &&
        String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';

      if (!isPng && !isJpeg && !isWebp) {
        return jsonResponse({ success: false, message: 'Image content does not match PNG, JPEG or WebP format.' }, 400, corsHeaders);
      }

      const safeName = String(file.name || 'gallery-image')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(-100);
      const fileName = `kist-gallery-${crypto.randomUUID()}-${safeName}`;
      const metadata = { name: fileName };
      if (env.GOOGLE_DRIVE_FOLDER_ID) metadata.parents = [env.GOOGLE_DRIVE_FOLDER_ID];

      const uploadForm = new FormData();
      uploadForm.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      uploadForm.append('file', new Blob([bytes], { type: file.type }), fileName);

      const token = await getDriveToken(env);
      const driveResponse = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: uploadForm
        }
      );

      if (!driveResponse.ok) {
        return jsonResponse({ success: false, message: 'Google Drive upload failed. Check Drive permissions and credentials.' }, 502, corsHeaders);
      }

      const driveFile = await driveResponse.json();
      if (!driveFile.id) throw new Error('Google Drive did not return a file ID.');

      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      await env.DB.prepare(`
        INSERT INTO kist_home_gallery
        (id, title, description, category, drive_file_id, mime_type,
         file_name, sort_order, is_published, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
      `).bind(
        id, title, description.slice(0, 1000), category,
        driveFile.id, file.type, fileName, user.userId, now, now
      ).run();

      return jsonResponse({
        success: true,
        message: 'Photo uploaded. Publish it to show on the Home Page.',
        data: { id, title, description, category, imageUrl: `/api/gallery/images/${id}`, is_published: 0 }
      }, 201, corsHeaders);
    } catch (error) {
      console.error('Gallery upload failed:', error);
      return jsonResponse({ success: false, message: 'Gallery upload failed. Please check storage configuration and try again.' }, 500, corsHeaders);
    }
  }

  // Edit metadata or publish/hide a photo.
  if (itemMatch && request.method === 'PATCH') {
    const user = await verifyAuthToken(request.headers.get('Authorization'), env);
    if (!ADMIN(user)) {
      return jsonResponse({ success: false, message: 'Owner/Admin authorization required.' }, user ? 403 : 401, corsHeaders);
    }

    const old = await env.DB.prepare(
      'SELECT * FROM kist_home_gallery WHERE id = ? LIMIT 1'
    ).bind(itemMatch[1]).first();

    if (!old) return jsonResponse({ success: false, message: 'Gallery photo not found.' }, 404, corsHeaders);

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ success: false, message: 'Invalid JSON request body.' }, 400, corsHeaders);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse({ success: false, message: 'Invalid gallery details.' }, 400, corsHeaders);
    }
    const title = body.title === undefined ? old.title : String(body.title).trim();
    const description = body.description === undefined ? old.description : String(body.description).trim();
    const category = body.category === undefined ? old.category : String(body.category).toUpperCase();
    const sortOrder = body.sortOrder === undefined ? old.sort_order : Number(body.sortOrder);
    const publishedValue = body.isPublished;
    const published = publishedValue === undefined
      ? old.is_published
      : typeof publishedValue === 'boolean'
        ? (publishedValue ? 1 : 0)
        : publishedValue;

    if (!title || title.length > 150 || description.length > 1000 ||
        !CATEGORIES.includes(category) || !Number.isInteger(sortOrder) ||
        sortOrder < 0 || ![0, 1].includes(published)) {
      return jsonResponse({ success: false, message: 'Invalid gallery details.' }, 400, corsHeaders);
    }

    const now = new Date().toISOString();
    await env.DB.prepare(`
      UPDATE kist_home_gallery
      SET title = ?, description = ?, category = ?, sort_order = ?,
          is_published = ?, updated_at = ?
      WHERE id = ?
    `).bind(title, description, category, sortOrder, published, now, old.id).run();

    return jsonResponse({ success: true, message: 'Gallery photo updated.' }, 200, corsHeaders);
  }

  // Remove database record only; Drive original is preserved.
  if (itemMatch && request.method === 'DELETE') {
    const user = await verifyAuthToken(request.headers.get('Authorization'), env);
    if (!ADMIN(user)) {
      return jsonResponse({ success: false, message: 'Owner/Admin authorization required.' }, user ? 403 : 401, corsHeaders);
    }

    const result = await env.DB.prepare(
      'DELETE FROM kist_home_gallery WHERE id = ?'
    ).bind(itemMatch[1]).run();

    if (!Number(result.meta?.changes || 0)) {
      return jsonResponse({ success: false, message: 'Gallery photo not found.' }, 404, corsHeaders);
    }

    return jsonResponse({ success: true, message: 'Gallery record deleted. Original Drive image was preserved.' }, 200, corsHeaders);
  }

  return null;
}
