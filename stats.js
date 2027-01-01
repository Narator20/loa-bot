// Staff activity charts and invite tracking
const { SlashCommandBuilder, AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const { createCanvas } = require('@napi-rs/canvas');

const DAY = 86400000, TZ = 4 * 3600000;
const KINDS = [['msg', 'Messages', '#fde047'], ['claim', 'Claims', '#34d399'], ['close', 'Closes', '#60a5fa'], ['cmd', 'Commands', '#f97316']];

module.exports = ({ client, data, save, commands, rankOf, backdrop }) => {
  data.activity ||= {};
  data.invites ||= {};
  let dirty = false;
  const day = (ago = 0) => new Date(Date.now() + TZ - ago * DAY).toISOString().slice(0, 10);

  function bump(userId, kind) {
    const today = data.activity[day()] ||= {};
    const row = today[userId] ||= {};
    row[kind] = (row[kind] || 0) + 1;
    dirty = true;
  }
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    for (const key of Object.keys(data.activity)) if (key < day(90)) delete data.activity[key];
    save();
  }, 60000).unref();

  client.on('messageCreate', m => {
    if (m.guild && !m.author.bot && m.member && rankOf(m.member) < 99) bump(m.author.id, 'msg');
  });

  const chart = new SlashCommandBuilder().setName('staffchart').setDescription('Staff activity chart')
    .addUserOption(o => o.setName('user').setDescription('One person, day by day'))
    .addIntegerOption(o => o.setName('days').setDescription('Default 14').setMinValue(7).setMaxValue(60));
  const invites = new SlashCommandBuilder().setName('invites').setDescription('Who invited whom')
    .addUserOption(o => o.setName('user').setDescription('Member to look up'));
  commands.push(chart, invites);
  const names = new Set(['staffchart', 'invites']);

  const totals = (userId, days) => {
    const out = {};
    for (let n = 0; n < days; n++) for (const [k, v] of Object.entries(data.activity[day(n)]?.[userId] || {})) out[k] = (out[k] || 0) + v;
    return out;
  };
  const sum = row => KINDS.reduce((a, [k]) => a + (row[k] || 0), 0);

  async function draw(title, rows) { // rows: [label, counts]
    const canvas = createCanvas(1000, 540);
    const c = canvas.getContext('2d');
    const text = (value, x, y, font, fill, max, align = 'left') => { c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(value, x, y, max); };
    backdrop(c, 1000, 540);
    c.fillStyle = 'rgba(12,7,2,0.9)'; c.beginPath(); c.roundRect(24, 24, 952, 492, 18); c.fill();
    text(title, 50, 72, '30px Pop700', '#ffffff', 900);
    KINDS.forEach(([, name, color], n) => {
      c.fillStyle = color; c.fillRect(50 + n * 170, 92, 16, 16);
      text(name, 74 + n * 170, 106, '17px Pop400', '#ffffff', 130);
    });
    const max = Math.max(1, ...rows.map(([, r]) => sum(r)));
    const slot = 900 / rows.length;
    rows.forEach(([name, row], n) => {
      const x = 50 + n * slot + slot * 0.15, w = slot * 0.7;
      let y = 450;
      for (const [key, , color] of KINDS) {
        const h = (row[key] || 0) / max * 300;
        c.fillStyle = color; c.fillRect(x, y - h, w, h);
        y -= h;
      }
      if (rows.length <= 20) text(String(sum(row)), x + w / 2, y - 8, '15px Pop700', '#fde68a', slot, 'center');
      if (rows.length <= 20 || n % Math.ceil(rows.length / 10) === 0) text(name, x + w / 2, 480, '14px Pop400', '#ffffff', rows.length <= 20 ? slot - 4 : 70, 'center');
    });
    return new AttachmentBuilder(await canvas.encode('png'), { name: 'activity.png' });
  }

  // ---- invites: compare use counts before and after a join ----
  const cache = new Map(); // code -> { uses, max, inviter }
  const gone = new Map(); // single-use invites are deleted as they are used
  let queue = Promise.resolve();
  const snapshot = i => [i.code, { uses: i.uses || 0, max: i.maxUses, inviter: i.inviterId }];
  async function load(guild) {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) return null;
    return new Map((await guild.invites.fetch()).map(snapshot));
  }
  client.once('clientReady', async () => {
    for (const guild of client.guilds.cache.values()) {
      for (const [code, v] of (await load(guild).catch(() => null)) || []) cache.set(code, v);
    }
  });
  client.on('inviteCreate', i => cache.set(...snapshot(i)));
  client.on('inviteDelete', i => {
    const old = cache.get(i.code);
    if (old) gone.set(i.code, { ...old, at: Date.now() });
    cache.delete(i.code);
  });
  client.on('guildMemberAdd', member => {
    queue = queue.then(async () => {
      const now = await load(member.guild);
      if (!now) return;
      const used = [...now].filter(([code, v]) => v.uses > (cache.get(code)?.uses ?? 0));
      if (!used.length) used.push(...[...gone].filter(([, v]) => v.max && v.uses === v.max - 1 && Date.now() - v.at < 10000));
      const [code, v] = used.length === 1 ? used[0] : []; // unsure when two changed
      data.invites[member.id] = { inviter: v?.inviter || null, code: code || null, at: Date.now() };
      cache.clear();
      for (const [k, x] of now) cache.set(k, x);
      save();
    }).catch(e => console.error('Invite tracking:', e.message));
  });
  client.on('guildMemberRemove', m => {
    if (data.invites[m.id]) { data.invites[m.id].left = Date.now(); save(); }
  });

  const invitedBy = userId => {
    const all = Object.values(data.invites).filter(x => x.inviter === userId);
    return { total: all.length, stayed: all.filter(x => !x.left).length };
  };

  async function command(i) {
    const user = i.options.getUser('user');
    if (i.commandName === 'invites') {
      if (user) {
        const from = data.invites[user.id];
        const n = invitedBy(user.id);
        return i.editReply({ content: `<@${user.id}>\nInvited by: ${from?.inviter ? `<@${from.inviter}> (\`${from.code}\`)` : 'Unknown'}\nHas invited: ${n.total}, still here: ${n.stayed}`, allowedMentions: { parse: [] } });
      }
      const top = [...new Set(Object.values(data.invites).map(x => x.inviter).filter(Boolean))]
        .map(id => [id, invitedBy(id)]).sort((a, b) => b[1].stayed - a[1].stayed).slice(0, 10);
      return i.editReply({ content: `**Top inviters**\n${top.map(([id, n], at) => `${at + 1}. <@${id}>: ${n.stayed} still here (${n.total} total)`).join('\n') || 'No invites tracked yet.'}`, allowedMentions: { parse: [] } });
    }
    const days = i.options.getInteger('days') || 14;
    let title, rows;
    if (user) {
      title = `${user.username} · last ${days} days`;
      rows = Array.from({ length: days }, (_, n) => day(days - 1 - n)).map(d => [d.slice(5), data.activity[d]?.[user.id] || {}]);
    } else {
      title = `Most active staff · last ${days} days`;
      const ids = new Set();
      for (let n = 0; n < days; n++) Object.keys(data.activity[day(n)] || {}).forEach(id => ids.add(id));
      const top = [...ids].map(id => [id, totals(id, days)]).sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 10);
      rows = await Promise.all(top.map(async ([id, r]) => [(await client.users.fetch(id).catch(() => null))?.username || id, r]));
    }
    if (!rows.length) return i.editReply('No activity recorded yet. Counting starts from this update.');
    return i.editReply({ files: [await draw(title, rows)] });
  }

  return { names, command, bump, totals, invitedBy };
};
