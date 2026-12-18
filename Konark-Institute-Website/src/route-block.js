      // Patch 18: legacy-compatible Exam Room APIs plus Cloudflare storage diagnostics.
      const examRoomMatch = path.match(/^\/api\/exam-rooms(?:\/([^/]+)(?:\/(status))?)?$/);
      if (examRoomMatch) {
        const authUser = await verifyAuthToken(request.headers.get('Authorization') || request.headers.get('x-kist-token'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        const key = examRoomMatch[1] ? decodeURIComponent(examRoomMatch[1]) : null;
        const ownerOnly = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
        if (ownerOnly && authUser.role !== 'OWNER') return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
        if (['GET'].includes(request.method) && !['OWNER', 'TEACHER'].includes(authUser.role)) return jsonResponse({ success: false, message: 'Owner/Teacher authorization required.' }, 403, corsHeaders);
        const roomByKey = async (value) => env.DB.prepare('SELECT * FROM d1_exam_room WHERE id=? OR upper(room_id)=upper(?) LIMIT 1').bind(String(value || ''), String(value || '')).first();
        const parseFacilities = (value) => Array.isArray(value) ? value.map(x => String(x).trim()).filter(Boolean) : typeof value === 'string' ? value.split(',').map(x => x.trim()).filter(Boolean) : [];
        const safeRoom = (r) => r ? ({ ...r, _id: r.id, roomId: r.room_id, roomName: r.room_name, roomNumber: r.room_number, roomType: r.room_type, isActive: Boolean(r.is_active), facilities: (() => { try { return JSON.parse(r.facilities || '[]'); } catch (_) { return []; } })(), createdAt: r.created_at, updatedAt: r.updated_at }) : null;
        if (request.method === 'GET' && !key) {
          const q = url.searchParams, where = [], args = [];
          if (q.get('activeOnly') === 'true') where.push("status='ACTIVE'");
          else if (q.get('status')) { where.push('status=?'); args.push(q.get('status').toUpperCase()); }
          if (q.get('building')) { where.push('lower(building) LIKE ?'); args.push(`%${q.get('building').toLowerCase()}%`); }
          if (q.get('roomType')) { where.push('room_type=?'); args.push(q.get('roomType').toUpperCase()); }
          if (q.get('search')) { where.push('(lower(room_name) LIKE ? OR lower(room_id) LIKE ? OR lower(building) LIKE ?)'); const term=`%${q.get('search').trim().toLowerCase()}%`; args.push(term,term,term); }
          const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
          const { results = [] } = await env.DB.prepare(`SELECT * FROM d1_exam_room${clause} ORDER BY building,floor,room_name`).bind(...args).all();
          return jsonResponse({ success: true, data: results.map(safeRoom), total: results.length }, 200, corsHeaders);
        }
        if (request.method === 'GET' && key) { const room=await roomByKey(key); return room ? jsonResponse({success:true,data:safeRoom(room)},200,corsHeaders) : jsonResponse({success:false,message:'Exam room not found'},404,corsHeaders); }
        if (request.method === 'POST' && !key) {
          const b=await request.json(); const roomName=String(b.roomName||'').trim(), building=String(b.building||'').trim();
          const capacity=Number.parseInt(b.capacity,10); const roomType=String(b.roomType||'CLASSROOM').toUpperCase(); const status=String(b.status||'ACTIVE').toUpperCase();
          if(!roomName)return jsonResponse({success:false,message:'Room name is required'},400,corsHeaders);
          if(!building)return jsonResponse({success:false,message:'Building name is required'},400,corsHeaders);
          if(!Number.isInteger(capacity)||capacity<1)return jsonResponse({success:false,message:'Room capacity must be a positive integer'},400,corsHeaders);
          if(!['CLASSROOM','LAB','HALL','AUDITORIUM','OTHER'].includes(roomType))return jsonResponse({success:false,message:'Invalid room type'},400,corsHeaders);
          if(!['ACTIVE','INACTIVE'].includes(status))return jsonResponse({success:false,message:'Invalid room status'},400,corsHeaders);
          if(await env.DB.prepare('SELECT id FROM d1_exam_room WHERE lower(room_name)=lower(?) LIMIT 1').bind(roomName).first())return jsonResponse({success:false,message:`A room with the name '${roomName}' already exists.`},400,corsHeaders);
          const id=crypto.randomUUID(), roomId=`KISTROOM${crypto.randomUUID().replace(/-/g,'').slice(0,5).toUpperCase()}`, now=new Date().toISOString();
          await env.DB.prepare('INSERT INTO d1_exam_room (id,room_id,room_name,room_number,building,floor,capacity,room_type,facilities,is_active,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,roomId,roomName,roomName,building,String(b.floor||'Ground Floor').trim(),capacity,roomType,JSON.stringify(parseFacilities(b.facilities)),status==='ACTIVE'?1:0,status,now,now).run();
          const room=await roomByKey(id); return jsonResponse({success:true,message:`Exam Room '${roomName}' (${roomId}) created successfully`,data:safeRoom(room)},201,corsHeaders);
        }
        if (key && request.method === 'PUT' && !examRoomMatch[2]) {
          const old=await roomByKey(key); if(!old)return jsonResponse({success:false,message:'Exam room not found'},404,corsHeaders);
          const b=await request.json(), roomName=b.roomName===undefined?old.room_name:String(b.roomName).trim(), building=b.building===undefined?old.building:String(b.building).trim();
          const capacity=b.capacity===undefined?Number(old.capacity):Number.parseInt(b.capacity,10), roomType=String(b.roomType===undefined?old.room_type:b.roomType).toUpperCase(), status=String(b.status===undefined?old.status:b.status).toUpperCase();
          if(!roomName||!building)return jsonResponse({success:false,message:'Room name and building name are required'},400,corsHeaders);
          if(!Number.isInteger(capacity)||capacity<1)return jsonResponse({success:false,message:'Invalid capacity value'},400,corsHeaders);
          if(!['CLASSROOM','LAB','HALL','AUDITORIUM','OTHER'].includes(roomType)||!['ACTIVE','INACTIVE'].includes(status))return jsonResponse({success:false,message:'Invalid room type or status'},400,corsHeaders);
          if(await env.DB.prepare('SELECT id FROM d1_exam_room WHERE lower(room_name)=lower(?) AND id<>? LIMIT 1').bind(roomName,old.id).first())return jsonResponse({success:false,message:`Another room named '${roomName}' already exists`},400,corsHeaders);
          const now=new Date().toISOString(); await env.DB.prepare('UPDATE d1_exam_room SET room_name=?,room_number=?,building=?,floor=?,capacity=?,room_type=?,facilities=?,is_active=?,status=?,updated_at=? WHERE id=?').bind(roomName,roomName,building,b.floor===undefined?old.floor:String(b.floor).trim(),capacity,roomType,JSON.stringify(b.facilities===undefined?(safeRoom(old).facilities):parseFacilities(b.facilities)),status==='ACTIVE'?1:0,status,now,old.id).run();
          return jsonResponse({success:true,message:'Exam room updated successfully',data:safeRoom(await roomByKey(old.id))},200,corsHeaders);
        }
        if (key && request.method === 'PATCH' && examRoomMatch[2] === 'status') {
          const old=await roomByKey(key); if(!old)return jsonResponse({success:false,message:'Exam room not found'},404,corsHeaders);
          const b=await request.json(), status=String(b.status||'').toUpperCase(); if(!['ACTIVE','INACTIVE'].includes(status))return jsonResponse({success:false,message:"Status must be either 'ACTIVE' or 'INACTIVE'"},400,corsHeaders);
          await env.DB.prepare('UPDATE d1_exam_room SET status=?,is_active=?,updated_at=? WHERE id=?').bind(status,status==='ACTIVE'?1:0,new Date().toISOString(),old.id).run();
          return jsonResponse({success:true,message:`Room '${old.room_name}' status updated to ${status}`,data:safeRoom(await roomByKey(old.id))},200,corsHeaders);
        }
        if (key && request.method === 'DELETE') {
          const old=await roomByKey(key); if(!old)return jsonResponse({success:false,message:'Exam room not found'},404,corsHeaders);
          const usage=await env.DB.prepare('SELECT COUNT(*) AS total FROM d1_exam_schedule WHERE room_id=? OR room=?').bind(old.id,old.id).first();
          if(Number(usage?.total||0)>0)return jsonResponse({success:false,message:`Cannot delete room '${old.room_name}' because it is associated with ${usage.total} exam schedule(s). Please deactivate it instead.`},400,corsHeaders);
          await env.DB.prepare('DELETE FROM d1_exam_room WHERE id=?').bind(old.id).run(); return jsonResponse({success:true,message:`Exam Room '${old.room_name}' deleted successfully`},200,corsHeaders);
        }
        return jsonResponse({success:false,message:'Exam room route not found.'},404,corsHeaders);
      }

      // Patch 24: fail closed for retired generic filesystem/Firebase storage endpoints.
      // Binary files are handled only by feature-specific Google Drive + D1 routes.
      if (path === '/api/storage/migrate' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization') || request.headers.get('x-kist-token'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        if (authUser.role !== 'OWNER') return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
        return jsonResponse({ success: false, code: 'LEGACY_STORAGE_MIGRATION_DISABLED', message: 'Legacy Firebase/local-filesystem migration is disabled. Google Drive is the only binary storage provider; D1 stores metadata and references.' }, 410, corsHeaders);
      }
      const legacyStorageFileMatch = path.match(/^\/api\/storage\/files\/([^/]+)\/([^/]+)$/);
      if (legacyStorageFileMatch && request.method === 'GET') {
        return jsonResponse({ success: false, code: 'LEGACY_GENERIC_FILE_STREAM_DISABLED', message: 'The legacy generic filesystem streaming endpoint is disabled. Use the authenticated module-specific Google Drive download endpoint.' }, 410, corsHeaders);
      }

      // Google Drive is the only binary-file provider; D1 stores metadata and references.
      if ((path === '/api/storage/status' || path === '/api/storage/node-health') && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization') || request.headers.get('x-kist-token'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        if (!['OWNER', 'ADMIN'].includes(authUser.role)) return jsonResponse({ success: false, message: 'Owner/Admin authorization required.' }, 403, corsHeaders);

        const configured = Boolean(env.GOOGLE_DRIVE_CLIENT_ID && env.GOOGLE_DRIVE_CLIENT_SECRET && env.GOOGLE_DRIVE_REFRESH_TOKEN);
        if (path === '/api/storage/status') {
          return jsonResponse({
            success: true,
            storage: {
              provider: configured ? 'GOOGLE_DRIVE' : 'NOT_CONFIGURED',
              metadataProvider: 'CLOUDFLARE_D1',
              isCloudflareWorker: true,
              googleDriveConfigured: configured,
              cloudflareD1Available: Boolean(env.DB),
              binaryStorageProviders: ['GOOGLE_DRIVE'],
              filesystemAvailable: false,
              legacyMigrationAvailable: false,
              categories: ['study-materials','assignment-submissions','notices','admission','profiles','branding','library','placement','scholarships','events','chat','projects','internships','discussions']
            },
            instructions: configured
              ? 'Google Drive stores files; Cloudflare D1 stores file metadata and references.'
              : 'Configure GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN to enable Google Drive storage.'
          }, 200, corsHeaders);
        }

        if (!configured) {
          return jsonResponse({ success: true, health: { provider: 'GOOGLE_DRIVE', status: 'NOT_CONFIGURED', online: false, message: 'Google Drive OAuth credentials are not configured.' } }, 200, corsHeaders);
        }
        try {
          const accessToken = await getGoogleDriveAccessToken(env);
          const driveResponse = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)', {
            headers: { Authorization: `Bearer ${accessToken}` }
          });
          if (!driveResponse.ok) {
            return jsonResponse({ success: true, health: { provider: 'GOOGLE_DRIVE', status: 'UNHEALTHY', online: false, message: 'Google Drive API health check failed. Verify OAuth scopes and Drive API access.' } }, 200, corsHeaders);
          }
          const driveInfo = await driveResponse.json();
          return jsonResponse({ success: true, health: { provider: 'GOOGLE_DRIVE', status: 'ONLINE', online: true, account: driveInfo.user?.emailAddress || null, message: 'Google Drive API is reachable.' } }, 200, corsHeaders);
        } catch (error) {
          return jsonResponse({ success: true, health: { provider: 'GOOGLE_DRIVE', status: 'OFFLINE', online: false, message: error?.message || 'Google Drive connection failed.' } }, 200, corsHeaders);
        }
      }
