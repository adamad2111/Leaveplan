// Leave planner API. All permission checks happen here, never only in the browser.
const crypto = require('crypto');

const ENV = () => process.env;
const FILE = 'leave-data.json';
const EMPTY = () => ({ departments: [], users: [], leaves: [] });
const TYPES = ['AL', 'SL', 'CL', 'ML', 'OL'];

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (ok, msg, status = 400) => { if (!ok) throw new Fail(status, msg); };

// ---------- storage: one JSON file in a PRIVATE GitHub repo ----------
async function gh(path, opts = {}) {
  return fetch(`https://api.github.com/repos/${ENV().DATA_REPO}${path}`, {
    ...opts,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${ENV().GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'leave-planner',
      ...(opts.headers || {}),
    },
  });
}
async function assertPrivate() {
  const r = await gh('');
  need(r.ok, 'Cannot open the data repository. Check DATA_REPO and GITHUB_TOKEN.', 500);
  need((await r.json()).private === true, 'The data repository must be private.', 500);
}
async function load() {
  await assertPrivate();
  const r = await gh(`/contents/${FILE}`);
  if (r.status === 404) return { data: EMPTY(), sha: undefined };
  need(r.ok, 'Could not read the leave data.', 502);
  const j = await r.json();
  let content = j.content;
  if (!content) { // files over 1 MB come through the blob API
    const b = await gh(`/git/blobs/${j.sha}`);
    need(b.ok, 'Could not read the leave data.', 502);
    content = (await b.json()).content;
  }
  return { data: JSON.parse(Buffer.from(content, 'base64').toString('utf8')), sha: j.sha };
}
async function store(data, sha, message) {
  const r = await gh(`/contents/${FILE}`, {
    method: 'PUT',
    body: JSON.stringify({ message, sha, content: Buffer.from(JSON.stringify(data, null, 1)).toString('base64') }),
  });
  if (r.status === 409 || r.status === 422) return false; // someone else saved first
  need(r.ok, 'Could not save. Check that the token has Contents write access.', 502);
  return true;
}

// ---------- passwords and sessions ----------
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
const same = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
const verify = (pw, stored) => same(hash(pw, stored.split(':')[0]), stored);
const sign = (s) => crypto.createHmac('sha256', ENV().SESSION_SECRET).update(s).digest('base64url');
const stamp = (u) => sign(u.id === 'admin' ? `admin|${ENV().ADMIN_PASSWORD}` : u.pass).slice(0, 12);
function makeToken(u) {
  const body = Buffer.from(JSON.stringify({ id: u.id, v: stamp(u), exp: Date.now() + 8 * 3600e3 })).toString('base64url');
  return `${body}.${sign(body)}`;
}
const ADMIN = { id: 'admin', name: 'Administrator', username: 'admin', role: 'admin', dept: null };
function whoIs(token, data) {
  const [body, mac] = String(token || '').split('.');
  need(body && mac && same(mac, sign(body)), 'Please log in again.', 401);
  const t = JSON.parse(Buffer.from(body, 'base64url').toString());
  const u = t.id === 'admin' ? ADMIN : data.users.find((x) => x.id === t.id);
  need(u && t.exp > Date.now() && t.v === stamp(u), 'Please log in again.', 401);
  return u;
}
const tries = new Map(); // basic brute-force brake, per server instance
function throttle(name) {
  const now = Date.now();
  const list = (tries.get(name) || []).filter((t) => now - t < 15 * 60e3);
  need(list.length < 8, 'Too many attempts. Wait 15 minutes.', 429);
  list.push(now);
  tries.set(name, list);
}

// ---------- rules ----------
const canEditDept = (me, dept) => me.role === 'admin' || (me.role === 'supervisor' && me.dept === dept);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const clean = (s, max = 60) => String(s || '').trim().slice(0, max);

// What each person is allowed to receive
function view(me, data) {
  const mine = (dept) => me.role === 'admin' || me.dept === dept;
  const users = data.users.filter((u) => mine(u.dept));
  const ids = new Set(users.map((u) => u.id));
  return {
    me: { id: me.id, name: me.name, role: me.role, dept: me.dept },
    types: TYPES,
    departments: data.departments.filter(mine),
    staff: users.map((u) => ({
      id: u.id, name: u.name, dept: u.dept, role: u.role,
      ...(canEditDept(me, u.dept) ? { username: u.username } : {}),
    })),
    // staff see colleagues' dates but not their leave type (it can reveal health matters)
    leaves: data.leaves.filter((l) => ids.has(l.userId)).map((l) =>
      me.role === 'staff' && l.userId !== me.id ? { ...l, type: '' } : l),
  };
}

const actions = {
  addDept(me, d, p) {
    need(me.role === 'admin', 'Only the admin can manage departments.', 403);
    const name = clean(p.name);
    need(name, 'Enter a department name.');
    need(!d.departments.some((x) => x.toLowerCase() === name.toLowerCase()), 'That department already exists.');
    d.departments.push(name);
  },
  removeDept(me, d, p) {
    need(me.role === 'admin', 'Only the admin can manage departments.', 403);
    need(!d.users.some((u) => u.dept === p.name), 'Move or remove its staff first.');
    d.departments = d.departments.filter((x) => x !== p.name);
  },
  saveUser(me, d, p) {
    const old = p.id ? d.users.find((u) => u.id === p.id) : null;
    need(!p.id || old, 'Person not found.', 404);
    const role = me.role === 'admin' ? p.role : 'staff';
    const dept = me.role === 'admin' ? p.dept : me.dept;
    need(canEditDept(me, dept), 'Not allowed for that department.', 403);
    if (old) need(me.role === 'admin' || (old.dept === me.dept && old.role === 'staff'), 'You can only edit staff in your department.', 403);
    need(['staff', 'supervisor'].includes(role), 'Choose a role.');
    need(d.departments.includes(dept), 'Choose a department.');
    const name = clean(p.name), username = clean(p.username, 30).toLowerCase(), password = String(p.password || '');
    need(name, 'Enter a name.');
    need(/^[a-z0-9._-]{3,30}$/.test(username), 'Username: 3 to 30 letters, numbers, dot, dash or underscore.');
    need(username !== 'admin' && !d.users.some((u) => u.username === username && u !== old), 'That username is taken.');
    need((old && !password) || (password.length >= 8 && password.length <= 100), 'Password needs at least 8 characters.');
    const u = old || { id: crypto.randomUUID() };
    Object.assign(u, { name, username, role, dept });
    if (password) u.pass = hash(password);
    if (!old) d.users.push(u);
  },
  removeUser(me, d, p) {
    const u = d.users.find((x) => x.id === p.id);
    need(u, 'Person not found.', 404);
    need(me.role === 'admin' || (me.role === 'supervisor' && u.dept === me.dept && u.role === 'staff'), 'Not allowed.', 403);
    d.users = d.users.filter((x) => x.id !== u.id);
    d.leaves = d.leaves.filter((l) => l.userId !== u.id);
  },
  saveLeave(me, d, p) {
    const u = d.users.find((x) => x.id === p.userId);
    need(u && canEditDept(me, u.dept), 'Not allowed for that staff member.', 403);
    const old = p.id ? d.leaves.find((l) => l.id === p.id) : null;
    if (p.id) {
      need(old, 'Leave entry not found.', 404);
      const owner = d.users.find((x) => x.id === old.userId);
      need(owner && canEditDept(me, owner.dept), 'Not allowed.', 403);
    }
    const { start, end } = p;
    need(isDate(start) && isDate(end), 'Choose valid dates.');
    need(end >= start, 'End date is before start date.');
    need((Date.parse(end) - Date.parse(start)) / 864e5 < 366, 'One entry can cover up to a year.');
    need(TYPES.includes(p.type), 'Choose a leave type.');
    need(!d.leaves.some((l) => l !== old && l.userId === u.id && l.start <= end && l.end >= start),
      'This person already has leave on some of those dates.');
    const l = old || { id: crypto.randomUUID() };
    Object.assign(l, { userId: u.id, start, end, type: p.type });
    if (!old) d.leaves.push(l);
  },
  removeLeave(me, d, p) {
    const l = d.leaves.find((x) => x.id === p.id);
    need(l, 'Leave entry not found.', 404);
    const u = d.users.find((x) => x.id === l.userId);
    need(u && canEditDept(me, u.dept), 'Not allowed.', 403);
    d.leaves = d.leaves.filter((x) => x !== l);
  },
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    need(req.method === 'POST', 'Use POST.', 405);
    const e = ENV();
    need(e.GITHUB_TOKEN && e.DATA_REPO && (e.SESSION_SECRET || '').length >= 32 && (e.ADMIN_PASSWORD || '').length >= 8,
      'Server settings are incomplete. See README.', 500);
    const { action, token, payload = {} } = req.body || {};

    if (action === 'login') {
      const name = clean(payload.username, 30).toLowerCase(), pw = String(payload.password || '').slice(0, 100);
      throttle(name);
      let u;
      if (name === 'admin') u = same(pw, e.ADMIN_PASSWORD) ? ADMIN : null;
      const { data } = await load();
      if (name !== 'admin') u = data.users.find((x) => x.username === name && verify(pw, x.pass));
      need(u, 'Wrong username or password.', 401);
      tries.delete(name);
      return res.status(200).json({ token: makeToken(u), ...view(u, data) });
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, sha } = await load();
      const me = whoIs(token, data);
      if (action === 'get') return res.status(200).json(view(me, data));
      need(Object.hasOwn(actions, action), 'Unknown action.');
      need(me.role !== 'staff', 'View only.', 403);
      actions[action](me, data, payload);
      if (await store(data, sha, `${action} by ${me.username}`)) return res.status(200).json(view(me, data));
    }
    throw new Fail(409, 'Someone else was saving. Try again.');
  } catch (err) {
    if (!(err instanceof Fail)) console.error(err);
    res.status(err.status || 500).json({ error: err instanceof Fail ? err.message : 'Server error.' });
  }
};
