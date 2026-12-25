// Run with node scripts/signup.test.mjs on Node 22.13+. No network or persistent data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker from '../worker/src/server.js'
import { hashPassword, verifyPassword } from '../worker/src/utils/common.js'

function memoryD1() {
  const db = new DatabaseSync(':memory:')
  return {
    exec: sql => db.exec(sql),
    prepare(sql) {
      const statement = db.prepare(sql)
      let args = []
      return {
        bind(...params) { args = params; return this },
        first() { return statement.get(...args) ?? null },
        all() { return { results: statement.all(...args), success: true } },
        run() { return { success: true, meta: statement.run(...args) } }
      }
    },
    batch(statements) {
      db.exec('BEGIN')
      try {
        const result = statements.map(s => s.run())
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close()
  }
}

test('signup on Workers, auto-login, cookie session and sign-in by alias and full address', async t => {
  const db = memoryD1()
  t.after(() => db.close())
  const env = { TEMP_MAIL_DB:db, JWT_TOKEN:crypto.randomUUID(), MAIL_DOMAIN:'example.org' }
  const credentials = { username:'profile01', password: ' ' + crypto.randomUUID() + 'X7 ' }
  const call = (path, body, cookie = '') => worker.fetch(new Request('https://mail.example.org/api/'+path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type':'application/json', 'CF-Connecting-IP':'192.0.2.3', Cookie:cookie },
    body: body && JSON.stringify(body)
  }), env, {})
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle)
  const prior = await hashPassword(credentials.password)
  assert.equal(await verifyPassword(credentials.password, prior),true)
  t.mock.method(crypto.subtle,'deriveBits',async (algorithm,...args)=>{
    if (algorithm.name === 'PBKDF2' && algorithm.iterations > 100000) {
      throw new DOMException('Pbkdf2 failed: iteration counts above 100000 are not supported', 'NotSupportedError')
    }
    return derive(algorithm,...args)
  })
  assert.equal((await call('public-config')).status,200)
  // A failed batch must not consume a slot or leave a partial user record.
  db.exec("CREATE TRIGGER reject_test BEFORE INSERT ON mailboxes BEGIN SELECT RAISE(ABORT,'storage unavailable'); END;")
  const failed = await call('register',credentials)
  assert.equal(failed.status,503)
  assert.equal((await failed.json()).code,'signup_storage')
  assert.equal(db.prepare('SELECT attempts FROM signup_rate_limits').first().attempts,0)
  assert.equal(db.prepare('SELECT count(*) AS total FROM users').first().total,0)
  db.exec('DROP TRIGGER reject_test')
  const created = await call('register',credentials)
  assert.equal(created.status,201,await created.clone().text())
  const address = credentials.username + '@example.org'
  assert.equal((await created.json()).address,address)
  async function checkSession(response) {
    const cookie = response.headers.get('Set-Cookie')
    assert.match(cookie,/HttpOnly/)
    const session = await call('session',null,cookie.split(';')[0])
    assert.equal(session.status,200)
    const account = await session.json()
    assert.equal(account.mailboxAddress,address)
    assert.equal(account.role,'user')
    assert.equal(account.can_send,0)
  }
  await checkSession(created)
  for(const name of [credentials.username,address]) {
    const signedIn = await call('login',{...credentials,username:name})
    assert.equal(signedIn.status,200)
    await checkSession(signedIn)
  }
  assert.equal((await call('login',{...credentials,password:'NotThePassword1'})).status,401)
  assert.equal((await call('register',credentials)).status,409)
  assert.equal((await call('register',{...credentials,username:'admin'})).status,400)
  assert.equal((await call('register',{...credentials,password:'weak'})).status,400)
  for(const table of ['users','mailboxes','user_mailboxes']) {
    assert.equal(db.prepare('SELECT count(*) AS total FROM '+table).first().total,1)
  }
  for(let i=0;i<3;i++)assert.equal((await call('register',credentials)).status,409)
  const limited = await call('register',credentials)
  assert.equal(limited.status,429)
  assert.ok(Number(limited.headers.get('Retry-After'))>0)
  db.exec('UPDATE signup_rate_limits SET window_started_at = 0')
  assert.equal((await call('register',credentials)).status,409)
})

test('independent browser mailboxes, expiry, unread counts and selective logout', async t => {
  const db = memoryD1()
  // A new in-memory database needs its own one-shot schema initializer.
  const {initDatabase} = await import('../worker/src/db/init.js?accounts')
  await initDatabase(db)
  t.after(() => db.close())
  const env = { TEMP_MAIL_DB:db, JWT_TOKEN:crypto.randomUUID(), MAIL_DOMAIN:'example.org' }
  const jar = new Map()
  const call = async (path, key, data, headers = {}, cookies = [...jar.values()].join('; ')) => {
    const response = await worker.fetch(new Request('https://mail.example.org/api/'+path, {
      method: data ? 'POST' : 'GET',
      headers: {'Content-Type':'application/json', 'CF-Connecting-IP':'192.0.2.3', Cookie:cookies,
        ...(key ? {'X-Hoodak-Account':key} : {}), ...headers},
      body: data ? JSON.stringify(data) : undefined
    }), env, {})
    for (const cookie of response.headers.getSetCookie()) {
      assert.match(cookie,/HttpOnly; Secure; Path=\//)
      const pair = cookie.split(';')[0]
      const name = pair.split('=')[0]
      if (cookie.includes('Max-Age=0')) jar.delete(name)
      else jar.set(name,pair)
    }
    return response
  }
  const creds = username => ({username,password:crypto.randomUUID()+'x3'})
  const alice = creds('firstbox'), bob = creds('secondbox')
  const first = await call('register',null,alice)
  assert.equal(first.status,201)
  const a = (await first.json()).accountKey
  const firstCookie = jar.get('iding-session')
  assert.ok(firstCookie)
  const second = await call('register',a,bob)
  assert.equal(second.status,201)
  const b = (await second.json()).accountKey
  assert.notEqual(a,b)
  assert.equal(jar.get('iding-session'),firstCookie)
  assert.equal(jar.size,2)
  assert.ok(jar.has('__Host-hm-'+b))
  db.exec("INSERT INTO messages(mailbox_id,sender,subject) SELECT id, 'sender@example.org', local_part FROM mailboxes; UPDATE messages SET is_read=1 WHERE subject='firstbox'")
  for (const [key, profile] of [[a,alice],[b,bob]]) {
    const session = await call('session',key)
    assert.equal(session.status,200)
    const result = await session.json()
    assert.equal(result.username,profile.username)
    assert.equal(result.accountKey,key)
    assert.deepEqual(result.accounts.map(x => [x.key,x.unread]),[[a,0],[b,1]])
    const messages = await call('emails',key)
    assert.equal(messages.status,200,await messages.clone().text())
    assert.deepEqual((await messages.json()).map(m => m.subject),[profile.username])
  }
  assert.equal((await call('emails?mailbox=secondbox@example.org',a)).status,403)
  assert.equal((await call('email/1',b)).status,403)
  assert.equal((await call('email/2/download',a)).status,403)
  assert.equal((await call('session',b,null,{},firstCookie)).status,401)
  assert.equal((await call('emails',b,null,{},firstCookie)).status,401)
  assert.equal((await call('session','u999')).status,401)
  assert.equal((await call('login',a,{...bob,password:'not-valid'})).status,401)
  assert.equal((await call('logout',a,{}, {Origin:'https://other.invalid'})).status,403)
  assert.equal((await call('login',a,bob)).status,200)
  assert.equal(jar.size,2)
  assert.equal((await call('logout',a,{})).status,200)
  assert.equal(jar.size,1)
  assert.equal((await call('session',a)).status,401)
  assert.equal((await (await call('session')).json()).accountKey,b)
  assert.equal((await call('emails',b)).status,200)
  assert.equal((await call('login',b,alice)).status,200)
  assert.equal(jar.size,2)
  assert.equal((await call('logout',b,{}, {'X-Hoodak-Logout':'all'})).status,200)
  assert.equal(jar.size,0)
  assert.equal((await call('session')).status,401)
  const {createJwt} = await import('../worker/src/middleware/auth.js')
  const expired = await createJwt(env.JWT_TOKEN,{role:'user',userId:1,exp:1})
  assert.equal((await call('session',a,null,{},'iding-session='+expired)).status,401)
  assert.equal(db.prepare('SELECT count(*) AS total FROM messages').first().total,2)
})
