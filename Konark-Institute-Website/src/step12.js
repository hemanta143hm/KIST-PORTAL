const OWNER = u => ['OWNER','ADMIN'].includes(u?.role);
const STAFF = u => ['OWNER','ADMIN','TEACHER','FACULTY'].includes(u?.role);
const stamp = () => new Date().toISOString();
const makeId = p => `${p}${crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}`;
const json = (data,status,cors) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8',...cors}});
const pageArgs = url => {const page=Math.max(1,Number(url.searchParams.get('page')||1)||1),limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')||20)||20));return {page,limit,offset:(page-1)*limit};};
const clean = (v,max=4000) => String(v??'').trim().slice(0,max);
const getOne = async (db,sql,...args)=>db.prepare(sql).bind(...args).first();
const getAll = async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;

async function getDriveToken(env){
 const {GOOGLE_DRIVE_CLIENT_ID,GOOGLE_DRIVE_CLIENT_SECRET,GOOGLE_DRIVE_REFRESH_TOKEN}=env;
 if(!GOOGLE_DRIVE_CLIENT_ID||!GOOGLE_DRIVE_CLIENT_SECRET||!GOOGLE_DRIVE_REFRESH_TOKEN)throw new Error('Google Drive OAuth credentials are not configured.');
 const body=new URLSearchParams({client_id:GOOGLE_DRIVE_CLIENT_ID,client_secret:GOOGLE_DRIVE_CLIENT_SECRET,refresh_token:GOOGLE_DRIVE_REFRESH_TOKEN,grant_type:'refresh_token'});
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});const d=await r.json();if(!r.ok||!d.access_token)throw new Error('Google Drive OAuth token refresh failed.');return d.access_token;
}
async function uploadDrive(env,file){
 const token=await getDriveToken(env),meta={name:file.name,mimeType:file.type||'application/octet-stream'};if(env.GOOGLE_DRIVE_FOLDER_ID)meta.parents=[env.GOOGLE_DRIVE_FOLDER_ID];
 const boundary=`kist_${crypto.randomUUID()}`,bytes=new Uint8Array(await file.arrayBuffer()),enc=new TextEncoder();
 const head=enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${meta.mimeType}\r\n\r\n`),tail=enc.encode(`\r\n--${boundary}--`),payload=new Uint8Array(head.length+bytes.length+tail.length);payload.set(head);payload.set(bytes,head.length);payload.set(tail,head.length+bytes.length);
 const r=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':`multipart/related; boundary=${boundary}`},body:payload});const d=await r.json();if(!r.ok||!d.id)throw new Error('Google Drive upload failed.');return d;
}

export async function handleStep12({request,env,path,url,corsHeaders,verifyAuthToken}){
 const roots=['/api/notices','/api/notifications','/api/discussions','/api/messages','/api/chat'];
 if(!roots.some(r=>path===r||path.startsWith(r+'/')))return null;
 const user=await verifyAuthToken(request.headers.get('Authorization')||request.headers.get('x-kist-token'),env);
 if(!user)return json({success:false,message:'Unauthorized.'},401,corsHeaders);
 const db=env.DB,owner=OWNER(user),staff=STAFF(user),key=user.userKey||user.userId,now=stamp(),{page,limit,offset}=pageArgs(url);
 const student=user.role==='STUDENT'?await getOne(db,"SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1",user.userId):null;
 const faculty=staff&&!owner?await getOne(db,"SELECT * FROM d1_faculty WHERE user_id=? AND status='ACTIVE' LIMIT 1",user.userId):null;
 const studentUserId=student?.user_id||user.userId,facultyUserId=faculty?.user_id||user.userId;
 const notificationAllowed=async(recipientId,type='SYSTEM')=>{
  if(!recipientId)return false;
  const pref=await getOne(db,'SELECT notice_enabled,system_enabled FROM d1_notification_preferences WHERE user_id=?',recipientId);
  if(!pref)return true;
  return String(type).toUpperCase()==='NOTICE'
    ? Number(pref.notice_enabled)!==0
    : Number(pref.system_enabled)!==0;
 };
 const notify=async(recipientId,title,message,type='SYSTEM',priority='NORMAL',actionUrl='')=>{
  if(!recipientId||!await notificationAllowed(recipientId,type))return;
  await db.prepare('INSERT INTO d1_notification(id,notification_id,user_id,title,message,notification_type,priority,action_url,is_read,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,?,?)').bind(crypto.randomUUID(),makeId('KISTNTF'),recipientId,clean(title,200),clean(message,2000),type,priority,clean(actionUrl,500),now,now).run();
 };
 const noticeVisible=async(n)=>{
  if(owner)return true;if(n.status!=='PUBLISHED'||(n.publish_at&&n.publish_at>now)||(n.expiry_at&&n.expiry_at<=now))return false;
  const t=n.target_type||'ALL';
  if(user.role==='STUDENT'){
   if(['FACULTY','FACULTY_SPECIFIC'].includes(t))return false;
   if(['ALL','STUDENTS'].includes(t))return true;if(!student)return false;
   if(t==='STUDENT_SPECIFIC')return [student.id,student.student_id,student.user_id].includes(n.target_student_id);
   if(t==='PROGRAM')return !!student.program_id&&student.program_id===n.target_program_id;
   if(t==='BRANCH')return !!student.branch_id&&student.branch_id===n.target_branch_id;
   if(t==='ACADEMIC_YEAR')return !!student.academic_year_id&&student.academic_year_id===n.target_academic_year_id;
   if(t==='SEMESTER')return !!student.semester_id&&student.semester_id===n.target_semester_id;
   if(t==='SECTION')return !!student.section&&student.section===n.target_section;
   return false;
  }
  if(staff){if(['ALL','FACULTY'].includes(t))return true;if(t==='FACULTY_SPECIFIC')return !!faculty&&[faculty.id,faculty.faculty_id,faculty.user_id].includes(n.target_faculty_id);return false;}
  return false;
 };
 const pushNoticeNotifications=async(n)=>{
  let recipients=[];const t=n.target_type||'ALL';
  if(t==='ALL')recipients=await getAll(db,"SELECT id FROM d1_user WHERE status='ACTIVE'");
  else if(['STUDENTS','PROGRAM','BRANCH','ACADEMIC_YEAR','SEMESTER','SECTION','STUDENT_SPECIFIC'].includes(t)){
   const where=["u.role='STUDENT'","u.status='ACTIVE'"],args=[];
   if(t==='PROGRAM'){where.push('s.program_id=?');args.push(n.target_program_id);}if(t==='BRANCH'){where.push('s.branch_id=?');args.push(n.target_branch_id);}if(t==='ACADEMIC_YEAR'){where.push('s.academic_year_id=?');args.push(n.target_academic_year_id);}if(t==='SEMESTER'){where.push('s.semester_id=?');args.push(n.target_semester_id);}if(t==='SECTION'){where.push('s.section=?');args.push(n.target_section);}if(t==='STUDENT_SPECIFIC'){where.push('(s.id=? OR s.student_id=? OR s.user_id=?)');args.push(n.target_student_id,n.target_student_id,n.target_student_id);}
   recipients=await getAll(db,`SELECT u.id FROM d1_user u JOIN d1_student s ON s.user_id=u.id WHERE ${where.join(' AND ')}`,...args);
  }else if(t==='FACULTY')recipients=await getAll(db,"SELECT id FROM d1_user WHERE role='TEACHER' AND status='ACTIVE'");
  else if(t==='FACULTY_SPECIFIC')recipients=await getAll(db,"SELECT f.user_id AS id FROM d1_faculty f JOIN d1_user u ON u.id=f.user_id WHERE u.status='ACTIVE' AND (f.id=? OR f.faculty_id=? OR f.user_id=?)",n.target_faculty_id,n.target_faculty_id,n.target_faculty_id);
  const eligibleRecipients=[];
  for(const recipient of recipients){
   if(await notificationAllowed(recipient.id,'NOTICE'))eligibleRecipients.push(recipient);
  }
  recipients=eligibleRecipients;
  for(let i=0;i<recipients.length;i+=80){
   const batch=recipients.slice(i,i+80).map(r=>db.prepare(
    'INSERT INTO d1_notification(id,notification_id,user_id,notice_id,title,message,notification_type,priority,action_url,is_read,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,0,?,? WHERE NOT EXISTS (SELECT 1 FROM d1_notification WHERE user_id=? AND notice_id=?)'
   ).bind(
    crypto.randomUUID(),makeId('KISTNTF'),r.id,n.id,n.title,
    n.summary||n.title,'NOTICE',n.priority||'NORMAL',
    `/notice-details.html?id=${encodeURIComponent(n.notice_id||n.id)}`,
    now,now,r.id,n.id
   ));
   if(batch.length)await db.batch(batch);
  }
 };

 // Notices: audience-filtered, owner-managed, D1 metadata + private Google Drive attachments.
 if(path.startsWith('/api/notices')){
  if(path==='/api/notices/my'&&request.method==='GET'||path==='/api/notices'&&request.method==='GET'&&!owner){
   const rows=await getAll(db,'SELECT * FROM d1_notice ORDER BY COALESCE(publish_at,created_at) DESC LIMIT 500');const visible=[];for(const n of rows)if(await noticeVisible(n))visible.push(n);
   const filtered=visible.filter(n=>{const q=clean(url.searchParams.get('search')||url.searchParams.get('q'),120).toLowerCase();return (!q||`${n.title} ${n.summary} ${n.content}`.toLowerCase().includes(q))&&(!url.searchParams.get('type')||n.notice_type===url.searchParams.get('type').toUpperCase())&&(!url.searchParams.get('priority')||n.priority===url.searchParams.get('priority').toUpperCase())&&(!url.searchParams.get('status')||n.status===url.searchParams.get('status').toUpperCase());});
   const total=filtered.length,data=filtered.slice(offset,offset+limit);const ids=data.map(n=>n.id);let readIds=[];if(ids.length)readIds=(await getAll(db,`SELECT notice_id FROM d1_notice_read WHERE user_id=? AND notice_id IN (${ids.map(()=>'?').join(',')})`,user.userId,...ids)).map(r=>r.notice_id);
   const shaped=data.map(n=>({...n,noticeId:n.notice_id,noticeType:n.notice_type,targetType:n.target_type,publishAt:n.publish_at,expiryAt:n.expiry_at,createdAt:n.created_at,isRead:readIds.includes(n.id)}));return json({success:true,data:shaped,notices:shaped,page,limit,total,totalPages:Math.ceil(total/limit)||1,unreadCount:visible.filter(n=>!readIds.includes(n.id)).length},200,corsHeaders);
  }
  if(path==='/api/notices/owner'&&request.method==='GET'||path==='/api/notices'&&request.method==='GET'&&owner){if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);const rows=await getAll(db,'SELECT * FROM d1_notice ORDER BY created_at DESC LIMIT ? OFFSET ?',limit,offset);return json({success:true,data:rows,notices:rows,page,limit},200,corsHeaders);}
  if(path==='/api/notices/stats'&&request.method==='GET'){
   if(owner){const rows=await getOne(db,"SELECT COUNT(*) total,SUM(status='PUBLISHED') published,SUM(status='DRAFT') drafts,SUM(status='SCHEDULED') scheduled,SUM(status='ARCHIVED') archived FROM d1_notice");return json({success:true,stats:rows},200,corsHeaders);}
   const rows=await getAll(db,"SELECT * FROM d1_notice WHERE status='PUBLISHED'");let total=0,unread=0;for(const n of rows)if(await noticeVisible(n)){total++;if(!await getOne(db,'SELECT id FROM d1_notice_read WHERE notice_id=? AND user_id=?',n.id,user.userId))unread++;}return json({success:true,stats:{total,published:total,unread}},200,corsHeaders);
  }
  if(path==='/api/notices/unread-count'&&request.method==='GET'){
   const rows=await getAll(db,'SELECT * FROM d1_notice WHERE status=\'PUBLISHED\'');let count=0;for(const n of rows)if(await noticeVisible(n)&&!await getOne(db,'SELECT id FROM d1_notice_read WHERE notice_id=? AND user_id=?',n.id,user.userId))count++;return json({success:true,count,unreadCount:count},200,corsHeaders);
  }
  if(path==='/api/notices'&&request.method==='POST'){
   if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);let b={},file=null;if((request.headers.get('content-type')||'').includes('multipart/form-data')){const f=await request.formData();for(const [k,v] of f.entries())if(k!=='file')b[k]=v;file=f.get('file');}else b=await request.json();
   const title=clean(b.title,200),content=clean(b.content,10000),summary=clean(b.summary,500),type=clean(b.noticeType||'GENERAL',30).toUpperCase(),target=clean(b.targetType||'ALL',30).toUpperCase(),priority=clean(b.priority||'NORMAL',20).toUpperCase(),status=clean(b.status||'DRAFT',20).toUpperCase();
   if(!title||!content)return json({success:false,message:'Notice title and content are required.'},400,corsHeaders);
   if(!['GENERAL','ACADEMIC','EXAMINATION','RESULT','ATTENDANCE','ASSIGNMENT','PROJECT','INTERNSHIP','ADMISSION','PLACEMENT','EVENT','HOLIDAY','EMERGENCY','OTHER'].includes(type)||!['ALL','STUDENTS','FACULTY','PROGRAM','BRANCH','ACADEMIC_YEAR','SEMESTER','SECTION','STUDENT_SPECIFIC','FACULTY_SPECIFIC'].includes(target)||!['LOW','NORMAL','HIGH','URGENT'].includes(priority)||!['DRAFT','SCHEDULED','PUBLISHED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid notice type, audience, priority or status.'},400,corsHeaders);
   const targets={PROGRAM:b.targetProgramId,BRANCH:b.targetBranchId,ACADEMIC_YEAR:b.targetAcademicYearId,SEMESTER:b.targetSemesterId,SECTION:b.targetSection,STUDENT_SPECIFIC:b.targetStudentId,FACULTY_SPECIFIC:b.targetFacultyId};if(target!=='ALL'&&target!=='STUDENTS'&&target!=='FACULTY'&&!clean(targets[target],120))return json({success:false,message:'The selected audience requires its target reference.'},400,corsHeaders);
   let drive=null,fileUrl=clean(b.fileUrl,1000),fileName=clean(b.fileName,255),fileSize=Number(b.fileSize||0),mimeType=clean(b.mimeType,120),storagePath='',storageBackend='LEGACY';if(file){if(!(file instanceof File)||file.size<1||file.size>25*1024*1024)return json({success:false,message:'Attachment must be between 1 byte and 25 MB.'},400,corsHeaders);drive=await uploadDrive(env,file);fileName=drive.name;fileSize=Number(drive.size||file.size);mimeType=drive.mimeType||file.type;fileUrl=drive.webViewLink||'';storagePath=drive.id;storageBackend='GOOGLE_DRIVE';}else if(fileUrl&&!/^https:\/\//i.test(fileUrl))return json({success:false,message:'Attachment URL must use HTTPS.'},400,corsHeaders);else if(fileUrl){const dm=fileUrl.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([A-Za-z0-9_-]+)/);if(dm){storagePath=dm[1];storageBackend='GOOGLE_DRIVE';}else storageBackend='EXTERNAL_LINK';}
   const id=crypto.randomUUID(),noticeId=makeId('KISTNOTICE'),publishAt=b.publishAt?new Date(b.publishAt).toISOString():status==='PUBLISHED'?now:null,expiryAt=b.expiryAt?new Date(b.expiryAt).toISOString():null;
   if(b.publishAt&&Number.isNaN(Date.parse(b.publishAt))||b.expiryAt&&Number.isNaN(Date.parse(b.expiryAt))||publishAt&&expiryAt&&expiryAt<=publishAt)return json({success:false,message:'Invalid publish or expiry date.'},400,corsHeaders);
   await db.prepare('INSERT INTO d1_notice(id,notice_id,title,summary,content,notice_type,target_type,target_program_id,target_branch_id,target_academic_year_id,target_semester_id,target_section,target_student_id,target_faculty_id,attachment_reference,storage_provider,storage_path,file_name,file_url,file_size,mime_type,published_by,created_by,updated_by,publish_at,expiry_at,priority,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,noticeId,title,summary,content,type,target,b.targetProgramId||null,b.targetBranchId||null,b.targetAcademicYearId||null,b.targetSemesterId||null,b.targetSection||'',b.targetStudentId||null,b.targetFacultyId||null,storagePath||fileUrl,'REMOTE_TERMUX_STORAGE',storagePath,fileName,fileUrl,fileSize,mimeType,status==='PUBLISHED'?user.userId:null,user.userId,user.userId,publishAt,expiryAt,priority,status,now,now).run();
   await db.prepare('UPDATE d1_notice SET storage_backend=? WHERE id=?').bind(storageBackend,id).run();
   const notice=await getOne(db,'SELECT * FROM d1_notice WHERE id=?',id);if(status==='PUBLISHED'&&(!publishAt||publishAt<=now))await pushNoticeNotifications(notice);return json({success:true,message:'Notice created.',notice},201,corsHeaders);
  }
  let nm=path.match(/^\/api\/notices\/download\/([^/]+)$/);if(nm&&request.method==='GET'){
   const n=await getOne(db,'SELECT * FROM d1_notice WHERE attachment_reference=? OR storage_path=? OR notice_id=? LIMIT 1',nm[1],nm[1],nm[1]);if(!n||!await noticeVisible(n))return json({success:false,message:'Attachment not found or access denied.'},404,corsHeaders);const driveId=n.storage_path||'';if(!driveId&&/^https:\/\//i.test(n.file_url||''))return Response.redirect(n.file_url,302);if(!driveId||! /^[A-Za-z0-9_-]{10,}$/.test(driveId))return json({success:false,message:'A private Drive attachment is not configured for this notice.'},404,corsHeaders);const token=await getDriveToken(env),r=await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`,{headers:{Authorization:`Bearer ${token}`}});if(!r.ok)return json({success:false,message:'Attachment could not be retrieved from Google Drive.'},502,corsHeaders);const h=new Headers(corsHeaders);h.set('Content-Type',n.mime_type||'application/octet-stream');h.set('Content-Disposition',`attachment; filename="${(n.file_name||'notice-attachment').replace(/[\r\n"\\]/g,'_')}"`);return new Response(r.body,{status:200,headers:h});
  }
  nm=path.match(/^\/api\/notices\/([^/]+)\/read$/);if(nm&&request.method==='POST'){const n=await getOne(db,'SELECT * FROM d1_notice WHERE id=? OR notice_id=? LIMIT 1',nm[1],nm[1]);if(!n||!await noticeVisible(n))return json({success:false,message:'Notice not found.'},404,corsHeaders);await db.prepare('INSERT INTO d1_notice_read(id,notice_id,user_id,read_at,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(crypto.randomUUID(),n.id,user.userId,now,now,now).run();return json({success:true,message:'Notice marked as read.'},200,corsHeaders);}
  nm=path.match(/^\/api\/notices\/([^/]+)$/);if(nm){const n=await getOne(db,'SELECT * FROM d1_notice WHERE id=? OR notice_id=? LIMIT 1',nm[1],nm[1]);if(!n||!await noticeVisible(n))return json({success:false,message:'Notice not found.'},404,corsHeaders);if(request.method==='GET'){await db.prepare('INSERT INTO d1_notice_read(id,notice_id,user_id,read_at,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(crypto.randomUUID(),n.id,user.userId,now,now,now).run();return json({success:true,notice:{...n,noticeId:n.notice_id,noticeType:n.notice_type,targetType:n.target_type}},200,corsHeaders);}if(request.method==='PUT'||request.method==='PATCH'){
   if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);const b=await request.json(),title=clean(b.title??n.title,200),content=clean(b.content??n.content,10000),summary=clean(b.summary??n.summary,500),priority=clean(b.priority??n.priority,20).toUpperCase(),status=clean(b.status??n.status,20).toUpperCase();if(!title||!content||!['LOW','NORMAL','HIGH','URGENT'].includes(priority)||!['DRAFT','SCHEDULED','PUBLISHED','EXPIRED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid notice update.'},400,corsHeaders);await db.prepare('UPDATE d1_notice SET title=?,summary=?,content=?,priority=?,status=?,updated_by=?,published_by=CASE WHEN ?=\'PUBLISHED\' THEN ? ELSE published_by END,publish_at=CASE WHEN ?=\'PUBLISHED\' AND publish_at IS NULL THEN ? ELSE publish_at END,updated_at=? WHERE id=?').bind(title,summary,content,priority,status,user.userId,status,user.userId,status,now,now,n.id).run();const fresh=await getOne(db,'SELECT * FROM d1_notice WHERE id=?',n.id);if(n.status!=='PUBLISHED'&&status==='PUBLISHED')await pushNoticeNotifications(fresh);return json({success:true,message:'Notice updated.',notice:fresh},200,corsHeaders);}
  }
  if(path==='/api/notices'&&request.method==='DELETE')return json({success:false,message:'Select a notice ID to archive.'},400,corsHeaders);
  const sm=path.match(/^\/api\/notices\/([^/]+)\/status$/);if(sm&&request.method==='PATCH'){if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);const n=await getOne(db,'SELECT * FROM d1_notice WHERE id=? OR notice_id=? LIMIT 1',sm[1],sm[1]);if(!n)return json({success:false,message:'Notice not found.'},404,corsHeaders);const b=await request.json(),status=clean(b.status,20).toUpperCase();if(!['DRAFT','SCHEDULED','PUBLISHED','EXPIRED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid notice status.'},400,corsHeaders);await db.prepare('UPDATE d1_notice SET status=?,published_by=CASE WHEN ?=\'PUBLISHED\' THEN ? ELSE published_by END,publish_at=CASE WHEN ?=\'PUBLISHED\' AND publish_at IS NULL THEN ? ELSE publish_at END,updated_by=?,updated_at=? WHERE id=?').bind(status,status,user.userId,status,now,user.userId,now,n.id).run();const fresh=await getOne(db,'SELECT * FROM d1_notice WHERE id=?',n.id);if(n.status!=='PUBLISHED'&&status==='PUBLISHED')await pushNoticeNotifications(fresh);return json({success:true,notice:fresh},200,corsHeaders);}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
 }

 // Notifications: private per-user inbox, read state and device token registration.
 const shapeNotification = r => ({
  ...r,
  notificationId:r.notification_id,
  userId:r.user_id,
  noticeId:r.notice_id,
  notificationType:r.notification_type||'NOTICE',
  actionUrl:r.action_url||'',
  isRead:Boolean(r.is_read),
  readAt:r.read_at,
  createdAt:r.created_at,
  updatedAt:r.updated_at
 });
 if(path.startsWith('/api/notifications')){
  if(path==='/api/notifications/preferences'&&request.method==='GET'){
   const pref=await getOne(db,'SELECT notice_enabled,system_enabled,updated_at FROM d1_notification_preferences WHERE user_id=?',user.userId);
   const preferences={
    noticeEnabled:pref?Number(pref.notice_enabled)!==0:true,
    systemEnabled:pref?Number(pref.system_enabled)!==0:true
   };
   return json({success:true,preferences,data:preferences},200,corsHeaders);
  }
  if(path==='/api/notifications/preferences'&&request.method==='PUT'){
   const b=await request.json().catch(()=>null);
   if(!b||typeof b!=='object'||Array.isArray(b)||
      (('noticeEnabled' in b)&&typeof b.noticeEnabled!=='boolean')||
      (('systemEnabled' in b)&&typeof b.systemEnabled!=='boolean')||
      (!('noticeEnabled' in b)&&!('systemEnabled' in b))){
    return json({success:false,message:'Provide valid boolean notification preferences.'},400,corsHeaders);
   }
   const current=await getOne(db,'SELECT notice_enabled,system_enabled FROM d1_notification_preferences WHERE user_id=?',user.userId);
   const noticeEnabled='noticeEnabled' in b?Number(b.noticeEnabled):Number(current?.notice_enabled??1);
   const systemEnabled='systemEnabled' in b?Number(b.systemEnabled):Number(current?.system_enabled??1);
   await db.prepare('INSERT INTO d1_notification_preferences(user_id,notice_enabled,system_enabled,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET notice_enabled=excluded.notice_enabled,system_enabled=excluded.system_enabled,updated_at=excluded.updated_at')
    .bind(user.userId,noticeEnabled,systemEnabled,now).run();
   const preferences={noticeEnabled:!!noticeEnabled,systemEnabled:!!systemEnabled};
   return json({success:true,message:'Notification preferences saved.',preferences,data:preferences},200,corsHeaders);
  }

  if(path==='/api/notifications/unread-count'&&request.method==='GET'){const r=await getOne(db,'SELECT COUNT(*) n FROM d1_notification WHERE user_id=? AND is_read=0',user.userId);return json({success:true,count:r?.n||0,unreadCount:r?.n||0},200,corsHeaders);}
  if(path==='/api/notifications/owner/stats'&&request.method==='GET'){
   if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
   const totals=await getOne(db,"SELECT COUNT(*) AS totalNotifications,COALESCE(SUM(is_read=1),0) AS totalRead,COALESCE(SUM(is_read=0),0) AS totalUnread,COALESCE(SUM(notification_type='NOTICE'),0) AS noticeGeneratedCount FROM d1_notification");
   const tokens=await getOne(db,'SELECT COUNT(*) AS activeDeviceTokens FROM d1_device_token WHERE is_active=1');
   const typeRows=await getAll(db,'SELECT notification_type,COUNT(*) AS total FROM d1_notification GROUP BY notification_type');
   const priorityRows=await getAll(db,'SELECT priority,COUNT(*) AS total FROM d1_notification GROUP BY priority');
   const recent=await getAll(db,'SELECT notification_id,title,user_id,notification_type,priority,is_read,created_at FROM d1_notification ORDER BY created_at DESC LIMIT 20');
   const typeBreakdown=Object.fromEntries(typeRows.map(x=>[x.notification_type||'NOTICE',Number(x.total||0)]));
   const priorityBreakdown=Object.fromEntries(priorityRows.map(x=>[x.priority||'NORMAL',Number(x.total||0)]));
   const recentLogs=recent.map(x=>({notificationId:x.notification_id,title:x.title,userId:x.user_id,notificationType:x.notification_type||'NOTICE',priority:x.priority||'NORMAL',isRead:Boolean(x.is_read),createdAt:x.created_at}));
   return json({success:true,stats:{...totals,activeDeviceTokens:Number(tokens?.activeDeviceTokens||0),typeBreakdown,priorityBreakdown,recentLogs,total:Number(totals?.totalNotifications||0),unread:Number(totals?.totalUnread||0),read:Number(totals?.totalRead||0)}},200,corsHeaders);
  }
  if(path==='/api/notifications/device-token'&&(request.method==='POST'||request.method==='DELETE')){const b=await request.json(),token=clean(b.token,4096);if(!token||token.length<20)return json({success:false,message:'A valid device token is required.'},400,corsHeaders);if(request.method==='POST'){const platform=clean(b.platform||'ANDROID',20).toUpperCase();if(!['ANDROID','IOS','WEB'].includes(platform))return json({success:false,message:'Unsupported device platform.'},400,corsHeaders);await db.prepare('INSERT INTO d1_device_token(id,user_id,token,platform,device_name,is_active,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?,?) ON CONFLICT(user_id,token) DO UPDATE SET platform=excluded.platform,device_name=excluded.device_name,is_active=1,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at').bind(crypto.randomUUID(),user.userId,token,platform,clean(b.deviceName,100),now,now,now).run();return json({success:true,message:'Device token registered. Push delivery requires an FCM/APNs provider configuration.'},200,corsHeaders);}await db.prepare('UPDATE d1_device_token SET is_active=0,updated_at=? WHERE user_id=? AND token=?').bind(now,user.userId,token).run();return json({success:true,message:'Device token unregistered.'},200,corsHeaders);}
  if(path==='/api/notifications/read-all'&&request.method==='POST'){await db.prepare('UPDATE d1_notification SET is_read=1,read_at=?,updated_at=? WHERE user_id=? AND is_read=0').bind(now,now,user.userId).run();return json({success:true,message:'All notifications marked as read.'},200,corsHeaders);}
  if(path==='/api/notifications'&&request.method==='GET'){const status=url.searchParams.get('status')||'all',type=url.searchParams.get('type'),priority=url.searchParams.get('priority'),search=clean(url.searchParams.get('search'),120),where=['user_id=?'],args=[user.userId];if(status==='unread')where.push('is_read=0');else if(status==='read')where.push('is_read=1');if(type&&type.toUpperCase()!=='ALL'){where.push('notification_type=?');args.push(type.toUpperCase());}if(priority&&priority.toUpperCase()!=='ALL'){where.push('priority=?');args.push(priority.toUpperCase());}if(search){where.push('(lower(title) LIKE ? OR lower(message) LIKE ? OR lower(notification_id) LIKE ?)');const q=`%${search.toLowerCase()}%`;args.push(q,q,q);}const clause=where.join(' AND '),total=(await getOne(db,`SELECT COUNT(*) n FROM d1_notification WHERE ${clause}`,...args))?.n||0,rawRows=await getAll(db,`SELECT * FROM d1_notification WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,...args,limit,offset),rows=rawRows.map(shapeNotification),unread=(await getOne(db,'SELECT COUNT(*) n FROM d1_notification WHERE user_id=? AND is_read=0',user.userId))?.n||0,totalPages=Math.ceil(total/limit)||1;return json({success:true,data:rows,notifications:rows,unreadCount:unread,page,limit,total,totalPages,pagination:{page,limit,total,totalPages}},200,corsHeaders);}
  const nr=path.match(/^\/api\/notifications\/([^/]+)\/read$/);if(nr&&request.method==='POST'||nr&&request.method==='PATCH'){const r=await getOne(db,'SELECT * FROM d1_notification WHERE (id=? OR notification_id=?) AND user_id=?',nr[1],nr[1],user.userId);if(!r)return json({success:false,message:'Notification not found.'},404,corsHeaders);await db.prepare('UPDATE d1_notification SET is_read=1,read_at=?,updated_at=? WHERE id=?').bind(now,now,r.id).run();return json({success:true,message:'Notification marked as read.'},200,corsHeaders);}
  const nd=path.match(/^\/api\/notifications\/([^/]+)$/);if(nd&&request.method==='GET'){const r=await getOne(db,'SELECT * FROM d1_notification WHERE (id=? OR notification_id=?) AND user_id=?',nd[1],nd[1],user.userId);if(!r)return json({success:false,message:'Notification not found.'},404,corsHeaders);await db.prepare('UPDATE d1_notification SET is_read=1,read_at=?,updated_at=? WHERE id=?').bind(now,now,r.id).run();const notification=shapeNotification({...r,is_read:1,read_at:now,updated_at:now});return json({success:true,notification,data:notification},200,corsHeaders);}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
 }

 // Academic discussions: student creates against an active teaching assignment; only participants or Owner can read.
 if(path.startsWith('/api/discussions')){
  const getDiscussion=async(id)=>getOne(db,'SELECT d.*,s.student_id AS student_code,s.name AS student_name,s.roll_number AS student_roll_number,f.name AS faculty_name,sub.subject_name,sub.subject_code FROM d1_discussion d JOIN d1_student s ON s.id=d.student_id LEFT JOIN d1_faculty f ON f.id=d.faculty_id LEFT JOIN d1_subject sub ON sub.id=d.subject_id WHERE d.id=? OR d.discussion_id=? LIMIT 1',id,id);
  const shapeDiscussion=d=>({...d,_id:d.id,discussionId:d.discussion_id,createdAt:d.created_at,updatedAt:d.updated_at,lastMessageAt:d.last_message_at,studentId:d.student_id?{_id:d.student_id,studentId:d.student_code||'',rollNumber:d.student_roll_number||d.student_code||'',name:d.student_name||'Student'}:null,facultyId:d.faculty_id?{_id:d.faculty_id,name:d.faculty_name||'Faculty'}:null,subjectId:d.subject_id?{_id:d.subject_id,subjectName:d.subject_name||'General',subjectCode:d.subject_code||''}:null});
  const shapeDiscussionMessage=m=>({...m,_id:m.id,messageId:m.message_id,discussionId:m.discussion_id,senderId:m.sender_id?{_id:m.sender_id,name:m.sender_name||'User',userId:m.sender_id}:null,senderRole:m.sender_role,isEdited:!!m.is_edited,editedAt:m.edited_at,createdAt:m.created_at,updatedAt:m.updated_at,attachmentReference:m.attachment_reference});
  const access=async(d)=>owner||!!(student&&d.student_id===student.id)||!!(faculty&&d.faculty_id===faculty.id);
  if(path==='/api/discussions/stats'&&request.method==='GET'){let where='',args=[];if(student){where='WHERE student_id=?';args=[student.id];}else if(faculty){where='WHERE faculty_id=?';args=[faculty.id];}else if(!owner)return json({success:false,message:'Access denied.'},403,corsHeaders);const r=await getOne(db,`SELECT COUNT(*) total,SUM(status='OPEN') open,SUM(status='ANSWERED') answered,SUM(status='CLOSED') closed FROM d1_discussion ${where}`,...args);return json({success:true,stats:r},200,corsHeaders);}
  if(path==='/api/discussions'&&request.method==='POST'){
   if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);

   const b=await request.json();
   const title=clean(b.title,200);
   const content=clean(b.content,5000);
   const subjectId=clean(b.subjectId,120);
   const requestedFacultyId=clean(b.facultyId,120);

   if(!title||!content||!subjectId)
    return json({success:false,message:'Title, content and subject are required.'},400,corsHeaders);

   const semester=await getOne(db,`
    SELECT id,semester_number
    FROM d1_semester
    WHERE id=?
       OR (? IS NULL
           AND program_id=?
           AND (branch_id=? OR branch_id IS NULL)
           AND semester_number=?
           AND (? IS NULL OR academic_year_id=?))
    ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END, updated_at DESC
    LIMIT 1
   `,
    student.semester_id,
    student.semester_id,
    student.program_id,
    student.branch_id,
    student.current_semester,
    student.academic_year_id,
    student.academic_year_id,
    student.semester_id
   );

   if(!semester)
    return json({success:false,message:'Your current semester is not configured. Please contact the administrator.'},400,corsHeaders);

   const subject=await getOne(db,`
    SELECT id
    FROM d1_subject
    WHERE (id=? OR subject_id=?)
      AND program_id=?
      AND branch_id=?
      AND (semester_id=? OR semester_id IS NULL)
      AND status='ACTIVE'
    LIMIT 1
   `,subjectId,subjectId,student.program_id,student.branch_id,semester.id);

   if(!subject)
    return json({success:false,message:'This subject is not active for your current program, branch and semester.'},400,corsHeaders);

   const assign=await getOne(db,`
    SELECT faculty_id,academic_year_id
    FROM d1_teaching_assignment
    WHERE subject_id=?
      AND branch_id=?
      AND semester_id=?
      AND program_id=?
      AND status='ACTIVE'
      AND (?='' OR faculty_id=?)
      AND (? IS NULL OR academic_year_id=?)
    ORDER BY created_at DESC
    LIMIT 1
   `,
    subject.id,
    student.branch_id,
    semester.id,
    student.program_id,
    requestedFacultyId,
    requestedFacultyId,
    student.academic_year_id,
    student.academic_year_id
   );

   if(!assign)
    return json({success:false,message:'No active faculty assignment matches this subject and your class. Please contact the administrator.'},400,corsHeaders);

   const priority=clean(b.priority||'NORMAL',20).toUpperCase();
   if(!['LOW','NORMAL','HIGH'].includes(priority))
    return json({success:false,message:'Invalid discussion priority.'},400,corsHeaders);

   const id=crypto.randomUUID();
   const discussionId=makeId('KISTDISC');

   await db.prepare(`
    INSERT INTO d1_discussion(
      id,discussion_id,title,content,created_by,created_by_role,
      student_id,faculty_id,program_id,branch_id,academic_year_id,
      semester_id,section,subject_id,status,priority,last_message_at,
      created_at,updated_at
    )
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'OPEN',?,?,?,?)
   `).bind(
    id,discussionId,title,content,user.userId,user.role,
    student.id,assign.faculty_id,student.program_id,student.branch_id,
    student.academic_year_id||assign.academic_year_id,
    semester.id,student.section||'A',subject.id,priority,now,now,now
   ).run();

   const facultyUser=await getOne(db,'SELECT user_id FROM d1_faculty WHERE id=?',assign.faculty_id);
   await notify(
    facultyUser?.user_id,
    'New academic discussion',
    `${student.name}: ${title}`,
    'SYSTEM',
    priority,
    `/teacher/discussion-details.html?id=${discussionId}`
   );

   const discussion=shapeDiscussion(await getDiscussion(discussionId));
   return json({success:true,message:'Discussion created.',discussion,data:discussion},201,corsHeaders);
  }
  if(path==='/api/discussions/my'&&request.method==='GET'||path==='/api/discussions'&&request.method==='GET'){
   let where='',args=[];
   if(student){where='WHERE d.student_id=?';args=[student.id];}
   else if(faculty){where='WHERE d.faculty_id=?';args=[faculty.id];}
   else if(!owner)return json({success:false,message:'Student or faculty account required.'},403,corsHeaders);
   const q=clean(url.searchParams.get('search'),100).toLowerCase();
   if(q){where+=(where?' AND ':'WHERE')+'(lower(d.title) LIKE ? OR lower(d.content) LIKE ? OR lower(s.name) LIKE ? OR lower(s.student_id) LIKE ? OR lower(d.discussion_id) LIKE ? OR lower(sub.subject_name) LIKE ?)';for(let i=0;i<6;i++)args.push(`%${q}%`);}
   const status=clean(url.searchParams.get('status'),20).toUpperCase();
   if(status){if(!['OPEN','ANSWERED','CLOSED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid discussion status filter.'},400,corsHeaders);where+=(where?' AND ':'WHERE')+'d.status=?';args.push(status);}
   const priority=clean(url.searchParams.get('priority'),20).toUpperCase();
   if(priority){if(!['LOW','NORMAL','HIGH'].includes(priority))return json({success:false,message:'Invalid discussion priority filter.'},400,corsHeaders);where+=(where?' AND ':'WHERE')+'d.priority=?';args.push(priority);}
   const joins=' FROM d1_discussion d JOIN d1_student s ON s.id=d.student_id LEFT JOIN d1_faculty f ON f.id=d.faculty_id LEFT JOIN d1_subject sub ON sub.id=d.subject_id';
   const totalRow=await getOne(db,`SELECT COUNT(*) AS total${joins} ${where}`,...args);
   const rows=await getAll(db,`SELECT d.*,s.student_id AS student_code,s.name AS student_name,s.roll_number AS student_roll_number,f.name AS faculty_name,sub.subject_name,sub.subject_code${joins} ${where} ORDER BY COALESCE(d.last_message_at,d.created_at) DESC LIMIT ? OFFSET ?`,...args,limit,offset);
   const data=rows.map(shapeDiscussion),total=Number(totalRow?.total||0),totalPages=Math.ceil(total/limit)||1;
   const pagination={page,limit,total,totalPages};
   return json({success:true,data,discussions:data,page,limit,total,totalPages,pagination},200,corsHeaders);
  }
  const dm=path.match(/^\/api\/discussions\/([^/]+)(?:\/messages(?:\/([^/]+))?)?(?:\/(status))?$/);if(dm){const d=await getDiscussion(dm[1]);if(!d||!await access(d))return json({success:false,message:'Discussion not found or access denied.'},404,corsHeaders);if(request.method==='GET'&&!dm[2]&&!dm[3]){const messages=await getAll(db,'SELECT m.*,u.name AS sender_name FROM d1_discussion_message m LEFT JOIN d1_user u ON u.id=m.sender_id WHERE m.discussion_id=? ORDER BY m.created_at ASC LIMIT 500',d.id);const discussion=shapeDiscussion(d),threadMessages=messages.map(shapeDiscussionMessage);return json({success:true,discussion,data:discussion,messages:threadMessages},200,corsHeaders);}if(request.method==='POST'&&path.endsWith('/messages')&&!dm[2]){const b=await request.json(),message=clean(b.message,4000);if(!message)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);if(d.status==='CLOSED'||d.status==='ARCHIVED')return json({success:false,message:'This discussion is closed.'},409,corsHeaders);const mid=crypto.randomUUID();await db.batch([db.prepare('INSERT INTO d1_discussion_message(id,message_id,discussion_id,sender_id,sender_role,message,attachment_reference,is_edited,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?)').bind(mid,makeId('KISTMSG'),d.id,user.userId,user.role,message,clean(b.attachmentReference,1000)||null,now,now),db.prepare('UPDATE d1_discussion SET last_message_at=?,updated_at=?,status=CASE WHEN ? IN (\'TEACHER\',\'FACULTY\') THEN \'ANSWERED\' ELSE status END WHERE id=?').bind(now,now,user.role,d.id)]);const recipient=d.student_id===student?.id?await getOne(db,'SELECT user_id FROM d1_faculty WHERE id=?',d.faculty_id):await getOne(db,'SELECT user_id FROM d1_student WHERE id=?',d.student_id);const recipientPortal=student?'teacher':'student';await notify(recipient?.user_id,'New discussion reply',message.slice(0,150),'SYSTEM','NORMAL',`/${recipientPortal}/discussion-details.html?id=${d.discussion_id}`);const savedMessage=await getOne(db,'SELECT * FROM d1_discussion_message WHERE id=?',mid);savedMessage.sender_name=user.name||'User';return json({success:true,message:'Reply sent.',data:shapeDiscussionMessage(savedMessage)},201,corsHeaders);}if(dm[3]&&request.method==='PATCH'){
   if(!owner&&!student&&!faculty)return json({success:false,message:'Discussion participant access required.'},403,corsHeaders);
   const b=await request.json(),status=clean(b.status,20).toUpperCase();
   if(!['OPEN','ANSWERED','CLOSED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid discussion status.'},400,corsHeaders);
   if(!owner&&status==='ARCHIVED')return json({success:false,message:'Only Owner can archive a discussion.'},403,corsHeaders);
   if(student&&!owner&&!['OPEN','CLOSED'].includes(status))return json({success:false,message:'Students can only open or close their own discussion.'},403,corsHeaders);
   if(faculty&&!owner&&!['OPEN','ANSWERED','CLOSED'].includes(status))return json({success:false,message:'Invalid faculty status change.'},403,corsHeaders);
   await db.prepare('UPDATE d1_discussion SET status=?,updated_at=? WHERE id=?').bind(status,now,d.id).run();
   const discussion=shapeDiscussion(await getDiscussion(d.discussion_id));
   return json({success:true,discussion,data:discussion},200,corsHeaders);
  }if(dm[2]&&request.method==='PATCH'){const b=await request.json(),msg=await getOne(db,'SELECT * FROM d1_discussion_message WHERE (id=? OR message_id=?) AND discussion_id=?',dm[2],dm[2],d.id);if(!msg||msg.sender_id!==user.userId)return json({success:false,message:'Only the message sender can edit it.'},403,corsHeaders);const text=clean(b.message,4000);if(!text)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);await db.prepare('UPDATE d1_discussion_message SET message=?,is_edited=1,edited_at=?,updated_at=? WHERE id=?').bind(text,now,now,msg.id).run();return json({success:true,message:await getOne(db,'SELECT * FROM d1_discussion_message WHERE id=?',msg.id)},200,corsHeaders);}}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
 }

 // Private student-faculty conversations; only the two participants and Owner can access.
 if(path.startsWith('/api/messages')){
  const getConversation=async(id)=>getOne(db,'SELECT c.*,s.name AS student_name,s.student_id AS student_code,f.name AS faculty_name,sub.subject_name FROM d1_conversation c JOIN d1_student s ON s.id=c.student_id JOIN d1_faculty f ON f.id=c.faculty_id LEFT JOIN d1_subject sub ON sub.id=c.subject_id WHERE c.id=? OR c.conversation_id=? LIMIT 1',id,id);
  const canConversation=c=>owner||!!(student&&c.student_id===student.id)||!!(faculty&&c.faculty_id===faculty.id);
  if(path==='/api/messages/unread-count'&&request.method==='GET'){const r=await getOne(db,'SELECT COUNT(*) n FROM d1_message m JOIN d1_conversation c ON c.id=m.conversation_id WHERE m.is_read=0 AND m.sender_id<>? AND ((?=\'STUDENT\' AND c.student_id=?) OR (? IN (\'TEACHER\',\'FACULTY\') AND c.faculty_id=?))',user.userId,user.role,student?.id||'',user.role,faculty?.id||'');return json({success:true,count:r?.n||0,unreadCount:r?.n||0},200,corsHeaders);}
  if(path==='/api/messages/eligible-faculty'&&request.method==='GET'){if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);const rows=await getAll(db,"SELECT DISTINCT f.id,f.faculty_id,f.name,f.designation,f.department,sub.id AS subject_id,sub.subject_name,sub.subject_code FROM d1_teaching_assignment ta JOIN d1_faculty f ON f.id=ta.faculty_id JOIN d1_subject sub ON sub.id=ta.subject_id WHERE ta.program_id=? AND ta.branch_id=? AND ta.semester_id=? AND ta.status='ACTIVE' AND f.status='ACTIVE' ORDER BY f.name",student.program_id,student.branch_id,student.semester_id);return json({success:true,faculty:rows,data:rows},200,corsHeaders);}
  if(path==='/api/messages/conversations'&&request.method==='POST'){
   if(!student)return json({success:false,message:'Student account required to start a conversation.'},403,corsHeaders);const b=await request.json(),subject=await getOne(db,'SELECT id FROM d1_subject WHERE id=? OR subject_id=? LIMIT 1',clean(b.subjectId),clean(b.subjectId)),fac=await getOne(db,'SELECT id,user_id,name FROM d1_faculty WHERE (id=? OR faculty_id=?) AND status=\'ACTIVE\' LIMIT 1',clean(b.facultyId),clean(b.facultyId));if(!subject||!fac)return json({success:false,message:'A valid subject and active faculty member are required.'},400,corsHeaders);const assignment=await getOne(db,"SELECT id FROM d1_teaching_assignment WHERE faculty_id=? AND subject_id=? AND program_id=? AND branch_id=? AND semester_id=? AND status='ACTIVE' LIMIT 1",fac.id,subject.id,student.program_id,student.branch_id,student.semester_id);if(!assignment)return json({success:false,message:'Selected faculty is not assigned to this subject and class.'},403,corsHeaders);let c=await getOne(db,"SELECT * FROM d1_conversation WHERE student_id=? AND faculty_id=? AND subject_id=? AND status='ACTIVE' LIMIT 1",student.id,fac.id,subject.id);if(!c){const id=crypto.randomUUID(),conversationId=makeId('KISTCONV');await db.prepare('INSERT INTO d1_conversation(id,conversation_id,student_id,faculty_id,subject_id,program_id,branch_id,semester_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,\'ACTIVE\',?,?)').bind(id,conversationId,student.id,fac.id,subject.id,student.program_id,student.branch_id,student.semester_id,now,now).run();c=await getConversation(conversationId);}if(b.message){const text=clean(b.message,4000);if(!text)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);await db.prepare('INSERT INTO d1_message(id,message_id,conversation_id,sender_id,sender_role,message,attachment_reference,is_read,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?)').bind(crypto.randomUUID(),makeId('KISTMSG'),c.id,user.userId,user.role,text,clean(b.attachmentReference,1000)||null,now,now).run();await db.prepare('UPDATE d1_conversation SET last_message_at=?,updated_at=? WHERE id=?').bind(now,now,c.id).run();await notify(fac.user_id,'New private message',text.slice(0,150),'SYSTEM','NORMAL',`/teacher/messages.html?id=${c.conversation_id}`);}return json({success:true,conversation:c},201,corsHeaders);
  }
  if(path==='/api/messages/conversations'&&request.method==='GET'){let where='',args=[];if(student){where='WHERE c.student_id=?';args=[student.id];}else if(faculty){where='WHERE c.faculty_id=?';args=[faculty.id];}else if(!owner)return json({success:false,message:'Access denied.'},403,corsHeaders);if(url.searchParams.get('status')){where+=(where?' AND ':'WHERE')+'c.status=?';args.push(url.searchParams.get('status').toUpperCase());}const rows=await getAll(db,`SELECT c.*,s.name AS student_name,s.student_id AS student_code,f.name AS faculty_name,sub.subject_name,(SELECT COUNT(*) FROM d1_message m WHERE m.conversation_id=c.id AND m.is_read=0 AND m.sender_id<>?) AS unread_count FROM d1_conversation c JOIN d1_student s ON s.id=c.student_id JOIN d1_faculty f ON f.id=c.faculty_id LEFT JOIN d1_subject sub ON sub.id=c.subject_id ${where} ORDER BY COALESCE(c.last_message_at,c.created_at) DESC LIMIT ? OFFSET ?`,user.userId,...args,limit,offset);return json({success:true,data:rows,conversations:rows,page,limit},200,corsHeaders);}
  const cm=path.match(/^\/api\/messages\/conversations\/([^/]+)(?:\/(messages|archive))?$/);if(cm){const c=await getConversation(cm[1]);if(!c||!canConversation(c))return json({success:false,message:'Conversation not found or access denied.'},404,corsHeaders);if(request.method==='GET'&&!path.endsWith('/messages')){const messages=await getAll(db,'SELECT m.*,u.name AS sender_name FROM d1_message m LEFT JOIN d1_user u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.created_at ASC LIMIT 500',c.id);await db.prepare('UPDATE d1_message SET is_read=1,read_at=?,updated_at=? WHERE conversation_id=? AND sender_id<>?').bind(now,now,c.id,user.userId).run();return json({success:true,conversation:c,messages},200,corsHeaders);}if(request.method==='POST'&&path.endsWith('/messages')){if(owner)return json({success:false,message:'Owner oversight is read-only for private conversations.'},403,corsHeaders);if(c.status!=='ACTIVE')return json({success:false,message:'Conversation is archived.'},409,corsHeaders);const b=await request.json(),message=clean(b.message,4000);if(!message)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);const mid=crypto.randomUUID();await db.batch([db.prepare('INSERT INTO d1_message(id,message_id,conversation_id,sender_id,sender_role,message,attachment_reference,is_read,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?)').bind(mid,makeId('KISTMSG'),c.id,user.userId,user.role,message,clean(b.attachmentReference,1000)||null,now,now),db.prepare('UPDATE d1_conversation SET last_message_id=?,last_message_at=?,updated_at=? WHERE id=?').bind(mid,now,now,c.id)]);const recipient=c.student_id===student?.id?await getOne(db,'SELECT user_id FROM d1_faculty WHERE id=?',c.faculty_id):await getOne(db,'SELECT user_id FROM d1_student WHERE id=?',c.student_id);await notify(recipient?.user_id,'New private message',message.slice(0,150),'SYSTEM','NORMAL',`/messages/conversations/${c.conversation_id}`);return json({success:true,message:'Message sent.',data:await getOne(db,'SELECT * FROM d1_message WHERE id=?',mid)},201,corsHeaders);}if(request.method==='PATCH'&&path.endsWith('/archive')){const b=await request.json();const next=clean(b.status||'ARCHIVED',20).toUpperCase();if(!['ACTIVE','ARCHIVED','CLOSED'].includes(next))return json({success:false,message:'Invalid conversation status.'},400,corsHeaders);await db.prepare('UPDATE d1_conversation SET status=?,updated_at=? WHERE id=?').bind(next,now,c.id).run();return json({success:true,message:'Conversation updated.'},200,corsHeaders);}}
  const mr=path.match(/^\/api\/messages\/([^/]+)$/);if(mr&&request.method==='PATCH'){const m=await getOne(db,'SELECT * FROM d1_message WHERE id=? OR message_id=?',mr[1],mr[1]);if(!m||m.sender_id!==user.userId)return json({success:false,message:'Only the sender can edit this message.'},403,corsHeaders);const b=await request.json(),message=clean(b.message,4000);if(!message)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);await db.prepare('UPDATE d1_message SET message=?,is_edited=1,edited_at=?,updated_at=? WHERE id=?').bind(message,now,now,m.id).run();return json({success:true,message:await getOne(db,'SELECT * FROM d1_message WHERE id=?',m.id)},200,corsHeaders);}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
 }

 // Campus room chat: persisted D1 messages with cursor polling; no fake online/presence claims.
 if(path.startsWith('/api/chat')){
  if(!['STUDENT','TEACHER','FACULTY','OWNER','ADMIN'].includes(user.role))return json({success:false,message:'Campus chat access denied.'},403,corsHeaders);
  if(path==='/api/chat/presence'&&request.method==='POST'){
   const body=await request.json().catch(()=>({}));
   const room=clean(body.roomId||'campus-general',80)||'campus-general';
   const displayName=clean(user.name||user.fullName||key,120)||key;
   const role=['STUDENT','TEACHER','FACULTY','OWNER','ADMIN'].includes(user.role)?user.role:'STUDENT';
   const department=clean(faculty?.department||student?.department||'',100);
   await db.prepare(`INSERT INTO d1_chat_presence(user_id,display_name,role,department,room_id,last_seen_at,updated_at)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,role=excluded.role,
    department=excluded.department,room_id=excluded.room_id,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at`)
    .bind(key,displayName,role,department,room,now,now).run();
   return json({success:true,lastSeenAt:now},200,corsHeaders);
  }
  if(path==='/api/chat/online'&&request.method==='GET'){
   const cutoff=new Date(Date.now()-45000).toISOString();
   await db.prepare('DELETE FROM d1_chat_presence WHERE last_seen_at<?').bind(cutoff).run();
   const onlineUsers=await getAll(db,`SELECT user_id AS userId,display_name AS name,role,department,room_id AS roomId,last_seen_at AS lastSeenAt
    FROM d1_chat_presence WHERE last_seen_at>=?
    ORDER BY CASE role WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 0 WHEN 'TEACHER' THEN 1 WHEN 'FACULTY' THEN 1 ELSE 2 END,display_name COLLATE NOCASE`,cutoff);
   return json({success:true,count:onlineUsers.length,onlineUsers,presenceAvailable:true},200,corsHeaders);
  }
  if(path==='/api/chat/messages'&&request.method==='GET'){const room=clean(url.searchParams.get('roomId')||'campus-general',80),before=clean(url.searchParams.get('before'),50),rows=await getAll(db,`SELECT * FROM d1_chat_message WHERE room_id=? ${before?'AND created_at<?':''} ORDER BY created_at DESC LIMIT ?`,...(before?[room,before,Math.min(100,limit)]:[room,Math.min(100,limit)]));const messages=rows.reverse().map(m=>({...m,id:m.id,message:m.status==='ACTIVE'?m.message:m.status==='MODERATED_BY_OWNER'?'[Message removed by moderator]':'[Message deleted]'}));return json({success:true,roomId:room,count:messages.length,messages},200,corsHeaders);}
  if(path==='/api/chat/messages'&&request.method==='POST'){const b=await request.json(),message=clean(b.message,2000),room=clean(b.roomId||'campus-general',80);if(!message)return json({success:false,message:'Message cannot be empty.'},400,corsHeaders);const recent=await getOne(db,"SELECT COUNT(*) n FROM d1_chat_message WHERE sender_user_id=? AND created_at>=datetime('now','-10 seconds') AND status='ACTIVE'",key);if((recent?.n||0)>=5)return json({success:false,message:'Please slow down before sending another message.'},429,corsHeaders);const id=crypto.randomUUID(),messageId=makeId('KISTCHAT');await db.prepare('INSERT INTO d1_chat_message(id,message_id,sender_user_id,sender_name,sender_role,sender_department,sender_avatar,room_id,message,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,\'ACTIVE\',?,?)').bind(id,messageId,key,user.name||key,user.role,faculty?.department||student?.department||'',user.profilePhoto||'',room,message,now,now).run();return json({success:true,message:{id,messageId,senderUserId:key,senderName:user.name||key,senderRole:user.role,roomId:room,message,status:'ACTIVE',createdAt:now}},201,corsHeaders);}
  const ch=path.match(/^\/api\/chat\/messages\/([^/]+)$/);if(ch&&request.method==='DELETE'){const m=await getOne(db,'SELECT * FROM d1_chat_message WHERE id=? OR message_id=?',ch[1],ch[1]);if(!m)return json({success:false,message:'Chat message not found.'},404,corsHeaders);if(!owner&&m.sender_user_id!==key)return json({success:false,message:'Only the sender or Owner can remove this message.'},403,corsHeaders);await db.prepare('UPDATE d1_chat_message SET status=?,deleted_at=?,deleted_by=?,deleted_by_role=?,updated_at=? WHERE id=?').bind(owner?'MODERATED_BY_OWNER':'DELETED_BY_USER',now,key,user.role,now,m.id).run();return json({success:true,message:'Chat message removed.'},200,corsHeaders);}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
 }
 return json({success:false,message:'Route or method not found.'},404,corsHeaders);
}
