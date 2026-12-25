/**
 * 路由配置模块
 * @module routes
 */

import { Router, createJwt, verifyMailboxLogin, authMiddleware } from '../middleware/index.js';
import { accountKey, sessionCookie, clearCookie, COOKIE_NAME, MAX_ACCOUNTS } from '../middleware/auth.js';
import { handleApiRequest } from '../api/index.js';
import { getDatabaseWithValidation } from '../db/index.js';
import { verifyPassword, hashPassword, sha256Hex } from '../utils/common.js';

/**
 * 创建并配置路由器
 * @returns {Router} 配置好的路由器实例
 */
export function createRouter() {
  const router = new Router();

  router.get('/api/public-config', async ({ env }) => {
    const domain = String(env.MAIL_DOMAIN || 'hoodak-team.lol').split(/[,\s]+/)[0];
    return Response.json({
      signupEnabled: String(env.PUBLIC_SIGNUP_ENABLED || '1') !== '0',
      mailDomain: domain,
      turnstileSiteKey: String(env.TURNSTILE_SITE_KEY || '')
    }, { headers: { 'Cache-Control': 'public, max-age=300' } });
  });

  router.post('/api/register', async ({ request, env, sessions }) => {
    if (String(env.PUBLIC_SIGNUP_ENABLED || '1') === '0') {
      return Response.json({ message: 'Регистрация временно отключена' }, { status: 403 });
    }
    const JWT_TOKEN = env.JWT_TOKEN || env.JWT_SECRET || '';
    if (!JWT_TOKEN) return Response.json({ message: 'Сервис авторизации не настроен' }, { status: 500 });

    let DB;
    try { DB = await getDatabaseWithValidation(env); }
    catch (_) { return Response.json({ message: 'База данных недоступна' }, { status: 500 }); }

    let stage = 'request';
    let reservation;
    let committed = false;
    try {
      const body = await request.json();
      if (!body || typeof body !== 'object') return Response.json({message:'Проверьте поля формы.'}, {status:400});
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const domain = String(env.MAIL_DOMAIN || 'hoodak-team.lol').split(/[,\s]+/)[0].toLowerCase();
      const adminName = String(env.ADMIN_NAME || 'admin').trim().toLowerCase();
      const reserved = new Set(['admin', 'administrator', 'support', 'help', 'postmaster', 'abuse', 'security', 'root', 'system', 'info', adminName]);

      if (!/^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/.test(username)) {
        return Response.json({ message: 'Логин: 3–32 символа, латинские буквы, цифры, точка, дефис или подчёркивание' }, { status: 400 });
      }
      if (reserved.has(username)) return Response.json({ message: 'Этот адрес зарезервирован' }, { status: 400 });
      if (password.length < 8 || password.length > 72 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
        return Response.json({ message: 'Пароль должен содержать 8–72 символа, букву и цифру' }, { status: 400 });
      }

      stage = 'rate';
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const ipHash = await sha256Hex(`${JWT_TOKEN}:${ip}`);
      const now = Date.now();
      // Reserve a slot atomically, even when two requests arrive together.
      const window = await DB.prepare(
        'INSERT INTO signup_rate_limits(ip_hash, window_started_at, attempts) VALUES(?, ?, 1) ' +
        'ON CONFLICT(ip_hash) DO UPDATE SET ' +
        'attempts = CASE WHEN window_started_at <= ? THEN 1 ELSE attempts + 1 END, ' +
        'window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END ' +
        'WHERE window_started_at <= ? OR attempts < 5 RETURNING window_started_at'
      ).bind(ipHash, now, now - 3600000, now - 3600000, now - 3600000).first();
      if (!window) {
        const rate = await DB.prepare('SELECT window_started_at FROM signup_rate_limits WHERE ip_hash = ?').bind(ipHash).first();
        const seconds = Math.max(1, Math.ceil((Number(rate?.window_started_at ?? now) + 3600000 - now) / 1000));
        return Response.json({ message:'Лимит попыток. Попробуйте через ' + Math.ceil(seconds/60) + ' мин.' },
          { status:429, headers:{ 'Retry-After': String(seconds) } });
      }
      reservation = { ipHash, start:window.window_started_at };
      stage = 'challenge';
      const turnstileSecret = String(env.TURNSTILE_SECRET_KEY || '');
      if (turnstileSecret) {
        const token = String(body.turnstileToken || '');
        if (!token) return Response.json({ message: 'Подтвердите, что вы не робот' }, { status: 400 });
        const form = new FormData();
        form.set('secret', turnstileSecret);
        form.set('response', token);
        if (ip !== 'unknown') form.set('remoteip', ip);
        const verification = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
        if (!verification.ok) throw new Error('challenge_unavailable');
        const result = await verification.json();
        if (!result.success) return Response.json({ message: 'Проверка безопасности не пройдена' }, { status: 400 });
      }

      stage = 'lookup';
      const address = `${username}@${domain}`;
      const exists = await DB.prepare('SELECT 1 FROM users WHERE username = ? UNION ALL SELECT 1 FROM mailboxes WHERE address = ? LIMIT 1').bind(username, address).all();
      if (exists?.results?.length) return Response.json({ message: 'Такой адрес уже занят' }, { status: 409 });

      stage = 'password';
      const passwordHash = await hashPassword(password);
      stage = 'storage';
      await DB.batch([
        DB.prepare("INSERT INTO users(username, password_hash, role, can_send, mailbox_limit) VALUES(?, ?, 'user', 0, 1)").bind(username, passwordHash),
        DB.prepare('INSERT INTO mailboxes(address, local_part, domain, last_accessed_at, can_login) VALUES(?, ?, ?, CURRENT_TIMESTAMP, 0)').bind(address, username, domain),
        DB.prepare('INSERT INTO user_mailboxes(user_id, mailbox_id, is_pinned) SELECT u.id, m.id, 1 FROM users u, mailboxes m WHERE u.username = ? AND m.address = ?').bind(username, address)
      ]);
      committed = true;
      stage = 'session';
      const account = await DB.prepare('SELECT u.id AS user_id, m.id AS mailbox_id FROM users u JOIN user_mailboxes um ON um.user_id=u.id JOIN mailboxes m ON m.id=um.mailbox_id WHERE u.username=? LIMIT 1').bind(username).first();
      if (!account) throw new Error('account_creation_failed');

      const sessionDays = parseInt(env.SESSION_EXPIRE_DAYS, 10) || 7;
      const jwt = await createJwt(JWT_TOKEN, { role: 'user', username, userId: account.user_id, mailboxId: account.mailbox_id, mailboxAddress: address }, sessionDays);
      const key = accountKey({role:'user', userId:account.user_id});
      return Response.json({success:true, username, address, accountKey:key}, {
        status:201, headers:{'Set-Cookie':sessionCookie(request, jwt, sessionDays, sessions, key), 'Cache-Control':'no-store'}
      });
    } catch (error) {
      if (stage === 'request') return Response.json({ message:'Проверьте поля формы.' }, { status:400 });
      if (stage === 'storage' && /unique constraint/i.test(String(error?.message))) {
        return Response.json({ message:'Такой адрес уже занят' }, { status:409 });
      }
      console.error('Signup failed', stage, error?.name, request.headers.get('CF-Ray'));
      if (committed) {
        return Response.json({ message:'Ящик создан. Войдите с указанным паролем.', accountCreated:true }, { status:503 });
      }
      if (reservation) {
        try {
          await DB.prepare('UPDATE signup_rate_limits SET attempts = attempts - 1 WHERE ip_hash = ? AND window_started_at = ? AND attempts > 0')
            .bind(reservation.ipHash, reservation.start).run();
        } catch { console.warn('Signup attempt refund failed'); }
      }
      const message = stage === 'challenge' ? 'Проверка от ботов временно недоступна.' :
        stage === 'password' ? 'Не удалось обработать пароль на сервере.' :
        'Сервис регистрации временно недоступен.';
      return Response.json({ message: message + ' Попробуйте позже.', code:'signup_' + stage }, { status:503 });
    }
  });

  // =================== 认证相关路由 ===================
  router.post('/api/login', async (context) => {
    const { request, env, sessions } = context;
    let DB;
    try {
      DB = await getDatabaseWithValidation(env);
    } catch (error) {
      console.error('登录时数据库连接失败:', error.message);
      return new Response('数据库连接失败', { status: 500 });
    }
    const ADMIN_NAME = String(env.ADMIN_NAME || 'admin').trim().toLowerCase();
    const ADMIN_PASSWORD = env.ADMIN_PASSWORD || env.ADMIN_PASS || '';
    const GUEST_PASSWORD = env.GUEST_PASSWORD || '';
    const JWT_TOKEN = env.JWT_TOKEN || env.JWT_SECRET || '';
    // 从环境变量读取会话过期天数，默认7天
    const SESSION_EXPIRE_DAYS = parseInt(env.SESSION_EXPIRE_DAYS, 10) || 7;

    const signedIn = async (payload, details = {}) => {
      const key = accountKey(payload);
      if (sessions.length && key === 'main') {
        return Response.json({message:'Для этого входа откройте отдельный профиль браузера.'}, {status:409});
      }
      if (sessions.length >= MAX_ACCOUNTS && !sessions.some(item => item.key === key)) {
        return Response.json({message:'Сначала выйдите из одного из ящиков на этом устройстве.'}, {status:409});
      }
      const token = await createJwt(JWT_TOKEN, payload, SESSION_EXPIRE_DAYS);
      return Response.json({success:true, role:payload.role, accountKey:key, ...details}, {
        headers:{'Set-Cookie':sessionCookie(request, token, SESSION_EXPIRE_DAYS, sessions, key), 'Cache-Control':'no-store'}
      });
    };

    try {
      const body = await request.json();
      const name = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!name || !password) {
        return Response.json({message:'Введите логин и пароль.'}, {status:400});
      }

      // 1) 管理员
      if (name === ADMIN_NAME && ADMIN_PASSWORD && password === ADMIN_PASSWORD) {
        let adminUserId = 0;
        try {
          const u = await DB.prepare('SELECT id FROM users WHERE username = ?').bind(ADMIN_NAME).all();
          if (u?.results?.length) {
            adminUserId = Number(u.results[0].id);
          } else {
            await DB.prepare("INSERT INTO users (username, role, can_send, mailbox_limit) VALUES (?, 'admin', 1, 9999)").bind(ADMIN_NAME).run();
            const again = await DB.prepare('SELECT id FROM users WHERE username = ?').bind(ADMIN_NAME).all();
            adminUserId = Number(again?.results?.[0]?.id || 0);
          }
        } catch (_) {
          adminUserId = 0;
        }

        return signedIn({role:'admin', username:ADMIN_NAME, userId:adminUserId}, {can_send:1, mailbox_limit:9999});
      }

      // 2) 访客
      if (name === 'guest' && GUEST_PASSWORD && password === GUEST_PASSWORD) {
        return signedIn({role:'guest', username:'guest'});
      }

      // 3) 普通用户. Разрешаем вход как по логину, так и по адресу почты.
      try {
        const domains = String(env.MAIL_DOMAIN || '').split(/[,\s]+/).filter(Boolean).map(v => v.toLowerCase());
        const [emailLocal, emailDomain] = name.split('@');
        const lookupName = emailLocal && emailDomain && domains.includes(emailDomain) ? emailLocal : name;
        const { results } = await DB.prepare('SELECT id, username, password_hash, role, mailbox_limit, can_send FROM users WHERE username = ?').bind(lookupName).all();
        if (results && results.length) {
          const row = results[0];
          const ok = await verifyPassword(password, row.password_hash || '');
          if (ok) {
            const role = (row.role === 'admin') ? 'admin' : 'user';
            const mailbox = await DB.prepare('SELECT m.id, m.address FROM user_mailboxes um JOIN mailboxes m ON m.id=um.mailbox_id WHERE um.user_id=? ORDER BY um.is_pinned DESC, um.id LIMIT 1').bind(row.id).first();
            return signedIn({role, username:row.username, userId:row.id, mailboxId:mailbox?.id, mailboxAddress:mailbox?.address}, {
              can_send: role === 'admin' || row.can_send ? 1 : 0,
              mailbox_limit: row.mailbox_limit || (role === 'admin' ? 20 : 10)
            });
          }
        }
      } catch (_) {
        // 继续尝试邮箱登录
      }

      // 4) 邮箱登录
      try {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (emailRegex.test(name)) {
          const mailboxInfo = await verifyMailboxLogin(name, password, DB);
          if (mailboxInfo) {
            return signedIn({role:'mailbox', username:name, mailboxId:mailboxInfo.id, mailboxAddress:mailboxInfo.address},
              {mailbox:mailboxInfo.address, can_send:1, mailbox_limit:1});
          }
        }
      } catch (_) {
        // 继续
      }

      return Response.json({message:'Неверный логин или пароль.'}, {status:401});
    } catch (_) {
      return new Response('Bad Request', { status: 400 });
    }
  });

  router.post('/api/logout', async ({request, sessions}) => {
    const headers = new Headers({'Cache-Control':'no-store'});
    const selected = request.headers.get('X-Hoodak-Account');
    const all = request.headers.get('X-Hoodak-Logout') === 'all';
    for (const item of sessions) {
      if (all || (selected ? item.key === selected : item.name === COOKIE_NAME)) {
        headers.append('Set-Cookie', clearCookie(request, item.name));
      }
    }
    return Response.json({success:true}, {headers});
  });

  router.get('/api/session', async (context) => {
    const { request, env, authPayload } = context;
    const ADMIN_NAME = String(env.ADMIN_NAME || 'admin').trim().toLowerCase();
    const MAIL_DOMAINS = (env.MAIL_DOMAIN || 'temp.example.com')
      .split(/[,\s]+/)
      .map(d => d.trim())
      .filter(Boolean);

    if (!authPayload) {
      return new Response('Unauthorized', { status: 401 });
    }

    const strictAdmin = (authPayload.role === 'admin') && (
      String(authPayload.username || '').trim().toLowerCase() === ADMIN_NAME ||
      String(authPayload.username || '') === '__root__'
    );

    const response = {
      authenticated: true,
      role: authPayload.role || 'admin',
      username: authPayload.username || '',
      strictAdmin,
      mailDomain: MAIL_DOMAINS[0] || ''
    };

    if (authPayload.mailboxAddress) response.mailboxAddress = authPayload.mailboxAddress;
    response.accountKey = accountKey(authPayload);
    response.maxAccounts = MAX_ACCOUNTS;
    const personal = (context.sessions || []).filter(s => s.key !== 'main');
    const counts = new Map();
    if (personal.length) {
      const db = env.TEMP_MAIL_DB;
      if (authPayload.role === 'user') {
        response.can_send = 0;
        try {
          const user = await db.prepare('SELECT can_send FROM users WHERE id = ?').bind(authPayload.userId).first();
          response.can_send = user?.can_send ? 1 : 0;
        } catch { /* Leave sending disabled. */ }
      }
      // Only count mail for verified sessions. Direct mailbox logins have a 24h view.
      const ids = personal.filter(s => s.payload.mailboxId);
      if (ids.length > 1) {
        try {
          const parts = ids.map(s => 'SELECT ? AS account, COUNT(*) AS unread FROM messages WHERE mailbox_id = ? AND is_read = 0' +
            (s.payload.role === 'mailbox' ? " AND received_at >= datetime('now', '-24 hours')" : ''));
          const {results} = await db.prepare(parts.join(' UNION ALL ')).bind(...ids.flatMap(s => [s.key, s.payload.mailboxId])).all();
          for (const row of results) counts.set(row.account, row.unread);
        } catch { /* Unread badges are optional. */ }
      }
    }
    response.accounts = personal.map(({key, payload}) => ({
      key, address:payload.mailboxAddress || payload.username + '@' + response.mailDomain, unread:counts.get(key)
    }));

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
      }
    });
  });

  // =================== API路由委托 ===================
  router.get('/api/*', async (context) => {
    return await delegateApiRequest(context);
  });

  router.post('/api/*', async (context) => {
    return await delegateApiRequest(context);
  });

  router.patch('/api/*', async (context) => {
    return await delegateApiRequest(context);
  });

  router.put('/api/*', async (context) => {
    return await delegateApiRequest(context);
  });

  router.delete('/api/*', async (context) => {
    return await delegateApiRequest(context);
  });

  // =================== 邮件接收路由 ===================
  router.post('/receive', async (context) => {
    const { request, env, authPayload } = context;

    if (authPayload === false) {
      return new Response('Unauthorized', { status: 401 });
    }

    let DB;
    try {
      DB = await getDatabaseWithValidation(env);
    } catch (error) {
      console.error('邮件接收时数据库连接失败:', error.message);
      return new Response('数据库连接失败', { status: 500 });
    }

    const { handleEmailReceive } = await import('../email/receiver.js');
    return handleEmailReceive(request, DB, env);
  });

  return router;
}

/**
 * 委托API请求到处理器
 * @param {object} context - 请求上下文
 * @returns {Promise<Response>} HTTP响应
 */
async function delegateApiRequest(context) {
  const { request, env, authPayload } = context;
  let DB;
  try {
    DB = await getDatabaseWithValidation(env);
  } catch (error) {
    console.error('API请求时数据库连接失败:', error.message);
    return new Response('数据库连接失败', { status: 500 });
  }

  const MAIL_DOMAINS = (env.MAIL_DOMAIN || 'temp.example.com')
    .split(/[,\s]+/)
    .map(d => d.trim())
    .filter(Boolean);

  const RESEND_API_KEY = env.RESEND_API_KEY || env.RESEND_TOKEN || env.RESEND || '';
  const ADMIN_NAME = String(env.ADMIN_NAME || 'admin').trim().toLowerCase();

  // 访客只允许读取模拟数据
  if ((authPayload.role || 'admin') === 'guest') {
    return handleApiRequest(request, DB, MAIL_DOMAINS, {
      mockOnly: true,
      resendApiKey: RESEND_API_KEY,
      adminName: ADMIN_NAME,
      r2: env.MAIL_EML,
      authPayload
    });
  }

  // 邮箱用户只能访问自己的邮箱数据
  if (authPayload.role === 'mailbox') {
    return handleApiRequest(request, DB, MAIL_DOMAINS, {
      mockOnly: false,
      resendApiKey: RESEND_API_KEY,
      adminName: ADMIN_NAME,
      r2: env.MAIL_EML,
      authPayload,
      mailboxOnly: true
    });
  }

  // Обычный пользователь работает только со своим постоянным ящиком.
  if (authPayload.role === 'user') {
    return handleApiRequest(request, DB, MAIL_DOMAINS, {
      mockOnly: false,
      resendApiKey: RESEND_API_KEY,
      adminName: ADMIN_NAME,
      r2: env.MAIL_EML,
      authPayload,
      mailboxOnly: true,
      persistentUser: true
    });
  }

  return handleApiRequest(request, DB, MAIL_DOMAINS, {
    mockOnly: false,
    resendApiKey: RESEND_API_KEY,
    adminName: ADMIN_NAME,
    r2: env.MAIL_EML,
    authPayload
  });
}

export { authMiddleware };
