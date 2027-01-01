// data.json: loading, safe saving, tables and migrations
const fs = require('fs');

const FILE = './data.json', BACKUP = './data.json.bak';
const object = () => ({}), list = () => [];

// Every table the bot uses: [empty value, what it holds]. A new feature only needs a line here
const TABLES = {
  staffSince: [object, 'Staff members and join dates'],
  rankHistory: [object, 'Promotions, demotions and staff movement history'],
  tempRanks: [object, 'Temporary ranks'],
  blacklist: [object, 'Staff blacklist'],
  cases: [object, 'Warns, strikes and their history'],
  loas: [object, 'LOA requests and active LOAs'],
  loaHistory: [object, 'LOA history'],
  tickets: [object, 'Open tickets, including appeals'],
  ticketHistory: [object, 'Past tickets, including appeals'],
  closedLog: [list, 'Closed ticket log'],
  ticketBans: [object, 'Ticket blacklist'],
  cooldowns: [object, 'Ticket cooldowns'],
  closedBy: [object, 'Tickets closed per staff member'],
  perms: [object, 'Command permissions'],
  applications: [object, 'Open applications'],
  rejected: [object, 'Declined applications'],
  closed: [object, 'Closed application types'],
  dropoff: [object, 'Where applicants quit'],
  answerArchive: [list, 'Old application answers'],
  panels: [object, 'Posted panels'],
  honeypots: [object, 'Trap channels'],
  tempbans: [object, 'Temporary bans'],
  modlog: [list, 'Mutes and bans'],
  incidents: [list, 'Incidents'],
  screenshares: [object, 'Screenshare sessions'],
  suspended: [object, 'Suspended players'],
  clients: [object, 'Banned clients'],
  tasks: [object, 'Staff tasks'],
  polls: [object, 'Polls'],
  timezones: [object, 'Timezones'],
  activity: [object, 'Staff activity'],
  hourly: [object, 'Messages per hour'],
  invites: [object, 'Invites'],
  levels: [object, 'Levels'],
  changelog: [list, 'Changelog'],
  panelAccounts: [object, 'Web panel accounts'],
  systemLog: [list, 'System log of /solve runs'],
  resourceNames: [object, 'Last known role and channel names'],
};

// Add a step to change the shape of old data. Each runs once, in order. Never delete data here
const MIGRATIONS = [
  data => { // 1: case and session numbers must be higher than every saved one
    const next = (value, ids) => Math.max(Number.isInteger(value) ? value : 1, 1, ...ids.map(id => Number(id) + 1).filter(Number.isInteger));
    data.nextCase = next(data.nextCase, Object.keys(data.cases));
    data.nextSession = next(data.nextSession, Object.keys(data.screenshares));
  },
];

// Creates missing tables and runs new migrations. Returns what it changed
function repair(data) {
  const notes = { created: [], repaired: [], problems: [] };
  for (const [name, [empty, label]] of Object.entries(TABLES)) {
    const value = data[name], wantsList = Array.isArray(empty());
    if (value && typeof value === 'object' && Array.isArray(value) === wantsList) continue;
    if (value != null) { // wrong type: keep the old value under another name
      const kept = `${name}_broken_${Date.now()}`;
      data[kept] = value;
      notes.problems.push(`Table \`${name}\` was damaged. It was reset and the old value is kept as \`${kept}\``);
    } else notes.created.push(`Table \`${name}\`: ${label}`);
    data[name] = empty();
  }
  const from = Number.isInteger(data.schemaVersion) ? data.schemaVersion : 0;
  for (let n = from; n < MIGRATIONS.length; n++) {
    MIGRATIONS[n](data);
    data.schemaVersion = n + 1;
    notes.repaired.push(`Database migration ${n + 1} applied`);
  }
  return notes;
}

const read = file => {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('it is not a JSON object');
  return value;
};

// Missing file: start empty, or from the backup if there is one. Damaged file: set it aside, then the same
function load() {
  const problems = [];
  let data;
  if (fs.existsSync(FILE)) {
    try {
      data = read(FILE);
    } catch (e) {
      const kept = `./data.damaged-${Date.now()}.json`;
      fs.copyFileSync(FILE, kept); // if this fails, stop: never overwrite the only copy
      problems.push(`data.json could not be read (${e.message}). The damaged file is kept as \`${kept.slice(2)}\``);
    }
  }
  if (data) fs.copyFileSync(FILE, BACKUP); // the last version known to be good
  else if (fs.existsSync(BACKUP)) {
    try {
      data = read(BACKUP);
      problems.push('Data was restored from `data.json.bak`, made when the bot last started');
    } catch (e) {
      problems.push(`\`data.json.bak\` could not be read either (${e.message}), so the bot started empty`);
    }
  } else if (problems.length) problems.push('There was no backup, so the bot started empty');
  data ||= {};

  // Written next to the old file and then swapped in, so a crash never leaves half a file
  const save = () => {
    const text = JSON.stringify(data, null, 2);
    fs.writeFileSync(`${FILE}.tmp`, text);
    try {
      fs.renameSync(`${FILE}.tmp`, FILE);
    } catch { // the file can be locked for a moment, for example by a virus scanner
      fs.writeFileSync(FILE, text);
    }
  };
  problems.push(...repair(data).problems);
  for (const p of problems) console.error('Database:', p);
  save();
  return { data, save, problems };
}

module.exports = { FILE, TABLES, load, repair };
