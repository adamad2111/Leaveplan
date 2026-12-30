const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MONTHS = ['Whole year', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let token = sessionStorage.getItem('t'), S = null, tab = 'leave', editing = null;

async function api(action, payload) {
  const r = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, token, payload }) });
  const j = await r.json().catch(() => ({ error: 'Server not reachable.' }));
  if (!r.ok || j.error) {
    if (r.status === 401 && action !== 'login') logout();
    throw new Error(j.error || 'Request failed.');
  }
  return j;
}
async function run(action, payload) {
  $('msg').textContent = '';
  try { S = await api(action, payload); editing = null; render(); return true; }
  catch (e) { $('msg').textContent = e.message; return false; }
}
function logout() { token = null; S = null; sessionStorage.removeItem('t'); $('view').innerHTML = ''; $('app').hidden = true; $('login').hidden = false; }
$('out').onclick = logout;
$('login').onsubmit = async (e) => {
  e.preventDefault(); $('msg').textContent = '';
  try {
    const j = await api('login', { username: $('u').value, password: $('p').value });
    token = j.token; sessionStorage.setItem('t', token); S = j; $('p').value = ''; tab = 'leave'; render();
  } catch (x) { $('msg').textContent = x.message; }
};

const now = new Date();
$('year').innerHTML = [-1, 0, 1, 2].map((d) => `<option>${now.getFullYear() + d}</option>`).join('');
$('year').value = now.getFullYear();
$('month').innerHTML = MONTHS.map((m, i) => `<option value="${i}">${m}</option>`).join('');
['year', 'month', 'dept'].forEach((id) => ($(id).onchange = render));

function period() {
  const y = +$('year').value, m = +$('month').value;
  const d = (a, b, c) => new Date(Date.UTC(a, b, c)).toISOString().slice(0, 10);
  return { from: d(y, m ? m - 1 : 0, 1), to: d(y, m || 12, 0), label: m ? `${MONTHS[m]} ${y}` : `${y}` };
}
const daysIn = (l, p) => (Date.parse(l.end < p.to ? l.end : p.to) - Date.parse(l.start > p.from ? l.start : p.from)) / 864e5 + 1;
const range = (a, b) => (a === b ? a : `${a} to ${b}`);
const inDept = (s) => !$('dept').value || s.dept === $('dept').value;
const editor = () => S.me.role !== 'staff';
const rows = () => {
  const p = period(), by = new Map(S.staff.filter(inDept).map((s) => [s.id, s]));
  return S.leaves.filter((l) => by.has(l.userId) && l.start <= p.to && l.end >= p.from)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((l) => ({ ...l, s: by.get(l.userId), days: daysIn(l, p) }));
};
const table = (head, body) => `<div class="scroll"><table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${body.join('') || `<tr><td colspan="${head.length}" class="muted">Nothing yet.</td></tr>`}</table></div>`;
const options = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`).join('');
const btn = (act, id, label, cls = 'ghost') => `<button type="button" class="small ${cls}" data-act="${act}" data-id="${esc(id)}">${label}</button>`;

function render() {
  if (!S) return;
  $('login').hidden = true; $('app').hidden = false;
  $('who').textContent = `${S.me.name} (${S.me.role})${S.me.dept ? ' · ' + S.me.dept : ''}`;
  const chosen = $('dept').value;
  $('dept').innerHTML = (S.me.role === 'admin' ? '<option value="">All departments</option>' : '') + options(S.departments.map((d) => [d, d]), chosen);
  const tabs = [['leave', 'Leave'], ['clash', `Clashes (${findClashes(S.leaves, S.staff.filter(inDept), period().from, period().to).length})`]];
  if (editor()) tabs.push(['staff', 'Staff']);
  if (S.me.role === 'admin') tabs.push(['depts', 'Departments']);
  if (!tabs.some((t) => t[0] === tab)) tab = 'leave';
  $('tabs').innerHTML = tabs.map(([k, t]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-id="${k}">${t}</button>`).join('');
  $('view').innerHTML = { leave: leaveView, clash: clashView, staff: staffView, depts: deptView }[tab]();
}

function leaveView() {
  let form = '';
  const people = S.staff.filter(inDept);
  if (editor()) {
    const e = S.leaves.find((l) => l.id === editing) || {};
    form = `<form class="card" id="leaveForm"><h2>${e.id ? 'Edit leave' : 'Add leave'}</h2>
      <label>Staff<select name="userId">${options(people.map((s) => [s.id, `${s.name} (${s.dept})`]), e.userId)}</select></label>
      <div class="row"><label>From<input type="date" name="start" value="${e.start || ''}" required></label><label>To<input type="date" name="end" value="${e.end || ''}" required></label>
      <label>Type<select name="type">${options(S.types.map((t) => [t, t]), e.type)}</select></label></div>
      <button>Save</button> ${e.id ? btn('cancel', '', 'Cancel') : ''}</form>`;
  }
  const body = rows().map((l) => `<tr><td>${esc(l.s.name)}<div class="muted">${esc(l.s.dept)}</div></td><td>${range(l.start, l.end)}</td><td>${l.days}</td><td>${esc(l.type) || '—'}</td>${editor() ? `<td>${btn('editLeave', l.id, 'Edit')} ${btn('removeLeave', l.id, 'Delete', 'del')}</td>` : ''}</tr>`);
  return `${form}<div class="card"><h2>Leave in ${period().label}</h2>${table(['Staff', 'Dates', 'Days', 'Type', ...(editor() ? [''] : [])], body)}
    <p><button type="button" class="ghost" data-act="excel">Excel</button> <button type="button" class="ghost" data-act="pdf">PDF</button></p></div>`;
}
function clashView() {
  const p = period(), list = findClashes(S.leaves, S.staff.filter(inDept), p.from, p.to);
  return `<div class="card"><h2>Leave clashes in ${p.label}</h2>${list.map((c) => `<div class="clash"><b>${range(c.start, c.end)}</b> · ${esc(c.dept)}<br>${c.names.map(esc).join(', ')}</div>`).join('') || '<p class="muted">No clashes.</p>'}</div>`;
}
function staffView() {
  const admin = S.me.role === 'admin';
  const e = S.staff.find((s) => s.id === editing) || {};
  const list = S.staff.filter(inDept).map((s) => `<tr><td>${esc(s.name)}<div class="muted">${esc(s.username)}</div></td><td>${esc(s.dept)}</td><td>${s.role}</td><td>${admin || s.role === 'staff' ? `${btn('editUser', s.id, 'Edit')} ${btn('removeUser', s.id, 'Delete', 'del')}` : ''}</td></tr>`);
  return `<form class="card" id="userForm"><h2>${e.id ? 'Edit person' : 'Add person'}</h2>
    <div class="row"><label>Full name<input name="name" value="${esc(e.name)}" required></label><label>Username<input name="username" value="${esc(e.username)}" autocapitalize="none" required></label>
    <label>Password<input name="password" type="password" autocomplete="new-password" placeholder="${e.id ? 'Leave blank to keep' : 'At least 8 characters'}" ${e.id ? '' : 'required'}></label></div>
    ${admin ? `<div class="row"><label>Department<select name="dept">${options(S.departments.map((d) => [d, d]), e.dept || $('dept').value)}</select></label><label>Role<select name="role">${options([['staff', 'Staff (view only)'], ['supervisor', 'Supervisor']], e.role)}</select></label></div>` : ''}
    <button>Save</button> ${e.id ? btn('cancel', '', 'Cancel') : ''}</form>
    <div class="card"><h2>Staff</h2>${table(['Name', 'Department', 'Role', ''], list)}</div>`;
}
function deptView() {
  return `<form class="card" id="deptForm"><h2>Add department</h2><input name="name" required><button>Add</button></form>
    <div class="card"><h2>Departments</h2>${table(['Name', ''], S.departments.map((d) => `<tr><td>${esc(d)}</td><td>${btn('removeDept', d, 'Delete', 'del')}</td></tr>`))}</div>`;
}

document.addEventListener('submit', async (e) => {
  const action = { leaveForm: 'saveLeave', userForm: 'saveUser', deptForm: 'addDept' }[e.target.id];
  if (!action) return;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  if (editing) data.id = editing;
  if (action === 'saveLeave') { // warn with names before saving
    const me = S.staff.find((s) => s.id === data.userId);
    if (!me) return;
    const names = [...new Set(S.leaves.filter((l) => l.id !== data.id && l.userId !== me.id && l.start <= data.end && l.end >= data.start)
      .map((l) => S.staff.find((s) => s.id === l.userId)).filter((s) => s && s.dept === me.dept).map((s) => s.name))];
    if (names.length && !confirm(`Clash with: ${names.join(', ')}\n\nSave anyway?`)) return;
  }
  await run(action, data);
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  if (act === 'tab') { tab = id; editing = null; render(); }
  else if (act === 'cancel') { editing = null; render(); }
  else if (act === 'editLeave' || act === 'editUser') { editing = id; render(); scrollTo(0, 0); }
  else if (act.startsWith('remove')) { if (confirm('Delete this? It cannot be undone here.')) await run(act, act === 'removeDept' ? { name: id } : { id }); }
  else if (act === 'excel' || act === 'pdf') exportReport(act);
});
function exportReport(kind) {
  const p = period(), title = `Leave report ${p.label}${$('dept').value ? ' - ' + $('dept').value : ''}`;
  const data = [['Staff', 'Department', 'From', 'To', 'Days in period', 'Type'], ...rows().map((l) => [l.s.name, l.s.dept, l.start, l.end, l.days, l.type])];
  if (kind === 'excel') {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Leave');
    XLSX.writeFile(wb, 'leave-report.xlsx');
  } else {
    const doc = new jspdf.jsPDF();
    doc.text(title, 14, 15);
    doc.autoTable({ head: [data[0]], body: data.slice(1), startY: 20 });
    doc.save('leave-report.pdf');
  }
}
if (token) run('get').then((ok) => { if (!ok) logout(); });
