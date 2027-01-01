// Where every role and channel ID is looked up. config.json always wins.
// config.replacedIds = { deadId: newId } is written by /solve when it has to rebuild something that was deleted
const fs = require('fs');
const config = require('./config.json');

const FILE = './config.json';

// Used only while config.json has no value for the key
const DEFAULTS = {
  staffUpdates: '1582389565899939871',
  warnLogs: '1584666207913779373',
  strikeLogs: '1582389584879157419',
  commandLogs: '1586050041662148760',
  trapLogs: '1586050041662148760',
  memberInfo: '1586322923860529152',
  applicationRequests: '1582735784857964645',
  applicationAccepted: '1584612914663268493',
  applicationDeclined: '1582735932447002694',
  ticketCategory: '1584916392795439144',
  punishmentsChannel: '1582419985769173104',
  suspendedRole: '1582418838098809027',
  levelsChannel: '1587203764249567424',
  forumChannel: '1583724405547204698',
  suggestionChannel: '1585192297727795231',
  faqChannel: '1585201500261449957',
};

// The ID to use now for an ID written in the code
const live = id => config.replacedIds?.[id] || id;
const get = key => key.split('.').reduce((o, k) => o?.[k], config);
const idOf = key => get(key) || live(DEFAULTS[key]);

const swap = (value, from, to) => value === from ? to
  : Array.isArray(value) ? value.map(v => swap(v, from, to))
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v, from, to)]))
  : value;

function apply(target, { key, from, to }) {
  if (from) {
    const map = target.replacedIds || {};
    delete target.replacedIds;
    for (const k of Object.keys(target)) target[k] = swap(target[k], from, to);
    for (const k of Object.keys(map)) if (map[k] === from) map[k] = to;
    target.replacedIds = { ...map, [from]: to };
  } else {
    const path = key.split('.'), last = path.pop();
    path.reduce((o, k) => o[k] ||= {}, target)[last] = to;
  }
}

// Changes one ID in config.json and in memory. Give `from` to replace a dead ID everywhere, or `key` to fill an empty setting.
// The file is read again first, because the web panel can change it too. A copy is kept once per `backup` name
function change(edit, backup) {
  const file = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  if (backup && !fs.existsSync(backup)) fs.copyFileSync(FILE, backup);
  apply(file, edit);
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(file, null, 2));
  fs.renameSync(`${FILE}.tmp`, FILE);
  apply(config, edit);
}

module.exports = { DEFAULTS, live, get, idOf, change };
