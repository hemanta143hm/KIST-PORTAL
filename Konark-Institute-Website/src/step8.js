const OWNER = u => u?.role === 'OWNER';
const TEACHER = u => ['TEACHER','FACULTY'].includes(u?.role);
const stamp = () => new Date().toISOString();
const makeId = p => `${p}${crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}`;
const dateOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v||'')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const pageArgs = url => { const page=Math.max(1,Number(url.searchParams.get('page')||1)||1); const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')||50)||50)); return {page,limit,offset:(page-1)*limit}; };
const json = (data,status,cors) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8',...cors}});

export async function handleStep8({request,env,path,url,corsHeaders,verifyAuthToken}) {
  const roots=['/api/projects','/api/internships'];
  if(!roots.some(r=>path===r||path.startsWith(r+'/'))) return null;
  const user=await verifyAuthToken(request.headers.get('Authorization')||request.headers.get('x-kist-token'),env);
  if(!user) return json({success:false,message:'Unauthorized.'},401,corsHeaders);
  const owner=OWNER(user),teacher=TEACHER(user),key=user.userKey||user.userId;
  const student= user.role==='STUDENT' ? await env.DB.prepare("SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1").bind(user.userId).first() : null;
  const faculty= teacher ? await env.DB.prepare("SELECT id,faculty_id,name FROM d1_faculty WHERE user_id=? AND status='ACTIVE' LIMIT 1").bind(user.userId).first() : null;
  const {page,limit,offset}=pageArgs(url), now=stamp();
  const getRow=async(table,id,publicId)=>env.DB.prepare(`SELECT * FROM ${table} WHERE id=? OR ${publicId}=? LIMIT 1`).bind(id,id).first();
  const projectView='SELECT p.*,s.student_id AS student_code,s.roll_number,s.name AS student_name,s.email AS student_email,f.name AS mentor_name,b.name AS branch_name,pr.name AS program_name FROM d1_project p LEFT JOIN d1_student s ON s.id=p.student_id LEFT JOIN d1_faculty f ON f.id=p.mentor_faculty_id LEFT JOIN d1_branch b ON b.id=p.branch_id LEFT JOIN d1_program pr ON pr.id=p.program_id';
  const internshipView='SELECT i.*,s.student_id AS student_code,s.roll_number,s.name AS student_name,s.email AS student_email,f.name AS faculty_mentor_name,b.name AS branch_name,pr.name AS program_name FROM d1_internship i LEFT JOIN d1_student s ON s.id=i.student_id LEFT JOIN d1_faculty f ON f.id=i.mentor_faculty_id LEFT JOIN d1_branch b ON b.id=i.branch_id LEFT JOIN d1_program pr ON pr.id=i.program_id';
  const profile=async()=>{
    if(!student) return null;
    const ay=student.academic_year_id || (await env.DB.prepare("SELECT id FROM d1_academic_year WHERE status='ACTIVE' ORDER BY created_at DESC LIMIT 1").first())?.id;
    return {...student,academic_year_id:ay};
  };
  const academic=async(p)=>{
    for(const [t,v] of [['d1_program',p.program_id],['d1_branch',p.branch_id],['d1_academic_year',p.academic_year_id],['d1_semester',p.semester_id]]) if(!v||!await env.DB.prepare(`SELECT id FROM ${t} WHERE id=?`).bind(v).first()) return false;
    return !!await env.DB.prepare('SELECT id FROM d1_branch WHERE id=? AND program_id=?').bind(p.branch_id,p.program_id).first();
  };

  // Projects
  if(path==='/api/projects/mentors/available'&&request.method==='GET'){
    if(!student&&!owner&&!teacher)return json({success:false,message:'Access denied.'},403,corsHeaders);
    const rows=await env.DB.prepare("SELECT id,faculty_id,name,designation,department,email FROM d1_faculty WHERE status='ACTIVE' ORDER BY name LIMIT 200").all();
    return json({success:true,count:rows.results.length,mentors:rows.results,data:rows.results},200,corsHeaders);
  }
  if(path==='/api/projects/mentor/my'&&request.method==='GET'){
    if(!teacher||!faculty)return json({success:false,message:'Faculty account required.'},403,corsHeaders);
    const rows=await env.DB.prepare(`${projectView} WHERE p.mentor_faculty_id=? ORDER BY p.created_at DESC LIMIT ? OFFSET ?`).bind(faculty.id,limit,offset).all();
    return json({success:true,page,limit,projects:rows.results,data:rows.results},200,corsHeaders);
  }
  if(path==='/api/projects/my'&&request.method==='GET'){
    if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);
    const rows=await env.DB.prepare(`${projectView} WHERE p.student_id=? ORDER BY p.created_at DESC LIMIT ? OFFSET ?`).bind(student.id,limit,offset).all();
    return json({success:true,page,limit,projects:rows.results,data:rows.results},200,corsHeaders);
  }
  if(path==='/api/projects'&&request.method==='POST'){
    if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);
    const p=await profile(),b=await request.json(),title=String(b.title||'').trim(),description=String(b.description||'').trim();
    const programId=p.program_id,branchId=p.branch_id,academicYearId=p.academic_year_id,semesterId=b.semesterId||p.semester_id;
    if(!programId||!branchId||!academicYearId||!semesterId||!title||title.length>200||!description||description.length>5000)return json({success:false,message:'Student academic profile, title and description (maximum 5,000 characters) are required.'},400,corsHeaders);
    const refs={program_id:programId,branch_id:branchId,academic_year_id:academicYearId,semester_id:semesterId};if(!await academic(refs))return json({success:false,message:'Student academic references are invalid.'},400,corsHeaders);
    const type=String(b.projectType||'MINI_PROJECT').toUpperCase();if(!['MINI_PROJECT','MAJOR_PROJECT','CAPSTONE','OTHER'].includes(type))return json({success:false,message:'Invalid project type.'},400,corsHeaders);
    if(b.startDate&&!dateOk(b.startDate)||b.endDate&&!dateOk(b.endDate)||b.startDate&&b.endDate&&b.endDate<b.startDate)return json({success:false,message:'Project dates are invalid.'},400,corsHeaders);
    let mentor=null;if(b.mentorFacultyId){mentor=await env.DB.prepare("SELECT id FROM d1_faculty WHERE (id=? OR faculty_id=?) AND status='ACTIVE' LIMIT 1").bind(b.mentorFacultyId,b.mentorFacultyId).first();if(!mentor)return json({success:false,message:'Selected active faculty mentor was not found.'},400,corsHeaders);}
    const tech=Array.isArray(b.technologyStack)?b.technologyStack.map(x=>String(x).trim()).filter(Boolean).slice(0,30):[];
    const id=crypto.randomUUID(),projectId=makeId('KISTPROJ');
    await env.DB.prepare('INSERT INTO d1_project (id,project_id,student_id,user_id,program_id,branch_id,academic_year_id,semester_id,title,description,project_type,technology_stack,github_url,live_url,documentation_reference,mentor_faculty_id,status,start_date,end_date,mentor_feedback,review_status,review_remarks,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,projectId,student.id,user.userId,programId,branchId,academicYearId,semesterId,title,description,type,JSON.stringify(tech),String(b.githubUrl||''),String(b.liveUrl||''),String(b.documentationReference||''),mentor?.id||null,'PLANNED',b.startDate||null,b.endDate||null,'','PENDING','',''+key,''+key,now,now).run();
    return json({success:true,message:'Project registered.',project:await env.DB.prepare(`${projectView} WHERE p.id=?`).bind(id).first()},201,corsHeaders);
  }
  if(path==='/api/projects'&&request.method==='GET'){
    if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);
    const status=url.searchParams.get('status'),review=url.searchParams.get('reviewStatus'),where=[],args=[];if(status){where.push('p.status=?');args.push(status);}if(review){where.push('p.review_status=?');args.push(review);}const sql=`${projectView}${where.length?' WHERE '+where.join(' AND '):''} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`;args.push(limit,offset);const rows=await env.DB.prepare(sql).bind(...args).all();return json({success:true,page,limit,projects:rows.results,data:rows.results},200,corsHeaders);
  }
  let m=path.match(/^\/api\/projects\/([^/]+)\/review$/);
  if(m&&request.method==='PATCH'){
    if(!teacher||!faculty)return json({success:false,message:'Assigned faculty mentor access required.'},403,corsHeaders);const row=await getRow('d1_project',m[1],'project_id');if(!row)return json({success:false,message:'Project not found.'},404,corsHeaders);if(row.mentor_faculty_id!==faculty.id)return json({success:false,message:'Only the assigned mentor can review this project.'},403,corsHeaders);const b=await request.json(),review=String(b.reviewStatus||'').toUpperCase();if(!['REVIEWED','APPROVED','NEEDS_REVISION'].includes(review))return json({success:false,message:'Invalid review status.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_project SET review_status=?,mentor_feedback=?,review_remarks=?,reviewed_by=?,reviewed_at=?,updated_by=?,updated_at=? WHERE id=?').bind(review,String(b.mentorFeedback||'').slice(0,3000),String(b.reviewRemarks||'').slice(0,3000),faculty.id,now,key,now,row.id).run();return json({success:true,message:'Project review saved.',project:await env.DB.prepare(`${projectView} WHERE p.id=?`).bind(row.id).first()},200,corsHeaders);
  }
  m=path.match(/^\/api\/projects\/([^/]+)(?:\/(status))?$/);
  if(m){const row=await getRow('d1_project',m[1],'project_id');if(!row)return json({success:false,message:'Project not found.'},404,corsHeaders);const isStudent=student&&row.student_id===student.id,isMentor=teacher&&faculty&&row.mentor_faculty_id===faculty.id;if(request.method==='GET'){if(!owner&&!isStudent&&!isMentor)return json({success:false,message:'Access denied.'},403,corsHeaders);return json({success:true,project:await env.DB.prepare(`${projectView} WHERE p.id=?`).bind(row.id).first()},200,corsHeaders);}if(request.method==='PUT'){if(!owner&&!isStudent)return json({success:false,message:'Student owner or Owner access required.'},403,corsHeaders);const b=await request.json(),fields={title:String(b.title??row.title).trim(),description:String(b.description??row.description).trim(),github_url:String(b.githubUrl??row.github_url),live_url:String(b.liveUrl??row.live_url),documentation_reference:String(b.documentationReference??row.documentation_reference)};if(!fields.title||fields.title.length>200||!fields.description||fields.description.length>5000)return json({success:false,message:'Invalid title or description.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_project SET title=?,description=?,github_url=?,live_url=?,documentation_reference=?,updated_by=?,updated_at=? WHERE id=?').bind(fields.title,fields.description,fields.github_url,fields.live_url,fields.documentation_reference,key,now,row.id).run();return json({success:true,message:'Project updated.',project:await env.DB.prepare(`${projectView} WHERE p.id=?`).bind(row.id).first()},200,corsHeaders);}if(request.method==='PATCH'&&m[2]){if(!owner&&!isStudent&&!isMentor)return json({success:false,message:'Access denied.'},403,corsHeaders);const b=await request.json(),status=String(b.status||'').toUpperCase();if(!['PLANNED','ONGOING','SUBMITTED','COMPLETED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid project status.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_project SET status=?,updated_by=?,updated_at=? WHERE id=?').bind(status,key,now,row.id).run();return json({success:true,message:'Project status updated.',project:await env.DB.prepare(`${projectView} WHERE p.id=?`).bind(row.id).first()},200,corsHeaders);}if(request.method==='DELETE'){if(!owner&&!isStudent)return json({success:false,message:'Student owner or Owner access required.'},403,corsHeaders);await env.DB.prepare("UPDATE d1_project SET status='ARCHIVED',updated_by=?,updated_at=? WHERE id=?").bind(key,now,row.id).run();return json({success:true,message:'Project archived.'},200,corsHeaders);}}

  // Internships
  if(path==='/api/internships/mentor/my'&&request.method==='GET'){
    if(!teacher||!faculty)return json({success:false,message:'Faculty account required.'},403,corsHeaders);
    const rows=await env.DB.prepare(`${internshipView} WHERE i.mentor_faculty_id=? ORDER BY i.created_at DESC LIMIT ? OFFSET ?`).bind(faculty.id,limit,offset).all();
    return json({success:true,page,limit,internships:rows.results,data:rows.results},200,corsHeaders);
  }
  if(path==='/api/internships/my'&&request.method==='GET'){
    if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);const rows=await env.DB.prepare(`${internshipView} WHERE i.student_id=? ORDER BY i.created_at DESC LIMIT ? OFFSET ?`).bind(student.id,limit,offset).all();return json({success:true,page,limit,internships:rows.results,data:rows.results},200,corsHeaders);
  }
  if(path==='/api/internships'&&request.method==='POST'){
    if(!student)return json({success:false,message:'Student account required.'},403,corsHeaders);const p=await profile(),b=await request.json(),company=String(b.companyName||'').trim(),role=String(b.role||'').trim(),domain=String(b.domain||'').trim(),start=String(b.startDate||''),end=String(b.endDate||''),semesterId=b.semesterId||p.semester_id;
    if(!company||company.length>200||!role||role.length>150||!domain||domain.length>150||!dateOk(start)||!dateOk(end)||end<start)return json({success:false,message:'Company, role, domain and valid start/end dates are required.'},400,corsHeaders);
    const refs={program_id:p.program_id,branch_id:p.branch_id,academic_year_id:p.academic_year_id,semester_id:semesterId};if(!await academic(refs))return json({success:false,message:'Student academic profile is incomplete or invalid.'},400,corsHeaders);
    const type=String(b.internshipType||'SUMMER').toUpperCase();if(!['SUMMER','WINTER','ACADEMIC','INDUSTRIAL','RESEARCH','OTHER'].includes(type))return json({success:false,message:'Invalid internship type.'},400,corsHeaders);
    let mentor=null;if(b.mentorFacultyId){mentor=await env.DB.prepare("SELECT id FROM d1_faculty WHERE (id=? OR faculty_id=?) AND status='ACTIVE' LIMIT 1").bind(b.mentorFacultyId,b.mentorFacultyId).first();if(!mentor)return json({success:false,message:'Selected active faculty mentor was not found.'},400,corsHeaders);}
    const days=Math.ceil((Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000)+1,duration=String(b.duration|| (days<30?`${Math.ceil(days/7)} Weeks`:`${Math.round(days/30)} Months`));const id=crypto.randomUUID(),internshipId=makeId('KISTINT');
    await env.DB.prepare('INSERT INTO d1_internship (id,internship_id,student_id,user_id,program_id,branch_id,academic_year_id,semester_id,company_name,company_website,role,domain,location,internship_type,start_date,end_date,duration,mentor_name,mentor_faculty_id,description,certificate_reference,offer_letter_reference,status,verification_status,verification_remarks,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,internshipId,student.id,user.userId,p.program_id,p.branch_id,p.academic_year_id,semesterId,company,String(b.companyWebsite||''),role,domain,String(b.location||'').slice(0,200),type,start,end,duration,String(b.mentorName||'').slice(0,120),mentor?.id||null,String(b.description||'').slice(0,5000),String(b.certificateReference||''),String(b.offerLetterReference||''),'PLANNED','PENDING','',''+key,''+key,now,now).run();
    return json({success:true,message:'Internship registered and awaiting verification.',internship:await env.DB.prepare(`${internshipView} WHERE i.id=?`).bind(id).first()},201,corsHeaders);
  }
  if(path==='/api/internships'&&request.method==='GET'){
    if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);const status=url.searchParams.get('status'),verification=url.searchParams.get('verificationStatus'),where=[],args=[];if(status){where.push('i.status=?');args.push(status);}if(verification){where.push('i.verification_status=?');args.push(verification);}args.push(limit,offset);const rows=await env.DB.prepare(`${internshipView}${where.length?' WHERE '+where.join(' AND '):''} ORDER BY i.created_at DESC LIMIT ? OFFSET ?`).bind(...args).all();return json({success:true,page,limit,internships:rows.results,data:rows.results},200,corsHeaders);
  }
  m=path.match(/^\/api\/internships\/([^/]+)\/verification$/);
  if(m&&request.method==='PATCH'){
    if(!owner)return json({success:false,message:'Owner access required.'},403,corsHeaders);const row=await getRow('d1_internship',m[1],'internship_id');if(!row)return json({success:false,message:'Internship not found.'},404,corsHeaders);const b=await request.json(),status=String(b.verificationStatus||'').toUpperCase();if(!['VERIFIED','REJECTED','PENDING'].includes(status))return json({success:false,message:'Invalid verification status.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_internship SET verification_status=?,verification_remarks=?,verified_by=?,verified_at=?,updated_by=?,updated_at=? WHERE id=?').bind(status,String(b.verificationRemarks||'').slice(0,2000),user.userId,now,key,now,row.id).run();return json({success:true,message:'Internship verification updated.',internship:await env.DB.prepare(`${internshipView} WHERE i.id=?`).bind(row.id).first()},200,corsHeaders);
  }
  m=path.match(/^\/api\/internships\/([^/]+)(?:\/(status))?$/);
  if(m){const row=await getRow('d1_internship',m[1],'internship_id');if(!row)return json({success:false,message:'Internship not found.'},404,corsHeaders);const isStudent=student&&row.student_id===student.id,isMentor=teacher&&faculty&&row.mentor_faculty_id===faculty.id;if(request.method==='GET'){if(!owner&&!isStudent&&!isMentor)return json({success:false,message:'Access denied.'},403,corsHeaders);return json({success:true,internship:await env.DB.prepare(`${internshipView} WHERE i.id=?`).bind(row.id).first()},200,corsHeaders);}if(request.method==='PUT'){if(!owner&&!isStudent)return json({success:false,message:'Student owner or Owner access required.'},403,corsHeaders);const b=await request.json(),company=String(b.companyName??row.company_name).trim(),role=String(b.role??row.role).trim(),domain=String(b.domain??row.domain).trim();if(!company||company.length>200||!role||role.length>150||!domain||domain.length>150)return json({success:false,message:'Invalid company, role or domain.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_internship SET company_name=?,company_website=?,role=?,domain=?,location=?,description=?,updated_by=?,updated_at=? WHERE id=?').bind(company,String(b.companyWebsite??row.company_website),role,domain,String(b.location??row.location),String(b.description??row.description).slice(0,5000),key,now,row.id).run();return json({success:true,message:'Internship updated.',internship:await env.DB.prepare(`${internshipView} WHERE i.id=?`).bind(row.id).first()},200,corsHeaders);}if(request.method==='PATCH'&&m[2]){if(!owner&&!isStudent)return json({success:false,message:'Student owner or Owner access required.'},403,corsHeaders);const b=await request.json(),status=String(b.status||'').toUpperCase();if(!['PLANNED','ONGOING','COMPLETED','ARCHIVED'].includes(status))return json({success:false,message:'Invalid internship status.'},400,corsHeaders);await env.DB.prepare('UPDATE d1_internship SET status=?,updated_by=?,updated_at=? WHERE id=?').bind(status,key,now,row.id).run();return json({success:true,message:'Internship status updated.'},200,corsHeaders);}if(request.method==='DELETE'){if(!owner&&!isStudent)return json({success:false,message:'Student owner or Owner access required.'},403,corsHeaders);await env.DB.prepare("UPDATE d1_internship SET status='ARCHIVED',updated_by=?,updated_at=? WHERE id=?").bind(key,now,row.id).run();return json({success:true,message:'Internship archived.'},200,corsHeaders);}}
  return json({success:false,message:'Route or method not found.'},404,corsHeaders);
}
