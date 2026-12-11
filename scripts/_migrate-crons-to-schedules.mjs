import fs from 'fs';

const path = 'vercel.json';
const j = JSON.parse(fs.readFileSync(path, 'utf8'));
const used = new Set();

function scheduleName(c) {
  // Vercel schedule names: ASCII letters/digits/`.`/`_`/`-` only (no commas).
  const base = c.path.replace(/^\/api\/cron\//, '').replace(/[^\w.-]+/g, '-');
  const sched = c.schedule
    .replace(/\s+/g, '')
    .replace(/\*/g, 'x')
    .replace(/\//g, 's')
    .replace(/,/g, '-')
    .replace(/[^0-9a-zA-Z._-]+/g, '');
  let name = `${base}__${sched}`.replace(/_+/g, '_').slice(0, 64);
  if (used.has(name)) {
    let i = 2;
    while (used.has(`${name}_${i}`)) i++;
    name = `${name}_${i}`;
  }
  used.add(name);
  return name;
}

if (!j.crons?.length) {
  console.log('no crons to migrate; schedules=', Object.keys(j.schedules || {}).length);
  process.exit(0);
}

const schedules = { ...(j.schedules || {}) };
for (const c of j.crons) {
  const name = scheduleName(c);
  schedules[name] = {
    schedule: c.schedule,
    path: c.path,
    requestMethod: 'GET',
  };
}
delete j.crons;
j.schedules = schedules;
fs.writeFileSync(path, JSON.stringify(j, null, 2) + '\n');
console.log('migrated schedules', Object.keys(schedules).length);
for (const [k, v] of Object.entries(schedules)) {
  if (/agentic|growth/.test(k) || /agentic|growth/.test(v.path)) {
    console.log(k, v);
  }
}
