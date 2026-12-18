const stamp=()=>new Date().toISOString();
const makeId=p=>p+crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase();
const clean=(v,n=500)=>String(v??'').trim().slice(0,n);
const json=(data,status,cors)=>new Response(JSON.stringify(data),{
 status,headers:{'Content-Type':'application/json; charset=utf-8',...cors}
});
const owner=u=>u?.role==='OWNER';

export async function handleStep13({request,env,path,url,corsHeaders,verifyAuthToken}){
 if(!(path==='/api/events'||path.startsWith('/api/events/')))return null;
 const user=await verifyAuthToken(request.headers.get('Authorization')||request.headers.get('x-kist-token'),env);
 if(!user)return json({success:false,message:'Unauthorized.'},401,corsHeaders);
 // Let the legacy handler process TEACHER and ADMIN event routes.
 if(!['OWNER','STUDENT'].includes(user.role))return null;
 const isOwner=owner(user),isStudent=user.role==='STUDENT',now=stamp(),today=now.slice(0,10);
 const key=user.userKey||user.userId;
 const student=isStudent?await env.DB.prepare("SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1").bind(user.userId).first():null;
 const eventView=`SELECT e.* FROM d1_campus_event e`;
 const regView=`SELECT r.*,e.event_id AS event_code,e.title,e.venue,e.start_date,e.end_date,
 s.name,s.email,s.student_id AS student_code
 FROM d1_event_registration r
 LEFT JOIN d1_campus_event e ON e.event_id=r.event_id
 LEFT JOIN d1_student s ON s.id=r.student_id`;

 if(path==='/api/events/stats'&&request.method==='GET'){
  if(!isOwner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
  const r=await env.DB.prepare(`SELECT COUNT(*) totalEvents,
   SUM(CASE WHEN start_date>=? AND status NOT IN ('CANCELLED','COMPLETED') THEN 1 ELSE 0 END) upcomingEvents,
   SUM(CASE WHEN status='COMPLETED' OR end_date<? THEN 1 ELSE 0 END) completedEvents
   FROM d1_campus_event`).bind(today,now).first();
  const a=await env.DB.prepare("SELECT COUNT(*) totalRegistrations FROM d1_event_registration WHERE status='REGISTERED'").first();
  return json({success:true,data:{totalEvents:Number(r?.totalEvents||0),upcomingEvents:Number(r?.upcomingEvents||0),completedEvents:Number(r?.completedEvents||0),totalRegistrations:Number(a?.totalRegistrations||0)}},200,corsHeaders);
 }

 if(path==='/api/events'&&request.method==='GET'){
  if(!isOwner&&!student)return json({success:false,message:'Student or Owner access required.'},403,corsHeaders);
  const where=isOwner?'':'WHERE e.status IN (\'UPCOMING\',\'ACTIVE\',\'ONGOING\') AND e.registration_deadline>=?';
  const args=student?[student.id,student.id,today]:[];
  const sql=`SELECT e.*${student?`,
   EXISTS(SELECT 1 FROM d1_event_registration r WHERE r.event_id=e.event_id AND r.student_id=? AND r.status='REGISTERED') isRegistered,
   (SELECT r.registration_id FROM d1_event_registration r WHERE r.event_id=e.event_id AND r.student_id=? AND r.status='REGISTERED' LIMIT 1) registrationId`:''}
   FROM d1_campus_event e ${where} ORDER BY e.start_date ASC`;
  const result=await env.DB.prepare(sql).bind(...args).all();
  const data=(result.results||[]).map(e=>({...e,eventId:e.event_id,
   startDate:e.start_date,endDate:e.end_date,registrationDeadline:e.registration_deadline,
   registeredCount:Number(e.registered_count||0),capacity:Number(e.capacity||0),
   isRegistered:Boolean(e.isRegistered),isFull:Number(e.registered_count||0)>=Number(e.capacity||0)}));
  return json({success:true,data,events:data},200,corsHeaders);
 }

 if(path==='/api/events'&&request.method==='POST'){
  if(!isOwner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
  const b=await request.json();
  const title=clean(b.title,200),venue=clean(b.venue,200);
  const start=clean(b.startDate,40),end=clean(b.endDate,40),deadline=clean(b.registrationDeadline,10);
  const capacity=Number(b.capacity||100);
  if(!title||!venue||!start||!end||!deadline||!Number.isFinite(Date.parse(start))||
   !Number.isFinite(Date.parse(end))||end<start||!/^\d{4}-\d{2}-\d{2}$/.test(deadline)||
   !Number.isInteger(capacity)||capacity<1||capacity>100000)
   return json({success:false,message:'Valid title, venue, dates, deadline and capacity are required.'},400,corsHeaders);
  if(deadline>start.slice(0,10))return json({success:false,message:'Registration deadline cannot be after event start date.'},400,corsHeaders);
  const category=clean(b.category||'TECHNICAL',40).toUpperCase();
  if(!['TECHNICAL','CULTURAL','SPORTS','WORKSHOP','SEMINAR','OTHER'].includes(category))
   return json({success:false,message:'Invalid event category.'},400,corsHeaders);
  const id=crypto.randomUUID(),eventId=makeId('KISTEVT');
  await env.DB.prepare(`INSERT INTO d1_campus_event
   (id,event_id,title,description,category,organizer,venue,start_date,end_date,
    registration_deadline,capacity,registered_count,status,created_by,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,0,'UPCOMING',?,?,?)`)
   .bind(id,eventId,title,clean(b.description,5000),category,
    clean(b.organizer||'KIST College',200),venue,start,end,deadline,capacity,key,now,now).run();
  const saved=await env.DB.prepare('SELECT * FROM d1_campus_event WHERE id=?').bind(id).first();
  return json({success:true,message:'Campus event created.',data:{...saved,eventId},event:saved},201,corsHeaders);
 }


 // Owner event status management: cancel, archive, restore or update status.
 let statusMatch=path.match(/^\/api\/events\/([^/]+)$/);
 if(statusMatch&&request.method==='PATCH'){
  if(!isOwner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
  const id=decodeURIComponent(statusMatch[1]);
  const body=await request.json();
  const status=clean(body.status,20).toUpperCase();
  const allowed=['UPCOMING','ACTIVE','ONGOING','COMPLETED','CANCELLED','ARCHIVED'];
  if(!allowed.includes(status))
   return json({success:false,message:'Invalid event status.'},400,corsHeaders);
  const event=await env.DB.prepare('SELECT * FROM d1_campus_event WHERE event_id=? OR id=?')
   .bind(id,id).first();
  if(!event)return json({success:false,message:'Event not found.'},404,corsHeaders);
  await env.DB.prepare('UPDATE d1_campus_event SET status=?,updated_at=? WHERE id=?')
   .bind(status,now,event.id).run();
  const saved=await env.DB.prepare('SELECT * FROM d1_campus_event WHERE id=?')
   .bind(event.id).first();
  return json({success:true,message:'Event status updated.',data:saved},200,corsHeaders);
 }

 let m=path.match(/^\/api\/events\/([^/]+)\/registrations$/);
 if(m&&request.method==='GET'){
  if(!isOwner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
  const id=decodeURIComponent(m[1]);
  const event=await env.DB.prepare('SELECT * FROM d1_campus_event WHERE event_id=? OR id=?').bind(id,id).first();
  if(!event)return json({success:false,message:'Event not found.'},404,corsHeaders);
  const rows=await env.DB.prepare(`${regView} WHERE r.event_id=? AND r.status='REGISTERED' ORDER BY r.registered_at DESC`)
   .bind(event.event_id).all();
  const data=(rows.results||[]).map(r=>({...r,registrationId:r.registration_id,registeredAt:r.registered_at}));
  return json({success:true,data,registrations:data},200,corsHeaders);
 }

 m=path.match(/^\/api\/events\/([^/]+)\/register$/);
 if(m&&request.method==='POST'){
  if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);
  if(String(student.student_status||student.status||'').toUpperCase()!=='ACTIVE')
   return json({success:false,message:'Only active students can register.'},403,corsHeaders);
  const id=decodeURIComponent(m[1]);
  const event=await env.DB.prepare(`SELECT * FROM d1_campus_event
   WHERE (event_id=? OR id=?) AND status IN ('UPCOMING','ACTIVE') AND registration_deadline>=?`)
   .bind(id,id,today).first();
  if(!event)return json({success:false,message:'Event is unavailable or registration is closed.'},404,corsHeaders);
  const existing=await env.DB.prepare(`SELECT * FROM d1_event_registration
   WHERE event_id=? AND user_id=?`).bind(event.event_id,key).first();
  if(existing)return json({success:false,message:existing.status==='REGISTERED'?'You are already registered.':'You have already registered and cancelled this event.'},409,corsHeaders);
  const id2=crypto.randomUUID(),registrationId=makeId('KISTREG');
  const inserted=await env.DB.prepare(`INSERT INTO d1_event_registration
   (id,registration_id,event_id,user_id,student_id,role,status,registered_at,created_at,updated_at)
   SELECT ?,?,?,?,?,'STUDENT','REGISTERED',?,?,?
   WHERE EXISTS (
    SELECT 1 FROM d1_campus_event e
    WHERE e.id=? AND e.status IN ('UPCOMING','ACTIVE')
     AND e.registration_deadline>=?
     AND (SELECT COUNT(*) FROM d1_event_registration r
          WHERE r.event_id=e.event_id AND r.status='REGISTERED') < e.capacity
   )
   AND NOT EXISTS (
    SELECT 1 FROM d1_event_registration r
    WHERE r.event_id=? AND r.user_id=?
   )`)
   .bind(id2,registrationId,event.event_id,key,student.id,now,now,now,
    event.id,today,event.event_id,key).run();
  if(!Number(inserted?.meta?.changes||0))
   return json({success:false,message:'Event is full, registration is closed, or you have already registered.'},409,corsHeaders);
  await env.DB.prepare(`UPDATE d1_campus_event SET registered_count=
   (SELECT COUNT(*) FROM d1_event_registration WHERE event_id=? AND status='REGISTERED'),
   updated_at=? WHERE id=?`).bind(event.event_id,now,event.id).run();
  const saved=await env.DB.prepare('SELECT * FROM d1_event_registration WHERE id=?').bind(id2).first();
  return json({success:true,message:'Successfully registered for event.',data:{registration:{...saved,registrationId}}},201,corsHeaders);
 }

 if(path==='/api/events/registrations/me'&&request.method==='GET'){
  if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);
  const rows=await env.DB.prepare(`${regView} WHERE r.student_id=? ORDER BY r.created_at DESC`)
   .bind(student.id).all();
  const data=(rows.results||[]).map(r=>({...r,registrationId:r.registration_id,registeredAt:r.registered_at,
   event:{eventId:r.event_code,title:r.title,venue:r.venue,startDate:r.start_date,endDate:r.end_date}}));
  return json({success:true,data,registrations:data},200,corsHeaders);
 }

 m=path.match(/^\/api\/events\/registrations\/([^/]+)\/cancel$/);
 if(m&&request.method==='PATCH'){
  if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);
  if(String(student.student_status||student.status||'').toUpperCase()!=='ACTIVE')
   return json({success:false,message:'Only active students can cancel registration.'},403,corsHeaders);
  const id=decodeURIComponent(m[1]);
  const reg=await env.DB.prepare(`SELECT * FROM d1_event_registration
   WHERE (registration_id=? OR id=?) AND student_id=?`).bind(id,id,student.id).first();
  if(!reg)return json({success:false,message:'Registration not found.'},404,corsHeaders);
  if(reg.status!=='REGISTERED')return json({success:false,message:'Registration is already cancelled.'},409,corsHeaders);
  const cancelled=await env.DB.prepare("UPDATE d1_event_registration SET status='CANCELLED',updated_at=? WHERE id=? AND student_id=? AND status='REGISTERED'")
   .bind(now,reg.id,student.id).run();
  if(!Number(cancelled?.meta?.changes||0))
   return json({success:false,message:'Registration is already cancelled.'},409,corsHeaders);
  await env.DB.prepare(`UPDATE d1_campus_event SET registered_count=
   (SELECT COUNT(*) FROM d1_event_registration WHERE event_id=? AND status='REGISTERED'),
   updated_at=? WHERE event_id=?`).bind(reg.event_id,now,reg.event_id).run();
  return json({success:true,message:'Registration cancelled.'},200,corsHeaders);
 }

 return json({success:false,message:'Event route or method not found.'},404,corsHeaders);
}
