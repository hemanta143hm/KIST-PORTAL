const OWNER = u => u?.role === 'OWNER';
const stamp = () => new Date().toISOString();
const makeId = p => `${p}${crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}`;
const clean = (v,n=500) => String(v??'').trim().slice(0,n);
const json = (data,status,cors) => new Response(JSON.stringify(data),{
  status,headers:{'Content-Type':'application/json; charset=utf-8',...cors}
});
const pageArgs = url => {
  const page=Math.max(1,Number(url.searchParams.get('page')||1)||1);
  const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')||50)||50));
  return {page,limit,offset:(page-1)*limit};
};
const validDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v||'')) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export async function handleStep10({request,env,path,url,corsHeaders,verifyAuthToken}) {
  const scholarshipRoot='/api/scholarships';
  const analyticsPath='/api/owner/analytics';
  if(!(path===scholarshipRoot || path.startsWith(scholarshipRoot+'/') || path===analyticsPath)) return null;

  const token=request.headers.get('Authorization')||request.headers.get('x-kist-token');
  const user=await verifyAuthToken(token,env);
  if(!user) return json({success:false,message:'Unauthorized.'},401,corsHeaders);

  const owner=OWNER(user);
  const key=user.userKey||user.userId;
  const now=stamp();
  const today=now.slice(0,10);
  const {page,limit,offset}=pageArgs(url);

  const student=user.role==='STUDENT'
    ? await env.DB.prepare("SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1")
        .bind(user.userId).first()
    : null;

  // Owner institutional analytics
  if(path===analyticsPath && request.method==='GET') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);

    const count=async(sql,args=[])=>{
      try { const r=await env.DB.prepare(sql).bind(...args).first(); return Number(r?.n||0); }
      catch { return 0; }
    };
    const rows=async(sql,args=[])=>{
      try { const r=await env.DB.prepare(sql).bind(...args).all(); return r.results||[]; }
      catch { return []; }
    };

    const [
      totalStudents,activeStudents,totalFaculty,activeFaculty,
      shortageAttendance,issuedLoans,overdueLoans,
      activeDrives,totalPlacementApplications,totalScholarships,totalScholarshipApplications,
      upcomingEvents,totalEventRegistrations,totalNotices,totalDiscussions,totalMessages,
      byBranch,byDepartment
    ]=await Promise.all([
      count('SELECT COUNT(*) n FROM d1_student'),
      count("SELECT COUNT(*) n FROM d1_student WHERE UPPER(COALESCE(NULLIF(student_status,''),status,''))='ACTIVE'"),
      count('SELECT COUNT(*) n FROM d1_faculty'),
      count("SELECT COUNT(*) n FROM d1_faculty WHERE status='ACTIVE'"),
      count(`SELECT COUNT(*) n FROM (
        SELECT student_id,
        SUM(CASE WHEN UPPER(status) IN ('PRESENT','LATE') THEN 1 ELSE 0 END)*100.0/COUNT(*) pct
        FROM d1_attendance GROUP BY student_id HAVING pct<75
      )`),
      count("SELECT COUNT(*) n FROM d1_library_transaction WHERE status='ISSUED'"),
      count("SELECT COUNT(*) n FROM d1_library_transaction WHERE status='ISSUED' AND due_date<date('now')"),
      count("SELECT COUNT(*) n FROM d1_placement_drive WHERE status='ACTIVE'"),
      count('SELECT COUNT(*) n FROM d1_placement_application'),
      count('SELECT COUNT(*) n FROM d1_scholarship'),
      count('SELECT COUNT(*) n FROM d1_scholarship_application'),
      count("SELECT COUNT(*) n FROM d1_campus_event WHERE start_date>=date('now') AND status NOT IN ('CANCELLED','ARCHIVED')"),
      count("SELECT COUNT(*) n FROM d1_event_registration WHERE status IN ('REGISTERED','APPROVED')"),
      count("SELECT COUNT(*) n FROM d1_notice WHERE status='PUBLISHED'"),
      count("SELECT COUNT(*) n FROM d1_discussion WHERE status='OPEN'"),
      count('SELECT COUNT(*) n FROM d1_message'),
      rows(`SELECT COALESCE(b.name,s.branch,'Unknown') branch,COUNT(*) count
        FROM d1_student s LEFT JOIN d1_branch b ON b.id=s.branch_id
        GROUP BY COALESCE(b.name,s.branch,'Unknown') ORDER BY count DESC LIMIT 20`),
      rows(`SELECT COALESCE(f.department,'Unknown') department,COUNT(*) count
        FROM d1_faculty f GROUP BY COALESCE(f.department,'Unknown')
        ORDER BY count DESC LIMIT 20`)
    ]);

    const data={
      students:{total:totalStudents,active:activeStudents,byBranch},
      faculty:{total:totalFaculty,active:activeFaculty,byDepartment},
      academics:{shortageAttendanceCount:shortageAttendance},
      campusServices:{
        library:{issuedLoans,overdueLoans},
        placements:{activeDrives,totalApplications:totalPlacementApplications},
        scholarships:{totalSchemes:totalScholarships,totalApplications:totalScholarshipApplications},
        events:{upcomingEvents,totalRegistrations:totalEventRegistrations}
      },
      communication:{
        notices:totalNotices,discussions:totalDiscussions,messages:totalMessages
      },
      generatedAt:now
    };
    return json({success:true,data},200,corsHeaders);
  }

  const scholarshipView=`SELECT s.* FROM d1_scholarship s`;
  const appView=`SELECT a.*,s.scholarship_id AS scholarship_code,
    s.name AS scholarship_name,s.provider AS scholarship_provider,
    s.amount AS scholarship_amount,s.category AS scholarship_category,
    st.student_id AS student_code,st.roll_number AS student_roll,
    st.name AS student_name,st.email AS student_email,
    st.branch AS student_branch
    FROM d1_scholarship_application a
    LEFT JOIN d1_scholarship s ON s.scholarship_id=a.scholarship_id
    LEFT JOIN d1_student st ON st.id=a.student_id`;

  // Scholarship statistics
  if(path===`${scholarshipRoot}/stats` && request.method==='GET') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const r=await env.DB.prepare(`SELECT
      COUNT(*) totalScholarships,
      SUM(CASE WHEN status='ACTIVE' THEN 1 ELSE 0 END) activeScholarships
      FROM d1_scholarship`).first();
    const a=await env.DB.prepare(`SELECT
      COUNT(*) totalApplications,
      COALESCE(SUM(CASE WHEN status='APPROVED' THEN
        (SELECT amount FROM d1_scholarship s WHERE s.scholarship_id=a.scholarship_id)
        ELSE 0 END),0) totalApprovedFunds
      FROM d1_scholarship_application a`).first();
    return json({success:true,data:{
      totalScholarships:Number(r?.totalScholarships||0),
      activeScholarships:Number(r?.activeScholarships||0),
      totalApplications:Number(a?.totalApplications||0),
      totalApprovedFunds:Number(a?.totalApprovedFunds||0)
    }},200,corsHeaders);
  }

  // List scholarships. Students only receive active, non-expired schemes.
  if(path===scholarshipRoot && request.method==='GET') {
    if(!owner&&!student) return json({success:false,message:'Student or Owner access required.'},403,corsHeaders);
    const where=owner?'':'WHERE s.status=\'ACTIVE\' AND s.deadline>=?';
    const sql=`SELECT s.*${student?`,
      EXISTS(SELECT 1 FROM d1_scholarship_application a
        WHERE a.scholarship_id=s.scholarship_id AND a.student_id=?) hasApplied,
      (SELECT a.status FROM d1_scholarship_application a
        WHERE a.scholarship_id=s.scholarship_id AND a.student_id=?
        ORDER BY a.created_at DESC LIMIT 1) applicationStatus`:''}
      FROM d1_scholarship s ${where}
      ORDER BY s.deadline ASC LIMIT ? OFFSET ?`;
    const args=student?[today,student.id,student.id,limit,offset]:[limit,offset];
    const result=await env.DB.prepare(sql).bind(...args).all();
    const data=(result.results||[]).map(x=>({
      ...x,scholarshipId:x.scholarship_id,
      requiredDocuments:(()=>{try{return JSON.parse(x.required_documents||'[]')}catch{return []}})(),
      hasApplied:Boolean(x.hasApplied)
    }));
    return json({success:true,data,scholarships:data,page,limit},200,corsHeaders);
  }

  // Create scholarship
  if(path===scholarshipRoot && request.method==='POST') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const b=await request.json();
    const name=clean(b.name,200),provider=clean(b.provider,200);
    const category=clean(b.category||'MERIT',80).toUpperCase();
    const amount=Number(b.amount),deadline=clean(b.deadline,10);
    if(!name||!provider||!validDate(deadline)||!Number.isFinite(amount)||amount<=0)
      return json({success:false,message:'Name, provider, positive amount and valid deadline are required.'},400,corsHeaders);
    const required=Array.isArray(b.requiredDocuments)
      ? b.requiredDocuments.map(x=>clean(x,150)).filter(Boolean).slice(0,30)
      : [];
    const id=crypto.randomUUID(),scholarshipId=makeId('KISTSCH');
    await env.DB.prepare(`INSERT INTO d1_scholarship
      (id,scholarship_id,name,provider,description,eligibility,category,amount,deadline,
       required_documents,status,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,?)`)
      .bind(id,scholarshipId,name,provider,clean(b.description,5000),
        clean(b.eligibility,2000),category,amount,deadline,JSON.stringify(required),
        key,now,now).run();
    const saved=await env.DB.prepare('SELECT * FROM d1_scholarship WHERE id=?').bind(id).first();
    return json({success:true,message:'Scholarship created.',data:{...saved,scholarshipId},scholarship:saved},201,corsHeaders);
  }

  const schemeMatch=path.match(/^\/api\/scholarships\/([^/]+)$/);
  if(schemeMatch) {
    const scheme=await env.DB.prepare('SELECT * FROM d1_scholarship WHERE scholarship_id=? OR id=? LIMIT 1')
      .bind(decodeURIComponent(schemeMatch[1]),decodeURIComponent(schemeMatch[1])).first();
    if(!scheme) return json({success:false,message:'Scholarship not found.'},404,corsHeaders);
    if(request.method==='GET') {
      if(!owner&&(!student||scheme.status!=='ACTIVE'||scheme.deadline<today))
        return json({success:false,message:'Access denied.'},403,corsHeaders);
      return json({success:true,data:scheme,scholarship:scheme},200,corsHeaders);
    }
    if(request.method==='PUT'||request.method==='PATCH') {
      if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
      const b=await request.json();
      const name=clean(b.name??scheme.name,200),provider=clean(b.provider??scheme.provider,200);
      const amount=Number(b.amount??scheme.amount),deadline=clean(b.deadline??scheme.deadline,10);
      const status=clean(b.status??scheme.status,20).toUpperCase();
      if(!name||!provider||!Number.isFinite(amount)||amount<=0||!validDate(deadline)||
        !['ACTIVE','INACTIVE','CLOSED','ARCHIVED'].includes(status))
        return json({success:false,message:'Invalid scholarship details or status.'},400,corsHeaders);
      const required=Array.isArray(b.requiredDocuments)?JSON.stringify(b.requiredDocuments.map(x=>clean(x,150)).slice(0,30)):scheme.required_documents;
      await env.DB.prepare(`UPDATE d1_scholarship SET name=?,provider=?,description=?,eligibility=?,
        category=?,amount=?,deadline=?,required_documents=?,status=?,updated_at=? WHERE id=?`)
        .bind(name,provider,clean(b.description??scheme.description,5000),
          clean(b.eligibility??scheme.eligibility,2000),clean(b.category??scheme.category,80).toUpperCase(),
          amount,deadline,required,status,now,scheme.id).run();
      const saved=await env.DB.prepare('SELECT * FROM d1_scholarship WHERE id=?').bind(scheme.id).first();
      return json({success:true,message:'Scholarship updated.',data:saved,scholarship:saved},200,corsHeaders);
    }
    if(request.method==='DELETE') {
      if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
      const count=await env.DB.prepare('SELECT COUNT(*) n FROM d1_scholarship_application WHERE scholarship_id=?')
        .bind(scheme.scholarship_id).first();
      if(Number(count?.n||0)>0) {
        await env.DB.prepare("UPDATE d1_scholarship SET status='ARCHIVED',updated_at=? WHERE id=?")
          .bind(now,scheme.id).run();
        return json({success:true,message:'Scholarship archived because applications already exist.'},200,corsHeaders);
      }
      await env.DB.prepare('DELETE FROM d1_scholarship WHERE id=?').bind(scheme.id).run();
      return json({success:true,message:'Scholarship deleted.'},200,corsHeaders);
    }
  }

  // Student's own scholarship applications
  if(path===`${scholarshipRoot}/applications/me` && request.method==='GET') {
    if(!student) return json({success:false,message:'Student account required.'},403,corsHeaders);
    const result=await env.DB.prepare(`${appView}
      WHERE a.student_id=? ORDER BY a.created_at DESC LIMIT ? OFFSET ?`)
      .bind(student.id,limit,offset).all();
    const data=(result.results||[]).map(a=>({
      ...a,applicationId:a.application_id,submittedAt:a.submitted_at,
      scholarship:{scholarshipId:a.scholarship_code,name:a.scholarship_name,
        provider:a.scholarship_provider,amount:a.scholarship_amount}
    }));
    return json({success:true,data,applications:data,page,limit},200,corsHeaders);
  }

  // Owner application review list
  if(path===`${scholarshipRoot}/applications` && request.method==='GET') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const scholarshipId=clean(url.searchParams.get('scholarshipId'),120);
    const where=scholarshipId?'WHERE a.scholarship_id=?':'';
    const count=await env.DB.prepare(`SELECT COUNT(*) n FROM d1_scholarship_application a ${where}`)
      .bind(...(scholarshipId?[scholarshipId]:[])).first();
    const result=await env.DB.prepare(`${appView} ${where}
      ORDER BY a.created_at DESC LIMIT ? OFFSET ?`)
      .bind(...(scholarshipId?[scholarshipId,limit,offset]:[limit,offset])).all();
    const data=(result.results||[]).map(a=>({
      ...a,applicationId:a.application_id,submittedAt:a.submitted_at,
      scholarshipName:a.scholarship_name,scholarshipAmount:a.scholarship_amount,
      studentId:a.student_code,studentRoll:a.student_roll,
      studentName:a.student_name,studentBranch:a.student_branch
    }));
    return json({success:true,data,applications:data,total:Number(count?.n||0),page,limit},200,corsHeaders);
  }

  // Student applies
  if(path===`${scholarshipRoot}/applications` && request.method==='POST') {
    if(!student) return json({success:false,message:'Student account required.'},403,corsHeaders);
    if(String(student.student_status||student.status||'').toUpperCase()!=='ACTIVE')
      return json({success:false,message:'Only active students can apply.'},403,corsHeaders);
    const b=await request.json(),scholarshipId=clean(b.scholarshipId,120);
    const scheme=await env.DB.prepare(`SELECT * FROM d1_scholarship
      WHERE scholarship_id=? AND status='ACTIVE' AND deadline>=?`)
      .bind(scholarshipId,today).first();
    if(!scheme) return json({success:false,message:'Scholarship is unavailable or its deadline has passed.'},404,corsHeaders);
    const existing=await env.DB.prepare(`SELECT id FROM d1_scholarship_application
      WHERE scholarship_id=? AND student_id=?`).bind(scholarshipId,student.id).first();
    if(existing) return json({success:false,message:'You have already applied for this scholarship.'},409,corsHeaders);
    const documents=Array.isArray(b.documents)?b.documents.slice(0,20).map(d=>({
      documentType:clean(d.documentType,80),
      documentUrl:clean(d.documentUrl,1000)
    })): [];
    if(documents.some(d=>!d.documentUrl||!/^https:\/\//i.test(d.documentUrl)))
      return json({success:false,message:'Every document must have a valid HTTPS URL.'},400,corsHeaders);
    const id=crypto.randomUUID(),applicationId=makeId('KISTSCHAPP');
    const inserted=await env.DB.prepare(`INSERT INTO d1_scholarship_application
      (id,application_id,scholarship_id,student_id,user_id,documents,status,remarks,
       submitted_at,created_at,updated_at)
      SELECT ?,?,?,?,?,?,'SUBMITTED',?,?,?,?
      WHERE NOT EXISTS (
        SELECT 1 FROM d1_scholarship_application
        WHERE scholarship_id=? AND student_id=?
      )`)
      .bind(id,applicationId,scholarshipId,student.id,user.userId,JSON.stringify(documents),
        clean(b.remarks,2000),now,now,now,scholarshipId,student.id).run();
    if(!inserted.meta?.changes)
      return json({success:false,message:'You have already applied for this scholarship.'},409,corsHeaders);
    const saved=await env.DB.prepare('SELECT * FROM d1_scholarship_application WHERE id=?').bind(id).first();
    return json({success:true,message:'Scholarship application submitted.',data:saved,application:saved},201,corsHeaders);
  }

  const reviewMatch=path.match(/^\/api\/scholarships\/applications\/([^/]+)\/review$/);
  if(reviewMatch&&request.method==='PATCH') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const appId=decodeURIComponent(reviewMatch[1]),b=await request.json();
    const status=clean(b.status,20).toUpperCase();
    if(!['APPROVED','REJECTED','PENDING','SUBMITTED'].includes(status))
      return json({success:false,message:'Invalid application status.'},400,corsHeaders);
    const app=await env.DB.prepare(`SELECT * FROM d1_scholarship_application
      WHERE application_id=? OR id=? LIMIT 1`).bind(appId,appId).first();
    if(!app) return json({success:false,message:'Application not found.'},404,corsHeaders);
    await env.DB.prepare(`UPDATE d1_scholarship_application SET status=?,remarks=?,
      reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=?`)
      .bind(status,clean(b.remarks??app.remarks,2000),key,now,now,app.id).run();
    const saved=await env.DB.prepare(`${appView} WHERE a.id=?`).bind(app.id).first();
    return json({success:true,message:'Scholarship application reviewed.',data:saved,application:saved},200,corsHeaders);
  }

  return json({success:false,message:'Scholarship route or method not found.'},404,corsHeaders);
}
