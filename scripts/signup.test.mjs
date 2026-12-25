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
