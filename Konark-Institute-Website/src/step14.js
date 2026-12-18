const now = () => new Date().toISOString();
const makeId = p => p + crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase();
const clean = (v,n=500) => String(v ?? '').trim().slice(0,n);
const json = (data,status,cors) => new Response(JSON.stringify(data), {
  status, headers:{'Content-Type':'application/json; charset=utf-8',...cors}
});
const staff = u => ['OWNER','TEACHER'].includes(u?.role);
const owner = u => u?.role === 'OWNER';

export async function handleStep14({request,env,path,corsHeaders,verifyAuthToken}) {
  if (!(path === '/api/study/leaderboard' || path.startsWith('/api/study/'))) return null;

  // Public leaderboard: no email, phone, or private profile data.
  if (path === '/api/study/leaderboard' && request.method === 'GET') {
    const category = clean(new URL(request.url).searchParams.get('category'),60);
    const rows = await env.DB.prepare(`
      SELECT s.id AS studentId,s.student_id AS studentCode,s.name,
        s.program,s.branch,
        COALESCE(SUM(a.points_awarded),0) AS points,
        COUNT(a.id) AS attempts,
        SUM(CASE WHEN a.is_correct=1 THEN 1 ELSE 0 END) AS correctAnswers
      FROM d1_student s
      JOIN d1_user u ON u.id=s.user_id AND u.status='ACTIVE'
      LEFT JOIN d1_study_attempt a ON a.student_id=s.id AND a.submitted_at IS NOT NULL
      LEFT JOIN d1_study_question q ON q.id=a.question_id
        AND (?='' OR q.category=?)
      WHERE s.status='ACTIVE' AND (a.id IS NULL OR q.id IS NOT NULL)
      GROUP BY s.id,s.student_id,s.name,s.program,s.branch
      HAVING COUNT(a.id)>0
      ORDER BY points DESC,correctAnswers DESC,attempts ASC,s.name ASC
      LIMIT 100
    `).bind(category,category).all();
    const data=(rows.results||[]).map((r,i)=>({
      rank:i+1,studentId:r.studentCode,name:r.name,program:r.program,branch:r.branch,
      points:Number(r.points||0),attempts:Number(r.attempts||0),
      correctAnswers:Number(r.correctAnswers||0)
    }));
    return json({success:true,data,leaderboard:data,category:category||'ALL'},200,corsHeaders);
  }

  const user=await verifyAuthToken(
    request.headers.get('Authorization') || request.headers.get('x-kist-token'),env
  );
  if(!user) return json({success:false,message:'Unauthorized.'},401,corsHeaders);

  const student=await env.DB.prepare(
    "SELECT * FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1"
  ).bind(user.userId).first();
  const activeStudent=student &&
    String(student.student_status||student.status||'').toUpperCase()==='ACTIVE';

  if(path==='/api/study/my-questions' && request.method==='GET') {
    if(!activeStudent)
      return json({success:false,message:'Active student access required.'},403,corsHeaders);

    const rows=await env.DB.prepare(`
      SELECT question_id,category,prompt,options_json,points,
        time_limit_seconds,status,created_at
      FROM d1_study_question
      WHERE created_by=?
      ORDER BY created_at DESC LIMIT 100
    `).bind(user.userId).all();

    const data=(rows.results||[]).map(q=>({
      id:q.question_id,category:q.category,prompt:q.prompt,
      options:JSON.parse(q.options_json),points:q.points,
      timeLimitSeconds:q.time_limit_seconds,status:q.status,
      createdAt:q.created_at
    }));

    return json({success:true,data},200,corsHeaders);
  }

  if(path==='/api/study/questions' && request.method==='GET') {
    if(!activeStudent && !staff(user))
      return json({success:false,message:'Active student or staff access required.'},403,corsHeaders);
    if(staff(user) && !owner(user)) {
      const faculty=await env.DB.prepare(
        "SELECT id FROM d1_faculty WHERE user_id=? AND status='ACTIVE' LIMIT 1"
      ).bind(user.userId).first();
      if(!faculty) return json({success:false,message:'Active faculty profile required.'},403,corsHeaders);
    }
    const category=clean(new URL(request.url).searchParams.get('category'),60);
    const statusFilter=staff(user) ? '' : "AND q.status='PUBLISHED'";
    const rows=await env.DB.prepare(`
      SELECT q.id,q.question_id,q.category,q.prompt,q.options_json,
        q.points,q.time_limit_seconds,q.status,q.created_at
      FROM d1_study_question q
      WHERE (?='' OR q.category=?) ${statusFilter}
      ORDER BY q.created_at DESC LIMIT 100
    `).bind(category,category).all();
    const data=(rows.results||[]).map(q=>({
      id:q.question_id,category:q.category,prompt:q.prompt,
      options:JSON.parse(q.options_json),points:q.points,
      timeLimitSeconds:q.time_limit_seconds,status:q.status,
      createdAt:q.created_at
    }));
    return json({success:true,data},200,corsHeaders);
  }

  if(path==='/api/study/questions' && request.method==='POST') {
    if(!staff(user) && !activeStudent)
      return json({success:false,message:'Active student or staff access required.'},403,corsHeaders);

    if(staff(user) && !owner(user)) {
      const faculty=await env.DB.prepare(
        "SELECT id FROM d1_faculty WHERE user_id=? AND status='ACTIVE' LIMIT 1"
      ).bind(user.userId).first();
      if(!faculty) return json({success:false,message:'Active faculty profile required.'},403,corsHeaders);
    }
    const b=await request.json().catch(()=>null);
    if(!b || typeof b!=='object' || Array.isArray(b))
      return json({success:false,message:'A valid question object is required.'},400,corsHeaders);
    const options=Array.isArray(b.options)?b.options.map(x=>clean(x,500)):[];
    const correct=Number(b?.correctOption);
    const points=Number(b?.points??10);
    const seconds=Number(b?.timeLimitSeconds??60);
    const prompt=clean(b?.prompt,3000);
    const category=clean(b?.category||'GENERAL',60).toUpperCase();
    if(!prompt||options.length<2||options.length>6||
      options.some(x=>!x)||!Number.isInteger(correct)||correct<0||correct>=options.length||
      !Number.isInteger(points)||points<1||points>1000||
      !Number.isInteger(seconds)||seconds<10||seconds>600||
      !/^[A-Z0-9 _-]{2,60}$/.test(category))
      return json({success:false,message:'Valid prompt, 2–6 options, correctOption index, category, points and time limit are required.'},400,corsHeaders);
    const status=owner(user)&&b.status==='PUBLISHED'?'PUBLISHED':'DRAFT';
    const id=crypto.randomUUID(),questionId=makeId('KISTQ');
    await env.DB.prepare(`
      INSERT INTO d1_study_question
      (id,question_id,category,prompt,options_json,correct_option,explanation,
       points,time_limit_seconds,status,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).bind(id,questionId,category,prompt,JSON.stringify(options),correct,
      clean(b.explanation,2000),points,seconds,status,user.userId,now(),now()).run();
    return json({success:true,message:'Question created.',data:{id:questionId,status}},201,corsHeaders);
  }


  // Owner/Admin question moderation.
  let manageMatch=path.match(/^\/api\/study\/questions\/([^/]+)\/status$/);
  if(manageMatch && request.method==='PATCH') {
    if(!owner(user))
      return json({success:false,message:'Owner/Admin access required.'},403,corsHeaders);

    const b=await request.json().catch(()=>null);
    const status=String(b?.status||'').toUpperCase();
    if(!['DRAFT','PUBLISHED'].includes(status))
      return json({success:false,message:'Status must be DRAFT or PUBLISHED.'},400,corsHeaders);

    const result=await env.DB.prepare(
      'UPDATE d1_study_question SET status=?,updated_at=? WHERE question_id=?'
    ).bind(status,now(),decodeURIComponent(manageMatch[1])).run();

    if(!result.meta?.changes)
      return json({success:false,message:'Question not found.'},404,corsHeaders);

    return json({success:true,message:'Question status updated.',status},200,corsHeaders);
  }

  manageMatch=path.match(/^\/api\/study\/questions\/([^/]+)$/);
  if(manageMatch && request.method==='DELETE') {
    if(!owner(user))
      return json({success:false,message:'Owner/Admin access required.'},403,corsHeaders);

    const qid=decodeURIComponent(manageMatch[1]);
    const q=await env.DB.prepare(
      'SELECT id FROM d1_study_question WHERE question_id=?'
    ).bind(qid).first();

    if(!q)
      return json({success:false,message:'Question not found.'},404,corsHeaders);

    const attempts=await env.DB.prepare(
      'SELECT COUNT(*) AS total FROM d1_study_attempt WHERE question_id=?'
    ).bind(q.id).first();

    if(Number(attempts?.total||0)>0)
      return json({success:false,message:'Question has attempts and cannot be deleted. Change its status to DRAFT instead.'},409,corsHeaders);

    await env.DB.prepare(
      'DELETE FROM d1_study_question WHERE id=?'
    ).bind(q.id).run();

    return json({success:true,message:'Question deleted.'},200,corsHeaders);
  }

  let match=path.match(/^\/api\/study\/questions\/([^/]+)\/start$/);
  if(match&&request.method==='POST') {
    if(!activeStudent) return json({success:false,message:'Active student account required.'},403,corsHeaders);
    const qid=decodeURIComponent(match[1]);
    const q=await env.DB.prepare(
      "SELECT * FROM d1_study_question WHERE question_id=? AND status='PUBLISHED'"
    ).bind(qid).first();
    if(!q) return json({success:false,message:'Question not found.'},404,corsHeaders);
    const existing=await env.DB.prepare(
      'SELECT attempt_id,submitted_at FROM d1_study_attempt WHERE question_id=? AND user_id=?'
    ).bind(q.id,user.userId).first();
    if(existing) return json({success:false,message:'You have already attempted this question.',attemptId:existing.attempt_id},409,corsHeaders);
    const started=Date.now(),expires=new Date(started+q.time_limit_seconds*1000).toISOString();
    const id=crypto.randomUUID(),attemptId=makeId('KISTATT');
    try {
      await env.DB.prepare(`
        INSERT INTO d1_study_attempt
        (id,attempt_id,question_id,user_id,student_id,started_at,expires_at)
        VALUES(?,?,?,?,?,?,?)
      `).bind(id,attemptId,q.id,user.userId,student.id,new Date(started).toISOString(),expires).run();
    } catch(e) {
      return json({success:false,message:'Attempt already started or could not be created.'},409,corsHeaders);
    }
    return json({success:true,data:{
      attemptId,questionId:qid,prompt:q.prompt,
      options:JSON.parse(q.options_json),points:q.points,
      timeLimitSeconds:q.time_limit_seconds,expiresAt:expires
    }},201,corsHeaders);
  }

  match=path.match(/^\/api\/study\/attempts\/([^/]+)\/submit$/);
  if(match&&request.method==='POST') {
    if(!activeStudent) return json({success:false,message:'Active student account required.'},403,corsHeaders);
    const attemptId=decodeURIComponent(match[1]);
    const b=await request.json().catch(()=>null);
    if(!b || !Number.isInteger(b.selectedOption)||b.selectedOption<0)
      return json({success:false,message:'Select a valid option.'},400,corsHeaders);
    const a=await env.DB.prepare(`
      SELECT a.*,q.correct_option,q.options_json,q.explanation,q.points,
        q.time_limit_seconds,q.question_id
      FROM d1_study_attempt a JOIN d1_study_question q ON q.id=a.question_id
      WHERE a.attempt_id=? AND a.user_id=? AND a.student_id=?
    `).bind(attemptId,user.userId,student.id).first();
    if(!a) return json({success:false,message:'Attempt not found.'},404,corsHeaders);
    if(a.submitted_at) return json({success:false,message:'Attempt already submitted.'},409,corsHeaders);
    let answerOptions=[];
    try { answerOptions=JSON.parse(a.options_json); } catch {}
    if(!Array.isArray(answerOptions) || b.selectedOption>=answerOptions.length)
      return json({success:false,message:'Selected option is outside the available answers.'},400,corsHeaders);
    const submitted=Date.now(),deadline=Date.parse(a.expires_at);
    if(submitted>deadline) {
      await env.DB.prepare(`
        UPDATE d1_study_attempt SET submitted_at=?,selected_option=NULL,
          is_correct=0,elapsed_seconds=?,points_awarded=0
        WHERE id=? AND submitted_at IS NULL
      `).bind(now(),Number(a.time_limit_seconds),a.id).run();
      return json({success:false,message:'Time expired. This attempt has been closed with zero points.'},409,corsHeaders);
    }
    const elapsed=Math.max(0,Math.floor((submitted-Date.parse(a.started_at))/1000));
    const correct=b.selectedOption===Number(a.correct_option);
    const remaining=Math.max(0,Number(a.time_limit_seconds)-elapsed);
    const awarded=correct?Number(a.points)+Math.floor(Number(a.points)*remaining/Math.max(1,Number(a.time_limit_seconds))):0;
    const saved=await env.DB.prepare(`
      UPDATE d1_study_attempt SET submitted_at=?,selected_option=?,is_correct=?,
        elapsed_seconds=?,points_awarded=?
      WHERE id=? AND submitted_at IS NULL AND expires_at>=?
    `).bind(now(),b.selectedOption,correct?1:0,elapsed,awarded,a.id,now()).run();
    if(!Number(saved?.meta?.changes||0))
      return json({success:false,message:'Attempt expired or already submitted.'},409,corsHeaders);
    return json({success:true,data:{
      correct,correctOption:Number(a.correct_option),
      explanation:a.explanation||'',pointsAwarded:awarded,
      elapsedSeconds:elapsed
    }},200,corsHeaders);
  }

  if(path==='/api/study/my-score'&&request.method==='GET') {
    if(!activeStudent) return json({success:false,message:'Active student account required.'},403,corsHeaders);
    const rows=await env.DB.prepare(`
      SELECT q.category,COUNT(a.id) attempts,
        SUM(CASE WHEN a.is_correct=1 THEN 1 ELSE 0 END) correctAnswers,
        SUM(a.points_awarded) points
      FROM d1_study_attempt a JOIN d1_study_question q ON q.id=a.question_id
      WHERE a.user_id=? AND a.submitted_at IS NOT NULL
      GROUP BY q.category ORDER BY points DESC
    `).bind(user.userId).all();
    const data=(rows.results||[]).map(r=>({
      category:r.category,attempts:Number(r.attempts||0),
      correctAnswers:Number(r.correctAnswers||0),points:Number(r.points||0)
    }));
    return json({success:true,data},200,corsHeaders);
  }

  return json({success:false,message:'Study Zone route or method not found.'},404,corsHeaders);
}
