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

  if (!response.ok) {
    const detail = await response.text();
    console.error('Google OAuth refresh failed:', response.status, detail);
    throw new Error('Google Drive authentication failed. Check Worker logs for OAuth error.');
  }
  const data = await response.json();
  if (!data.access_token) throw new Error('Google Drive access token missing.');
  return data.access_token;
}

export async function handleBrandRoutes({ request, env, path, corsHeaders, verifyAuthToken, jsonResponse }) {
  const assetMatch = path.match(/^\/api\/brand\/assets\/(logo|campus)$/);

  if (path === '/api/brand' && request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT asset_type, mime_type, updated_at FROM kist_brand_assets'
    ).all();

    const rows = result.results || [];
    const logo = rows.find(x => x.asset_type === 'logo');
    const campus = rows.find(x => x.asset_type === 'campus');
    const version = rows.map(x => x.updated_at).sort().join('|') || 'default';

    const assetUrl = (type, row) => row
      ? `${new URL(`/api/brand/assets/${type}`, request.url).toString()}?v=${encodeURIComponent(row.updated_at)}`
      : null;

    return jsonResponse({
      success: true,
      version,
      isCustom: { logo: !!logo, campus: !!campus },
      paths: {
        KIST_LOGO: assetUrl('logo', logo),
        KIST_CAMPUS_BACKGROUND: assetUrl('campus', campus)
      }
    }, 200, corsHeaders);
  }

  if (assetMatch && request.method === 'GET') {
    const type = assetMatch[1];
    const row = await env.DB.prepare(
      'SELECT drive_file_id, mime_type FROM kist_brand_assets WHERE asset_type = ?'
    ).bind(type).first();

    if (!row) return jsonResponse({ success: false, message: 'Brand asset not found.' }, 404, corsHeaders);

    try {
      const token = await getDriveToken(env);
      const driveResponse = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.drive_file_id)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!driveResponse.ok) {
        return jsonResponse({ success: false, message: 'Unable to retrieve brand image from storage.' }, 502, corsHeaders);
      }

      return new Response(driveResponse.body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': row.mime_type,
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    } catch (error) {
      return jsonResponse({ success: false, message: 'Brand image storage is temporarily unavailable.' }, 502, corsHeaders);
    }
  }

  if (path === '/api/brand/upload' && request.method === 'POST') {
    const user = await verifyAuthToken(request.headers.get('Authorization'), env);
    if (!user || user.role !== 'OWNER') {
      return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
    }

    try {
      const body = await request.formData();
      const type = body.get('assetType');
      const imageFile = body.get('file');

      if (!['logo', 'campus'].includes(type)) {
        return jsonResponse({ success: false, message: 'Invalid branding asset type.' }, 400, corsHeaders);
      }

      if (!imageFile || typeof imageFile.arrayBuffer !== 'function') {
        return jsonResponse({ success: false, message: 'Please select an image file.' }, 400, corsHeaders);
      }

      const mimeType = imageFile.type;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
        return jsonResponse({ success: false, message: 'Only PNG, JPEG and WebP images are allowed.' }, 400, corsHeaders);
      }

      const maxBytes = type === 'logo' ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
      if (imageFile.size <= 0 || imageFile.size > maxBytes) {
        return jsonResponse({ success: false, message: 'Image exceeds the allowed file size.' }, 413, corsHeaders);
      }

      const bytes = new Uint8Array(await imageFile.arrayBuffer());
      const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1];
      const fileName = `kist-${type}.${extension}`;
      const metadata = { name: fileName };
      if (env.GOOGLE_DRIVE_FOLDER_ID) metadata.parents = [env.GOOGLE_DRIVE_FOLDER_ID];

      const uploadForm = new FormData();
      uploadForm.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      uploadForm.append('file', new Blob([bytes], { type: mimeType }), fileName);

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
        return jsonResponse({ success: false, message: 'Google Drive upload failed. Please check Drive permissions and credentials.' }, 502, corsHeaders);
      }

      const driveFile = await driveResponse.json();
      if (!driveFile.id) throw new Error('Google Drive did not return a file ID.');

      const now = new Date().toISOString();
      await env.DB.prepare(`
        INSERT INTO kist_brand_assets (asset_type, drive_file_id, mime_type, file_name, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(asset_type) DO UPDATE SET
          drive_file_id=excluded.drive_file_id,
          mime_type=excluded.mime_type,
          file_name=excluded.file_name,
          updated_by=excluded.updated_by,
          updated_at=excluded.updated_at
      `).bind(type, driveFile.id, mimeType, fileName, user.userId, now).run();

      const publicPath = `${new URL(`/api/brand/assets/${type}`, request.url).toString()}?v=${encodeURIComponent(now)}`;

      return jsonResponse({
        success: true,
        message: `${type === 'logo' ? 'Logo' : 'Campus image'} uploaded and saved.`,
        path: publicPath,
        version: now
      }, 200, corsHeaders);
    } catch (error) {
      return jsonResponse({ success: false, message: error.message || 'Brand upload failed.' }, 500, corsHeaders);
    }
  }

  return null;
}
