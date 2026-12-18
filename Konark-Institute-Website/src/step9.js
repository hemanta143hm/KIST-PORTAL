const OWNER = u => u?.role === 'OWNER';
const STUDENT = u => u?.role === 'STUDENT';
const stamp = () => new Date().toISOString();
const makeId = p => `${p}-${crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}`;
const json = (data,status,cors) => new Response(JSON.stringify(data), {
  status, headers:{'Content-Type':'application/json; charset=utf-8',...cors}
});
const clean = (v,n=500) => String(v ?? '').trim().slice(0,n);
const dateOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v||'')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const pageArgs = url => {
  const page=Math.max(1,Number(url.searchParams.get('page')||1)||1);
  const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')||50)||50));
  return {page,limit,offset:(page-1)*limit};
};

export async function handleStep9({request,env,path,url,corsHeaders,verifyAuthToken}) {
  if (!path.startsWith('/api/placements')) return null;

  const user=await verifyAuthToken(
    request.headers.get('Authorization') || request.headers.get('x-kist-token'),env
  );
  if (!user) return json({success:false,message:'Unauthorized.'},401,corsHeaders);

  const owner=OWNER(user);
  const student=STUDENT(user)
    ? await env.DB.prepare("SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1")
        .bind(user.userId).first()
    : null;
  const {page,limit,offset}=pageArgs(url);
  const now=stamp();

  const driveView=`SELECT d.* FROM d1_placement_drive d`;
  const appView=`SELECT a.*,d.drive_id AS drive_code,d.company,d.job_title,d.salary_package,d.location,
    s.student_id AS student_code,s.roll_number AS student_roll,s.name AS student_name,
    s.email AS student_email,s.branch AS student_branch,s.program AS student_program,
    COALESCE((SELECT cr.cgpa FROM d1_cumulative_result cr
      WHERE cr.student_id=s.id ORDER BY cr.updated_at DESC LIMIT 1),0) AS student_cgpa
    FROM d1_placement_application a
    JOIN d1_placement_drive d ON d.drive_id=a.drive_id
    JOIN d1_student s ON s.id=a.student_id`;

  if(path==='/api/placements/stats' && request.method==='GET') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const [drives,active,apps,selected]=await Promise.all([
      env.DB.prepare('SELECT COUNT(*) n FROM d1_placement_drive').first(),
      env.DB.prepare("SELECT COUNT(*) n FROM d1_placement_drive WHERE status='ACTIVE'").first(),
      env.DB.prepare('SELECT COUNT(*) n FROM d1_placement_application').first(),
      env.DB.prepare("SELECT COUNT(*) n FROM d1_placement_application WHERE status='SELECTED'").first()
    ]);
    return json({success:true,data:{
      totalDrives:drives?.n||0,activeDrives:active?.n||0,
      totalApplications:apps?.n||0,selectedCount:selected?.n||0
    }},200,corsHeaders);
  }

  if(path==='/api/placements/drives' && request.method==='GET') {
    if(!owner&&!student) return json({success:false,message:'Access denied.'},403,corsHeaders);
    const where=owner?'':'WHERE d.status=\'ACTIVE\'';
    const rows=await env.DB.prepare(`${driveView} ${where} ORDER BY d.created_at DESC LIMIT ? OFFSET ?`)
      .bind(limit,offset).all();
    let data=rows.results||[];
    if(student) {
      data=await Promise.all(data.map(async d=>{
        const applied=await env.DB.prepare(
          'SELECT status FROM d1_placement_application WHERE drive_id=? AND student_id=? LIMIT 1'
        ).bind(d.drive_id,student.id).first();
        return {...d,hasApplied:!!applied,applicationStatus:applied?.status||null};
      }));
    }
    return json({success:true,data,drives:data,page,limit},200,corsHeaders);
  }

  if(path==='/api/placements/drives' && request.method==='POST') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const b=await request.json();
    const company=clean(b.company,160),job=clean(b.jobTitle,160);
    const deadline=clean(b.applicationDeadline,10),driveDate=clean(b.driveDate,10);
    const cgpa=Number(b.minimumCGPA||0);
    const backlogRule=clean(b.backlogRule||'ANY',20).toUpperCase();
    if(!['ANY','NO_BACKLOGS','MAX_1_ACTIVE'].includes(backlogRule))
      return json({success:false,message:'Invalid backlog eligibility rule.'},400,corsHeaders);
    if(!company||!job||!dateOk(deadline)||!dateOk(driveDate)||!Number.isFinite(cgpa)||cgpa<0||cgpa>10)
      return json({success:false,message:'Company, job title, valid dates and CGPA (0–10) are required.'},400,corsHeaders);
    if(driveDate<deadline)
      return json({success:false,message:'Recruitment date cannot be before the application deadline.'},400,corsHeaders);
    const id=crypto.randomUUID(),driveId=makeId('KIST-DRIVE');
    await env.DB.prepare(`INSERT INTO d1_placement_drive
      (id,drive_id,company,job_title,description,eligibility,branch,program,minimum_cgpa,backlog_rule,
       salary_package,location,application_deadline,drive_date,status,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,?,?)`)
      .bind(id,driveId,company,job,clean(b.description,5000),clean(b.eligibility,1000),
        clean(b.branch,300)||'ALL',clean(b.program,160)||'ALL',cgpa,backlogRule,
        clean(b.salaryPackage,100)||'Not Disclosed',clean(b.location,200)||'Bhubaneswar, Odisha',
        deadline,driveDate,user.userId,now,now).run();
    const drive=await env.DB.prepare('SELECT * FROM d1_placement_drive WHERE id=?').bind(id).first();
    return json({success:true,message:'Placement drive created.',data:drive,drive},201,corsHeaders);
  }

  const driveMatch=path.match(/^\/api\/placements\/drives\/([^/]+)$/);
  if(driveMatch) {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const id=decodeURIComponent(driveMatch[1]);
    const drive=await env.DB.prepare('SELECT * FROM d1_placement_drive WHERE id=? OR drive_id=?')
      .bind(id,id).first();
    if(!drive) return json({success:false,message:'Placement drive not found.'},404,corsHeaders);

    if(request.method==='PATCH'||request.method==='PUT') {
      const b=await request.json();
      const status=clean(b.status||drive.status,20).toUpperCase();
      if(!['ACTIVE','CLOSED','CANCELLED','COMPLETED'].includes(status))
        return json({success:false,message:'Invalid drive status.'},400,corsHeaders);
      const company=clean(b.company??drive.company,160);
      const job=clean(b.jobTitle??drive.job_title,160);
      const deadline=clean(b.applicationDeadline??drive.application_deadline,10);
      const date=clean(b.driveDate??drive.drive_date,10);
      const cgpa=Number(b.minimumCGPA??drive.minimum_cgpa);
      const backlogRule=clean(b.backlogRule??drive.backlog_rule??'ANY',20).toUpperCase();
      if(!['ANY','NO_BACKLOGS','MAX_1_ACTIVE'].includes(backlogRule))
        return json({success:false,message:'Invalid backlog eligibility rule.'},400,corsHeaders);
      if(!company||!job||!dateOk(deadline)||!dateOk(date)||date<deadline||!Number.isFinite(cgpa)||cgpa<0||cgpa>10)
        return json({success:false,message:'Invalid drive details or dates.'},400,corsHeaders);
      await env.DB.prepare(`UPDATE d1_placement_drive SET company=?,job_title=?,description=?,eligibility=?,
        branch=?,program=?,minimum_cgpa=?,backlog_rule=?,salary_package=?,location=?,application_deadline=?,drive_date=?,
        status=?,updated_at=? WHERE id=?`)
        .bind(company,job,clean(b.description??drive.description,5000),
          clean(b.eligibility??drive.eligibility,1000),clean(b.branch??drive.branch,300),
          clean(b.program??drive.program,160),cgpa,backlogRule,clean(b.salaryPackage??drive.salary_package,100),
          clean(b.location??drive.location,200),deadline,date,status,now,drive.id).run();
      const saved=await env.DB.prepare('SELECT * FROM d1_placement_drive WHERE id=?').bind(drive.id).first();
      return json({success:true,message:'Placement drive updated.',data:saved,drive:saved},200,corsHeaders);
    }

    if(request.method==='DELETE') {
      const count=await env.DB.prepare('SELECT COUNT(*) n FROM d1_placement_application WHERE drive_id=?')
        .bind(drive.drive_id).first();
      if((count?.n||0)>0)
        return json({success:false,message:'This drive has applications. Close or cancel it instead of deleting.'},409,corsHeaders);
      await env.DB.prepare('DELETE FROM d1_placement_drive WHERE id=?').bind(drive.id).run();
      return json({success:true,message:'Placement drive deleted.'},200,corsHeaders);
    }
  }

  if(path==='/api/placements/applications/me' && request.method==='GET') {
    if(!student) return json({success:false,message:'Student account required.'},403,corsHeaders);
    const rows=await env.DB.prepare(`${appView} WHERE a.student_id=? ORDER BY a.created_at DESC LIMIT ? OFFSET ?`)
      .bind(student.id,limit,offset).all();
    const data=(rows.results||[]).map(a=>({...a,applicationId:a.application_id,appliedAt:a.applied_at,
      drive:{driveId:a.drive_code,company:a.company,jobTitle:a.job_title,salaryPackage:a.salary_package,location:a.location}}));
    return json({success:true,data,applications:data,page,limit},200,corsHeaders);
  }

  if(path==='/api/placements/applications' && request.method==='GET') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const driveId=clean(url.searchParams.get('driveId'),120);
    const where=driveId?'WHERE a.drive_id=?':'';
    const count=await env.DB.prepare(`SELECT COUNT(*) n FROM d1_placement_application a ${where}`)
      .bind(...(driveId?[driveId]:[])).first();
    const rows=await env.DB.prepare(`${appView} ${where} ORDER BY a.created_at DESC LIMIT ? OFFSET ?`)
      .bind(...(driveId?[driveId,limit,offset]:[limit,offset])).all();
    const data=(rows.results||[]).map(a=>({...a,applicationId:a.application_id,appliedAt:a.applied_at,
      studentId:a.student_code,studentName:a.student_name,studentRoll:a.student_roll,
      studentBranch:a.student_branch,studentCGPA:a.student_cgpa,driveId:a.drive_id}));
    return json({success:true,data,applications:data,total:count?.n||0,page,limit},200,corsHeaders);
  }

  if(path==='/api/placements/applications' && request.method==='POST') {
    if(!student) return json({success:false,message:'Student account required.'},403,corsHeaders);
    if(String(student.student_status||student.status||'').toUpperCase()!=='ACTIVE')
      return json({success:false,message:'Only active students can apply.'},403,corsHeaders);
    const b=await request.json(),driveId=clean(b.driveId,120);
    const drive=await env.DB.prepare("SELECT * FROM d1_placement_drive WHERE drive_id=? AND status='ACTIVE' AND application_deadline>=?")
      .bind(driveId,now.slice(0,10)).first();
    if(!drive) return json({success:false,message:'This placement drive is unavailable or its deadline has passed.'},404,corsHeaders);
    const exists=await env.DB.prepare('SELECT id FROM d1_placement_application WHERE drive_id=? AND student_id=?')
      .bind(driveId,student.id).first();
    if(exists) return json({success:false,message:'You have already applied for this drive.'},409,corsHeaders);
    const branch=clean(student.branch,160),program=clean(student.program,120);
    if(drive.branch!=='ALL'&&!drive.branch.split(',').map(x=>x.trim().toLowerCase()).includes(branch.toLowerCase()))
      return json({success:false,message:'Your branch is not eligible for this drive.'},403,corsHeaders);
    if(drive.program!=='ALL'&&drive.program.toLowerCase()!==program.toLowerCase())
      return json({success:false,message:'Your program is not eligible for this drive.'},403,corsHeaders);

    const academic=await env.DB.prepare(`SELECT cgpa,active_backlog_count
      FROM d1_cumulative_result WHERE student_id=? ORDER BY updated_at DESC LIMIT 1`)
      .bind(student.id).first();
    const studentCGPA=Number(academic?.cgpa||0);
    const activeBacklogs=Number(academic?.active_backlog_count||0);
    if(studentCGPA<Number(drive.minimum_cgpa||0))
      return json({success:false,message:`Minimum CGPA required is ${Number(drive.minimum_cgpa||0)}. Your recorded CGPA is ${studentCGPA}.`},403,corsHeaders);
    const backlogRule=String(drive.backlog_rule||'ANY').toUpperCase();
    if(backlogRule==='NO_BACKLOGS'&&activeBacklogs>0)
      return json({success:false,message:'This drive requires zero active backlogs.'},403,corsHeaders);
    if(backlogRule==='MAX_1_ACTIVE'&&activeBacklogs>1)
      return json({success:false,message:'This drive allows a maximum of one active backlog.'},403,corsHeaders);

    const id=crypto.randomUUID(),applicationId=makeId('KIST-PLACEMENT-APP');
    const remarks=clean(b.remarks,2000)+(b.portfolioUrl?`\nPortfolio: ${clean(b.portfolioUrl,1000)}`:'');
    const inserted=await env.DB.prepare(`INSERT INTO d1_placement_application
      (id,application_id,drive_id,student_id,user_id,status,resume_url,remarks,applied_at,created_at,updated_at)
      SELECT ?,?,?,?,?, 'APPLIED',?,?,?,?,?
      WHERE NOT EXISTS (
        SELECT 1 FROM d1_placement_application WHERE drive_id=? AND student_id=?
      )`)
      .bind(id,applicationId,driveId,student.id,user.userId,clean(b.resumeUrl,1000),remarks,now,now,now,
        driveId,student.id).run();
    if(!Number(inserted?.meta?.changes||0))
      return json({success:false,message:'You have already applied for this drive.'},409,corsHeaders);
    const saved=await env.DB.prepare('SELECT * FROM d1_placement_application WHERE id=?').bind(id).first();
    return json({success:true,message:'Placement application submitted.',data:saved,application:saved},201,corsHeaders);
  }

  const appStatus=path.match(/^\/api\/placements\/applications\/([^/]+)\/status$/);
  if(appStatus&&request.method==='PATCH') {
    if(!owner) return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const id=decodeURIComponent(appStatus[1]),b=await request.json();
    const status=clean(b.status,20).toUpperCase();
    if(!['SHORTLISTED','SELECTED','REJECTED','APPLIED','WITHDRAWN'].includes(status))
      return json({success:false,message:'Invalid application status.'},400,corsHeaders);
    const app=await env.DB.prepare('SELECT * FROM d1_placement_application WHERE application_id=? OR id=?')
      .bind(id,id).first();
    if(!app) return json({success:false,message:'Application not found.'},404,corsHeaders);
    const portfolioLine=String(app.remarks||'').split(/\r?\n/)
      .find(line=>/^Portfolio:\s*/i.test(line))||'';
    const remarks=b.remarks===undefined?app.remarks:
      [clean(b.remarks,2000),portfolioLine].filter(Boolean).join('\n').slice(0,3000);
    await env.DB.prepare('UPDATE d1_placement_application SET status=?,remarks=?,updated_at=? WHERE id=?')
      .bind(status,remarks,now,app.id).run();
    const saved=await env.DB.prepare('SELECT * FROM d1_placement_application WHERE id=?').bind(app.id).first();
    return json({success:true,message:'Application status updated.',data:saved},200,corsHeaders);
  }

  return json({success:false,message:'Placement route or method not found.'},404,corsHeaders);
}
