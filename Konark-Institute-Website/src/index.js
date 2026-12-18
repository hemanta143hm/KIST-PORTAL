import bcrypt from "bcryptjs";
import { handleBrandRoutes } from "./brand.js";
import { handleGalleryRoutes } from "./gallery.js";
import { handleStep6 } from "./step6.js";
import { handleStep7 } from "./step7.js";
import { handleStep8 } from "./step8.js";
import { handleStep10 } from "./step10.js";
import { handleStep13 } from "./step13.js";
import { handleStep14 } from "./step14.js";
import { handleStep15 } from "./step15.js";
import { handleVisitorCounter } from "./visitor-counter.js";
import { handleStep9 } from "./step9.js";
import { handleStep11 } from "./step11.js";
import { handleStep12 } from "./step12.js";

/**
 * ==============================================================================
 * KIST DIGITAL COLLEGE PORTAL PRO — CLOUDFLARE WORKERS PRODUCTION BACKEND
 * ==============================================================================
 * Stack: Cloudflare Workers + Cloudflare D1 + Google Drive API
 * Target architecture only; legacy feature parity and data migration are still in progress.
 * ==============================================================================
 */


async function kistGmailAccessToken(env) {
  const clientId = env.GMAIL_CLIENT_ID;
  const clientSecret = env.GMAIL_CLIENT_SECRET;
  const refreshToken = env.GMAIL_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Gmail OAuth configuration is incomplete.");
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`Gmail OAuth token request failed (${response.status}).`);
  }

  return data.access_token;
}

async function kistSendGmailEmail(env, { to, subject, html }) {
  if (!to || !subject || !html) {
    throw new Error("Gmail email is missing required fields.");
  }

  const cleanHeader = (value) => String(value).replace(/[\r\n]+/g, " ").trim();
  const mimeMessage = [
    `To: ${cleanHeader(to)}`,
    `Subject: ${cleanHeader(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    String(html),
  ].join("\r\n");

  const bytes = new TextEncoder().encode(mimeMessage);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const raw = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  const accessToken = await kistGmailAccessToken(env);
  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    }
  );

  if (!response.ok) {
    throw new Error(`Gmail send request failed (${response.status}).`);
  }

  return response.json();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS is an allow-list. Native Android clients without an Origin header
    // can still call the API using their bearer token.
    const requestOrigin = request.headers.get('Origin');
    const allowedOrigins = String(env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN || '')
      .split(',').map((value) => value.trim()).filter(Boolean);
    const originAllowed = !requestOrigin || allowedOrigins.includes(requestOrigin);
    const corsHeaders = {
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-kist-token',
      'Access-Control-Expose-Headers': 'Content-Disposition',
      'Access-Control-Max-Age': '86400',
    };
    if (requestOrigin && originAllowed) corsHeaders['Access-Control-Allow-Origin'] = requestOrigin;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originAllowed ? 204 : 403, headers: applySecurityHeaders(corsHeaders) });
    }
    if (!originAllowed) {
      return jsonResponse({ success: false, message: 'Origin is not allowed.' }, 403, corsHeaders);
    }

    try {
      // KIST_REQUEST_BODY_LIMIT_V1: reject oversized bodies before route handlers parse them.
      // Multipart allows the existing 25 MB Drive file limit plus metadata/boundary overhead.
      if (['POST', 'PUT', 'PATCH'].includes(request.method) && request.body) {
        const contentType = String(request.headers.get('content-type') || '').toLowerCase();
        const isMultipart = contentType.includes('multipart/form-data');
        const maxBodyBytes = isMultipart ? 26 * 1024 * 1024 : 1 * 1024 * 1024;
        const declaredLength = request.headers.get('content-length');
        if (declaredLength !== null) {
          if (!/^\d+$/.test(declaredLength)) {
            return jsonResponse({ success: false, message: 'Invalid Content-Length header.' }, 400, corsHeaders);
          }
          if (Number(declaredLength) > maxBodyBytes) {
            return jsonResponse({ success: false, message: isMultipart ? 'Upload request exceeds the 26 MB request limit.' : 'Request body exceeds the 1 MB limit.' }, 413, corsHeaders);
          }
        }
        // Count streamed bytes too; Content-Length may be absent.
        const reader = request.body.getReader();
        const chunks = [];
        let received = 0;
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          received += part.value.byteLength;
          if (received > maxBodyBytes) {
            try { await reader.cancel(); } catch (_) {}
            return jsonResponse({ success: false, message: isMultipart ? 'Upload request exceeds the 26 MB request limit.' : 'Request body exceeds the 1 MB limit.' }, 413, corsHeaders);
          }
          chunks.push(part.value);
        }
        request = new Request(request, { body: new Blob(chunks), headers: request.headers });
      }

      // 1. Health Check
      if (path === '/api/health' || path === '/health') {
        let dbStatus = 'connected';
        let tableCount = 0;
        let schemaStatus = 'ready';
        let healthStatus = 'ONLINE';
        let httpStatus = 200;
        try {
          const res = await env.DB.prepare("SELECT count(*) as cnt FROM sqlite_master WHERE type='table'").first();
          tableCount = Number(res?.cnt || 0);
          if (tableCount < 1) {
            schemaStatus = 'not_initialized';
            healthStatus = 'DEGRADED';
            httpStatus = 503;
          }
        } catch (dbErr) {
          // Do not expose database internals or SQL errors through a public health endpoint.
          dbStatus = 'unavailable';
          schemaStatus = 'unknown';
          healthStatus = 'DEGRADED';
          httpStatus = 503;
        }

        return jsonResponse(
          {
            success: httpStatus === 200,
            service: 'KIST Digital College Portal Worker API',
            status: healthStatus,
            database: dbStatus,
            schema: schemaStatus,
            tablesCount: tableCount,
            storage: env.GOOGLE_DRIVE_CLIENT_ID && env.GOOGLE_DRIVE_CLIENT_SECRET && env.GOOGLE_DRIVE_REFRESH_TOKEN ? 'configured' : 'not_configured',
            environment: env.ENVIRONMENT || 'production',
            timestamp: new Date().toISOString(),
          },
          httpStatus,
          corsHeaders
        );
      }

      // Public visitor counter: intentionally available without login.
      const visitorCounterResponse = await handleVisitorCounter({ request, env, path, corsHeaders });
      if (visitorCounterResponse) return visitorCounterResponse;

      // 2. Authentication: canonical d1_user accounts + persistent sessions.
      if (path === '/api/auth/login' && request.method === 'POST') {
        const body = await request.json();
        const identifier = String(body.identifier || body.email || body.userId || '').trim();
        const password = body.password;
        const roleHint = String(body.role || '').trim().toUpperCase();
        if (!identifier || typeof password !== 'string' || !password) {
          return jsonResponse({ success: false, message: 'Email/User ID and password are required.' }, 400, corsHeaders);
        }
        if (identifier.length > 254 || password.length > 256) return jsonResponse({ success: false, message: 'Invalid credentials.' }, 400, corsHeaders);
        if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) return jsonResponse({ success: false, message: 'Authentication service is not configured securely.' }, 503, corsHeaders);
        const normalized = identifier.toLowerCase();
        const ip = request.headers.get('cf-connecting-ip') || null;
        const ua = request.headers.get('user-agent') || '';
        const recentFailures = await env.DB.prepare("SELECT count(*) AS total FROM login_attempts WHERE success = 0 AND created_at >= datetime('now','-15 minutes') AND (lower(email) = ? OR (? IS NOT NULL AND ip_address = ?))").bind(normalized,ip,ip).first();
        if ((recentFailures?.total || 0) >= 10) {
          return jsonResponse({success:false,message:'Too many sign-in attempts. Please wait 15 minutes and try again.'},429,corsHeaders);
        }
        const user = await env.DB.prepare('SELECT id, user_id, name, email, password_hash, role, status, profile_photo, must_change_password FROM d1_user WHERE lower(email) = ? OR upper(user_id) = upper(?) LIMIT 1').bind(normalized, identifier).first();
        if (!user || !(await verifyPasswordHash(password, user.password_hash))) {
          await logLoginAttempt(env, normalized, ip || 'unknown', false, 'INVALID_CREDENTIALS', ua);
          await checkAndTriggerSecurityAlert(env, normalized, ip || 'unknown');
          return jsonResponse({ success: false, message: 'Invalid email/User ID or password.' }, 401, corsHeaders);
        }
        if (user.status !== 'ACTIVE') {
          await logLoginAttempt(env, normalized, ip || 'unknown', false, 'ACCOUNT_NOT_ACTIVE', ua);
          return jsonResponse({ success: false, message: 'Your account is not active. Contact the college administration.' }, 403, corsHeaders);
        }
        if (roleHint && roleHint !== user.role) return jsonResponse({ success: false, message: 'Account role does not match the selected role.' }, 403, corsHeaders);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
        const sessionId = crypto.randomUUID();
        const tokenId = crypto.randomUUID();
        const token = await generateHmacJwt({ userId: user.id, userKey: user.user_id, email: user.email, role: user.role, name: user.name, sessionId, jti: tokenId }, env.JWT_SECRET);
        await env.DB.batch([
          env.DB.prepare('INSERT INTO auth_sessions (id,user_id,token_id,created_at,expires_at,ip_address,user_agent) VALUES (?,?,?,?,?,?,?)').bind(sessionId,user.id,tokenId,now.toISOString(),expiresAt,ip,ua.slice(0,500)),
          env.DB.prepare('UPDATE d1_user SET last_login = ?, updated_at = ? WHERE id = ?').bind(now.toISOString(),now.toISOString(),user.id),
          env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,user_agent,details_json) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,'LOGIN_SUCCESS',ip,ua.slice(0,500),'{}')
        ]);
        await logLoginAttempt(env, normalized, ip || 'unknown', true, null, ua);
        return jsonResponse({ success:true, message:'Login successful', token, user:{ id:user.id, _id:user.id, userId:user.user_id, name:user.name, email:user.email, role:user.role, status:user.status, profilePhoto:user.profile_photo || '', mustChangePassword:!!user.must_change_password } },200,corsHeaders);
      }

      // Password recovery for STUDENT and TEACHER accounts. Tokens are stored
      // only as SHA-256 hashes, expire after 15 minutes, and are single-use.
      if (path === '/api/auth/forgot-password' && request.method === 'POST') {
        const body = await request.json();
        const identifier = String(body.identifier || body.email || body.userId || '').trim();
        const roleHint = String(body.role || '').trim().toUpperCase();
        if (!identifier || identifier.length > 254) return jsonResponse({success:false,message:'Registered email address or User ID is required.'},400,corsHeaders);
        if (roleHint === 'OWNER' || (roleHint && !['STUDENT','TEACHER'].includes(roleHint))) return jsonResponse({success:false,message:'This account type must use its designated recovery process.'},400,corsHeaders);
        const ip = request.headers.get('cf-connecting-ip') || 'unknown';
        const recent = await env.DB.prepare("SELECT count(*) AS n FROM auth_recovery_attempts WHERE ip_address=? AND created_at >= datetime('now','-15 minutes')").bind(ip).first();
        if ((recent?.n || 0) >= 5) return jsonResponse({success:false,message:'Too many recovery requests. Try again later.'},429,corsHeaders);
        await env.DB.prepare('INSERT INTO auth_recovery_attempts (id,ip_address,identifier_hash,flow) VALUES (?,?,?,?)').bind(crypto.randomUUID(),ip,await sha256Hex(identifier.toLowerCase()),'FORGOT_PASSWORD').run();
        // Check service configuration before looking up the account. Otherwise
        // the 503 response for a real account and 200 response for an unknown
        // account would disclose whether the identifier exists.
        if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN || !env.APP_URL) {
          return jsonResponse({success:false,message:'Password recovery is temporarily unavailable. Please contact the college administrator.'},503,corsHeaders);
        }
        const user = await env.DB.prepare("SELECT id,user_id,name,email,role,status FROM d1_user WHERE (lower(email)=lower(?) OR upper(user_id)=upper(?)) AND role IN ('STUDENT','TEACHER') LIMIT 1").bind(identifier,identifier).first();
        // Always return the same public response for eligible and ineligible identifiers.
        const generic = {success:true,message:'If an eligible account matches, password reset instructions will be sent to its registered email.'};
        if (!user || user.status !== 'ACTIVE' || (roleHint && roleHint !== user.role)) return jsonResponse(generic,200,corsHeaders);
        const rawToken = [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('');
        const tokenHash = await sha256Hex(rawToken);
        const now = new Date();
        const expires = new Date(now.getTime()+15*60*1000).toISOString();
        await env.DB.batch([
          env.DB.prepare('UPDATE kist_password_reset_tokens SET used=1,used_at=? WHERE user_id=? AND used=0').bind(now.toISOString(),user.id),
          env.DB.prepare('INSERT INTO kist_password_reset_tokens (id,user_id,email,role,token_hash,expires_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.email,user.role,tokenHash,expires)
        ]);
        const portal = String(env.APP_URL).replace(/\/$/,'');
        const resetLink = `${portal}/forgot-password.html?token=${encodeURIComponent(rawToken)}&role=${encodeURIComponent(user.role)}`;
        try {
          await kistSendGmailEmail(env, {
            to: user.email,
            subject: 'KIST Portal password reset',
            html: `<p>Hello ${escapeHtml(user.name || 'KIST user')},</p><p>Use this one-time link to reset your KIST Portal password:</p><p><a href="${resetLink}">Reset password</a></p><p>This link expires in 15 minutes and can be used once. If you did not request it, ignore this email.</p>`
          });
        } catch (error) {
          await env.DB.prepare('UPDATE kist_password_reset_tokens SET used=1,used_at=? WHERE token_hash=?').bind(new Date().toISOString(),tokenHash).run();
          console.error('Password reset Gmail delivery failed:', error.message);
          return jsonResponse(generic,200,corsHeaders);
        }
        return jsonResponse(generic,200,corsHeaders);
      }

      if (path === '/api/auth/verify-reset-token' && request.method === 'POST') {
        const body = await request.json();
        const rawToken = String(body.token || '').trim();
        if (!/^[a-f0-9]{64}$/i.test(rawToken)) return jsonResponse({success:false,message:'Invalid or expired password reset token.'},400,corsHeaders);
        const record = await env.DB.prepare("SELECT email,role,expires_at FROM kist_password_reset_tokens WHERE token_hash=? AND used=0 AND expires_at>? LIMIT 1").bind(await sha256Hex(rawToken),new Date().toISOString()).first();
        if (!record) return jsonResponse({success:false,message:'Invalid or expired password reset token.'},400,corsHeaders);
        return jsonResponse({success:true,valid:true,email:maskEmail(record.email),role:record.role,message:'Reset token is valid.'},200,corsHeaders);
      }

      if (path === '/api/auth/reset-password' && request.method === 'POST') {
        const body = await request.json();
        const rawToken = String(body.token || '').trim();
        const newPassword = body.newPassword;
        if (!/^[a-f0-9]{64}$/i.test(rawToken) || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) return jsonResponse({success:false,message:'A valid reset token and password of 8–128 characters are required.'},400,corsHeaders);
        if (body.confirmPassword && body.confirmPassword !== newPassword) return jsonResponse({success:false,message:'Password confirmation does not match.'},400,corsHeaders);
        const tokenHash = await sha256Hex(rawToken);
        const record = await env.DB.prepare("SELECT id,user_id,role FROM kist_password_reset_tokens WHERE token_hash=? AND used=0 AND expires_at>? LIMIT 1").bind(tokenHash,new Date().toISOString()).first();
        if (!record || !['STUDENT','TEACHER'].includes(record.role)) return jsonResponse({success:false,message:'Invalid or expired password reset token.'},400,corsHeaders);
        const user = await env.DB.prepare("SELECT id,status FROM d1_user WHERE id=? AND role=?").bind(record.user_id,record.role).first();
        if (!user || user.status !== 'ACTIVE') return jsonResponse({success:false,message:'Account is not eligible for password reset.'},403,corsHeaders);
        const now = new Date().toISOString();
        const hash = await bcrypt.hash(newPassword,12);
        const results = await env.DB.batch([
          env.DB.prepare('UPDATE kist_password_reset_tokens SET used=1,used_at=? WHERE id=? AND used=0 AND expires_at>?').bind(now,record.id,now),
          env.DB.prepare('UPDATE d1_user SET password_hash=?,password_changed_at=?,must_change_password=0,updated_at=? WHERE id=? AND status=\'ACTIVE\' AND EXISTS (SELECT 1 FROM kist_password_reset_tokens WHERE id=? AND used=1 AND used_at=?)').bind(hash,now,now,user.id,record.id,now),
          env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,user.id),
          env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),user.id,'PASSWORD_RESET',request.headers.get('cf-connecting-ip'),'{}')
        ]);
        if (!Number(results?.[1]?.meta?.changes || 0)) return jsonResponse({success:false,message:'Reset token is invalid, expired, or already used.'},400,corsHeaders);
        return jsonResponse({success:true,message:'Password reset successfully. Please sign in with your new password.'},200,corsHeaders);
      }

      if (path === '/api/auth/recover-owner-password' && request.method === 'POST') {
        const body = await request.json();
        const email = String(body.email || '').trim().toLowerCase();
        const recoveryToken = String(body.recoveryToken || '').trim();
        const newPassword = body.newPassword;
        if (!email || !recoveryToken || typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) return jsonResponse({success:false,message:'Owner email, recovery token, and a password of 12–128 characters are required.'},400,corsHeaders);
        if (body.confirmPassword && body.confirmPassword !== newPassword) return jsonResponse({success:false,message:'Password confirmation does not match.'},400,corsHeaders);
        if (!env.OWNER_RECOVERY_TOKEN || env.OWNER_RECOVERY_TOKEN.length < 32) return jsonResponse({success:false,message:'Owner recovery is not configured.'},503,corsHeaders);
        const recoveryIp = request.headers.get('cf-connecting-ip') || 'unknown';
        const recoveryRate = await env.DB.prepare("SELECT count(*) AS n FROM auth_recovery_attempts WHERE ip_address=? AND flow='OWNER_RECOVERY' AND created_at >= datetime('now','-60 minutes')").bind(recoveryIp).first();
        if ((recoveryRate?.n || 0) >= 3) return jsonResponse({success:false,message:'Too many owner recovery attempts. Try again later.'},429,corsHeaders);
        await env.DB.prepare('INSERT INTO auth_recovery_attempts (id,ip_address,identifier_hash,flow) VALUES (?,?,?,?)').bind(crypto.randomUUID(),recoveryIp,await sha256Hex(email),'OWNER_RECOVERY').run();
        const suppliedHash = await sha256Hex(recoveryToken);
        const expectedHash = await sha256Hex(env.OWNER_RECOVERY_TOKEN);
        if (!constantTimeEqual(suppliedHash,expectedHash)) return jsonResponse({success:false,message:'Invalid recovery credentials.'},403,corsHeaders);
        const tokenAlreadyUsed = await env.DB.prepare('SELECT id FROM owner_recovery_uses WHERE token_hash=?').bind(expectedHash).first();
        if (tokenAlreadyUsed) return jsonResponse({success:false,message:'This owner recovery token has already been used. Rotate the configured secret.'},403,corsHeaders);
        const owner = await env.DB.prepare("SELECT id FROM d1_user WHERE lower(email)=? AND role='OWNER' LIMIT 1").bind(email).first();
        if (!owner) return jsonResponse({success:false,message:'Invalid recovery credentials.'},403,corsHeaders);
        const now = new Date().toISOString();
        const hash = await bcrypt.hash(newPassword,12);
        const results = await env.DB.batch([
          env.DB.prepare('INSERT INTO owner_recovery_uses (id,token_hash,owner_user_id,used_at) VALUES (?,?,?,?)').bind(crypto.randomUUID(),expectedHash,owner.id,now),
          env.DB.prepare("UPDATE d1_user SET password_hash=?,password_changed_at=?,must_change_password=0,status='ACTIVE',updated_at=? WHERE id=? AND role='OWNER'").bind(hash,now,now,owner.id),
          env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,owner.id),
          env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),owner.id,'OWNER_PASSWORD_RECOVERED',request.headers.get('cf-connecting-ip'),'{}')
        ]);
        if (!Number(results?.[1]?.meta?.changes || 0)) return jsonResponse({success:false,message:'Owner account could not be recovered.'},404,corsHeaders);
        return jsonResponse({success:true,message:'Owner password updated. Rotate OWNER_RECOVERY_TOKEN before any future recovery.'},200,corsHeaders);
      }

      if (path === '/api/auth/logout' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const now = new Date().toISOString();
        await env.DB.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now,authUser.sessionId).run();
        await env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),authUser.userId,'LOGOUT',request.headers.get('cf-connecting-ip'),'{}').run();
        return jsonResponse({success:true,message:'Logged out successfully.'},200,corsHeaders);
      }

      if ((path === '/api/auth/me' || path === '/api/auth/verify-token') && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,valid:false,message:'Unauthorized.'},401,corsHeaders);
        const user = await env.DB.prepare('SELECT id,user_id,name,email,role,status,profile_photo,last_login,password_changed_at,must_change_password,created_at,updated_at FROM d1_user WHERE id = ?').bind(authUser.userId).first();
        if (!user) return jsonResponse({success:false,message:'User not found.'},404,corsHeaders);
        const safeUser = {id:user.id,_id:user.id,userId:user.user_id,name:user.name,email:user.email,role:user.role,status:user.status,profilePhoto:user.profile_photo || '',lastLogin:user.last_login,passwordChangedAt:user.password_changed_at,mustChangePassword:!!user.must_change_password,createdAt:user.created_at,updatedAt:user.updated_at};
        return jsonResponse({success:true,valid:true,user:safeUser},200,corsHeaders);
      }

      if (path === '/api/auth/change-password' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const body = await request.json();
        if (typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string' || body.newPassword.length < 8 || body.newPassword.length > 128) return jsonResponse({success:false,message:'Current password and a new password of 8–128 characters are required.'},400,corsHeaders);
        if (body.confirmPassword && body.confirmPassword !== body.newPassword) return jsonResponse({success:false,message:'Password confirmation does not match.'},400,corsHeaders);
        const user = await env.DB.prepare('SELECT password_hash,status FROM d1_user WHERE id = ?').bind(authUser.userId).first();
        if (!user || user.status !== 'ACTIVE') return jsonResponse({success:false,message:'Active user account not found.'},403,corsHeaders);
        if (!(await verifyPasswordHash(body.currentPassword,user.password_hash))) return jsonResponse({success:false,message:'Current password is incorrect.'},400,corsHeaders);
        const passwordHash = await bcrypt.hash(body.newPassword,12);
        const now = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare('UPDATE d1_user SET password_hash=?,password_changed_at=?,must_change_password=0,updated_at=? WHERE id=?').bind(passwordHash,now,now,authUser.userId),
          env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,authUser.userId),
          env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),authUser.userId,'PASSWORD_CHANGED',request.headers.get('cf-connecting-ip'),'{}')
        ]);
        return jsonResponse({success:true,message:'Password changed. Please sign in again.'},200,corsHeaders);
      }

      // KIST_PATCH_08_SESSION_MANAGEMENT: user-scoped active session inventory and revocation.
      if (path === '/api/auth/sessions' && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const rows = await env.DB.prepare(
          'SELECT id,created_at,expires_at,ip_address,user_agent FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 25'
        ).bind(authUser.userId,new Date().toISOString()).all();
        const sessions = (rows.results || []).map(row => ({
          id:row.id, createdAt:row.created_at, expiresAt:row.expires_at,
          ipAddress:row.ip_address || null, userAgent:String(row.user_agent || '').slice(0,200),
          current:row.id === authUser.sessionId
        }));
        return jsonResponse({success:true,sessions},200,corsHeaders);
      }

      if (path === '/api/auth/sessions/revoke-others' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const now = new Date().toISOString();
        const result = await env.DB.prepare(
          'UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL AND expires_at>?'
        ).bind(now,authUser.userId,authUser.sessionId,now).run();
        const revokedCount = Number(result?.meta?.changes || 0);
        await env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)')
          .bind(crypto.randomUUID(),authUser.userId,'OTHER_SESSIONS_REVOKED',request.headers.get('cf-connecting-ip'),JSON.stringify({revokedCount})).run();
        return jsonResponse({success:true,message:'Other active sessions have been signed out.',revokedCount},200,corsHeaders);
      }

      const revokeSessionMatch = path.match(/^\/api\/auth\/sessions\/([^/]+)\/revoke$/);
      if (revokeSessionMatch && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        let targetSessionId;
        try { targetSessionId = decodeURIComponent(revokeSessionMatch[1]); }
        catch { return jsonResponse({success:false,message:'Invalid session ID.'},400,corsHeaders); }
        if (!targetSessionId || targetSessionId.length > 128) return jsonResponse({success:false,message:'Invalid session ID.'},400,corsHeaders);
        const target = await env.DB.prepare('SELECT id FROM auth_sessions WHERE id=? AND user_id=? AND revoked_at IS NULL')
          .bind(targetSessionId,authUser.userId).first();
        if (!target) return jsonResponse({success:false,message:'Active session not found.'},404,corsHeaders);
        const now = new Date().toISOString();
        await env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL')
          .bind(now,targetSessionId,authUser.userId).run();
        await env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,details_json) VALUES (?,?,?,?,?)')
          .bind(crypto.randomUUID(),authUser.userId,'SESSION_REVOKED',request.headers.get('cf-connecting-ip'),JSON.stringify({sessionId:targetSessionId,current:targetSessionId===authUser.sessionId})).run();
        return jsonResponse({success:true,message:'Session signed out successfully.',currentSession:targetSessionId===authUser.sessionId},200,corsHeaders);
      }

      // 3. Academic Years (ported from the existing Express controller)
      if (path === '/api/academic-years' || path.startsWith('/api/academic-years/')) {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        const ownerOnly = ['POST', 'PUT', 'PATCH'].includes(request.method);
        if (ownerOnly && authUser.role !== 'OWNER') {
          return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
        }
        const safeYear = (row) => row ? ({
          _id: row.id, id: row.id, academicYearId: row.academic_year_id, name: row.name,
          startDate: row.start_date, endDate: row.end_date, status: row.status,
          isCurrent: Boolean(row.is_current), createdBy: row.created_by, updatedBy: row.updated_by,
          createdAt: row.created_at, updatedAt: row.updated_at
        }) : null;
        const getById = async (key) => env.DB.prepare(
          'SELECT * FROM academic_years WHERE id = ? OR upper(academic_year_id) = upper(?) LIMIT 1'
        ).bind(key, key).first();
        const validDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

        const syncAcademicYearToD1 = async (row, clearCurrent = false) => {
          if (!row) return;
          const statements = [];
          if (clearCurrent || Number(row.is_current) === 1) {
            statements.push(env.DB.prepare(
              'UPDATE d1_academic_year SET is_current = 0, updated_at = ? WHERE is_current = 1'
            ).bind(row.updated_at || new Date().toISOString()));
          }
          statements.push(env.DB.prepare(`
            INSERT INTO d1_academic_year (
              id, academic_year_id, name, start_date, end_date,
              status, is_current, created_by, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              academic_year_id = excluded.academic_year_id,
              name = excluded.name,
              start_date = excluded.start_date,
              end_date = excluded.end_date,
              status = excluded.status,
              is_current = excluded.is_current,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at
          `).bind(
            row.id, row.academic_year_id, row.name, row.start_date, row.end_date,
            row.status, Number(row.is_current) || 0, row.created_by, row.updated_by,
            row.created_at, row.updated_at
          ));
          await env.DB.batch(statements);
        };

        const base = '/api/academic-years';

        if (path === base && request.method === 'GET') {
          const query = new URL(request.url).searchParams;
          const where = []; const params = [];
          const status = query.get('status');
          const current = query.get('isCurrent');
          const search = query.get('search');
          if (status && status !== 'ALL') { where.push('status = ?'); params.push(status.toUpperCase()); }
          if (current !== null && current !== '') { where.push('is_current = ?'); params.push(current === 'true' ? 1 : 0); }
          if (search && search.trim()) { where.push('lower(name) LIKE ?'); params.push(`%${search.trim().toLowerCase()}%`); }
          const sql = `SELECT * FROM academic_years ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY start_date DESC`;
          const { results = [] } = await env.DB.prepare(sql).bind(...params).all();
          return jsonResponse({ success: true, count: results.length, academicYears: results.map(safeYear) }, 200, corsHeaders);
        }

        if (path === `${base}/stats` && request.method === 'GET') {
          if (authUser.role !== 'OWNER') return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
          const stats = await env.DB.prepare(`SELECT count(*) AS total,
            sum(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
            sum(CASE WHEN status = 'INACTIVE' THEN 1 ELSE 0 END) AS inactive
            FROM academic_years`).first();
          const current = await env.DB.prepare('SELECT * FROM academic_years WHERE is_current = 1 LIMIT 1').first();
          return jsonResponse({ success: true, stats: { total: stats?.total || 0, active: stats?.active || 0, inactive: stats?.inactive || 0, currentYear: safeYear(current) } }, 200, corsHeaders);
        }

        if (path === base && request.method === 'POST') {
          const body = await request.json();
          const errors = [];
          if (typeof body.name !== 'string' || !/^\d{4}-\d{2}$/.test(body.name.trim())) errors.push('Academic year name must follow format YYYY-YY (e.g. 2026-27).');
          if (!validDate(body.startDate)) errors.push('Start date is required and must be valid.');
          if (!validDate(body.endDate)) errors.push('End date is required and must be valid.');
          if (validDate(body.startDate) && validDate(body.endDate) && Date.parse(body.startDate) >= Date.parse(body.endDate)) errors.push('End date must be chronologically after start date.');
          const status = String(body.status || 'ACTIVE').toUpperCase();
          if (!['ACTIVE', 'INACTIVE'].includes(status)) errors.push('Status must be either ACTIVE or INACTIVE.');
          if (errors.length) return jsonResponse({ success: false, message: errors[0], errors }, 400, corsHeaders);
          const name = body.name.trim();
          const yearId = String(body.academicYearId || `AY-${name.replace(/[^A-Za-z0-9]/g, '-').toUpperCase()}`).trim().toUpperCase();
          const duplicate = await env.DB.prepare('SELECT id FROM academic_years WHERE lower(name) = lower(?) OR upper(academic_year_id) = upper(?) LIMIT 1').bind(name, yearId).first();
          if (duplicate) return jsonResponse({ success: false, message: `Academic Year '${name}' or ID '${yearId}' already exists.` }, 409, corsHeaders);
          const id = crypto.randomUUID(); const now = new Date().toISOString(); const current = body.isCurrent ? 1 : 0;
          const statements = [];
          if (current) statements.push(env.DB.prepare('UPDATE academic_years SET is_current = 0, updated_at = ? WHERE is_current = 1').bind(now));
          statements.push(env.DB.prepare(`INSERT INTO academic_years (id, academic_year_id, name, start_date, end_date, status, is_current, created_by, updated_by, created_at, updated_at, legacy_data_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}')`).bind(id, yearId, name, body.startDate, body.endDate, status, current, authUser.email || authUser.userId, authUser.email || authUser.userId, now, now));
          await env.DB.batch(statements);
          const created = await getById(id);
          await syncAcademicYearToD1(created);
          return jsonResponse({ success: true, message: `Academic Year '${name}' created successfully.`, academicYear: safeYear(created) }, 201, corsHeaders);
        }

        const match = path.match(/^\/api\/academic-years\/([^/]+)(?:\/(status|current))?$/);
        if (match) {
          const key = decodeURIComponent(match[1]); const action = match[2] || '';
          const existing = await getById(key);
          if (!existing) return jsonResponse({ success: false, message: 'Academic Year not found.' }, 404, corsHeaders);
          if (request.method === 'GET' && !action) return jsonResponse({ success: true, academicYear: safeYear(existing) }, 200, corsHeaders);
          if (request.method === 'PUT' && !action) {
            const body = await request.json(); const errors = [];
            if (body.name !== undefined && (typeof body.name !== 'string' || !/^\d{4}-\d{2}$/.test(body.name.trim()))) errors.push('Academic year name must follow format YYYY-YY (e.g. 2026-27).');
            if (body.startDate !== undefined && !validDate(body.startDate)) errors.push('Start date must be valid.');
            if (body.endDate !== undefined && !validDate(body.endDate)) errors.push('End date must be valid.');
            const start = body.startDate || existing.start_date; const end = body.endDate || existing.end_date;
            if (Date.parse(start) >= Date.parse(end)) errors.push('End date must be chronologically after start date.');
            if (body.status !== undefined && !['ACTIVE','INACTIVE'].includes(String(body.status).toUpperCase())) errors.push('Status must be either ACTIVE or INACTIVE.');
            if (errors.length) return jsonResponse({ success: false, message: errors[0], errors }, 400, corsHeaders);
            const name = body.name === undefined ? existing.name : body.name.trim();
            const duplicate = await env.DB.prepare('SELECT id FROM academic_years WHERE lower(name) = lower(?) AND id != ? LIMIT 1').bind(name, existing.id).first();
            if (duplicate) return jsonResponse({ success: false, message: `Academic Year '${name}' already exists.` }, 409, corsHeaders);
            const wasCurrent = Number(existing.is_current) === 1;
            const now = new Date().toISOString(); const setCurrent = body.isCurrent === true;
            const statements = [];
            if (setCurrent) statements.push(env.DB.prepare('UPDATE academic_years SET is_current = 0, updated_at = ? WHERE id != ?').bind(now, existing.id));
            statements.push(env.DB.prepare(`UPDATE academic_years SET name = ?, start_date = ?, end_date = ?, status = ?, is_current = ?, updated_by = ?, updated_at = ? WHERE id = ?`).bind(
              name, start, end, String(body.status || existing.status).toUpperCase(), body.isCurrent === undefined ? existing.is_current : (body.isCurrent ? 1 : 0), authUser.email || authUser.userId, now, existing.id));
            await env.DB.batch(statements);
            const updated = await getById(existing.id);
            await syncAcademicYearToD1(updated, body.isCurrent !== undefined && (wasCurrent || body.isCurrent === true));
            return jsonResponse({ success: true, message: `Academic Year '${name}' updated successfully.`, academicYear: safeYear(updated) }, 200, corsHeaders);
          }
          if (request.method === 'PATCH' && action === 'status') {
            const body = await request.json(); const status = String(body.status || '').toUpperCase();
            if (!['ACTIVE','INACTIVE'].includes(status)) return jsonResponse({ success: false, message: 'Status must be either ACTIVE or INACTIVE.' }, 400, corsHeaders);
            await env.DB.prepare('UPDATE academic_years SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(status, authUser.email || authUser.userId, new Date().toISOString(), existing.id).run();
            const updated = await getById(existing.id);
            await syncAcademicYearToD1(updated);
            return jsonResponse({ success: true, message: `Academic Year status changed to '${status}'.`, academicYear: safeYear(updated) }, 200, corsHeaders);
          }
          if (request.method === 'PATCH' && action === 'current') {
            const now = new Date().toISOString();
            await env.DB.batch([
              env.DB.prepare('UPDATE academic_years SET is_current = 0, updated_at = ? WHERE is_current = 1').bind(now),
              env.DB.prepare("UPDATE academic_years SET is_current = 1, status = 'ACTIVE', updated_by = ?, updated_at = ? WHERE id = ?").bind(authUser.email || authUser.userId, now, existing.id)
            ]);
            const updated = await getById(existing.id);
            await syncAcademicYearToD1(updated);
            return jsonResponse({ success: true, message: `'${existing.name}' is now set as the Current Academic Year.`, academicYear: safeYear(updated) }, 200, corsHeaders);
          }
        }
        return jsonResponse({ success: false, message: 'Academic Year route not found.' }, 404, corsHeaders);
      }

      // Step 4: D1-backed academic catalog APIs. All paths require a valid session;
      // mutations are Owner-only. Input keys are explicitly mapped to SQL columns.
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

      const academicResources = {
        programs: {table:'d1_program', idField:'programId', prefix:'PRG', fields:{programId:'program_id',name:'name',shortName:'short_name',level:'level',durationYears:'duration_years',totalSemesters:'total_semesters',university:'university',description:'description',status:'status'}, required:['name','shortName','level','durationYears','totalSemesters'], search:['name','short_name','program_id'], stats:true},
        departments: {table:'d1_department', idField:'departmentId', prefix:'DEPT', fields:{departmentId:'department_id',name:'name',shortName:'short_name',description:'description',programIds:'program_ids',status:'status'}, required:['name','shortName'], search:['name','short_name','department_id'], stats:true},
        branches: {table:'d1_branch', idField:'branchId', prefix:'BR', fields:{branchId:'branch_id',name:'name',shortName:'short_name',code:'code',programId:'program_id',departmentId:'department_id',description:'description',status:'status'}, required:['name','shortName','code','programId','departmentId'], search:['name','short_name','code','branch_id'], stats:true},
        semesters: {table:'d1_semester', idField:'semesterId', prefix:'SEM', fields:{semesterId:'semester_id',programId:'program_id',branchId:'branch_id',academicYearId:'academic_year_id',semesterNumber:'semester_number',semesterName:'semester_name',yearNumber:'year_number',status:'status'}, required:['programId','academicYearId','semesterNumber'], search:['semester_name','semester_id'], stats:true},
        subjects: {table:'d1_subject', idField:'subjectId', prefix:'SUB', fields:{subjectId:'subject_id',subjectCode:'subject_code',subjectName:'subject_name',shortName:'short_name',programId:'program_id',departmentId:'department_id',branchId:'branch_id',semesterId:'semester_id',academicYearId:'academic_year_id',subjectType:'subject_type',credits:'credits',lectureHours:'lecture_hours',tutorialHours:'tutorial_hours',practicalHours:'practical_hours',totalHours:'total_hours',description:'description',status:'status'}, required:['subjectCode','subjectName','programId','branchId','subjectType','credits'], search:['subject_name','subject_code','subject_id'], stats:true},
        curriculums: {table:'d1_curriculum', idField:'curriculumId', prefix:'CUR', fields:{curriculumId:'curriculum_id',programId:'program_id',branchId:'branch_id',academicYearId:'academic_year_id',semesterId:'semester_id',subjects:'subjects',version:'version',status:'status'}, required:['programId','branchId','academicYearId','semesterId'], search:['curriculum_id'], stats:true},
        syllabus: {table:'d1_syllabus', idField:'syllabusId', prefix:'SYL', fields:{syllabusId:'syllabus_id',programId:'program_id',departmentId:'department_id',branchId:'branch_id',academicYearId:'academic_year_id',semesterId:'semester_id',subjectId:'subject_id',title:'title',description:'description',units:'units',referenceBooks:'reference_books',status:'status',version:'version'}, required:['programId','branchId','academicYearId','semesterId','subjectId','title'], search:['title','syllabus_id'], stats:true}
      };
      const academicMatch = path.match(/^\/api\/(programs|departments|branches|semesters|subjects|curriculums|syllabus)(?:\/([^/]+)(?:\/(status|duplicate))?)?$/);
      if (academicMatch) {
        const authUser = await verifyAuthToken(request.headers.get('Authorization') || request.headers.get('x-kist-token'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const actor = authUser.email || authUser.userId || 'OWNER';
        const singularResourceName = ({programs:'program',departments:'department',branches:'branch',semesters:'semester',subjects:'subject',curriculums:'curriculum',syllabus:'syllabus'})[academicMatch[1]];
        const resource = academicResources[academicMatch[1]]; const key = academicMatch[2] ? decodeURIComponent(academicMatch[2]) : null;
        if(academicMatch[1]==='syllabus'){
          const owner=['POST','PUT','PATCH','DELETE'].includes(request.method);if(owner&&authUser.role!=='OWNER')return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
          const ref=async(table,col,value)=>env.DB.prepare(`SELECT * FROM ${table} WHERE id=? OR upper(${col})=upper(?) LIMIT 1`).bind(String(value||''),String(value||'')).first();
          const serializeSyllabus=async(r)=>{if(!r)return null;const [program,branch,year,semester,subject]=await Promise.all([env.DB.prepare('SELECT id,program_id,name,short_name,level FROM d1_program WHERE id=?').bind(r.program_id).first(),env.DB.prepare('SELECT id,branch_id,name,short_name,code FROM d1_branch WHERE id=?').bind(r.branch_id).first(),env.DB.prepare('SELECT id,academic_year_id,name,is_current,status FROM d1_academic_year WHERE id=?').bind(r.academic_year_id).first(),env.DB.prepare('SELECT id,semester_id,semester_number,semester_name FROM d1_semester WHERE id=?').bind(r.semester_id).first(),env.DB.prepare('SELECT id,subject_id,subject_code,subject_name,credits,subject_type FROM d1_subject WHERE id=?').bind(r.subject_id).first()]);return {...r,_id:r.id,syllabusId:r.syllabus_id,programId:program,branchId:branch,academicYearId:year,semesterId:semester,subjectId:subject,units:JSON.parse(r.units||'[]'),referenceBooks:JSON.parse(r.reference_books||'[]'),createdAt:r.created_at,updatedAt:r.updated_at};};
          const findSyllabus=()=>env.DB.prepare('SELECT * FROM d1_syllabus WHERE id=? OR upper(syllabus_id)=upper(?) LIMIT 1').bind(key,key).first();
          if(request.method==='GET'&&!key){const q=url.searchParams,w=[],a=[];for(const [k,c,t,pc] of [['programId','program_id','d1_program','program_id'],['branchId','branch_id','d1_branch','branch_id'],['academicYearId','academic_year_id','d1_academic_year','academic_year_id'],['semesterId','semester_id','d1_semester','semester_id'],['subjectId','subject_id','d1_subject','subject_id']])if(q.get(k)){const x=await ref(t,pc,q.get(k));if(x){w.push(`${c}=?`);a.push(x.id);}}if(q.get('status')){w.push('status=?');a.push(q.get('status').toUpperCase());}if(q.get('version')){w.push('version=?');a.push(Number(q.get('version')));}if(q.get('search')){w.push('(lower(title) LIKE ? OR lower(syllabus_id) LIKE ?)');a.push(`%${q.get('search').trim().toLowerCase()}%`,`%${q.get('search').trim().toLowerCase()}%`);}const page=Math.max(1,Number(q.get('page')||1)||1),limit=Math.min(100,Math.max(1,Number(q.get('limit')||50)||50)),clause=w.length?` WHERE ${w.join(' AND ')}`:'';const total=await env.DB.prepare(`SELECT count(*) n FROM d1_syllabus${clause}`).bind(...a).first();const {results=[]}=await env.DB.prepare(`SELECT * FROM d1_syllabus${clause} ORDER BY updated_at DESC,version DESC LIMIT ? OFFSET ?`).bind(...a,limit,(page-1)*limit).all();return jsonResponse({success:true,count:results.length,total:total?.n||0,page,totalPages:Math.ceil((total?.n||0)/limit)||1,syllabi:await Promise.all(results.map(serializeSyllabus))},200,corsHeaders);}
          if(request.method==='GET'&&key){const row=await findSyllabus();if(!row)return jsonResponse({success:false,message:'Syllabus not found.'},404,corsHeaders);const {results:versions=[]}=await env.DB.prepare('SELECT syllabus_id,version,status,title,updated_at FROM d1_syllabus WHERE program_id=? AND branch_id=? AND semester_id=? AND subject_id=? ORDER BY version DESC').bind(row.program_id,row.branch_id,row.semester_id,row.subject_id).all();return jsonResponse({success:true,syllabus:await serializeSyllabus(row),versions:versions.map(v=>({...v,syllabusId:v.syllabus_id,updatedAt:v.updated_at}))},200,corsHeaders);}
          if(request.method==='POST'&&!key||request.method==='PUT'&&key){const b=await request.json(),old=request.method==='PUT'?await findSyllabus():null;if(request.method==='PUT'&&!old)return jsonResponse({success:false,message:'Syllabus not found.'},404,corsHeaders);const data={programId:b.programId||old?.program_id,branchId:b.branchId||old?.branch_id,academicYearId:b.academicYearId||old?.academic_year_id,semesterId:b.semesterId||old?.semester_id,subjectId:b.subjectId||old?.subject_id,title:b.title===undefined?old?.title:b.title,version:b.version===undefined?(old?.version||1):Number(b.version),status:b.status===undefined?(old?.status||'ACTIVE'):String(b.status).toUpperCase(),units:b.units===undefined?JSON.parse(old?.units||'[]'):b.units,referenceBooks:b.referenceBooks===undefined?JSON.parse(old?.reference_books||'[]'):b.referenceBooks};const errors=[];if(!data.title||typeof data.title!=='string'||data.title.trim().length<2||data.title.trim().length>200)errors.push('Syllabus title is required and must be between 2 and 200 characters.');if(!Number.isInteger(data.version)||data.version<1)errors.push('Syllabus version must be a positive integer.');if(!['ACTIVE','INACTIVE','ARCHIVED'].includes(data.status))errors.push('Status must be ACTIVE, INACTIVE, or ARCHIVED.');if(!Array.isArray(data.units)||data.units.some(u=>!u||!Number.isInteger(Number(u.unitNumber))||Number(u.unitNumber)<1||!String(u.title||'').trim()))errors.push('Each unit must have a positive unitNumber and title.');if(!Array.isArray(data.referenceBooks)||data.referenceBooks.some(x=>!x||!String(x.title||'').trim()))errors.push('Each reference book must have a title.');if(errors.length)return jsonResponse({success:false,message:errors[0],errors},400,corsHeaders);
            const [pr,br,ay,se,su]=await Promise.all([ref('d1_program','program_id',data.programId),ref('d1_branch','branch_id',data.branchId),ref('d1_academic_year','academic_year_id',data.academicYearId),ref('d1_semester','semester_id',data.semesterId),ref('d1_subject','subject_id',data.subjectId)]);if(!pr||!br||!ay||!se||!su)return jsonResponse({success:false,message:'One or more selected academic references do not exist.'},400,corsHeaders);if(br.program_id&&br.program_id!==pr.id)return jsonResponse({success:false,message:'Selected Branch does not belong to Program.'},400,corsHeaders);if(se.program_id&&se.program_id!==pr.id)return jsonResponse({success:false,message:'Selected Semester does not belong to Program.'},400,corsHeaders);if(ay.status==='INACTIVE')return jsonResponse({success:false,message:'Cannot link syllabus to an inactive Academic Year.'},400,corsHeaders);if(su.semester_id&&su.semester_id!==se.id)return jsonResponse({success:false,message:'Selected Subject belongs to a different semester.'},400,corsHeaders);let branchMatch=su.branch_id===br.id;if(!branchMatch){const cm=await env.DB.prepare("SELECT c.id FROM d1_curriculum c JOIN d1_curriculum_subjects cs ON cs.curriculum_id=c.id WHERE c.branch_id=? AND c.semester_id=? AND c.status='ACTIVE' AND cs.subject_id=? LIMIT 1").bind(br.id,se.id,su.id).first();branchMatch=!!cm;}if(!branchMatch)return jsonResponse({success:false,message:'Selected Subject does not belong to Branch or its active Curriculum.'},400,corsHeaders);const dup=await env.DB.prepare('SELECT id,syllabus_id FROM d1_syllabus WHERE program_id=? AND branch_id=? AND academic_year_id=? AND semester_id=? AND subject_id=? AND version=? AND id<>? LIMIT 1').bind(pr.id,br.id,ay.id,se.id,su.id,data.version,old?.id||'').first();if(dup)return jsonResponse({success:false,message:`A syllabus already exists for this academic structure at Version ${data.version}.`,existingSyllabusId:dup.syllabus_id},409,corsHeaders);const now=new Date().toISOString(),id=old?.id||crypto.randomUUID(),publicId=old?.syllabus_id||`KIST-SYL-${crypto.randomUUID().slice(0,8).toUpperCase()}`,dept=b.departmentId?(await ref('d1_department','department_id',b.departmentId))?.id:br.department_id||null;const vals=[pr.id,dept,br.id,ay.id,se.id,su.id,data.title.trim(),String(b.description===undefined?(old?.description||''):b.description).trim(),JSON.stringify(data.units),JSON.stringify(data.referenceBooks),data.status,data.version,actor,now];if(old){await env.DB.prepare('UPDATE d1_syllabus SET program_id=?,department_id=?,branch_id=?,academic_year_id=?,semester_id=?,subject_id=?,title=?,description=?,units=?,reference_books=?,status=?,version=?,updated_by=?,updated_at=? WHERE id=?').bind(...vals,old.id).run();}else{await env.DB.prepare('INSERT INTO d1_syllabus (id,syllabus_id,program_id,department_id,branch_id,academic_year_id,semester_id,subject_id,title,description,units,reference_books,status,version,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,publicId,...vals.slice(0,12),actor,actor,now,now).run();}const saved=await env.DB.prepare('SELECT * FROM d1_syllabus WHERE id=?').bind(id).first();return jsonResponse({success:true,message:old?'Syllabus updated successfully.':`Syllabus ${publicId} created successfully.`,syllabus:await serializeSyllabus(saved)},old?200:201,corsHeaders);}
          if(key&&request.method==='PATCH'&&academicMatch[3]==='status'){const b=await request.json(),status=String(b.status||'').toUpperCase();if(!['ACTIVE','INACTIVE','ARCHIVED'].includes(status))return jsonResponse({success:false,message:'Invalid status. Must be ACTIVE, INACTIVE, or ARCHIVED.'},400,corsHeaders);const row=await findSyllabus();if(!row)return jsonResponse({success:false,message:'Syllabus not found.'},404,corsHeaders);await env.DB.prepare('UPDATE d1_syllabus SET status=?,updated_by=?,updated_at=? WHERE id=?').bind(status,actor,new Date().toISOString(),row.id).run();return jsonResponse({success:true,message:`Syllabus status updated to ${status}.`,syllabus:await serializeSyllabus(await env.DB.prepare('SELECT * FROM d1_syllabus WHERE id=?').bind(row.id).first())},200,corsHeaders);}
          return jsonResponse({success:false,message:'Syllabus endpoint or method not found.'},404,corsHeaders);
        }
        const action = academicMatch[3] || ''; const ownerWrite = ['POST','PUT','PATCH','DELETE'].includes(request.method);
        if (ownerWrite && authUser.role !== 'OWNER') return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
        const camel = (row) => { if (!row) return null; const out={_id:row.id,id:row.id}; for (const [k,v] of Object.entries(resource.fields)) { let value=row[v]; if (['subjects','units','reference_books'].includes(v) && typeof value==='string') { try { value=JSON.parse(value); } catch {} } if (k==='programIds' && typeof value==='string') { try { value=JSON.parse(value); } catch {} } out[k]=value; } out.createdAt=row.created_at; out.updatedAt=row.updated_at; return out; };
        const findOne = async (id) => env.DB.prepare(`SELECT * FROM ${resource.table} WHERE id=? OR upper(${resource.fields[resource.idField]})=upper(?) LIMIT 1`).bind(id,id).first();
        const makeId = (body) => String(body[resource.idField] || `${resource.prefix}-${crypto.randomUUID().slice(0,8).toUpperCase()}`).trim();
        const attachRelations = async (row) => {
          const out=camel(row); if(!out)return out;
          if(academicMatch[1]==='curriculums'){const {results=[]}=await env.DB.prepare('SELECT subject_id FROM d1_curriculum_subjects WHERE curriculum_id=? ORDER BY position,subject_id').bind(row.id).all();out.subjects=results.map(x=>x.subject_id);}
          if(academicMatch[1]==='departments'){const {results=[]}=await env.DB.prepare('SELECT program_id FROM d1_department_programs WHERE department_id=? ORDER BY program_id').bind(row.id).all();out.programIds=results.map(x=>x.program_id);}
          return out;
        };
        const syncRelations = async (rowId,body) => {
          const configs = [
            ['curriculums','subjects','d1_curriculum_subjects','curriculum_id','d1_subject','subject_id'],
            ['departments','programIds','d1_department_programs','department_id','d1_program','program_id']
          ];
          for (const [resourceName,field,joinTable,joinKey,refTable,refColumn] of configs) {
            if (academicMatch[1] !== resourceName || !Array.isArray(body[field])) continue;

            const refs = [...new Set(body[field]
              .map(x => String(x && typeof x === 'object' ? (x._id || x.id || x[refColumn] || '') : x).trim())
              .filter(Boolean))];

            const valid = [];
            for (const ref of refs) {
              const found = await env.DB.prepare(
                `SELECT id FROM ${refTable} WHERE id=? OR upper(${refColumn})=upper(?) LIMIT 1`
              ).bind(ref,ref).first();

              if (!found) throw new Error(`Invalid ${field} reference: ${ref}`);
              valid.push(found.id);
            }

            const statements = [
              env.DB.prepare(`DELETE FROM ${joinTable} WHERE ${joinKey}=?`).bind(rowId)
            ];

            for (let i=0; i<valid.length; i++) {
              if (resourceName === 'curriculums') {
                statements.push(
                  env.DB.prepare(`INSERT INTO ${joinTable} (${joinKey},subject_id,position) VALUES (?,?,?)`)
                    .bind(rowId,valid[i],i)
                );
              } else {
                statements.push(
                  env.DB.prepare(`INSERT INTO ${joinTable} (${joinKey},program_id) VALUES (?,?)`)
                    .bind(rowId,valid[i])
                );
              }
            }

            await env.DB.batch(statements);
          }
        };

        if(academicMatch[1]==='curriculums'&&request.method==='POST'&&key&&action==='duplicate'){
          const source=await findOne(key);if(!source)return jsonResponse({success:false,message:'Source curriculum not found.'},404,corsHeaders);
          const highest=await env.DB.prepare('SELECT max(version) AS version FROM d1_curriculum WHERE program_id=? AND branch_id=? AND academic_year_id=? AND semester_id=?').bind(source.program_id,source.branch_id,source.academic_year_id,source.semester_id).first();
          const version=Number(highest?.version||source.version||1)+1,id=crypto.randomUUID(),now=new Date().toISOString(),publicId=`KIST-CURR-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
          await env.DB.prepare("INSERT INTO d1_curriculum (id,curriculum_id,program_id,branch_id,academic_year_id,semester_id,subjects,version,status,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,NULL,?,'ACTIVE',?,?,?,?)").bind(id,publicId,source.program_id,source.branch_id,source.academic_year_id,source.semester_id,version,actor,actor,now,now).run();
          const {results=[]}=await env.DB.prepare('SELECT subject_id,position FROM d1_curriculum_subjects WHERE curriculum_id=? ORDER BY position').bind(source.id).all();for(const item of results)await env.DB.prepare('INSERT INTO d1_curriculum_subjects (curriculum_id,subject_id,position) VALUES (?,?,?)').bind(id,item.subject_id,item.position).run();
          return jsonResponse({success:true,message:`Curriculum duplicated as version ${version}.`,curriculum:await attachRelations(await findOne(id))},201,corsHeaders);
        }
        if (request.method==='GET' && key==='stats' && action==='') {
          if (authUser.role !== 'OWNER') return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
          const stats=await env.DB.prepare(`SELECT count(*) total,sum(status='ACTIVE') active,sum(status='INACTIVE') inactive FROM ${resource.table}`).first();
          return jsonResponse({success:true,stats:{total:stats?.total||0,active:stats?.active||0,inactive:stats?.inactive||0}},200,corsHeaders);
        }
        // Legacy-compatible POST /api/semesters/generate: create missing semesters
        // for a Program + Academic Year, optionally scoped to a Branch.
        if (academicMatch[1]==='semesters' && request.method==='POST' && key==='generate') {
          const body=await request.json();
          if (!body.programId || !body.academicYearId) return jsonResponse({success:false,message:'Program and Academic Year are required for generation.'},400,corsHeaders);
          const lookupAcademic=async(table,column,value)=>env.DB.prepare(`SELECT * FROM ${table} WHERE id=? OR upper(${column})=upper(?) LIMIT 1`).bind(String(value),String(value)).first();
          const program=await lookupAcademic('d1_program','program_id',body.programId);
          if(!program)return jsonResponse({success:false,message:'Program not found.'},400,corsHeaders);
          const academicYear=await lookupAcademic('d1_academic_year','academic_year_id',body.academicYearId);
          if(!academicYear)return jsonResponse({success:false,message:'Academic Year not found.'},400,corsHeaders);
          const branch=body.branchId?await lookupAcademic('d1_branch','branch_id',body.branchId):null;
          if(body.branchId&&!branch)return jsonResponse({success:false,message:'Branch not found.'},400,corsHeaders);
          if(branch&&branch.program_id&&branch.program_id!==program.id)return jsonResponse({success:false,message:'Selected Branch does not belong to Program.'},400,corsHeaders);
          const totalSemesters=Math.max(1,Math.min(20,Number.parseInt(program.total_semesters,10)||8));
          const durationYears=Math.max(1,Number.parseInt(program.duration_years,10)||4);
          const created=[],skipped=[]; const now=new Date().toISOString();
          for(let n=1;n<=totalSemesters;n++){
            const exists=await env.DB.prepare('SELECT id FROM d1_semester WHERE program_id=? AND branch_id IS ? AND academic_year_id=? AND semester_number=? LIMIT 1').bind(program.id,branch?.id||null,academicYear.id,n).first();
            if(exists){skipped.push(n);continue;}
            const clean=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
            const yearTag=String(academicYear.name||'').toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'');
            const semId=`SEM-${clean(program.short_name)||'PROG'}-${clean(branch?.code)||'GEN'}-S${n}-${yearTag}`;
            const id=crypto.randomUUID(),yearNumber=Math.min(durationYears,Math.ceil(n/Math.ceil(totalSemesters/durationYears)));
            await env.DB.prepare(`INSERT INTO d1_semester (id,semester_id,program_id,branch_id,academic_year_id,semester_number,semester_name,year_number,status,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?, ?,'ACTIVE',?,?,?,?)`).bind(id,semId,program.id,branch?.id||null,academicYear.id,n,`Semester ${n}`,yearNumber,actor,actor,now,now).run();
            created.push(n);
          }
          return jsonResponse({success:true,message:`Generated ${created.length} semesters (${skipped.length} already existed).`,createdCount:created.length,skippedCount:skipped.length,totalSemesters},200,corsHeaders);
        }
        if (request.method==='GET' && !key && action==='') {
          const q=url.searchParams; const where=[]; const args=[];
          if (q.get('status') && q.get('status')!=='ALL') {where.push('status=?');args.push(q.get('status').toUpperCase());}
          for (const filter of ['programId','branchId','departmentId','academicYearId','semesterId','subjectType','level']) { const col=resource.fields[filter]; if(col && q.get(filter)){where.push(`${col}=?`);args.push(['subjectType','level'].includes(filter)?q.get(filter).toUpperCase():q.get(filter));} }
          const search=q.get('search'); if(search && resource.search.length){where.push(`(${resource.search.map(c=>`lower(${c}) LIKE ?`).join(' OR ')})`);for(let i=0;i<resource.search.length;i++)args.push(`%${search.trim().toLowerCase()}%`);}
          const page=Math.max(1,Number.parseInt(q.get('page')||'1',10)||1); const limit=Math.min(200,Math.max(1,Number.parseInt(q.get('limit')||'100',10)||100));
          const clause=where.length?` WHERE ${where.join(' AND ')}`:'';
          const total=await env.DB.prepare(`SELECT count(*) AS n FROM ${resource.table}${clause}`).bind(...args).first();
          const {results=[]}=await env.DB.prepare(`SELECT * FROM ${resource.table}${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();
          const plural=academicMatch[1]; return jsonResponse({success:true,count:results.length,total:total?.n||0,page,limit,[plural]:await Promise.all(results.map(attachRelations))},200,corsHeaders);
        }
        if (request.method==='GET' && key && !action) { const row=await findOne(key); if(!row)return jsonResponse({success:false,message:'Academic record not found.'},404,corsHeaders); return jsonResponse({success:true,[singularResourceName]:await attachRelations(row)},200,corsHeaders); }
        if (request.method==='POST' && !key) {
          const body=await request.json(); const missing=resource.required.filter(k=>body[k]===undefined||body[k]===null||body[k]===''); if(missing.length)return jsonResponse({success:false,message:`Required fields missing: ${missing.join(', ')}.`,errors:missing},400,corsHeaders);
          const status=String(body.status||'ACTIVE').toUpperCase(); if(!['ACTIVE','INACTIVE','COMPLETED','ARCHIVED'].includes(status))return jsonResponse({success:false,message:'Invalid academic status.'},400,corsHeaders);
          const id=crypto.randomUUID(), publicId=makeId(body), now=new Date().toISOString(); const cols=['id',...Object.values(resource.fields),'created_by','updated_by','created_at','updated_at'];
          const vals=[id]; for(const [k,col] of Object.entries(resource.fields)){let v=k===resource.idField?publicId:(body[k]===undefined?null:body[k]); if(k==='status')v=status; if(['units','referenceBooks'].includes(k)&&v!==null)v=JSON.stringify(v); if(['programIds','subjects'].includes(k) && Array.isArray(v)) v=v.length===1?v[0]:null; if(['level','subjectType','component'].includes(k)&&typeof v==='string')v=v.toUpperCase(); vals.push(v);} vals.push(actor,actor,now,now);
          try { await env.DB.prepare(`INSERT INTO ${resource.table} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).bind(...vals).run(); } catch(e){return jsonResponse({success:false,message:'Could not create academic record. Check related IDs and duplicate codes.',detail:e.message},400,corsHeaders);}
          try{await syncRelations(id,body);}catch(e){await env.DB.prepare(`DELETE FROM ${resource.table} WHERE id=?`).bind(id).run();return jsonResponse({success:false,message:e.message},400,corsHeaders);}
          return jsonResponse({success:true,message:'Academic record created successfully.',[singularResourceName]:await attachRelations(await findOne(id))},201,corsHeaders);
        }
        if (key && request.method==='PUT' && !action) {
          const existing=await findOne(key); if(!existing)return jsonResponse({success:false,message:'Academic record not found.'},404,corsHeaders); const body=await request.json();
          const sets=[],vals=[]; for(const [k,col] of Object.entries(resource.fields)){if(body[k]===undefined||k===resource.idField)continue;let v=body[k];if(k==='status')v=String(v).toUpperCase();if(['units','referenceBooks'].includes(k))v=JSON.stringify(v); if(['programIds','subjects'].includes(k) && Array.isArray(v)) v=v.length===1?v[0]:null;sets.push(`${col}=?`);vals.push(v);} if(!sets.length)return jsonResponse({success:false,message:'No supported fields supplied.'},400,corsHeaders);
          sets.push('updated_by=?','updated_at=?');vals.push(actor,new Date().toISOString(),existing.id);
          try{await env.DB.prepare(`UPDATE ${resource.table} SET ${sets.join(',')} WHERE id=?`).bind(...vals).run();await syncRelations(existing.id,body);}catch(e){return jsonResponse({success:false,message:'Could not update academic record. Check values and related IDs.',detail:e.message},400,corsHeaders);}
          return jsonResponse({success:true,message:'Academic record updated successfully.',[singularResourceName]:await attachRelations(await findOne(existing.id))},200,corsHeaders);
        }
        if (key && request.method==='PATCH' && action==='status') { const body=await request.json();const status=String(body.status||'').toUpperCase();if(!['ACTIVE','INACTIVE','COMPLETED','ARCHIVED'].includes(status))return jsonResponse({success:false,message:'Invalid academic status.'},400,corsHeaders);const existing=await findOne(key);if(!existing)return jsonResponse({success:false,message:'Academic record not found.'},404,corsHeaders);await env.DB.prepare(`UPDATE ${resource.table} SET status=?,updated_by=?,updated_at=? WHERE id=?`).bind(status,actor,new Date().toISOString(),existing.id).run();return jsonResponse({success:true,message:'Academic status updated.',record:camel(await findOne(existing.id))},200,corsHeaders); }
        if (key && request.method==='DELETE') {const existing=await findOne(key);if(!existing)return jsonResponse({success:false,message:'Academic record not found.'},404,corsHeaders);try{await env.DB.prepare(`DELETE FROM ${resource.table} WHERE id=?`).bind(existing.id).run();}catch(e){return jsonResponse({success:false,message:'This record is referenced by other academic records and cannot be deleted.',detail:e.message},409,corsHeaders);}return jsonResponse({success:true,message:'Academic record deleted.'},200,corsHeaders);}
        return jsonResponse({success:false,message:'Academic endpoint or method not found.'},404,corsHeaders);
      }

      // Step 4 continuation: Teaching Assignment API and role-scoped syllabus shortcuts.
      const teachingMatch = path.match(/^\/api\/teaching-assignments(?:\/([^/]+)(?:\/(status))?)?$/);
      const syllabusMe = path === '/api/syllabus/student/me' || path === '/api/syllabus/faculty/me';
      if (teachingMatch || syllabusMe) {
        const authUser = await verifyAuthToken(request.headers.get('Authorization') || request.headers.get('x-kist-token'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        const key=teachingMatch?.[1]?decodeURIComponent(teachingMatch[1]):null, action=teachingMatch?.[2]||'';
        const actor=authUser.email||authUser.userId||'OWNER';
        const lookup=async(table,col,value)=>env.DB.prepare(`SELECT * FROM ${table} WHERE id=? OR upper(${col})=upper(?) LIMIT 1`).bind(String(value||''),String(value||'')).first();
        const serialize=async(r)=>{
          if(!r)return null;
          const [faculty,program,department,branch,year,semester,subject,curriculum]=await Promise.all([
            env.DB.prepare('SELECT id,faculty_id,employee_id,name,email,designation,department FROM d1_faculty WHERE id=?').bind(r.faculty_id).first(),
            env.DB.prepare('SELECT id,program_id,name,short_name FROM d1_program WHERE id=?').bind(r.program_id).first(),
            r.department_id?env.DB.prepare('SELECT id,department_id,name,short_name FROM d1_department WHERE id=?').bind(r.department_id).first():null,
            env.DB.prepare('SELECT id,branch_id,name,short_name,code FROM d1_branch WHERE id=?').bind(r.branch_id).first(),
            env.DB.prepare('SELECT id,academic_year_id,name,is_current FROM d1_academic_year WHERE id=?').bind(r.academic_year_id).first(),
            env.DB.prepare('SELECT id,semester_id,semester_number,semester_name FROM d1_semester WHERE id=?').bind(r.semester_id).first(),
            env.DB.prepare('SELECT id,subject_id,subject_code,subject_name,subject_type,credits FROM d1_subject WHERE id=?').bind(r.subject_id).first(),
            r.curriculum_id?env.DB.prepare('SELECT id,curriculum_id,version FROM d1_curriculum WHERE id=?').bind(r.curriculum_id).first():null
          ]);
          return {...r,_id:r.id,assignmentId:r.assignment_id,facultyId:faculty,programId:program,departmentId:department,branchId:branch,academicYearId:year,semesterId:semester,subjectId:subject,curriculumId:curriculum,academicYear:r.academic_year,assignedDate:r.assigned_date,createdAt:r.created_at,updatedAt:r.updated_at};
        };
        const syncFacultyAssignments=async(facultyId)=>{
          const faculty=await env.DB.prepare('SELECT id FROM d1_faculty WHERE id=?').bind(facultyId).first();if(!faculty)return;
          const {results=[]}=await env.DB.prepare(`SELECT t.section,s.subject_code,s.subject_name,b.short_name branch_short,b.code branch_code,se.semester_number FROM d1_teaching_assignment t JOIN d1_subject s ON s.id=t.subject_id JOIN d1_branch b ON b.id=t.branch_id JOIN d1_semester se ON se.id=t.semester_id WHERE t.faculty_id=? AND t.status='ACTIVE' ORDER BY t.created_at DESC`).bind(facultyId).all();
          const subjects=[...new Set(results.map(x=>`${x.subject_code||''} - ${x.subject_name||''}`.trim()))];
          const classes=[...new Set(results.map(x=>`${x.branch_short||x.branch_code||'B.Tech'} Sem ${x.semester_number||''} Sec ${x.section||'A'}`.trim()))];
          await env.DB.prepare('UPDATE d1_faculty SET assigned_subjects=?,assigned_classes=?,updated_at=? WHERE id=?').bind(JSON.stringify(subjects),JSON.stringify(classes),new Date().toISOString(),facultyId).run();
        };
        if(syllabusMe){
          const role=path.includes('/student/')?'STUDENT':'TEACHER';
          if(role==='TEACHER'?!['TEACHER','FACULTY'].includes(authUser.role):authUser.role!=='STUDENT')return jsonResponse({success:false,message:'This syllabus view is not available for your account role.'},403,corsHeaders);
          let sql,args;
          if(role==='TEACHER'){
            const f=await env.DB.prepare('SELECT id FROM d1_faculty WHERE user_id=? LIMIT 1').bind(authUser.userId).first();
            if(!f)return jsonResponse({success:true,count:0,syllabi:[]},200,corsHeaders);
            sql="SELECT * FROM (SELECT s.*,row_number() OVER (PARTITION BY s.subject_id ORDER BY s.version DESC,s.updated_at DESC) AS version_rank FROM d1_syllabus s JOIN d1_teaching_assignment t ON t.subject_id=s.subject_id AND t.branch_id=s.branch_id AND t.academic_year_id=s.academic_year_id AND t.semester_id=s.semester_id WHERE t.faculty_id=? AND t.status='ACTIVE' AND s.status='ACTIVE') WHERE version_rank=1 ORDER BY subject_id";args=[f.id];
          }else{
            const st=await env.DB.prepare('SELECT program_id,branch_id,academic_year_id,semester_id,status,student_status FROM d1_student WHERE user_id=? LIMIT 1').bind(authUser.userId).first();
            if(!st)return jsonResponse({success:true,count:0,syllabi:[]},200,corsHeaders);
            if(String(st.student_status||st.status||'').toUpperCase()!=='ACTIVE')return jsonResponse({success:false,message:'Your student account is not active. Please contact the administration.'},403,corsHeaders);
            sql="SELECT * FROM (SELECT s.*,row_number() OVER (PARTITION BY subject_id ORDER BY version DESC,updated_at DESC) AS version_rank FROM d1_syllabus s WHERE program_id=? AND branch_id=? AND academic_year_id=? AND semester_id=? AND status='ACTIVE') WHERE version_rank=1 ORDER BY subject_id";args=[st.program_id,st.branch_id,st.academic_year_id,st.semester_id];
          }
          const {results=[]}=await env.DB.prepare(sql).bind(...args).all();
          return jsonResponse({success:true,count:results.length,syllabi:results.map(r=>({...r,_id:r.id,syllabusId:r.syllabus_id,programId:r.program_id,departmentId:r.department_id,branchId:r.branch_id,academicYearId:r.academic_year_id,semesterId:r.semester_id,subjectId:r.subject_id,units:JSON.parse(r.units||'[]'),referenceBooks:JSON.parse(r.reference_books||'[]'),createdAt:r.created_at,updatedAt:r.updated_at}))},200,corsHeaders);
        }
        const ownerWrite=['POST','PUT','PATCH','DELETE'].includes(request.method)||(request.method==='GET'&&(key==='stats'||key!=='me'));
        if(ownerWrite&&authUser.role!=='OWNER')return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
        if(request.method==='GET'&&key==='me'){
          if(authUser.role!=='TEACHER')return jsonResponse({success:false,message:'Teacher authorization required.'},403,corsHeaders);
          const f=await env.DB.prepare('SELECT id FROM d1_faculty WHERE user_id=? LIMIT 1').bind(authUser.userId).first();
          if(!f)return jsonResponse({success:true,count:0,assignments:[]},200,corsHeaders);
          const {results=[]}=await env.DB.prepare("SELECT * FROM d1_teaching_assignment WHERE faculty_id=? AND status='ACTIVE' ORDER BY created_at DESC").bind(f.id).all();
          return jsonResponse({success:true,count:results.length,assignments:await Promise.all(results.map(serialize))},200,corsHeaders);
        }
        if(request.method==='GET'&&key==='stats'){
          const stats=await env.DB.prepare("SELECT count(*) total,sum(status='ACTIVE') active,sum(status='INACTIVE') inactive,sum(status='COMPLETED') completed,count(DISTINCT CASE WHEN status='ACTIVE' THEN faculty_id END) uniqueFacultyAssigned,count(DISTINCT CASE WHEN status='ACTIVE' THEN subject_id END) uniqueSubjectsAssigned FROM d1_teaching_assignment").first();
          return jsonResponse({success:true,stats},200,corsHeaders);
        }
        if(request.method==='GET'&&!key){
          const q=url.searchParams,where=[],args=[];
          for(const [param,col,table,pub] of [['facultyId','faculty_id','d1_faculty','faculty_id'],['programId','program_id','d1_program','program_id'],['branchId','branch_id','d1_branch','branch_id'],['academicYearId','academic_year_id','d1_academic_year','academic_year_id'],['semesterId','semester_id','d1_semester','semester_id'],['subjectId','subject_id','d1_subject','subject_id']])if(q.get(param)){const ref=await lookup(table,pub,q.get(param));if(ref){where.push(`${col}=?`);args.push(ref.id);}}
          for(const [p,c] of [['section','section'],['component','component'],['status','status']])if(q.get(p)){where.push(`${c}=?`);args.push(q.get(p).toUpperCase());}
          if(q.get('search')){where.push('(lower(assignment_id) LIKE ? OR lower(section) LIKE ? OR lower(batch) LIKE ?)');const term=`%${q.get('search').toLowerCase()}%`;args.push(term,term,term);}
          const page=Math.max(1,parseInt(q.get('page')||'1',10)||1),limit=Math.min(100,Math.max(1,parseInt(q.get('limit')||'20',10)||20)),clause=where.length?` WHERE ${where.join(' AND ')}`:'';
          const total=await env.DB.prepare(`SELECT count(*) n FROM d1_teaching_assignment${clause}`).bind(...args).first();const {results=[]}=await env.DB.prepare(`SELECT * FROM d1_teaching_assignment${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();
          return jsonResponse({success:true,count:results.length,total:total?.n||0,page,totalPages:Math.max(1,Math.ceil((total?.n||0)/limit)),assignments:await Promise.all(results.map(serialize))},200,corsHeaders);
        }
        if(request.method==='GET'&&key){const row=await lookup('d1_teaching_assignment','assignment_id',key);if(!row)return jsonResponse({success:false,message:'Teaching assignment not found.'},404,corsHeaders);return jsonResponse({success:true,assignment:await serialize(row)},200,corsHeaders);}
        if(request.method==='POST'&&!key){
          const b=await request.json(),required=['facultyId','programId','branchId','academicYearId','semesterId','subjectId'],missing=required.filter(k=>!b[k]);if(missing.length)return jsonResponse({success:false,message:'Required teaching assignment fields are missing.',errors:missing},400,corsHeaders);
          const defs=[['facultyId','d1_faculty','faculty_id'],['programId','d1_program','program_id'],['branchId','d1_branch','branch_id'],['academicYearId','d1_academic_year','academic_year_id'],['semesterId','d1_semester','semester_id'],['subjectId','d1_subject','subject_id']],refs={};
          for(const [k,t,c] of defs){refs[k]=await lookup(t,c,b[k]);if(!refs[k])return jsonResponse({success:false,message:`Selected ${k} was not found.`},400,corsHeaders);if(refs[k].status&&refs[k].status!=='ACTIVE')return jsonResponse({success:false,message:`Selected ${k} is not active.`},400,corsHeaders);}
          const br=refs.branchId,pr=refs.programId,se=refs.semesterId,su=refs.subjectId;
          if(br.program_id&&br.program_id!==pr.id)return jsonResponse({success:false,message:'Selected Branch does not belong to selected Program.'},400,corsHeaders);
          if(refs.facultyId.branch_id&&refs.facultyId.branch_id!==br.id)return jsonResponse({success:false,message:'Faculty belongs to a different branch and cannot be assigned to this branch.'},400,corsHeaders);
          if(se.program_id&&se.program_id!==pr.id)return jsonResponse({success:false,message:'Selected Semester does not belong to selected Program.'},400,corsHeaders);
          if(se.academic_year_id&&se.academic_year_id!==refs.academicYearId.id)return jsonResponse({success:false,message:'Selected Semester does not match Academic Year.'},400,corsHeaders);
          if(su.semester_id&&su.semester_id!==se.id)return jsonResponse({success:false,message:'Selected Subject belongs to a different semester.'},400,corsHeaders);
          if(su.branch_id!==br.id){const cm=await env.DB.prepare("SELECT c.id FROM d1_curriculum c JOIN d1_curriculum_subjects cs ON cs.curriculum_id=c.id WHERE c.program_id=? AND c.branch_id=? AND c.academic_year_id=? AND c.semester_id=? AND c.status='ACTIVE' AND cs.subject_id=? LIMIT 1").bind(pr.id,br.id,refs.academicYearId.id,se.id,su.id).first();if(!cm)return jsonResponse({success:false,message:'Subject does not belong to selected Branch or active Curriculum.'},400,corsHeaders);}
          const section=String(b.section||'A').trim().toUpperCase(),component=String(b.component||su.subject_type||'THEORY').trim().toUpperCase(),assignmentStatus=String(b.status||'ACTIVE').toUpperCase();if(!section||section.length>20||!['THEORY','LAB','PRACTICAL','TUTORIAL','PROJECT','SEMINAR'].includes(component)||!['ACTIVE','INACTIVE','COMPLETED'].includes(assignmentStatus))return jsonResponse({success:false,message:'Invalid section, teaching component or assignment status.'},400,corsHeaders);
          const dup=await env.DB.prepare("SELECT id FROM d1_teaching_assignment WHERE faculty_id=? AND subject_id=? AND semester_id=? AND academic_year_id=? AND section=? AND component=? AND status='ACTIVE' LIMIT 1").bind(refs.facultyId.id,su.id,se.id,refs.academicYearId.id,section,component).first();if(dup)return jsonResponse({success:false,message:'This faculty already has an active matching assignment.'},409,corsHeaders);
          const cur=b.curriculumId?await lookup('d1_curriculum','curriculum_id',b.curriculumId):null;if(b.curriculumId&&!cur)return jsonResponse({success:false,message:'Selected Curriculum was not found.'},400,corsHeaders);if(cur&&(cur.program_id!==pr.id||cur.branch_id!==br.id||cur.academic_year_id!==refs.academicYearId.id||cur.semester_id!==se.id))return jsonResponse({success:false,message:'Selected Curriculum does not match the assignment academic structure.'},400,corsHeaders);if(cur){const member=await env.DB.prepare('SELECT 1 FROM d1_curriculum_subjects WHERE curriculum_id=? AND subject_id=?').bind(cur.id,su.id).first();if(!member)return jsonResponse({success:false,message:'Selected Subject is not part of the selected Curriculum.'},400,corsHeaders);}
          const id=crypto.randomUUID(),publicId=String(b.assignmentId||`KIST-TA-${crypto.randomUUID().slice(0,8).toUpperCase()}`).trim().toUpperCase(),now=new Date().toISOString();
          await env.DB.prepare('INSERT INTO d1_teaching_assignment (id,assignment_id,faculty_id,program_id,department_id,branch_id,academic_year_id,semester_id,subject_id,curriculum_id,section,batch,component,academic_year,assigned_date,notes,status,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,publicId,refs.facultyId.id,pr.id,br.department_id||refs.facultyId.department_id||null,br.id,refs.academicYearId.id,se.id,su.id,cur?.id||null,section,String(b.batch||'').trim(),component,refs.academicYearId.name||'',b.assignedDate||now,String(b.notes||'').trim(),assignmentStatus,actor,actor,now,now).run();
          await syncFacultyAssignments(refs.facultyId.id);
          return jsonResponse({success:true,message:'Teaching assignment created successfully.',assignment:await serialize(await env.DB.prepare('SELECT * FROM d1_teaching_assignment WHERE id=?').bind(id).first())},201,corsHeaders);
        }
        if(key&&request.method==='PUT'&&!action){
          const old=await lookup('d1_teaching_assignment','assignment_id',key);if(!old)return jsonResponse({success:false,message:'Teaching assignment not found.'},404,corsHeaders);
          const b=await request.json(),merged={facultyId:b.facultyId||old.faculty_id,programId:b.programId||old.program_id,branchId:b.branchId||old.branch_id,academicYearId:b.academicYearId||old.academic_year_id,semesterId:b.semesterId||old.semester_id,subjectId:b.subjectId||old.subject_id};
          const defs=[['facultyId','d1_faculty','faculty_id'],['programId','d1_program','program_id'],['branchId','d1_branch','branch_id'],['academicYearId','d1_academic_year','academic_year_id'],['semesterId','d1_semester','semester_id'],['subjectId','d1_subject','subject_id']],refs={};
          for(const [k,t,c] of defs){refs[k]=await lookup(t,c,merged[k]);if(!refs[k])return jsonResponse({success:false,message:`Selected ${k} was not found.`},400,corsHeaders);if(refs[k].status&&refs[k].status!=='ACTIVE')return jsonResponse({success:false,message:`Selected ${k} is not active.`},400,corsHeaders);}
          const faculty=refs.facultyId,program=refs.programId,branch=refs.branchId,year=refs.academicYearId,semester=refs.semesterId,subject=refs.subjectId;
          if(branch.program_id&&branch.program_id!==program.id)return jsonResponse({success:false,message:'Selected Branch does not belong to selected Program.'},400,corsHeaders);
          if(semester.program_id&&semester.program_id!==program.id)return jsonResponse({success:false,message:'Selected Semester does not belong to selected Program.'},400,corsHeaders);
          if(semester.academic_year_id&&semester.academic_year_id!==year.id)return jsonResponse({success:false,message:'Selected Semester does not match Academic Year.'},400,corsHeaders);
          if(subject.semester_id&&subject.semester_id!==semester.id)return jsonResponse({success:false,message:'Selected Subject belongs to a different semester.'},400,corsHeaders);
          if(subject.branch_id!==branch.id){const cm=await env.DB.prepare("SELECT c.id FROM d1_curriculum c JOIN d1_curriculum_subjects cs ON cs.curriculum_id=c.id WHERE c.program_id=? AND c.branch_id=? AND c.academic_year_id=? AND c.semester_id=? AND c.status='ACTIVE' AND cs.subject_id=? LIMIT 1").bind(program.id,branch.id,year.id,semester.id,subject.id).first();if(!cm)return jsonResponse({success:false,message:'Subject does not belong to selected Branch or active Curriculum.'},400,corsHeaders);}
          if(faculty.branch_id&&faculty.branch_id!==branch.id)return jsonResponse({success:false,message:'Faculty belongs to a different branch and cannot be assigned to this branch.'},400,corsHeaders);
          const section=String(b.section===undefined?old.section:b.section).trim().toUpperCase(),component=String(b.component===undefined?old.component:b.component).trim().toUpperCase(),status=String(b.status===undefined?old.status:b.status).trim().toUpperCase();
          if(!section||section.length>20||!['THEORY','LAB','PRACTICAL','TUTORIAL','PROJECT','SEMINAR'].includes(component)||!['ACTIVE','INACTIVE','COMPLETED'].includes(status))return jsonResponse({success:false,message:'Invalid section, component or assignment status.'},400,corsHeaders);
          const dup=await env.DB.prepare("SELECT id FROM d1_teaching_assignment WHERE id<>? AND faculty_id=? AND subject_id=? AND semester_id=? AND academic_year_id=? AND section=? AND component=? AND status='ACTIVE' LIMIT 1").bind(old.id,faculty.id,subject.id,semester.id,year.id,section,component).first();if(dup&&status==='ACTIVE')return jsonResponse({success:false,message:'This faculty already has an active matching assignment.'},409,corsHeaders);
          const selectedCurriculum=b.curriculumId===undefined?(old.curriculum_id?await lookup('d1_curriculum','curriculum_id',old.curriculum_id):null):(b.curriculumId?await lookup('d1_curriculum','curriculum_id',b.curriculumId):null);const curriculumId=selectedCurriculum?.id||null;if(b.curriculumId&&!curriculumId)return jsonResponse({success:false,message:'Selected Curriculum was not found.'},400,corsHeaders);if(selectedCurriculum&&(selectedCurriculum.program_id!==program.id||selectedCurriculum.branch_id!==branch.id||selectedCurriculum.academic_year_id!==year.id||selectedCurriculum.semester_id!==semester.id))return jsonResponse({success:false,message:'Selected Curriculum does not match the assignment academic structure.'},400,corsHeaders);if(selectedCurriculum){const member=await env.DB.prepare('SELECT 1 FROM d1_curriculum_subjects WHERE curriculum_id=? AND subject_id=?').bind(selectedCurriculum.id,subject.id).first();if(!member)return jsonResponse({success:false,message:'Selected Subject is not part of the selected Curriculum.'},400,corsHeaders);}
          const now=new Date().toISOString();await env.DB.prepare('UPDATE d1_teaching_assignment SET faculty_id=?,program_id=?,department_id=?,branch_id=?,academic_year_id=?,semester_id=?,subject_id=?,curriculum_id=?,section=?,batch=?,component=?,academic_year=?,assigned_date=?,notes=?,status=?,updated_by=?,updated_at=? WHERE id=?').bind(faculty.id,program.id,branch.department_id||faculty.department_id||null,branch.id,year.id,semester.id,subject.id,curriculumId,section,b.batch===undefined?old.batch:String(b.batch||'').trim(),component,year.name||old.academic_year,b.assignedDate||old.assigned_date,String(b.notes===undefined?old.notes:b.notes||'').trim(),status,actor,now,old.id).run();
          await syncFacultyAssignments(old.faculty_id);if(old.faculty_id!==faculty.id)await syncFacultyAssignments(faculty.id);
          return jsonResponse({success:true,message:'Teaching assignment updated successfully.',assignment:await serialize(await env.DB.prepare('SELECT * FROM d1_teaching_assignment WHERE id=?').bind(old.id).first())},200,corsHeaders);
        }
        if(key&&request.method==='PATCH'&&action==='status'){const b=await request.json(),status=String(b.status||'').toUpperCase();if(!['ACTIVE','INACTIVE','COMPLETED'].includes(status))return jsonResponse({success:false,message:'Invalid assignment status.'},400,corsHeaders);const r=await lookup('d1_teaching_assignment','assignment_id',key);if(!r)return jsonResponse({success:false,message:'Teaching assignment not found.'},404,corsHeaders);await env.DB.prepare('UPDATE d1_teaching_assignment SET status=?,updated_by=?,updated_at=? WHERE id=?').bind(status,actor,new Date().toISOString(),r.id).run();await syncFacultyAssignments(r.faculty_id);return jsonResponse({success:true,assignment:await serialize(await env.DB.prepare('SELECT * FROM d1_teaching_assignment WHERE id=?').bind(r.id).first())},200,corsHeaders);}
        if(key&&request.method==='DELETE'){const r=await lookup('d1_teaching_assignment','assignment_id',key);if(!r)return jsonResponse({success:false,message:'Teaching assignment not found.'},404,corsHeaders);await env.DB.prepare('DELETE FROM d1_teaching_assignment WHERE id=?').bind(r.id).run();await syncFacultyAssignments(r.faculty_id);return jsonResponse({success:true,message:'Teaching assignment deleted.'},200,corsHeaders);}
        return jsonResponse({success:false,message:'Teaching assignment endpoint or method not found.'},404,corsHeaders);
      }

      // 4. Student, admission and backlog management on canonical D1 tables.
      const parseJsonValue = (value, fallback) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };
      const isPortalAdmin = (u) => ['OWNER','ADMIN'].includes(u?.role);

      // Owner/Admin student statistics from canonical D1 records.
      if (path === '/api/students/stats') {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if (!isPortalAdmin(u)) return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);
        if (request.method !== 'GET') return jsonResponse({success:false,message:'Method not allowed.'},405,corsHeaders);

        const stats = await env.DB.prepare(`
          SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN UPPER(COALESCE(NULLIF(student_status,''),NULLIF(status,''),'ACTIVE'))='ACTIVE' THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN UPPER(COALESCE(NULLIF(student_status,''),NULLIF(status,''),''))='INACTIVE' THEN 1 ELSE 0 END) AS inactive,
            SUM(CASE WHEN UPPER(COALESCE(NULLIF(student_status,''),NULLIF(status,''),''))='SUSPENDED' THEN 1 ELSE 0 END) AS suspended,
            SUM(CASE WHEN UPPER(COALESCE(NULLIF(student_status,''),NULLIF(status,''),''))='GRADUATED' THEN 1 ELSE 0 END) AS graduated
          FROM d1_student
        `).first();

        return jsonResponse({
          success:true,
          stats:{
            total:Number(stats?.total || 0),
            active:Number(stats?.active || 0),
            inactive:Number(stats?.inactive || 0),
            suspended:Number(stats?.suspended || 0),
            graduated:Number(stats?.graduated || 0)
          }
        },200,corsHeaders);
      }
      const studentSafe = (r) => r ? ({ id:r.id, _id:r.id, userId:r.user_id, studentId:r.student_id, admissionNumber:r.admission_number, universityRegistrationNumber:r.university_registration_number, rollNumber:r.roll_number, name:r.name, email:r.email, phone:r.phone, alternatePhone:r.alternate_phone, profilePhoto:r.profile_photo, photo:r.photo, identityDocument:r.identity_document, admissionDocument:r.admission_document, dateOfBirth:r.date_of_birth, gender:r.gender, bloodGroup:r.blood_group, nationality:r.nationality, category:r.category, address:parseJsonValue(r.address,''), city:r.city, district:r.district, state:r.state, pincode:r.pincode, fatherName:r.father_name, motherName:r.mother_name, guardianName:r.guardian_name, guardianPhone:r.guardian_phone, guardianEmail:r.guardian_email, guardianOccupation:r.guardian_occupation, program:r.program, branch:r.branch, department:r.department, programId:r.program_id, departmentId:r.department_id, branchId:r.branch_id, academicYearId:r.academic_year_id, semesterId:r.semester_id, university:r.university, admissionYear:r.admission_year, batch:r.batch, admissionDate:r.admission_date, currentYear:r.current_year, currentSemester:r.current_semester, section:r.section, studentStatus:r.student_status, status:r.status, createdAt:r.created_at, updatedAt:r.updated_at }) : null;
      const admissionSafe = (r) => r ? ({
        id:r.id,
        applicationId:r.application_id,
        fullName:r.full_name,
        email:r.email,
        phone:r.phone,
        dateOfBirth:r.date_of_birth,
        gender:r.gender,
        program:r.program,
        branch:r.branch,
        tenthPercentage:r.tenth_percentage,
        twelfthPercentage:r.twelfth_percentage,
        entranceExam:r.entrance_exam,
        entranceScore:r.entrance_score,
        guardianName:r.guardian_name,
        guardianPhone:r.guardian_phone,
        address:parseJsonValue(r.address,''),
        status:r.status,
        adminNotes:r.admin_notes,
        decisionMessage:r.decision_message || '',
        reportingDate:r.reporting_date || '',
        reportingTime:r.reporting_time || '',
        reportingVenue:r.reporting_venue || '',
        requiredDocuments:parseJsonValue(r.required_documents,[]),
        admissionInstructions:r.admission_instructions || '',
        reviewedBy:r.reviewed_by,
        reviewedAt:r.reviewed_at,
        createdAt:r.created_at,
        updatedAt:r.updated_at
      }) : null;

      const admissionBase = '/api/admissions';

      // Public application submission
      if ([admissionBase, `${admissionBase}/apply`, '/api/admission/apply'].includes(path) && request.method === 'POST') {
        const b = await request.json();
        const fullName = String(b.fullName || b.applicantName || '').trim().slice(0,120);
        const email = String(b.email || '').trim().toLowerCase();
        const phone = String(b.phone || '').trim();
        const program = String(b.program || b.coursePreference || '').trim();
        const branch = String(b.branch || b.branchPreference || '').trim();

        if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || !phone || phone.length > 20 || !program || !branch || program.length > 120 || branch.length > 120) {
          return jsonResponse({success:false,message:'Valid name, email, phone, program and branch are required.'},400,corsHeaders);
        }

        const pct = v => v === undefined || v === null || v === '' ? null : Number(v);
        const p10 = pct(b.tenthPercentage), p12 = pct(b.twelfthPercentage);
        if ([p10,p12].some(v => v !== null && (!Number.isFinite(v) || v < 0 || v > 100))) {
          return jsonResponse({success:false,message:'10th and 12th percentages must be between 0 and 100.'},400,corsHeaders);
        }

        const gender = String(b.gender || '');
        if (!['','Male','Female','Other'].includes(gender)) {
          return jsonResponse({success:false,message:'Invalid gender value.'},400,corsHeaders);
        }

        const applicationId = `KIST-ADM-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const address = {
          city:String(b.city || b.address?.city || '').slice(0,100),
          state:String(b.state || b.address?.state || '').slice(0,100),
          pincode:String(b.pincode || b.address?.pincode || '').slice(0,12)
        };

        await env.DB.prepare(`
          INSERT INTO d1_admission_application
          (id,application_id,full_name,email,phone,date_of_birth,gender,program,branch,
           tenth_percentage,twelfth_percentage,entrance_exam,entrance_score,guardian_name,
           guardian_phone,address,status,ip_address,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'SUBMITTED',?,?,?)
        `).bind(
          id,applicationId,fullName,email,phone,
          String(b.dateOfBirth || '').slice(0,30),gender,program,branch,
          p10,p12,String(b.entranceExam || 'None').slice(0,80),
          String(b.entranceScore || '').slice(0,80),
          String(b.guardianName || '').slice(0,120),
          String(b.guardianPhone || '').slice(0,20),
          JSON.stringify(address),
          request.headers.get('cf-connecting-ip') || '',
          now,now
        ).run();

        const ownerEmail = 'malikhemanta297@gmail.com';
        const applicantEmailHtml = `<p>Hello ${escapeHtml(fullName)},</p><p>Your admission application has been submitted successfully to KIST Digital College.</p><p><strong>Application ID:</strong> ${escapeHtml(applicationId)}</p><p><strong>Program:</strong> ${escapeHtml(program)}</p><p><strong>Branch:</strong> ${escapeHtml(branch)}</p><p><strong>Status:</strong> SUBMITTED</p><p>Please keep your Application ID for future tracking.</p><p><strong>Important:</strong> Please check your Inbox for this confirmation email. If you cannot find it, check your Spam/Junk folder too.</p>`;
        const ownerEmailHtml = `<p>A new admission application has been received.</p><p><strong>Application ID:</strong> ${escapeHtml(applicationId)}</p><p><strong>Name:</strong> ${escapeHtml(fullName)}</p><p><strong>Email:</strong> ${escapeHtml(email)}</p><p><strong>Phone:</strong> ${escapeHtml(phone)}</p><p><strong>Program:</strong> ${escapeHtml(program)}</p><p><strong>Branch:</strong> ${escapeHtml(branch)}</p><p><strong>Status:</strong> SUBMITTED</p>`;

        const admissionEmailResults = await Promise.allSettled([
          kistSendGmailEmail(env, {
            to: email,
            subject: `KIST Admission Application Received - ${applicationId}`,
            html: applicantEmailHtml
          }),
          kistSendGmailEmail(env, {
            to: ownerEmail,
            subject: `New KIST Admission Application - ${applicationId}`,
            html: ownerEmailHtml
          })
        ]);
        admissionEmailResults.forEach((result) => {
          if (result.status === 'rejected') {
            console.error('Admission notification email failed:', result.reason?.message || 'Unknown error');
          }
        });

        return jsonResponse({
          success:true,
          message:'Admission application submitted successfully. Please check your email Inbox. If the confirmation email is not there, check your Spam/Junk folder too.',
          applicationId,
          data:{applicationId,fullName,email,program,branch,status:'SUBMITTED',createdAt:now}
        },201,corsHeaders);
      }

      // Public applicant tracking: application ID + registered email
      const trackAdmission = path.match(/^\/api\/admissions\/track\/([^/]+)$/);
      if (trackAdmission && request.method === 'GET') {
        const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(email)) {
          return jsonResponse({success:false,message:'Enter the registered email address.'},400,corsHeaders);
        }

        const row = await env.DB.prepare(`
          SELECT application_id,full_name,email,program,branch,status,
                 decision_message,reporting_date,reporting_time,reporting_venue,
                 required_documents,admission_instructions,created_at,updated_at,reviewed_at
          FROM d1_admission_application
          WHERE upper(application_id)=upper(?) AND lower(email)=?
          LIMIT 1
        `).bind(trackAdmission[1],email).first();

        if (!row) {
          return jsonResponse({success:false,message:'Application not found. Check the Application ID and registered email.'},404,corsHeaders);
        }

        return jsonResponse({
          success:true,
          application:{
            applicationId:row.application_id,
            fullName:row.full_name,
            program:row.program,
            branch:row.branch,
            status:row.status,
            decisionMessage:row.decision_message || '',
            reportingDate:row.reporting_date || '',
            reportingTime:row.reporting_time || '',
            reportingVenue:row.reporting_venue || '',
            requiredDocuments:parseJsonValue(row.required_documents,[]),
            admissionInstructions:row.admission_instructions || '',
            submittedAt:row.created_at,
            lastUpdatedAt:row.updated_at,
            reviewedAt:row.reviewed_at
          }
        },200,corsHeaders);
      }

      // Owner/Admin application list
      if (path === admissionBase && request.method === 'GET') {
        const u = await verifyAuthToken(request.headers.get('Authorization'),env);
        if (!u || !isPortalAdmin(u)) {
          return jsonResponse({success:false,message:'Owner/Admin authorization required.'},u?403:401,corsHeaders);
        }

        const q = url.searchParams;
        const page = Math.max(1,Number(q.get('page') || 1) || 1);
        const limit = Math.min(100,Math.max(1,Number(q.get('limit') || 50) || 50));
        const where = [], args = [];

        if (q.get('status')) {
          where.push('status=?');
          args.push(q.get('status').toUpperCase());
        }
        if (q.get('program')) {
          where.push('program=?');
          args.push(q.get('program'));
        }
        if (q.get('q')) {
          where.push('(lower(application_id) LIKE ? OR lower(full_name) LIKE ? OR lower(email) LIKE ? OR phone LIKE ?)');
          const v = `%${q.get('q').trim().toLowerCase()}%`;
          args.push(v,v,v,v,v,v);
        }

        const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
        const total = (await env.DB.prepare(`SELECT count(*) AS n FROM d1_admission_application${clause}`).bind(...args).first())?.n || 0;
        const rows = await env.DB.prepare(`
          SELECT * FROM d1_admission_application${clause}
          ORDER BY created_at DESC LIMIT ? OFFSET ?
        `).bind(...args,limit,(page-1)*limit).all();

        return jsonResponse({
          success:true,
          count:rows.results.length,
          total,
          page,
          totalPages:Math.ceil(total/limit) || 1,
          applications:rows.results.map(admissionSafe)
        },200,corsHeaders);
      }

      // Owner/Admin review and update
      const admMatch = path.match(/^\/api\/admissions\/([^/]+)$/);
      if (admMatch && ['GET','PATCH','PUT'].includes(request.method)) {
        const u = await verifyAuthToken(request.headers.get('Authorization'),env);
        if (!u || !isPortalAdmin(u)) {
          return jsonResponse({success:false,message:'Owner/Admin authorization required.'},u?403:401,corsHeaders);
        }

        const row = await env.DB.prepare(
          'SELECT * FROM d1_admission_application WHERE id=? OR upper(application_id)=upper(?) LIMIT 1'
        ).bind(admMatch[1],admMatch[1]).first();

        if (!row) {
          return jsonResponse({success:false,message:'Admission application not found.'},404,corsHeaders);
        }

        if (request.method === 'GET') {
          return jsonResponse({success:true,data:admissionSafe(row)},200,corsHeaders);
        }

        const b = await request.json();
        const status = String(b.status || row.status).toUpperCase();
        const allowed = ['SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED'];

        if (!allowed.includes(status)) {
          return jsonResponse({success:false,message:'Invalid admission status.'},400,corsHeaders);
        }

        const reportingDate = String(b.reportingDate ?? row.reporting_date ?? '').slice(0,20);
        const reportingTime = String(b.reportingTime ?? row.reporting_time ?? '').slice(0,30);
        const reportingVenue = String(b.reportingVenue ?? row.reporting_venue ?? '').trim().slice(0,250);
        const admissionInstructions = String(b.admissionInstructions ?? row.admission_instructions ?? '').slice(0,4000);
        const decisionMessage = String(b.decisionMessage ?? row.decision_message ?? '').slice(0,4000);
        const adminNotes = String(b.adminNotes ?? row.admin_notes ?? '').slice(0,4000);
        const documents = Array.isArray(b.requiredDocuments)
          ? b.requiredDocuments.map(x => String(x).trim().slice(0,200)).filter(Boolean).slice(0,30)
          : parseJsonValue(row.required_documents,[]);

        if (reportingDate && !/^\d{4}-\d{2}-\d{2}$/.test(reportingDate)) {
          return jsonResponse({success:false,message:'Reporting date must be YYYY-MM-DD.'},400,corsHeaders);
        }

        const now = new Date().toISOString();
        await env.DB.prepare(`
          UPDATE d1_admission_application
          SET status=?,admin_notes=?,decision_message=?,reporting_date=?,reporting_time=?,
              reporting_venue=?,required_documents=?,admission_instructions=?,
              reviewed_by=?,reviewed_at=?,updated_at=?
          WHERE id=?
        `).bind(
          status,adminNotes,decisionMessage,reportingDate,reportingTime,
          reportingVenue,JSON.stringify(documents),admissionInstructions,
          u.email || u.userKey,now,now,row.id
        ).run();

        const updated = await env.DB.prepare(
          'SELECT * FROM d1_admission_application WHERE id=?'
        ).bind(row.id).first();

        if (status !== row.status && ['APPROVED','REJECTED'].includes(status)) {
          const approved = status === 'APPROVED';
          const decisionHtml = `<p>Hello ${escapeHtml(updated.full_name || 'Applicant')},</p><p>Your KIST Digital College admission application has been <strong>${status}</strong>.</p><p><strong>Application ID:</strong> ${escapeHtml(updated.application_id)}</p><p><strong>Program:</strong> ${escapeHtml(updated.program)}</p><p><strong>Branch:</strong> ${escapeHtml(updated.branch)}</p><p><strong>Status:</strong> ${status}</p>${updated.decision_message ? `<p><strong>Message:</strong> ${escapeHtml(updated.decision_message)}</p>` : ''}${approved && updated.reporting_date ? `<p><strong>Reporting date:</strong> ${escapeHtml(updated.reporting_date)}</p>` : ''}${approved && updated.reporting_time ? `<p><strong>Reporting time:</strong> ${escapeHtml(updated.reporting_time)}</p>` : ''}${approved && updated.reporting_venue ? `<p><strong>Reporting venue:</strong> ${escapeHtml(updated.reporting_venue)}</p>` : ''}${approved && updated.admission_instructions ? `<p><strong>Instructions:</strong> ${escapeHtml(updated.admission_instructions)}</p>` : ''}${approved && updated.required_documents ? `<p><strong>Required documents:</strong> ${escapeHtml(parseJsonValue(updated.required_documents, []).join(', '))}</p>` : ''}<p>For further information, please contact the college administration.</p><p><strong>Important:</strong> Please check your Inbox for this email. If you cannot find it, check your Spam/Junk folder too.</p>`;

          try {
            await kistSendGmailEmail(env, {
              to: updated.email,
              subject: `KIST Admission ${status} - ${updated.application_id}`,
              html: decisionHtml
            });
          } catch (error) {
            console.error('Admission decision email failed:', error.message);
          }
        }

        return jsonResponse({
          success:true,
          message:'Admission application updated successfully.',
          data:admissionSafe(updated)
        },200,corsHeaders);
      }

      if(path==='/api/students/me' || path==='/api/students/me/profile' || path==='/api/students') {
        const u=await verifyAuthToken(request.headers.get('Authorization'),env); if(!u)return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if(path==='/api/students/me' || path==='/api/students/me/profile') {
          // The /me endpoints are student-only. Admins use the separately
          // authorized /api/students/:id routes for administrative access.
          if (u.role !== 'STUDENT') return jsonResponse({success:false,message:'Student access required.'},403,corsHeaders);
          const row=await env.DB.prepare("SELECT * FROM d1_student WHERE user_id=? AND upper(COALESCE(status,''))='ACTIVE' AND upper(COALESCE(student_status,''))='ACTIVE' LIMIT 1").bind(u.userId).first(); if(!row)return jsonResponse({success:false,message:'Active student profile not found.'},404,corsHeaders);
          if(request.method==='GET')return jsonResponse({success:true,student:studentSafe(row)},200,corsHeaders);
          if(request.method==='PATCH' || request.method==='PUT') { if(u.role!=='STUDENT' && !isPortalAdmin(u))return jsonResponse({success:false,message:'Student or Owner/Admin access required.'},403,corsHeaders); const b=await request.json(); const phone=String(b.phone===undefined?row.phone:b.phone).trim(), alt=String(b.alternatePhone===undefined?row.alternate_phone:b.alternatePhone).trim(), city=String(b.city===undefined?row.city:b.city).trim(), district=String(b.district===undefined?row.district:b.district).trim(), state=String(b.state===undefined?row.state:b.state).trim(), pin=String(b.pincode===undefined?row.pincode:b.pincode).trim(); if(!phone||phone.length>20||alt.length>20||pin.length>12)return jsonResponse({success:false,message:'Invalid contact details.'},400,corsHeaders); const now=new Date().toISOString(); await env.DB.prepare('UPDATE d1_student SET phone=?,alternate_phone=?,city=?,district=?,state=?,pincode=?,updated_at=? WHERE id=?').bind(phone,alt,city,district,state,pin,now,row.id).run(); const fresh=await env.DB.prepare('SELECT * FROM d1_student WHERE id=?').bind(row.id).first(); return jsonResponse({success:true,message:'Student profile updated.',student:studentSafe(fresh)},200,corsHeaders); }
          return jsonResponse({success:false,message:'Method not allowed.'},405,corsHeaders);
        }
        if(request.method==='GET') { if(!isPortalAdmin(u))return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders); const q=url.searchParams,page=Math.max(1,Number(q.get('page')||1)||1),limit=Math.min(100,Math.max(1,Number(q.get('limit')||50)||50)),where=[],args=[]; for(const [key,col] of [['status','student_status'],['branchId','branch_id'],['programId','program_id'],['semesterId','semester_id']])if(q.get(key)){where.push(`${col}=?`);args.push(q.get(key));} if(q.get('q')){where.push('(lower(name) LIKE ? OR lower(email) LIKE ? OR upper(student_id) LIKE ? OR roll_number LIKE ?)');const v=`%${q.get('q').trim().toLowerCase()}%`;args.push(v,v,v,v);} const clause=where.length?` WHERE ${where.join(' AND ')}`:''; const total=(await env.DB.prepare(`SELECT count(*) AS n FROM d1_student${clause}`).bind(...args).first())?.n||0;const rows=await env.DB.prepare(`SELECT * FROM d1_student${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();return jsonResponse({success:true,count:rows.results.length,total,page,totalPages:Math.ceil(total/limit)||1,students:rows.results.map(studentSafe)},200,corsHeaders); }

        if (request.method === 'POST') {
          if (!isPortalAdmin(u)) return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);

          const b = await request.json();
          const val = (key, fallback = '') => String(b[key] ?? fallback).trim();
          const name = val('name');
          const email = val('email').toLowerCase();
          const phone = val('phone');
          const branch = val('branch');
          const program = val('program','B.Tech');
          const admissionYear = Number(b.admissionYear || new Date().getFullYear());
          const batch = val('batch',String(admissionYear));
          const semester = Number(b.currentSemester || 1);
          const status = val('status','ACTIVE').toUpperCase();
          const gender = val('gender','MALE').toUpperCase() || 'MALE';
          const category = val('category','GEN').toUpperCase() || 'GEN';

          if (!name || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email) ||
              !phone || phone.length > 20 || !branch || !program ||
              !Number.isInteger(admissionYear) || admissionYear < 2000 ||
              admissionYear > 2100 || !batch ||
              !Number.isInteger(semester) || semester < 1 || semester > 12) {
            return jsonResponse({success:false,message:'Valid name, email, phone, branch, program, admission year and semester are required.'},400,corsHeaders);
          }

          if (!['ACTIVE','INACTIVE','SUSPENDED','GRADUATED','TRANSFERRED'].includes(status) ||
              !['MALE','FEMALE','OTHER'].includes(gender) ||
              !['GEN','OBC','SC','ST','EWS','OTHER'].includes(category)) {
            return jsonResponse({success:false,message:'Invalid student status, gender or category.'},400,corsHeaders);
          }

          const temporaryPassword = b.password ? String(b.password) : `Kist@${crypto.randomUUID()}`;
          if (temporaryPassword.length < 8 || temporaryPassword.length > 128) {
            return jsonResponse({success:false,message:'An initial password of 8–128 characters is required.'},400,corsHeaders);
          }

          const sid = val('studentId',`KIST${admissionYear}${crypto.randomUUID().slice(0,6)}`).toUpperCase();
          const duplicate = await env.DB.prepare(
            'SELECT id FROM d1_user WHERE lower(email)=? LIMIT 1'
          ).bind(email).first();
          if (duplicate) return jsonResponse({success:false,message:'An account with this email already exists.'},409,corsHeaders);

          const existing = await env.DB.prepare(
            'SELECT id FROM d1_student WHERE upper(student_id)=upper(?) OR lower(email)=? LIMIT 1'
          ).bind(sid,email).first();
          if (existing) return jsonResponse({success:false,message:'Student ID or email already exists.'},409,corsHeaders);

          const selectedProgramId = val('programId');
          const selectedBranchId = val('branchId');
          if (selectedProgramId === '' || selectedBranchId === '') {
            return jsonResponse({success:false,message:'Please select a valid Program and Branch.'},400,corsHeaders);
          }
          const academicLink = await env.DB.prepare(
            "SELECT b.id,b.program_id,b.department_id,b.name AS branch_name,p.short_name AS program_short_name,p.name AS program_name,d.name AS department_name FROM d1_branch b JOIN d1_program p ON p.id=b.program_id JOIN d1_department d ON d.id=b.department_id WHERE b.id=? AND p.id=? AND upper(b.status)='ACTIVE' AND upper(p.status)='ACTIVE' LIMIT 1"
          ).bind(selectedBranchId,selectedProgramId).first();
          if (academicLink === null) {
            return jsonResponse({success:false,message:'Selected Branch does not belong to the selected active Program. Please select again.'},400,corsHeaders);
          }

          const now = new Date().toISOString();
          const uid = crypto.randomUUID();
          const pid = crypto.randomUUID();
          const hash = await bcrypt.hash(temporaryPassword,12);
          const profilePhoto = val('profilePhoto');
          const address = JSON.stringify(b.address ?? '');

          const columns = [
            'id','user_id','student_id','admission_number',
            'university_registration_number','roll_number','name','email','phone',
            'alternate_phone','profile_photo','date_of_birth','gender','blood_group',
            'nationality','category','address','city','district','state','pincode',
            'father_name','mother_name','guardian_name','guardian_phone',
            'guardian_email','guardian_occupation','program','branch','department',
            'program_id','department_id','branch_id','university','admission_year',
            'batch','admission_date','current_year','current_semester','section',
            'student_status','status','documents','photo','identity_document','admission_document',
            'created_by','updated_by','created_at','updated_at'
          ];

          const values = [
            pid,uid,sid,val('admissionNumber'),val('universityRegistrationNumber'),
            val('rollNumber'),name,email,phone,val('alternatePhone'),profilePhoto,
            val('dateOfBirth') || null,gender,val('bloodGroup'),
            val('nationality','Indian'),category,address,val('city'),val('district'),
            val('state','Odisha'),val('pincode'),val('fatherName'),val('motherName'),
            val('guardianName'),val('guardianPhone'),val('guardianEmail'),
            val('guardianOccupation'),academicLink.program_short_name || academicLink.program_name,academicLink.branch_name,academicLink.department_name,
            academicLink.program_id,academicLink.department_id,
            academicLink.id,val('university','Biju Patnaik University of Technology (BPUT)'),
            admissionYear,batch,val('admissionDate') || null,1,semester,
            val('section','A'),status,status,JSON.stringify(Array.isArray(b.documents) ? b.documents : []),profilePhoto,val('identityDocument'),
            val('admissionDocument'),u.userId,u.userId,now,now
          ];

          await env.DB.batch([
            env.DB.prepare(
              "INSERT INTO d1_user (id,user_id,name,email,password_hash,role,status,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,'STUDENT','ACTIVE',1,?,?)"
            ).bind(uid,sid,name,email,hash,now,now),
            env.DB.prepare(
              `INSERT INTO d1_student (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`
            ).bind(...values)
          ]);

          const fresh = await env.DB.prepare(
            'SELECT * FROM d1_student WHERE id=?'
          ).bind(pid).first();

          return jsonResponse({
            success:true,
            message:'Student account and complete profile created.',
            account:{studentId:sid,email,temporaryPassword},
            student:studentSafe(fresh),
            credentials:{userId:sid,mustChangePassword:true}
          },201,corsHeaders);
        }

        return jsonResponse({success:false,message:'Method not allowed.'},405,corsHeaders);
      }

      const studentStatusMatch=path.match(/^\/api\/students\/([^/]+)\/status$/);
      if (studentStatusMatch && request.method === 'PATCH') {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if (!isPortalAdmin(u)) return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);

        const key = decodeURIComponent(studentStatusMatch[1]);
        const b = await request.json();
        const status = String(b.status || '').toUpperCase();
        if (!['ACTIVE','INACTIVE','SUSPENDED','GRADUATED','TRANSFERRED'].includes(status)) {
          return jsonResponse({success:false,message:'Invalid student status.'},400,corsHeaders);
        }

        const row = await env.DB.prepare(
          'SELECT id,user_id FROM d1_student WHERE id=? OR upper(student_id)=upper(?) LIMIT 1'
        ).bind(key,key).first();
        if (!row) return jsonResponse({success:false,message:'Student not found.'},404,corsHeaders);

        const now = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare('UPDATE d1_student SET student_status=?,status=?,updated_by=?,updated_at=? WHERE id=?')
            .bind(status,status,u.userId,now,row.id),
          env.DB.prepare("UPDATE d1_user SET status=?,updated_at=? WHERE id=? AND role='STUDENT'")
            .bind(status,now,row.user_id)
        ]);

        return jsonResponse({success:true,message:'Student status updated successfully.'},200,corsHeaders);
      }

      const studentIdMatch=path.match(/^\/api\/students\/([^/]+)$/);
      if (studentIdMatch && request.method === 'PUT') {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if (!isPortalAdmin(u)) return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);

        const row = await env.DB.prepare(
          'SELECT * FROM d1_student WHERE id=? OR upper(student_id)=upper(?) LIMIT 1'
        ).bind(studentIdMatch[1],studentIdMatch[1]).first();
        if (!row) return jsonResponse({success:false,message:'Student not found.'},404,corsHeaders);

        const b = await request.json();
        const val = (key, old) => String(b[key] === undefined ? (old ?? '') : b[key]).trim();
        const name = val('name',row.name);
        const email = val('email',row.email).toLowerCase();
        const phone = val('phone',row.phone);
        const branch = val('branch',row.branch);
        const program = val('program',row.program);
        const admissionYear = Number(b.admissionYear === undefined ? row.admission_year : b.admissionYear);
        const batch = val('batch',row.batch);
        const status = val('status',row.status || 'ACTIVE').toUpperCase();
        const gender = val('gender',row.gender || 'MALE').toUpperCase();
        const category = val('category',row.category || 'GEN').toUpperCase();
        const semester = Number(b.currentSemester === undefined ? row.current_semester : b.currentSemester);

        if (!name || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email) ||
            !phone || phone.length > 20 || !branch || !program ||
            !Number.isInteger(admissionYear) || admissionYear < 2000 ||
            admissionYear > 2100 || !batch || !Number.isInteger(semester) ||
            semester < 1 || semester > 12) {
          return jsonResponse({success:false,message:'Please check the required student details.'},400,corsHeaders);
        }
        if (!['ACTIVE','INACTIVE','SUSPENDED','GRADUATED','TRANSFERRED'].includes(status) ||
            !['MALE','FEMALE','OTHER'].includes(gender) ||
            !['GEN','OBC','SC','ST','EWS','OTHER'].includes(category)) {
          return jsonResponse({success:false,message:'Invalid student status, gender or category.'},400,corsHeaders);
        }

        const duplicate = await env.DB.prepare(
          'SELECT id FROM d1_user WHERE lower(email)=? AND id<>? LIMIT 1'
        ).bind(email,row.user_id).first();
        if (duplicate) return jsonResponse({success:false,message:'This email is already used by another account.'},409,corsHeaders);

        const profileDuplicate = await env.DB.prepare(
          'SELECT id FROM d1_student WHERE lower(email)=? AND id<>? LIMIT 1'
        ).bind(email,row.id).first();
        if (profileDuplicate) return jsonResponse({success:false,message:'This email is already used by another student.'},409,corsHeaders);

        const now = new Date().toISOString();
        const address = b.address === undefined ? (row.address || JSON.stringify('')) : JSON.stringify(b.address);
        const profilePhoto = val('profilePhoto',row.profile_photo);
        const programId = val('programId',row.program_id) || null;
        const branchId = val('branchId',row.branch_id) || null;
        const departmentId = val('departmentId',row.department_id) || null;

        await env.DB.batch([
          env.DB.prepare(`UPDATE d1_student SET
            admission_number=?, university_registration_number=?, roll_number=?,
            name=?, email=?, phone=?, alternate_phone=?, profile_photo=?, photo=?,
            date_of_birth=?, gender=?, blood_group=?, nationality=?, category=?,
            address=?, city=?, district=?, state=?, pincode=?,
            father_name=?, mother_name=?, guardian_name=?, guardian_phone=?,
            guardian_email=?, guardian_occupation=?, program=?, branch=?,
            department_id=?, program_id=?, branch_id=?, university=?,
            admission_year=?, batch=?, admission_date=?, current_semester=?,
            section=?, student_status=?, status=?, identity_document=?,
            admission_document=?, updated_by=?, updated_at=?
            WHERE id=?`).bind(
              val('admissionNumber',row.admission_number),
              val('universityRegistrationNumber',row.university_registration_number),
              val('rollNumber',row.roll_number),
              name,email,phone,val('alternatePhone',row.alternate_phone),
              profilePhoto,profilePhoto,
              val('dateOfBirth',row.date_of_birth) || null,
              gender,val('bloodGroup',row.blood_group),
              val('nationality',row.nationality || 'Indian'),category,address,
              val('city',row.city),val('district',row.district),
              val('state',row.state || 'Odisha'),val('pincode',row.pincode),
              val('fatherName',row.father_name),val('motherName',row.mother_name),
              val('guardianName',row.guardian_name),val('guardianPhone',row.guardian_phone),
              val('guardianEmail',row.guardian_email),val('guardianOccupation',row.guardian_occupation),
              program,branch,departmentId,programId,branchId,
              val('university',row.university),
              admissionYear,batch,val('admissionDate',row.admission_date) || null,
              semester,val('section',row.section || 'A'),status,status,
              val('identityDocument',row.identity_document),
              val('admissionDocument',row.admission_document),
              u.userId,now,row.id
            ),
          env.DB.prepare(
            'UPDATE d1_user SET name=?,email=?,status=?,updated_at=? WHERE id=?'
          ).bind(name,email,status,now,row.user_id)
        ]);

        const fresh = await env.DB.prepare(
          'SELECT * FROM d1_student WHERE id=?'
        ).bind(row.id).first();
        return jsonResponse({
          success:true,message:'Student updated successfully.',
          student:studentSafe(fresh)
        },200,corsHeaders);
      }

      if(studentIdMatch && request.method==='GET') { const u=await verifyAuthToken(request.headers.get('Authorization'),env);if(!u)return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);if(!isPortalAdmin(u))return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);const r=await env.DB.prepare('SELECT * FROM d1_student WHERE id=? OR upper(student_id)=upper(?) OR admission_number=? OR roll_number=? LIMIT 1').bind(studentIdMatch[1],studentIdMatch[1],studentIdMatch[1],studentIdMatch[1]).first();return r?jsonResponse({success:true,student:studentSafe(r)},200,corsHeaders):jsonResponse({success:false,message:'Student not found.'},404,corsHeaders); }

      // Student's current-semester curriculum subjects (Cloudflare D1).
      if (path === '/api/students/me/subjects') {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        if (u.role !== 'STUDENT') {
          return jsonResponse({ success: false, message: 'Student access required.' }, 403, corsHeaders);
        }
        if (request.method !== 'GET') {
          return jsonResponse({ success: false, message: 'Method not allowed.' }, 405, corsHeaders);
        }

        const student = await env.DB.prepare(`
          SELECT st.id, st.program, st.branch, st.program_id, st.branch_id,
                 st.academic_year_id, st.semester_id, st.current_year,
                 st.current_semester, st.batch,
                 p.name AS program_name, br.name AS branch_name,
                 ay.name AS academic_year_name,
                 sem.id AS resolved_semester_id,
                 sem.semester_number AS resolved_semester_number
          FROM d1_student st
          LEFT JOIN d1_program p ON p.id = st.program_id
          LEFT JOIN d1_branch br ON br.id = st.branch_id
          LEFT JOIN d1_academic_year ay ON ay.id = st.academic_year_id
          LEFT JOIN d1_semester sem
            ON sem.id = st.semester_id
            OR (st.semester_id IS NULL
                AND sem.program_id = st.program_id
                AND (sem.branch_id = st.branch_id OR sem.branch_id IS NULL)
                AND sem.semester_number = st.current_semester
                AND (st.academic_year_id IS NULL OR sem.academic_year_id = st.academic_year_id))
          WHERE st.user_id = ?
          LIMIT 1
        `).bind(u.userId).first();

        if (!student) {
          return jsonResponse({ success: false, message: 'Student profile not found.' }, 404, corsHeaders);
        }

        let subjects = [];
        if (student.program_id && student.branch_id && student.resolved_semester_id) {
          const result = await env.DB.prepare(`
            SELECT s.id, s.subject_id AS subjectId,
                   s.subject_code AS subjectCode,
                   s.subject_name AS subjectName,
                   s.short_name AS shortName,
                   s.subject_type AS subjectType,
                   s.credits,
                   s.lecture_hours AS lectureHours,
                   s.tutorial_hours AS tutorialHours,
                   s.practical_hours AS practicalHours,
                   s.total_hours AS totalHours,
                   s.status,
                   ta.faculty_id AS facultyId,
                   f.name AS facultyName,
                   ta.id AS teachingAssignmentId
            FROM d1_subject s
            JOIN d1_teaching_assignment ta ON ta.id = (
              SELECT ta2.id
              FROM d1_teaching_assignment ta2
              WHERE ta2.subject_id = s.id
                AND ta2.program_id = ?
                AND ta2.branch_id = ?
                AND ta2.semester_id = ?
                AND ta2.status = 'ACTIVE'
                AND (? IS NULL OR ta2.academic_year_id = ?)
              ORDER BY ta2.created_at DESC
              LIMIT 1
            )
            LEFT JOIN d1_faculty f ON f.id = ta.faculty_id
            WHERE s.program_id = ?
              AND s.branch_id = ?
              AND (s.semester_id = ? OR s.semester_id IS NULL)
              AND s.status = 'ACTIVE'
            ORDER BY s.subject_code COLLATE NOCASE
          `).bind(
            student.program_id,
            student.branch_id,
            student.resolved_semester_id,
            student.academic_year_id,
            student.academic_year_id,
            student.program_id,
            student.branch_id,
            student.resolved_semester_id
          ).all();
          subjects = result.results || [];
        }

        const curriculum = student.program_id && student.branch_id && student.resolved_semester_id
          ? await env.DB.prepare(`
              SELECT curriculum_id, version
              FROM d1_curriculum
              WHERE program_id = ? AND branch_id = ? AND semester_id = ?
                AND status = 'ACTIVE'
              ORDER BY version DESC, updated_at DESC
              LIMIT 1
            `).bind(student.program_id, student.branch_id, student.resolved_semester_id).first()
          : null;

        return jsonResponse({
          success: true,
          academicContext: {
            program: student.program_name || student.program || 'B.Tech',
            branch: student.branch_name || student.branch || 'Engineering',
            currentSemester: student.resolved_semester_number || student.current_semester || 1,
            currentYear: student.current_year || 1,
            academicYear: student.academic_year_name || student.batch || '',
            curriculumId: curriculum?.curriculum_id || '',
            curriculumVersion: curriculum?.version || null
          },
          count: subjects.length,
          subjects,
          data: subjects
        }, 200, corsHeaders);
      }

      if(path==='/api/students/me/backlogs' || path==='/api/backlogs' || path.startsWith('/api/backlogs/')) {
        const u=await verifyAuthToken(request.headers.get('Authorization'),env);if(!u)return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if(path==='/api/backlogs' && request.method==='GET') { const q=url.searchParams,page=Math.max(1,Number(q.get('page')||1)||1),limit=Math.min(100,Math.max(1,Number(q.get('limit')||50)||50)),where=[],args=[];if(u.role==='STUDENT'){const st=await env.DB.prepare("SELECT id FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1").bind(u.userId).first();if(!st)return jsonResponse({success:false,message:'Student profile not found.'},404,corsHeaders);where.push('b.student_id=?');args.push(st.id);}else if(!isPortalAdmin(u))return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);else {for(const [k,c] of [['studentId','b.student_id'],['programId','b.program_id'],['branchId','b.branch_id'],['semesterId','b.semester_id'],['status','b.status']])if(q.get(k)){where.push(`${c}=?`);args.push(q.get(k).toUpperCase()===q.get(k)?q.get(k):q.get(k).toUpperCase());}}const clause=where.length?` WHERE ${where.join(' AND ')}`:'';const total=(await env.DB.prepare(`SELECT count(*) AS n FROM d1_backlog b${clause}`).bind(...args).first())?.n||0;const rows=await env.DB.prepare(`SELECT b.*,s.student_id AS student_code,s.name AS student_name,s.roll_number,sub.subject_code,sub.subject_name,sem.semester_number,e.exam_id FROM d1_backlog b JOIN d1_student s ON s.id=b.student_id LEFT JOIN d1_subject sub ON sub.id=b.subject_id LEFT JOIN d1_semester sem ON sem.id=b.semester_id LEFT JOIN d1_examination e ON e.id=b.examination_id${clause} ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();return jsonResponse({success:true,count:rows.results.length,total,page,totalPages:Math.ceil(total/limit)||1,data:rows.results},200,corsHeaders); }
        if(path==='/api/students/me/backlogs' && request.method==='GET') { const st=await env.DB.prepare("SELECT id FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1").bind(u.userId).first();if(!st)return jsonResponse({success:false,message:'Student profile not found.'},404,corsHeaders);const rows=await env.DB.prepare('SELECT b.*,sub.subject_code,sub.subject_name,sem.semester_number,e.exam_id FROM d1_backlog b LEFT JOIN d1_subject sub ON sub.id=b.subject_id LEFT JOIN d1_semester sem ON sem.id=b.semester_id LEFT JOIN d1_examination e ON e.id=b.examination_id WHERE b.student_id=? ORDER BY b.created_at DESC').bind(st.id).all();return jsonResponse({success:true,count:rows.results.length,data:rows.results},200,corsHeaders); }
        if(path==='/api/backlogs' && request.method==='POST'){if(!isPortalAdmin(u))return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);const b=await request.json(),required=['studentId','programId','branchId','academicYearId','semesterId','subjectId','examinationId'];if(required.some(k=>!String(b[k]||'').trim()))return jsonResponse({success:false,message:'Student, program, branch, academic year, semester, subject and examination are required.'},400,corsHeaders);const student=await env.DB.prepare('SELECT id,program_id,branch_id FROM d1_student WHERE id=? OR student_id=? LIMIT 1').bind(b.studentId,b.studentId).first();if(!student)return jsonResponse({success:false,message:'Student not found.'},400,corsHeaders);const ids={programId:b.programId,branchId:b.branchId,academicYearId:b.academicYearId,semesterId:b.semesterId,subjectId:b.subjectId,examinationId:b.examinationId};const tables={programId:'d1_program',branchId:'d1_branch',academicYearId:'d1_academic_year',semesterId:'d1_semester',subjectId:'d1_subject',examinationId:'d1_examination'};for(const [k,t] of Object.entries(tables)){const ref=await env.DB.prepare(`SELECT id FROM ${t} WHERE id=? OR ${k==='programId'?'program_id':k==='branchId'?'branch_id':k==='academicYearId'?'academic_year_id':k==='semesterId'?'semester_id':k==='subjectId'?'subject_id':'exam_id'}=? LIMIT 1`).bind(ids[k],ids[k]).first();if(!ref)return jsonResponse({success:false,message:`Selected ${k} was not found.`},400,corsHeaders);ids[k]=ref.id;}const duplicate=await env.DB.prepare('SELECT id FROM d1_backlog WHERE student_id=? AND subject_id=? LIMIT 1').bind(student.id,ids.subjectId).first();if(duplicate)return jsonResponse({success:false,message:'A backlog record already exists for this student and subject.'},409,corsHeaders);const id=crypto.randomUUID(),backlogId=`KISTBKL${crypto.randomUUID().slice(0,8).toUpperCase()}`,now=new Date().toISOString(),attempts=Math.max(1,Math.floor(Number(b.attempts||1))),backlogStatus=String(b.status||'ACTIVE').toUpperCase();if(!['ACTIVE','CLEARED','CANCELLED'].includes(backlogStatus))return jsonResponse({success:false,message:'Invalid backlog status.'},400,corsHeaders);await env.DB.prepare(`INSERT INTO d1_backlog (id,backlog_id,student_id,program_id,branch_id,academic_year_id,semester_id,subject_id,examination_id,reason,status,attempts,latest_attempt,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,backlogId,student.id,ids.programId,ids.branchId,ids.academicYearId,ids.semesterId,ids.subjectId,ids.examinationId,String(b.reason||'Failed to satisfy minimum passing marks / grade').slice(0,500),backlogStatus,attempts,attempts,now,now).run();return jsonResponse({success:true,message:'Backlog record created.',data:await env.DB.prepare('SELECT * FROM d1_backlog WHERE id=?').bind(id).first()},201,corsHeaders);}
        const bm=path.match(/^\/api\/backlogs\/([^/]+)$/);if(bm&&request.method==='PATCH'){if(!isPortalAdmin(u))return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);const old=await env.DB.prepare('SELECT * FROM d1_backlog WHERE id=? OR backlog_id=? LIMIT 1').bind(bm[1],bm[1]).first();if(!old)return jsonResponse({success:false,message:'Backlog record not found.'},404,corsHeaders);const b=await request.json(),status=String(b.status||old.status||'ACTIVE').toUpperCase();if(!['ACTIVE','CLEARED','CANCELLED'].includes(status))return jsonResponse({success:false,message:'Invalid backlog status.'},400,corsHeaders);const now=new Date().toISOString();await env.DB.prepare('UPDATE d1_backlog SET status=?,cleared_at=?,cleared_in_examination_id=?,updated_at=? WHERE id=?').bind(status,status==='CLEARED'?(b.clearedAt||now):null,status==='CLEARED'?(b.clearedInExaminationId||old.cleared_in_examination_id):null,now,old.id).run();return jsonResponse({success:true,message:'Backlog record updated.',data:await env.DB.prepare('SELECT * FROM d1_backlog WHERE id=?').bind(old.id).first()},200,corsHeaders);}
        return jsonResponse({success:false,message:'Route or method not found.'},404,corsHeaders);
      }

      const brandResponse = await handleBrandRoutes({
        request, env, path, corsHeaders, verifyAuthToken, jsonResponse
      });
      if (brandResponse) return brandResponse;

      const galleryResponse = await handleGalleryRoutes({
        request, env, path, corsHeaders, verifyAuthToken, jsonResponse
      });
      if (galleryResponse) return galleryResponse;

      const step6Response = await handleStep6({ request, env, path, url, corsHeaders, verifyAuthToken, jsonResponse });
      if (step6Response) return step6Response;

      const step7Response = await handleStep7({ request, env, path, url, corsHeaders, verifyAuthToken, jsonResponse });
      if (step7Response) return step7Response;

      const step8Response = await handleStep8({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step8Response) return step8Response;

      const step9Response = await handleStep9({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step9Response) return step9Response;

      const step10Response = await handleStep10({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step10Response) return step10Response;

      const step13Response = await handleStep13({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step13Response) return step13Response;

      const step14Response = await handleStep14({ request, env, path, corsHeaders, verifyAuthToken });
      if (step14Response) return step14Response;

      const step15Response = await handleStep15({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step15Response) return step15Response;

      const step11Response = await handleStep11({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step11Response) return step11Response;
      const step12Response = await handleStep12({ request, env, path, url, corsHeaders, verifyAuthToken });
      if (step12Response) return step12Response;

      // Owner-only settings, audit-log listing and CSV exports.
      if (path === '/api/owner/settings' && ['GET', 'PUT'].includes(request.method)) {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if (authUser.role !== 'OWNER') return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
        const fields={institutionName:['institution_name',200],affiliation:['affiliation',200],contactEmail:['contact_email',254],contactPhone:['contact_phone',30],academicSession:['academic_session',40]};
        if(request.method==='GET'){
          const {results=[]}=await env.DB.prepare('SELECT setting_key,setting_value FROM d1_portal_settings').all();
          const saved=Object.fromEntries(results.map(row=>[row.setting_key,row.setting_value]));
          return jsonResponse({success:true,data:{institutionName:saved.institution_name||'',affiliation:saved.affiliation||'',contactEmail:saved.contact_email||'',contactPhone:saved.contact_phone||'',academicSession:saved.academic_session||''}},200,corsHeaders);
        }
        const body=await request.json(),values=[];
        for(const [field,[key,max]] of Object.entries(fields)){
          const value=String(body[field]??'').trim();
          if(value.length>max)return jsonResponse({success:false,message:`Invalid ${field}.`},400,corsHeaders);
          if(field==='contactEmail'&&value&&!/^\S+@\S+\.\S+$/.test(value))return jsonResponse({success:false,message:'Enter a valid contact email address.'},400,corsHeaders);
          values.push([key,value]);
        }
        const now=new Date().toISOString();
        await env.DB.batch(values.map(([key,value])=>env.DB.prepare('INSERT INTO d1_portal_settings(setting_key,setting_value,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(key,value,authUser.userId,now)));
        return jsonResponse({success:true,message:'Portal settings updated.',data:body},200,corsHeaders);
      }
      if(path==='/api/owner/audit-logs'&&request.method==='GET'){
        const authUser=await verifyAuthToken(request.headers.get('Authorization'),env);
        if(!authUser)return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if(authUser.role!=='OWNER')return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
        const q=url.searchParams,page=Math.max(1,Number(q.get('page')||1)||1),limit=Math.min(100,Math.max(1,Number(q.get('limit')||25)||25)),where=[],args=[];
        if(q.get('module')){where.push('module=?');args.push(q.get('module').slice(0,80));}
        if(q.get('action')){where.push('action=?');args.push(q.get('action').slice(0,80));}
        if(q.get('actorRole')){where.push('actor_role=?');args.push(q.get('actorRole').toUpperCase().slice(0,40));}
        if(q.get('search')){where.push('(lower(log_id) LIKE ? OR lower(actor_name) LIKE ? OR lower(actor_user_id) LIKE ? OR lower(description) LIKE ? OR lower(entity_type) LIKE ? OR lower(entity_id) LIKE ?)');const term=`%${q.get('search').toLowerCase().slice(0,100)}%`;args.push(term,term,term,term,term,term);}
        const clause=where.length?` WHERE ${where.join(' AND ')}`:'';
        const total=Number((await env.DB.prepare(`SELECT COUNT(*) AS total FROM d1_audit_log${clause}`).bind(...args).first())?.total||0);
        const {results=[]}=await env.DB.prepare(`SELECT * FROM d1_audit_log${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();
        const data=results.map(row=>{let metadata={};try{metadata=row.metadata?JSON.parse(row.metadata):{};}catch(_){metadata={raw:row.metadata};}return {logId:row.log_id,createdAt:row.created_at,actorName:row.actor_name,actorUserId:row.actor_user_id,actorRole:row.actor_role,module:row.module,action:row.action,description:row.description,entityType:row.entity_type,entityId:row.entity_id,ipAddress:row.ip_address,userAgent:row.user_agent,metadata};});
        return jsonResponse({success:true,data,pagination:{page,limit,total,totalPages:Math.max(1,Math.ceil(total/limit))}},200,corsHeaders);
      }
      const ownerExportMatch=path.match(/^\/api\/owner\/export\/([a-z-]+)$/);
      if(ownerExportMatch&&request.method==='GET'){
        const authUser=await verifyAuthToken(request.headers.get('Authorization'),env);
        if(!authUser)return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if(authUser.role!=='OWNER')return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);
        const exports={
          students:['d1_student',['student_id','admission_number','roll_number','name','email','phone','program','branch','academic_year_id','current_semester','section','student_status','created_at']],
          faculty:['d1_faculty',['faculty_id','employee_id','name','email','phone','designation','department','branch','status','created_at']],
          attendance:['d1_attendance',['attendance_id','student_id','faculty_id','subject_id','academic_year_id','semester_id','attendance_date','status','remarks','created_at']],
          results:['d1_semester_result',['result_id','student_id','academic_year_id','semester_id','examination_id','total_credits','earned_credits','total_marks','maximum_marks','percentage','sgpa','result_status','publication_status','published_at']],
          library:['d1_library_transaction',['transaction_id','book_id','user_id','student_id','faculty_id','issue_date','due_date','return_date','fine_amount','fine_paid','status']],
          placements:['d1_placement_application',['application_id','drive_id','student_id','user_id','status','resume_url','remarks','applied_at']],
          scholarships:['d1_scholarship_application',['application_id','scholarship_id','student_id','user_id','status','remarks','reviewed_by','submitted_at','reviewed_at']],
          events:['d1_event_registration',['registration_id','event_id','user_id','student_id','faculty_id','role','status','registered_at']],
          'audit-logs':['d1_audit_log',['log_id','actor_user_id','actor_role','actor_name','action','module','entity_type','entity_id','description','ip_address','user_agent','metadata','created_at']]
        };
        const dataset=ownerExportMatch[1],config=exports[dataset];
        if(!config)return jsonResponse({success:false,message:'Unknown export dataset.'},404,corsHeaders);
        const [table,columns]=config;
        const {results=[]}=await env.DB.prepare(`SELECT ${columns.join(',')} FROM ${table} ORDER BY created_at DESC LIMIT 10000`).all();
        const cell=value=>{let text=value==null?'':(typeof value==='object'?JSON.stringify(value):String(value));if(/^[=+\-@\t\r]/.test(text))text="'"+text;return `"${text.replace(/"/g,'""')}"`;};
        const csv=[columns.join(','),...results.map(row=>columns.map(column=>cell(row[column])).join(','))].join('\r\n');
        const headers=applySecurityHeaders(corsHeaders);headers.set('Content-Type','text/csv; charset=utf-8');
        headers.set('Content-Disposition',`attachment; filename="kist-${dataset}-${new Date().toISOString().slice(0,10)}.csv"`);headers.set('Cache-Control','private, no-store');
        return new Response('\uFEFF'+csv,{status:200,headers});
      }

      // 5. Google Drive Academic Files API (real OAuth-backed upload/download)
      if (path === '/api/drive/upload' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser || !['OWNER', 'ADMIN', 'FACULTY', 'TEACHER'].includes(authUser.role)) {
          return jsonResponse({ success: false, message: 'Unauthorized.' }, 403, corsHeaders);
        }

        const form = await request.formData();
        const file = form.get('file');
        const title = String(form.get('title') || file?.name || '').trim();
        const description = String(form.get('description') || '');
        const subjectId = String(form.get('subjectId') || '');
        const course = String(form.get('course') || 'B.Tech');
        const branch = String(form.get('branch') || 'CSE');
        const semester = Number.parseInt(String(form.get('semester') || '1'), 10);

        if (!file || typeof file.arrayBuffer !== 'function' || !title) {
          return jsonResponse({ success: false, message: 'A file and title are required.' }, 400, corsHeaders);
        }
        if (file.size <= 0 || file.size > 25 * 1024 * 1024) {
          return jsonResponse({ success: false, message: 'File must be between 1 byte and 25 MB.' }, 413, corsHeaders);
        }
        if (!Number.isInteger(semester) || semester < 1 || semester > 12) {
          return jsonResponse({ success: false, message: 'Invalid semester.' }, 400, corsHeaders);
        }

        const accessToken = await getGoogleDriveAccessToken(env);
        const metadata = {
          name: String(file.name || title).slice(0, 180),
          mimeType: file.type || 'application/octet-stream',
        };
        if (env.GOOGLE_DRIVE_FOLDER_ID) metadata.parents = [env.GOOGLE_DRIVE_FOLDER_ID];

        const multipart = new FormData();
        multipart.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' }));
        multipart.append('file', file, metadata.name);

        const driveResponse = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',
          { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: multipart }
        );
        if (!driveResponse.ok) {
          return jsonResponse({ success: false, message: 'Google Drive upload failed. Check Drive API credentials and folder access.' }, 502, corsHeaders);
        }

        const driveFile = await driveResponse.json();
        if (!driveFile.id) {
          return jsonResponse({ success: false, message: 'Google Drive did not return a file ID.' }, 502, corsHeaders);
        }

        const materialId = `mat_${crypto.randomUUID()}`;
        const viewLink = driveFile.webViewLink || `https://drive.google.com/file/d/${driveFile.id}/view`;
        await env.DB.prepare(
          `INSERT INTO study_materials
           (id, title, description, subject_id, course, branch, semester, drive_file_id,
            drive_web_view_link, file_name, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          materialId, title, description, subjectId || null, course, branch, semester,
          driveFile.id, viewLink, driveFile.name || file.name,
          driveFile.mimeType || file.type || 'application/octet-stream',
          Number(driveFile.size || file.size), authUser.userId
        ).run();

        return jsonResponse({
          success: true,
          message: 'File uploaded to Google Drive and registered in D1.',
          file: { id: materialId, driveFileId: driveFile.id, name: driveFile.name, mimeType: driveFile.mimeType, size: Number(driveFile.size || file.size), webViewLink: viewLink }
        }, 201, corsHeaders);
      }

      const driveDownloadMatch = path.match(/^\/api\/drive\/files\/([A-Za-z0-9_-]+)\/download$/);
      if (driveDownloadMatch && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        if (!['OWNER', 'ADMIN', 'FACULTY', 'TEACHER', 'STUDENT'].includes(authUser.role)) {
          return jsonResponse({ success: false, message: 'You do not have permission to download files.' }, 403, corsHeaders);
        }

        const driveFileId = driveDownloadMatch[1];
        const material = await env.DB.prepare(
          'SELECT id, file_name, mime_type, course, branch, semester FROM study_materials WHERE drive_file_id = ? LIMIT 1'
        ).bind(driveFileId).first();
        if (!material) return jsonResponse({ success: false, message: 'File not found.' }, 404, corsHeaders);
        if (authUser.role === 'STUDENT') {
          const student = await env.DB.prepare(
            `SELECT program AS course, branch, current_semester AS semester
             FROM d1_student
             WHERE user_id = ? AND status = 'ACTIVE' AND student_status = 'ACTIVE'
             LIMIT 1`
          ).bind(authUser.userId).first();
          if (!student || (material.course && student.course !== material.course) ||
              (material.branch && student.branch !== material.branch) ||
              (material.semester && Number(student.semester) !== Number(material.semester))) {
            return jsonResponse({ success: false, message: 'You do not have access to this file.' }, 403, corsHeaders);
          }
        }

        const accessToken = await getGoogleDriveAccessToken(env);
        const fileResponse = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!fileResponse.ok) return jsonResponse({ success: false, message: 'Unable to retrieve file from Google Drive.' }, 502, corsHeaders);

        const headers = applySecurityHeaders(corsHeaders);
        headers.set('Content-Type', material.mime_type || 'application/octet-stream');
        headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(material.file_name || 'download')}`);
        headers.set('Cache-Control', 'private, no-store');
        return new Response(fileResponse.body, { status: 200, headers });
      }

      if (path === '/api/drive/files' && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);
        if (!['OWNER', 'ADMIN', 'FACULTY', 'TEACHER', 'STUDENT'].includes(authUser.role)) {
          return jsonResponse({ success: false, message: 'You do not have permission to view files.' }, 403, corsHeaders);
        }

        let query = 'SELECT id, title, description, subject_id, course, branch, semester, drive_file_id, file_name, mime_type, file_size, uploaded_by, created_at FROM study_materials';
        let params = [];
        if (authUser.role === 'STUDENT') {
          const student = await env.DB.prepare(
            `SELECT program AS course, branch, current_semester AS semester
             FROM d1_student
             WHERE user_id = ? AND status = 'ACTIVE' AND student_status = 'ACTIVE'
             LIMIT 1`
          ).bind(authUser.userId).first();
          if (!student) return jsonResponse({ success: false, message: 'Student profile not found.' }, 403, corsHeaders);
          query += ' WHERE (course IS NULL OR course = ?) AND (branch IS NULL OR branch = ?) AND (semester IS NULL OR semester = ?)';
          params = [student.course, student.branch, student.semester];
        }
        query += ' ORDER BY created_at DESC LIMIT 100';
        const { results } = await env.DB.prepare(query).bind(...params).all();
        return jsonResponse({ success: true, files: results || [] }, 200, corsHeaders);
      }

      if (path === '/api/drive/files' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser || !['OWNER', 'ADMIN'].includes(authUser.role)) {
          return jsonResponse({ success: false, message: 'Unauthorized (Admin required).' }, 403, corsHeaders);
        }

        const body = await request.json();
        const { title, description, subjectId, course, branch, semester, driveUrl, fileName, mimeType, fileSize } = body;

        const fileId = extractGoogleDriveFileId(driveUrl);
        if (!fileId) {
          return jsonResponse({ success: false, message: 'Invalid Google Drive link.' }, 400, corsHeaders);
        }

        if (typeof title !== 'string' || !title.trim()) {
          return jsonResponse({ success: false, message: 'A title is required.' }, 400, corsHeaders);
        }
        const semesterNumber = Number.parseInt(String(semester || '1'), 10);
        if (!Number.isInteger(semesterNumber) || semesterNumber < 1 || semesterNumber > 12) {
          return jsonResponse({ success: false, message: 'Invalid semester.' }, 400, corsHeaders);
        }

        // Confirm the supplied Drive ID belongs to a file the configured OAuth
        // account can access. Client-provided filename/size/MIME are not trusted.
        const accessToken = await getGoogleDriveAccessToken(env);
        const driveMetaResponse = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink,trashed`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!driveMetaResponse.ok) {
          return jsonResponse({ success: false, message: 'Google Drive file could not be verified. Check file ID and OAuth account access.' }, 400, corsHeaders);
        }
        const driveMeta = await driveMetaResponse.json();
        if (driveMeta.trashed || !driveMeta.id) {
          return jsonResponse({ success: false, message: 'The Google Drive file is unavailable.' }, 404, corsHeaders);
        }

        const materialId = `mat_${crypto.randomUUID()}`;
        const webViewLink = driveMeta.webViewLink || `https://drive.google.com/file/d/${driveMeta.id}/view`;
        await env.DB.prepare(
          `INSERT INTO study_materials (id, title, description, subject_id, course, branch, semester, drive_file_id, drive_web_view_link, file_name, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          materialId, title.trim(), description || '', subjectId || null,
          course || 'B.Tech', branch || 'CSE', semesterNumber,
          driveMeta.id, webViewLink, driveMeta.name || fileName || 'Document',
          driveMeta.mimeType || mimeType || 'application/octet-stream',
          Number(driveMeta.size || fileSize || 0), authUser.userId
        ).run();

        return jsonResponse({ success: true, message: 'Verified Google Drive file registered in D1.', fileId: driveMeta.id, materialId }, 201, corsHeaders);
      }

      // 5. Safe legacy archive import. This preserves raw source documents in D1;
      // it does not make an unported module production-ready by itself.
      if (path === '/api/admin/migration/import' && request.method === 'POST') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser || authUser.role !== 'OWNER') {
          return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
        }
        const body = await request.json();
        const allowedModels = new Set([
          'AcademicYear','AdmissionApplication','Assignment','AssignmentSubmission','Attendance','AuditLog',
          'Backlog','Branch','BrandSetting','CampusEvent','ChatMessage','Conversation','CumulativeResult',
          'Curriculum','Department','DeviceToken','Discussion','DiscussionMessage','EventRegistration','ExamRoom',
          'ExamSchedule','Examination','Faculty','Internship','LibraryBook','LibraryTransaction','Marks','Message',
          'Notice','NoticeRead','Notification','PasswordResetToken','PlacementApplication','PlacementDrive','Program',
          'Project','Scholarship','ScholarshipApplication','Semester','SemesterResult','Student','StudyMaterial',
          'Subject','Syllabus','TeachingAssignment','User'
        ]);
        const modelName = String(body.modelName || '');
        const records = body.records;
        if (!allowedModels.has(modelName) || !Array.isArray(records) || records.length < 1 || records.length > 100) {
          return jsonResponse({ success: false, message: 'Provide a supported modelName and 1–100 records per batch.' }, 400, corsHeaders);
        }
        const runId = String(body.runId || crypto.randomUUID());
        await env.DB.prepare(
          `INSERT OR IGNORE INTO legacy_import_runs (id, source_system, status, notes) VALUES (?, 'legacy_mongodb_export', 'STARTED', 'Owner-authorized, batched JSON archive import')`
        ).bind(runId).run();
        let inserted = 0;
        let skipped = 0;
        for (const record of records) {
          if (!record || typeof record !== 'object' || Array.isArray(record)) { skipped++; continue; }
          const sourceId = String(record._id ?? record.id ?? '').trim();
          if (!sourceId || sourceId.length > 256) { skipped++; continue; }
          const payload = JSON.stringify(record);
          if (payload.length > 900000) { skipped++; continue; }
          const result = await env.DB.prepare(
            `INSERT OR IGNORE INTO legacy_import_records (id, import_run_id, source_model, source_id, payload_json, source_created_at, source_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            crypto.randomUUID(), runId, modelName, sourceId, payload,
            record.createdAt ? String(record.createdAt) : (record.created_at ? String(record.created_at) : null),
            record.updatedAt ? String(record.updatedAt) : (record.updated_at ? String(record.updated_at) : null)
          ).run();
          const changes = Number(result.meta?.changes || 0);
          if (changes > 0) inserted += changes; else skipped++;
        }
        await env.DB.prepare(
          `UPDATE legacy_import_runs SET source_record_count = source_record_count + ?, imported_record_count = imported_record_count + ?, error_count = error_count + ? WHERE id = ?`
        ).bind(records.length, inserted, skipped, runId).run();
        return jsonResponse({ success: true, runId, modelName, received: records.length, inserted, skipped, message: 'Raw legacy records archived in D1. Feature normalization and route cutover remain separate steps.' }, 200, corsHeaders);
      }

      if (path === '/api/admin/migration/runs' && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser || authUser.role !== 'OWNER') return jsonResponse({ success: false, message: 'Owner authorization required.' }, 403, corsHeaders);
        const { results } = await env.DB.prepare('SELECT * FROM legacy_import_runs ORDER BY started_at DESC LIMIT 100').all();
        return jsonResponse({ success: true, runs: results || [] }, 200, corsHeaders);
      }

      // 6. SOC & IT Support Endpoints
      if (path === '/api/soc/overview' && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser || !['OWNER', 'ADMIN', 'SECURITY_ANALYST'].includes(authUser.role)) {
          return jsonResponse({ success: false, message: 'Unauthorized SOC access.' }, 403, corsHeaders);
        }

        const failedLogins = await env.DB.prepare("SELECT count(*) as cnt FROM login_attempts WHERE success = 0").first();
        const alerts = await env.DB.prepare("SELECT * FROM security_alerts ORDER BY first_seen DESC LIMIT 20").all();

        return jsonResponse({ success: true, failedLoginsCount: failedLogins ? failedLogins.cnt : 0, alerts: alerts.results || [] }, 200, corsHeaders);
      }

      if (path === '/api/support/tickets' && request.method === 'GET') {
        const authUser = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!authUser) return jsonResponse({ success: false, message: 'Unauthorized.' }, 401, corsHeaders);

        let query = 'SELECT * FROM support_tickets';
        let params = [];
        if (!['OWNER', 'ADMIN', 'SUPPORT_STAFF'].includes(authUser.role)) {
          query += ' WHERE user_id = ?';
          params = [authUser.userId];
        }
        query += ' ORDER BY created_at DESC';

        const { results } = await env.DB.prepare(query).bind(...params).all();
        return jsonResponse({ success: true, tickets: results || [] }, 200, corsHeaders);
      }



      // Faculty: canonical D1 persistence.
      if (path === '/api/faculty' || path.startsWith('/api/faculty/')) {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);
        if (!isPortalAdmin(u)) return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);
        const parseFacultyJson = (v, fallback) => {
          if (v == null || v === '') return fallback;
          try { return JSON.parse(v); } catch { return v; }
        };
        const facultySafe = r => r ? ({
          id:r.id, _id:r.id, userId:r.user_id, facultyId:r.faculty_id,
          employeeId:r.employee_id, name:r.name, profilePhoto:r.profile_photo,
          dateOfBirth:r.date_of_birth, gender:r.gender, bloodGroup:r.blood_group,
          nationality:r.nationality, email:r.email, phone:r.phone,
          alternatePhone:r.alternate_phone, address:parseFacultyJson(r.address,''),
          city:r.city, district:r.district, state:r.state, pincode:r.pincode,
          designation:r.designation, department:r.department, branch:r.branch,
          programId:r.program_id, departmentId:r.department_id, branchId:r.branch_id,
          semesterId:r.semester_id, qualification:r.qualification,
          specialization:r.specialization, experience:r.experience,
          previousInstitution:r.previous_institution, joiningDate:r.joining_date,
          employmentType:r.employment_type, facultyType:r.faculty_type,
          teachingPrograms:parseFacultyJson(r.teaching_programs,[]),
          teachingBranches:parseFacultyJson(r.teaching_branches,[]),
          academicYear:r.academic_year, assignedSubjects:parseFacultyJson(r.assigned_subjects,[]),
          assignedClasses:parseFacultyJson(r.assigned_classes,[]), status:r.status,
          createdAt:r.created_at, updatedAt:r.updated_at
        }) : null;
        const facultyMatch = path.match(/^\/api\/faculty\/([^/]+)(?:\/(status|reset-password))?$/);
        if (path === '/api/faculty/stats' && request.method === 'GET') {
          const stats = await env.DB.prepare("SELECT count(*) total, sum(CASE WHEN status='ACTIVE' THEN 1 ELSE 0 END) active, sum(CASE WHEN status='INACTIVE' THEN 1 ELSE 0 END) inactive, sum(CASE WHEN status='SUSPENDED' THEN 1 ELSE 0 END) suspended FROM d1_faculty").first();
          return jsonResponse({success:true,stats:{total:stats?.total||0,active:stats?.active||0,inactive:stats?.inactive||0,suspended:stats?.suspended||0}},200,corsHeaders);
        }
        if (path === '/api/faculty' && request.method === 'GET') {
          const q=url.searchParams, page=Math.max(1,Number(q.get('page')||1)||1), limit=Math.min(100,Math.max(1,Number(q.get('limit')||50)||50)), where=[], args=[];
          const filters=[['department','department'],['branch','branch'],['designation','designation'],['employmentType','employment_type'],['facultyType','faculty_type'],['status','status'],['academicYear','academic_year']];
          for (const [key,col] of filters) if(q.get(key)){where.push(`${col}=?`);args.push(q.get(key));}
          if(q.get('search')){where.push('(lower(name) LIKE ? OR lower(email) LIKE ? OR upper(faculty_id) LIKE ? OR lower(employee_id) LIKE ? OR lower(phone) LIKE ? OR lower(designation) LIKE ?)');const v='%'+q.get('search').trim().toLowerCase()+'%';args.push(v,v,v,v,v,v);}
          const clause=where.length?' WHERE '+where.join(' AND '):'';
          const total=(await env.DB.prepare(`SELECT count(*) n FROM d1_faculty${clause}`).bind(...args).first())?.n||0;
          const rows=await env.DB.prepare(`SELECT * FROM d1_faculty${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args,limit,(page-1)*limit).all();
          return jsonResponse({success:true,faculty:(rows.results||[]).map(facultySafe),total,page,totalPages:Math.ceil(total/limit)||1},200,corsHeaders);
        }
        if (path === '/api/faculty' && request.method === 'POST') {
          const b=await request.json(), name=String(b.name||'').trim(), email=String(b.email||'').trim().toLowerCase(), phone=String(b.phone||'').trim(), designation=String(b.designation||'').trim(), department=String(b.department||'').trim(), qualification=String(b.qualification||'').trim();
          if(!name||name.length>120||!/^\S+@\S+\.\S+$/.test(email)||!phone||!designation||!department||!qualification) return jsonResponse({success:false,message:'Name, valid email, phone, designation, department and qualification are required.'},400,corsHeaders);
          const duplicate=await env.DB.prepare('SELECT id FROM d1_user WHERE lower(email)=?').bind(email).first();
          if(duplicate) return jsonResponse({success:false,message:'An account with this email already exists.'},409,corsHeaders);
          const departmentRow = b.departmentId
            ? await env.DB.prepare('SELECT id,name FROM d1_department WHERE id=? OR department_id=? LIMIT 1').bind(String(b.departmentId),String(b.departmentId)).first()
            : null;
          if (b.departmentId && (!departmentRow || departmentRow.name !== department)) {
            return jsonResponse({success:false,message:'Selected department is invalid or does not match its name.'},400,corsHeaders);
          }
          const now=new Date().toISOString(), uid=crypto.randomUUID(), fid=crypto.randomUUID(), facultyId=String(b.facultyId||`KISTFAC${new Date().getFullYear()}${crypto.randomUUID().slice(0,6).toUpperCase()}`).trim().toUpperCase(), temporaryPassword=String(b.password||`Kist@${crypto.randomUUID()}`);
          if(temporaryPassword.length<8||temporaryPassword.length>128) return jsonResponse({success:false,message:'Password must contain 8–128 characters.'},400,corsHeaders);
          const old=await env.DB.prepare('SELECT id FROM d1_faculty WHERE upper(faculty_id)=upper(?) OR lower(email)=?').bind(facultyId,email).first();
          if(old) return jsonResponse({success:false,message:'Faculty ID or email already exists.'},409,corsHeaders);
          const hash=await bcrypt.hash(temporaryPassword,12);
          const data={id:fid,user_id:uid,faculty_id:facultyId,employee_id:String(b.employeeId||''),name,profile_photo:String(b.profilePhoto||''),date_of_birth:b.dateOfBirth||null,gender:String(b.gender||'MALE').toUpperCase(),blood_group:String(b.bloodGroup||''),nationality:String(b.nationality||'Indian'),email,phone,alternate_phone:String(b.alternatePhone||''),address:JSON.stringify(String(b.address||'')),city:String(b.city||''),district:String(b.district||''),state:String(b.state||'Odisha'),pincode:String(b.pincode||''),designation,department,department_id:departmentRow ? departmentRow.id : null,branch:String(b.branch||''),qualification,specialization:String(b.specialization||''),experience:String(b.experience||''),previous_institution:String(b.previousInstitution||''),joining_date:b.joiningDate||null,employment_type:String(b.employmentType||'Full Time'),faculty_type:String(b.facultyType||'Teaching Faculty'),teaching_programs:JSON.stringify(Array.isArray(b.teachingPrograms)?b.teachingPrograms:[]),teaching_branches:JSON.stringify(Array.isArray(b.teachingBranches)?b.teachingBranches:[]),academic_year:String(b.academicYear||'2026-2027'),status:String(b.status||'ACTIVE').toUpperCase(),created_by:u.userId,updated_by:u.userId,created_at:now,updated_at:now};
          if(!['MALE','FEMALE','OTHER'].includes(data.gender)||!['ACTIVE','INACTIVE','SUSPENDED','RETIRED','RESIGNED'].includes(data.status)) return jsonResponse({success:false,message:'Invalid faculty gender or status.'},400,corsHeaders);
          const cols=Object.keys(data);
          await env.DB.batch([
            env.DB.prepare("INSERT INTO d1_user (id,user_id,name,email,password_hash,role,status,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,'TEACHER',?,1,?,?)").bind(uid,facultyId,name,email,hash,data.status,now,now),
            env.DB.prepare(`INSERT INTO d1_faculty (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).bind(...Object.values(data))
          ]);
          const fresh=await env.DB.prepare('SELECT * FROM d1_faculty WHERE id=?').bind(fid).first();
          return jsonResponse({success:true,message:'Faculty account and profile created.',account:{facultyId,email,temporaryPassword},faculty:facultySafe(fresh),credentials:{userId:facultyId,mustChangePassword:true}},201,corsHeaders);
        }
        if (facultyMatch) {
          const key=decodeURIComponent(facultyMatch[1]), action=facultyMatch[2];
          const row=await env.DB.prepare('SELECT * FROM d1_faculty WHERE id=? OR upper(faculty_id)=upper(?) LIMIT 1').bind(key,key).first();
          if(!row) return jsonResponse({success:false,message:'Faculty not found.'},404,corsHeaders);
          if(action==='status' && request.method==='PATCH') {
            const b=await request.json(), status=String(b.status||'').toUpperCase();
            if(!['ACTIVE','INACTIVE','SUSPENDED','RETIRED','RESIGNED'].includes(status)) return jsonResponse({success:false,message:'Invalid faculty status.'},400,corsHeaders);
            const now=new Date().toISOString();
            const results = await env.DB.batch([
              env.DB.prepare('UPDATE d1_faculty SET status=?,updated_by=?,updated_at=? WHERE id=?').bind(status,u.userId,now,row.id),
              env.DB.prepare('UPDATE d1_user SET status=?,updated_at=? WHERE id=?').bind(status,now,row.user_id),
              env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,row.user_id),
              env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,user_agent,details_json) VALUES (?,?,?,?,?,?)').bind(
                crypto.randomUUID(),row.user_id,'FACULTY_STATUS_CHANGED',
                request.headers.get('cf-connecting-ip'),
                request.headers.get('user-agent'),
                JSON.stringify({actorUserId:u.userId,status})
              )
            ]);
            if (!Number(results?.[0]?.meta?.changes || 0)) {
              return jsonResponse({success:false,message:'Faculty status could not be updated.'},404,corsHeaders);
            }
            return jsonResponse({success:true,message:'Faculty status updated. Previous sessions have been revoked.'},200,corsHeaders);
          }
          if(action==='reset-password' && request.method==='POST') {
            const b=await request.json(), temporaryPassword=String(b.password||`Kist@${crypto.randomUUID()}`);
            if(temporaryPassword.length<8||temporaryPassword.length>128) return jsonResponse({success:false,message:'Password must contain 8–128 characters.'},400,corsHeaders);
            const hash=await bcrypt.hash(temporaryPassword,12), now=new Date().toISOString();
            const results=await env.DB.batch([
              env.DB.prepare('UPDATE d1_user SET password_hash=?,password_changed_at=?,must_change_password=1,updated_at=? WHERE id=?').bind(hash,now,now,row.user_id),
              env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,row.user_id),
              env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,user_agent,details_json) VALUES (?,?,?,?,?,?)').bind(
                crypto.randomUUID(),row.user_id,'FACULTY_PASSWORD_RESET',
                request.headers.get('cf-connecting-ip'),
                request.headers.get('user-agent'),
                JSON.stringify({actorUserId:u.userId,method:b.password?'CUSTOM':'GENERATED',mustChangePassword:true})
              )
            ]);
            if(!Number(results?.[0]?.meta?.changes||0)) return jsonResponse({success:false,message:'Faculty account could not be updated.'},404,corsHeaders);
            return jsonResponse({success:true,message:'Faculty password reset successfully. Previous sessions have been revoked.',temporaryPassword},200,corsHeaders);
          }
          if(request.method==='GET') return jsonResponse({success:true,faculty:facultySafe(row)},200,corsHeaders);
          if(request.method==='PUT') {
            const b=await request.json(), email=String(b.email===undefined?row.email:b.email).trim().toLowerCase(), name=String(b.name===undefined?row.name:b.name).trim(), phone=String(b.phone===undefined?row.phone:b.phone).trim();
            if(!name||!/^\S+@\S+\.\S+$/.test(email)||!phone) return jsonResponse({success:false,message:'Valid name, email and phone are required.'},400,corsHeaders);
            const duplicate=await env.DB.prepare('SELECT id FROM d1_user WHERE lower(email)=? AND id<>?').bind(email,row.user_id).first();
            if(duplicate) return jsonResponse({success:false,message:'Another account already uses this email.'},409,corsHeaders);
            const nextDepartment = String(b.department===undefined?row.department:b.department).trim();
            const departmentRow = b.departmentId
              ? await env.DB.prepare('SELECT id,name FROM d1_department WHERE id=? OR department_id=? LIMIT 1').bind(String(b.departmentId),String(b.departmentId)).first()
              : null;
            if (b.departmentId && (!departmentRow || departmentRow.name !== nextDepartment)) {
              return jsonResponse({success:false,message:'Selected department is invalid or does not match its name.'},400,corsHeaders);
            }
            const departmentId = b.departmentId ? departmentRow.id : (nextDepartment === row.department ? row.department_id : null);
            const fields={name,email,phone,employee_id:b.employeeId??row.employee_id,profile_photo:b.profilePhoto??row.profile_photo,date_of_birth:b.dateOfBirth===undefined?row.date_of_birth:(b.dateOfBirth||null),gender:String(b.gender??row.gender).toUpperCase(),blood_group:b.bloodGroup??row.blood_group,nationality:b.nationality??row.nationality,alternate_phone:b.alternatePhone??row.alternate_phone,address:JSON.stringify(String(b.address===undefined?parseFacultyJson(row.address,''):b.address)),city:b.city??row.city,district:b.district??row.district,state:b.state??row.state,pincode:b.pincode??row.pincode,designation:b.designation??row.designation,department:nextDepartment,department_id:departmentId,branch:b.branch??row.branch,qualification:b.qualification??row.qualification,specialization:b.specialization??row.specialization,experience:b.experience??row.experience,previous_institution:b.previousInstitution??row.previous_institution,joining_date:b.joiningDate===undefined?row.joining_date:(b.joiningDate||null),employment_type:b.employmentType??row.employment_type,faculty_type:b.facultyType??row.faculty_type,teaching_programs:JSON.stringify(Array.isArray(b.teachingPrograms)?b.teachingPrograms:parseFacultyJson(row.teaching_programs,[])),teaching_branches:JSON.stringify(Array.isArray(b.teachingBranches)?b.teachingBranches:parseFacultyJson(row.teaching_branches,[])),academic_year:b.academicYear??row.academic_year,status:String(b.status??row.status).toUpperCase(),updated_by:u.userId,updated_at:new Date().toISOString()};
            if(!['MALE','FEMALE','OTHER'].includes(fields.gender)||!['ACTIVE','INACTIVE','SUSPENDED','RETIRED','RESIGNED'].includes(fields.status)) return jsonResponse({success:false,message:'Invalid faculty gender or status.'},400,corsHeaders);
            const sets=Object.keys(fields).map(k=>`${k}=?`);
            const statements = [
              env.DB.prepare(`UPDATE d1_faculty SET ${sets.join(',')} WHERE id=?`).bind(...Object.values(fields),row.id),
              env.DB.prepare('UPDATE d1_user SET name=?,email=?,status=?,updated_at=? WHERE id=?').bind(name,email,fields.status,fields.updated_at,row.user_id)
            ];
            if (fields.status !== row.status) {
              statements.push(
                env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(fields.updated_at,row.user_id),
                env.DB.prepare('INSERT INTO auth_security_events (id,user_id,event_type,ip_address,user_agent,details_json) VALUES (?,?,?,?,?,?)').bind(
                  crypto.randomUUID(),row.user_id,'FACULTY_STATUS_CHANGED',
                  request.headers.get('cf-connecting-ip'),
                  request.headers.get('user-agent'),
                  JSON.stringify({actorUserId:u.userId,status:fields.status,source:'PROFILE_UPDATE'})
                )
              );
            }
            await env.DB.batch(statements);
            const fresh=await env.DB.prepare('SELECT * FROM d1_faculty WHERE id=?').bind(row.id).first();
            return jsonResponse({success:true,message:'Faculty profile updated.',faculty:facultySafe(fresh)},200,corsHeaders);
          }
        }
      }

      // Events: D1 persistence and student/teacher registrations.
      if (
        path === '/api/events' ||
        path === '/api/events/stats' ||
        path === '/api/events/registrations/me' ||
        /^\/api\/events\/[^/]+\/registrations$/.test(path) ||
        /^\/api\/events\/[^/]+\/register$/.test(path) ||
        /^\/api\/events\/registrations\/[^/]+\/cancel$/.test(path)
      ) {
        const u = await verifyAuthToken(request.headers.get('Authorization'), env);
        if (!u) return jsonResponse({success:false,message:'Unauthorized.'},401,corsHeaders);

        const registerMatch = path.match(/^\/api\/events\/([^/]+)\/register$/);
        const cancelMatch = path.match(/^\/api\/events\/registrations\/([^/]+)\/cancel$/);
        const adminRegistrationsMatch = path.match(/^\/api\/events\/([^/]+)\/registrations$/);

        // Student/Teacher: register for an event.
        if (registerMatch && request.method === 'POST') {
          if (!['STUDENT','TEACHER'].includes(u.role)) {
            return jsonResponse({success:false,message:'Only students and teachers can register for events.'},403,corsHeaders);
          }

          const eventId = decodeURIComponent(registerMatch[1]);
          const existing = await env.DB.prepare(
            "SELECT registration_id,status FROM d1_event_registration WHERE event_id=? AND user_id=?"
          ).bind(eventId,u.userId).first();

          if (existing && existing.status === 'REGISTERED') {
            return jsonResponse({success:false,message:'You are already registered for this event.',registrationId:existing.registration_id},409,corsHeaders);
          }

          const event = await env.DB.prepare(
            'SELECT event_id,status,registration_deadline,capacity,registered_count FROM d1_campus_event WHERE event_id=?'
          ).bind(eventId).first();

          if (!event) return jsonResponse({success:false,message:'Event not found.'},404,corsHeaders);
          if (event.status !== 'UPCOMING') return jsonResponse({success:false,message:'Registration is not open for this event.'},409,corsHeaders);
          if (String(event.registration_deadline || '').slice(0,10) < new Date().toISOString().slice(0,10)) {
            return jsonResponse({success:false,message:'The registration deadline has passed.'},409,corsHeaders);
          }
          if (Number(event.registered_count || 0) >= Number(event.capacity || 0)) {
            return jsonResponse({success:false,message:'This event is full.'},409,corsHeaders);
          }

          const profile = u.role === 'STUDENT'
            ? await env.DB.prepare('SELECT id FROM d1_student WHERE user_id=?').bind(u.userId).first()
            : await env.DB.prepare('SELECT id FROM d1_faculty WHERE user_id=?').bind(u.userId).first();

          if (!profile?.id) {
            return jsonResponse({
              success:false,
              message:'Your student/faculty profile is not available. Contact the administration.'
            },403,corsHeaders);
          }

          const id = crypto.randomUUID();
          const registrationId = 'KISTREG' + crypto.randomUUID().slice(0,10).toUpperCase();
          const now = new Date().toISOString();

          const results = await env.DB.batch([
            env.DB.prepare(`
              INSERT INTO d1_event_registration
                (id,registration_id,event_id,user_id,student_id,faculty_id,role,status,registered_at,created_at,updated_at)
              SELECT ?,?,?,?,?,?,?,'REGISTERED',?,?,?
              FROM d1_campus_event e
              WHERE e.event_id=?
                AND e.status='UPCOMING'
                AND date(e.registration_deadline)>=date('now')
                AND COALESCE(e.registered_count,0)<COALESCE(e.capacity,0)
              ON CONFLICT(event_id,user_id) DO UPDATE SET
                registration_id=excluded.registration_id,
                status='REGISTERED',
                registered_at=excluded.registered_at,
                updated_at=excluded.updated_at
              WHERE d1_event_registration.status<>'REGISTERED'
                AND EXISTS (
                  SELECT 1 FROM d1_campus_event e2
                  WHERE e2.event_id=excluded.event_id
                    AND e2.status='UPCOMING'
                    AND date(e2.registration_deadline)>=date('now')
                    AND COALESCE(e2.registered_count,0)<COALESCE(e2.capacity,0)
                )
            `).bind(
              id,registrationId,eventId,u.userId,
              u.role==='STUDENT' ? (profile?.id || null) : null,
              u.role==='TEACHER' ? (profile?.id || null) : null,
              u.role,now,now,now,eventId
            ),
            env.DB.prepare(`
              UPDATE d1_campus_event
              SET registered_count=COALESCE(registered_count,0)+1,
                  updated_at=?
              WHERE event_id=?
                AND EXISTS (
                  SELECT 1 FROM d1_event_registration
                  WHERE event_id=? AND user_id=?
                    AND registration_id=? AND registered_at=?
                )
            `).bind(now,eventId,eventId,u.userId,registrationId,now)
          ]);

          const inserted = Number(results?.[0]?.meta?.changes || 0);
          if (!inserted) {
            const latest = await env.DB.prepare(
              'SELECT registration_id,status FROM d1_event_registration WHERE event_id=? AND user_id=?'
            ).bind(eventId,u.userId).first();
            const latestEvent = await env.DB.prepare(
              'SELECT status,registration_deadline,capacity,registered_count FROM d1_campus_event WHERE event_id=?'
            ).bind(eventId).first();

            if (latest?.status === 'REGISTERED') {
              return jsonResponse({success:false,message:'You are already registered for this event.',registrationId:latest.registration_id},409,corsHeaders);
            }
            if (!latestEvent) return jsonResponse({success:false,message:'Event not found.'},404,corsHeaders);
            if (Number(latestEvent.registered_count || 0) >= Number(latestEvent.capacity || 0)) {
              return jsonResponse({success:false,message:'This event is full.'},409,corsHeaders);
            }
            return jsonResponse({success:false,message:'Event registration is closed or unavailable.'},409,corsHeaders);
          }

          return jsonResponse({
            success:true,
            message:'Event registration successful.',
            data:{registration:{registrationId,eventId,status:'REGISTERED',registeredAt:now}},
            registration:{registrationId,eventId,status:'REGISTERED',registeredAt:now}
          },201,corsHeaders);
        }

        // Student/Teacher: own registration history.
        if (path === '/api/events/registrations/me' && request.method === 'GET') {
          if (!['STUDENT','TEACHER'].includes(u.role)) {
            return jsonResponse({success:false,message:'Only students and teachers can view personal registrations.'},403,corsHeaders);
          }

          const r = await env.DB.prepare(`
            SELECT
              reg.registration_id AS registrationId,
              reg.status,
              reg.role,
              reg.registered_at AS registeredAt,
              e.event_id AS eventId,
              e.title,
              e.venue,
              e.start_date AS startDate,
              e.end_date AS endDate,
              e.category,
              e.organizer
            FROM d1_event_registration reg
            LEFT JOIN d1_campus_event e ON e.event_id=reg.event_id
            WHERE reg.user_id=?
            ORDER BY reg.created_at DESC
          `).bind(u.userId).all();

          const data = (r.results || []).map(row => ({
            registrationId:row.registrationId,
            status:row.status,
            role:row.role,
            registeredAt:row.registeredAt,
            event:{
              eventId:row.eventId,
              title:row.title || 'Event unavailable',
              venue:row.venue || '',
              startDate:row.startDate || '',
              endDate:row.endDate || '',
              category:row.category || '',
              organizer:row.organizer || ''
            }
          }));

          return jsonResponse({success:true,data,registrations:data},200,corsHeaders);
        }

        // Student/Teacher: cancel only their own active registration.
        if (cancelMatch && request.method === 'PATCH') {
          if (!['STUDENT','TEACHER'].includes(u.role)) {
            return jsonResponse({success:false,message:'Only students and teachers can cancel registrations.'},403,corsHeaders);
          }

          const registrationId = decodeURIComponent(cancelMatch[1]);
          const current = await env.DB.prepare(
            "SELECT event_id,status FROM d1_event_registration WHERE registration_id=? AND user_id=?"
          ).bind(registrationId,u.userId).first();

          if (!current) return jsonResponse({success:false,message:'Registration not found.'},404,corsHeaders);
          if (current.status !== 'REGISTERED') {
            return jsonResponse({success:false,message:'This registration is already cancelled.'},409,corsHeaders);
          }

          const now = new Date().toISOString();
          const results = await env.DB.batch([
            env.DB.prepare(`
              UPDATE d1_event_registration
              SET status='CANCELLED',updated_at=?
              WHERE registration_id=? AND user_id=? AND status='REGISTERED'
            `).bind(now,registrationId,u.userId),
            env.DB.prepare(`
              UPDATE d1_campus_event
              SET registered_count=MAX(0,COALESCE(registered_count,0)-1),
                  updated_at=?
              WHERE event_id=?
                AND changes()>0
            `).bind(now,current.event_id)
          ]);

          if (!Number(results?.[0]?.meta?.changes || 0)) {
            return jsonResponse({success:false,message:'Registration was already cancelled or changed.'},409,corsHeaders);
          }

          return jsonResponse({success:true,message:'Event registration cancelled successfully.'},200,corsHeaders);
        }

        // Admin-only event management and registration list.
        const adminOnly = path === '/api/events/stats' ||
          request.method === 'POST' ||
          Boolean(adminRegistrationsMatch);

        if (adminOnly && !['OWNER','ADMIN'].includes(u.role)) {
          return jsonResponse({success:false,message:'Owner/Admin authorization required.'},403,corsHeaders);
        }
        if (!adminOnly && !['OWNER','ADMIN','STUDENT','TEACHER'].includes(u.role)) {
          return jsonResponse({success:false,message:'Forbidden.'},403,corsHeaders);
        }

        if (adminRegistrationsMatch && request.method === 'GET') {
          const eventId = decodeURIComponent(adminRegistrationsMatch[1]);
          const r = await env.DB.prepare(`
            SELECT
              reg.registration_id AS registrationId,
              COALESCE(st.name,fc.name,usr.name,'Unknown') AS name,
              COALESCE(st.email,fc.email,usr.email,'') AS email,
              reg.role,reg.status,reg.registered_at AS registeredAt
            FROM d1_event_registration reg
            LEFT JOIN d1_student st ON st.user_id=reg.user_id
            LEFT JOIN d1_faculty fc ON fc.user_id=reg.user_id
            LEFT JOIN d1_user usr ON usr.id=reg.user_id
            WHERE reg.event_id=?
            ORDER BY reg.created_at DESC
          `).bind(eventId).all();
          return jsonResponse({success:true,data:r.results || []},200,corsHeaders);
        }

        if (path === '/api/events/stats' && request.method === 'GET') {
          const r = await env.DB.prepare(`
            SELECT COUNT(*) totalEvents,
              SUM(CASE WHEN status='UPCOMING' THEN 1 ELSE 0 END) upcomingEvents,
              SUM(registered_count) totalRegistrations,
              SUM(CASE WHEN status='COMPLETED' THEN 1 ELSE 0 END) completedEvents
            FROM d1_campus_event
          `).first();
          return jsonResponse({success:true,data:r || {}},200,corsHeaders);
        }

        if (path === '/api/events' && request.method === 'GET') {
          const r = await env.DB.prepare(`
            SELECT e.*,
              CASE WHEN reg.id IS NULL THEN 0 ELSE 1 END AS is_registered,
              reg.registration_id AS my_registration_id
            FROM d1_campus_event e
            LEFT JOIN d1_event_registration reg
              ON reg.event_id=e.event_id
              AND reg.user_id=?
              AND reg.status='REGISTERED'
            ORDER BY e.start_date DESC
          `).bind(u.userId).all();

          const data = (r.results || []).map(e => ({
            id:e.id,eventId:e.event_id,title:e.title,description:e.description,
            category:e.category,organizer:e.organizer,venue:e.venue,
            startDate:e.start_date,endDate:e.end_date,
            registrationDeadline:e.registration_deadline,
            capacity:e.capacity,registeredCount:e.registered_count,
            isFull:Number(e.registered_count || 0)>=Number(e.capacity || 0),
            isRegistered:Boolean(e.is_registered),
            registrationId:e.my_registration_id || null,
            image:e.image,status:e.status
          }));
          return jsonResponse({success:true,data},200,corsHeaders);
        }

        if (path === '/api/events' && request.method === 'POST') {
          const b = await request.json();
          const title = String(b.title || '').trim();
          const venue = String(b.venue || '').trim();
          const start = String(b.startDate || '').trim();
          if (!title || !venue || !start) {
            return jsonResponse({success:false,message:'Title, venue and start date are required.'},400,corsHeaders);
          }

          const id = crypto.randomUUID();
          const eventId = 'KISTEVT' + crypto.randomUUID().slice(0,8).toUpperCase();
          const end = String(b.endDate || start);
          const deadline = String(b.registrationDeadline || start);
          const capacity = Math.max(1,Number.parseInt(b.capacity,10) || 100);

          await env.DB.prepare(`
            INSERT INTO d1_campus_event
              (id,event_id,title,description,category,organizer,venue,start_date,end_date,
               registration_deadline,capacity,registered_count,image,status,created_by,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
          `).bind(
            id,eventId,title,String(b.description||''),String(b.category||'TECHNICAL'),
            String(b.organizer||'KIST College'),venue,start,end,deadline,capacity,
            String(b.image||''),'UPCOMING',u.userId
          ).run();

          const saved = await env.DB.prepare(
            'SELECT * FROM d1_campus_event WHERE id=?'
          ).bind(id).first();
          return jsonResponse({success:true,message:'Event saved successfully.',event:saved},201,corsHeaders);
        }
      }

      return jsonResponse({ success: false, error: 'API Endpoint Not Found', path }, 404, corsHeaders);
    } catch (err) {
      console.error('[Worker API Error]', err && err.message ? err.message : 'Unknown error');
      return jsonResponse({ success: false, error: 'Internal Server Error' }, 500, corsHeaders);
    }
  },
};

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
}
function constantTimeEqual(a,b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  return `${local.slice(0,1)}***${local.length > 1 ? local.slice(-1) : ''}@${parts[1]}`;
}
function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function applySecurityHeaders(headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  responseHeaders.set('X-Frame-Options', 'DENY');
  responseHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  responseHeaders.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return responseHeaders;
}

function jsonResponse(data, status = 200, headers = {}) {
  const responseHeaders = applySecurityHeaders({ 'Content-Type': 'application/json', ...headers });
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

function extractGoogleDriveFileId(url) {
  if (!url) return null;
  const matchD = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (matchD && matchD[1]) return matchD[1];
  const matchId = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (matchId && matchId[1]) return matchId[1];
  if (/^[a-zA-Z0-9_-]{25,}$/.test(url)) return url;
  return null;
}

async function verifyPasswordHash(password, hash) {
  if (typeof password !== 'string' || typeof hash !== 'string' || !hash) return false;
  // Existing Node backend hashes passwords with bcryptjs. Do not accept plaintext or partial matches.
  try {
    return await bcrypt.compare(password, hash);
  } catch (error) {
    return false;
  }
}

function base64UrlEncodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlEncodeText(value) {
  return base64UrlEncodeBytes(new TextEncoder().encode(value));
}

function base64UrlDecodeBytes(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function getJwtKey(secret) {
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function generateHmacJwt(payload, secret) {
  const header = base64UrlEncodeText(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncodeText(JSON.stringify({
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400
  }));
  const unsigned = `${header}.${body}`;
  const signature = await crypto.subtle.sign('HMAC', await getJwtKey(secret), new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
}

async function verifyAuthToken(authHeader, env) {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !env.JWT_SECRET) return null;
  const token = authHeader.substring(7);
  // Reject oversized or malformed compact JWTs before decoding/parsing.
  if (token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecodeBytes(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecodeBytes(parts[1])));
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    if (typeof payload.userId !== 'string' || !payload.userId.trim()) return null;
    if (typeof payload.sessionId !== 'string' || !payload.sessionId.trim()) return null;
    if (typeof payload.jti !== 'string' || !payload.jti.trim()) return null;
    if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return null;
    if (payload.iat > nowSeconds + 60 || payload.exp <= nowSeconds) return null;
    if (payload.exp <= payload.iat || payload.exp - payload.iat > 86400) return null;

    const valid = await crypto.subtle.verify(
      'HMAC',
      await getJwtKey(env.JWT_SECRET),
      base64UrlDecodeBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;

    // Reload canonical user and persistent session on every request. Role/status
    // changes and logout/password changes therefore take effect immediately.
    if (!payload.sessionId || !payload.jti) return null;
    const user = await env.DB.prepare('SELECT id,user_id,email,name,role,status FROM d1_user WHERE id = ?')
      .bind(payload.userId).first();
    if (!user || user.status !== 'ACTIVE') return null;
    const session = await env.DB.prepare('SELECT id FROM auth_sessions WHERE id = ? AND user_id = ? AND token_id = ? AND revoked_at IS NULL AND expires_at > ?')
      .bind(payload.sessionId,user.id,payload.jti,new Date().toISOString()).first();
    if (!session) return null;
    return { userId:user.id, userKey:user.user_id, sessionId:session.id, email:user.email, name:user.name, role:user.role };
  } catch (error) {
    return null;
  }
}

async function getGoogleDriveAccessToken(env) {
  const { GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN } = env;
  if (!GOOGLE_DRIVE_CLIENT_ID || !GOOGLE_DRIVE_CLIENT_SECRET || !GOOGLE_DRIVE_REFRESH_TOKEN) {
    throw new Error('Google Drive OAuth credentials are not configured.');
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
  if (!response.ok) throw new Error('Google Drive OAuth token refresh failed.');
  const data = await response.json();
  if (!data.access_token) throw new Error('Google Drive OAuth response did not include an access token.');
  return data.access_token;
}

async function logLoginAttempt(env, email, ip, success, failureReason, ua) {
  try {
    await env.DB.prepare(
      `INSERT INTO login_attempts (id, email, ip_address, success, failure_reason, user_agent) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind('lat_' + Date.now() + Math.random().toString(36).substring(2, 5), email, ip, success ? 1 : 0, failureReason || null, ua).run();
  } catch (e) {}
}

async function checkAndTriggerSecurityAlert(env, email, ip) {
  try {
    const recent = await env.DB.prepare(
      `SELECT count(*) as cnt FROM login_attempts WHERE email = ? AND success = 0 AND created_at >= datetime('now', '-15 minutes')`
    ).bind(email).first();

    if (recent && recent.cnt >= 5) {
      const alertId = 'alt_' + Date.now();
      await env.DB.prepare(
        `INSERT OR IGNORE INTO security_alerts (id, severity, title, affected_account, source_ip, reason, attempt_count, status)
         VALUES (?, 'HIGH', 'Repeated Failed Logins / Brute Force Alert', ?, ?, 'Exceeded 5 failed login attempts within 15 minutes', ?, 'NEW')`
      ).bind(alertId, email, ip, recent.cnt).run();
    }
  } catch (e) {}
}
