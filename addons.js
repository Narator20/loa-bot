const {
  SlashCommandBuilder, AttachmentBuilder, MessageFlags, ContainerBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, TextDisplayBuilder,
} = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { idOf } = require('./ids.js');

const DAY = 86400000, MIN = 60000;
const TZ = 4 * 3600000; // Georgian time, used for the monthly warn reset
const UNCLAIMED = 30 * MIN, UNANSWERED = 180 * MIN;

module.exports = ctx => {
  const { client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, CREATOR, apps, healthCheck, syncPunishRoles, pingRole, backdrop, perms, stats, levels } = ctx;
  for (const key of ['timezones', 'dropoff', 'closedBy']) data[key] ||= {};
  data.answerArchive ||= [];
  const stamp = ms => `<t:${Math.floor(ms / 1000)}:R>`;
  const logChannel = () => idOf('memberInfo');

  const cmd = (name, text) => new SlashCommandBuilder().setName(name).setDescription(text);
  const typeOpt = c => c.addStringOption(o => o.setName('type').setDescription('Application').setRequired(true)
    .addChoices(...Object.keys(apps.types).map(v => ({ name: v, value: v }))));
  const list = [
    cmd('timezone', 'Share your local time with ticket staff (optional)')
      .addNumberOption(o => o.setName('utc').setDescription('UTC offset, like 4 or -5. Leave empty to remove').setMinValue(-12).setMaxValue(14)),
    cmd('withdraw', 'Withdraw your application'),
    typeOpt(cmd('appquestions', 'Read the full application questions')),
    typeOpt(cmd('appstats', 'See where applicants give up')),
    cmd('dashboard', 'Your profile').addUserOption(o => o.setName('user').setDescription('Another person (High Staff)')),
  ];
  commands.push(...list);
  const names = new Set(list.map(c => c.name));

  function localTime(userId) {
    const offset = data.timezones[userId];
    if (offset === undefined) return '';
    const time = new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16);
    return `\n**Their local time:** ${time} (UTC${offset >= 0 ? '+' : ''}${offset}) when this was updated`;
  }

  // ---- applications ----
  function dropped(app) {
    const counts = data.dropoff[app.type] ||= {};
    counts[app.answers.length] = (counts[app.answers.length] || 0) + 1;
    save();
  }

  // Flags long answers that match someone else's earlier application
  function copied(userId, app) {
    const groups = text => {
      const words = text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
      return words.length < 12 ? null : new Set(words.slice(4).map((_, n) => words.slice(n, n + 5).join(' ')));
    };
    const hits = [];
    app.answers.forEach((answer, n) => {
      const mine = groups(answer);
      if (!mine) return;
      const match = data.answerArchive.find(old => old.user !== userId && old.answers.some(other => {
        const theirs = groups(other);
        return theirs && [...mine].filter(g => theirs.has(g)).length / mine.size > 0.6;
      }));
      if (match) hits.push(`Q${n + 1} looks like <@${match.user}>'s answer`);
    });
    data.answerArchive.push({ user: userId, answers: app.answers });
    data.answerArchive = data.answerArchive.slice(-200);
    return hits.length ? `\n⚠️ **Possible copying:** ${hits.join(', ')}` : '';
  }

  async function dashboard(i, viewerRank) {
    const user = i.options.getUser('user') || i.user;
    const id = user.id;
    if (id !== i.user.id && viewerRank > HIGH_STAFF) return i.editReply('Only High Staff can view other profiles.');
    const member = await i.guild.members.fetch(id).catch(() => null);
    const rank = member ? rankOf(member) : 99;
    if (rank === 99) return i.editReply('That user is not staff.');
    const count = type => Object.values(data.cases || {}).filter(c => c.user === id && c.type === type && c.active).length;
    const mine = Object.entries(data.tickets).filter(([, t]) => t.claimedBy === id).map(([channel]) => `<#${channel}>`);
    const tasks = Object.values(data.tasks || {}).filter(t => t.user === id);
    const loa = data.loas[id];
    const rankName = RANKS[rank][0];
    const month = stats.totals(id, 30);
    const invited = stats.invitedBy(id);
    const checks = Object.values(data.screenshares || {}).filter(s => s.by === id && s.result).length;
    const since = data.staffSince?.[id];

    const canvas = createCanvas(1000, 640);
    const c = canvas.getContext('2d');
    const shape = (x, y, w, h, r, fill) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
    const text = (value, x, y, font, fill, max, align = 'left') => { c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(value, x, y, max); };
    backdrop(c, 1000, 640);
    shape(36, 36, 184, 184, 22, '#fbbf24');
    shape(42, 42, 172, 172, 18, '#1c1005');
    const face = await loadImage(user.displayAvatarURL({ extension: 'png', size: 256 })).catch(() => null);
    if (face) {
      c.save(); c.beginPath(); c.roundRect(48, 48, 160, 160, 14); c.clip();
      c.drawImage(face, 48, 48, 160, 160); c.restore();
    }
    text('STAFF PROFILE', 252, 80, '24px Pop700', '#fbbf24', 700);
    text(user.username, 252, 146, '56px Pop700', '#ffffff', 700);
    c.font = '24px Pop700';
    shape(252, 170, c.measureText(rankName).width + 44, 46, 10, '#fbbf24');
    text(rankName, 274, 201, '24px Pop700', '#160c02', 600);

    const tiles = [
      ['WARNS', `${count('warn')}/3`], ['STRIKES', `${count('strike')}/3`], ['LOA', !loa ? 'None' : loa.status === 'pending' ? 'Pending' : 'Active'],
      ['CLAIMED NOW', String(mine.length)], ['CLOSED', String(data.closedBy[id] || 0)], ['OPEN TASKS', String(tasks.length)],
      ['MESSAGES 30D', String(month.msg || 0)], ['PC CHECKS', String(checks)], ['INVITES', String(invited.stayed)],
    ];
    tiles.forEach(([label, value], n) => {
      const x = 36 + (n % 3) * 312, y = 248 + Math.floor(n / 3) * 122;
      shape(x, y, 304, 110, 16, '#fbbf24');
      shape(x + 3, y + 3, 298, 104, 14, '#140b04');
      text(value, x + 152, y + 62, '46px Pop700', '#ffffff', 280, 'center');
      text(label, x + 152, y + 94, '18px Pop700', '#fbbf24', 280, 'center');
    });

    const date = ms => `<t:${Math.floor(ms / 1000)}:D> (${stamp(ms)})`;
    const history = (data.rankHistory?.[id] || []).slice(-5).reverse().map(h => `- ${h.rank} · <t:${Math.floor(h.at / 1000)}:d> · by ${h.by}`);
    const extra = [
      `**<@${id}>**`,
      `**Level:** ${levels.summary(id).level}${levels.summary(id).place ? ` · rank #${levels.summary(id).place}` : ''}`,
      member.joinedTimestamp && `**Joined the server:** ${date(member.joinedTimestamp)}`,
      `**Account created:** ${date(user.createdTimestamp)}`,
      `**Staff since:** ${since ? date(since) : 'Not recorded (High Staff can set it with /staffsince)'}`,
      `**LOAs taken:** ${Object.values(data.loaHistory || {}).filter(h => h.user === id).length}${loa?.status === 'active' ? ` · current one ends ${stamp(loa.until)}` : ''}`,
      `**Activity, 30 days:** ${month.claim || 0} claims · ${month.close || 0} closes · ${month.cmd || 0} commands`,
      data.tempRanks?.[id] && `**Temporary rank ends:** ${stamp(data.tempRanks[id].until)}`,
      data.timezones[id] !== undefined && `**Timezone:** UTC${data.timezones[id] >= 0 ? '+' : ''}${data.timezones[id]}`,
      history.length && `**Rank history**\n${history.join('\n')}`,
      mine.length && `**Claimed tickets:** ${mine.join(' ')}`,
      tasks.length && `**Tasks**\n${tasks.map(t => `- ${t.text} (due ${stamp(t.due)})`).join('\n')}`,
    ].filter(Boolean).join('\n');
    const box = new ContainerBuilder().setAccentColor(0xf97316)
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://dashboard.png')))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(extra.slice(0, 3000)));
    return i.editReply({
      components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
      files: [new AttachmentBuilder(await canvas.encode('png'), { name: 'dashboard.png' })],
    });
  }

  // ---- commands ----
  async function command(i, rank) {
    const { commandName: name, options: o, user } = i;
    const reply = content => i.editReply({ content: content.slice(0, 1990), allowedMentions: { parse: [] } });

    if (name === 'timezone') {
      const offset = o.getNumber('utc');
      if (offset === null) delete data.timezones[user.id];
      else data.timezones[user.id] = offset;
      save();
      return reply(offset === null ? 'Your local time is no longer shared.' : `Saved. Staff in your tickets can see your local time.${localTime(user.id)}`);
    }
    if (name === 'withdraw') {
      const app = data.applications[user.id];
      if (!app || app.status === 'deciding') return reply('You have no application to withdraw.');
      delete data.applications[user.id];
      save();
      if (app.messageId) {
        const channel = await client.channels.fetch(idOf('applicationRequests')).catch(() => null);
        await channel?.messages.delete(app.messageId).catch(console.error);
      }
      return reply('Your application was withdrawn.');
    }
    // Members get their own level profile. Only High Staff can look at other people
    if (name === 'dashboard') {
      const target = o.getUser('user') || user;
      if (target.id !== user.id && rank > HIGH_STAFF) return reply('You can only view your own dashboard.');
      const member = target.id === user.id ? i.member : await i.guild.members.fetch(target.id).catch(() => null);
      return !member || rankOf(member) === 99 ? levels.profile(i, target) : dashboard(i, rank);
    }
    if (rank > RANKS.length - 1) return reply('Only staff can use this.');

    if (name === 'appquestions') {
      const type = apps.types[o.getString('type')];
      const text = type.questions.map(([title, question], n) => `${n + 1}. ${title}\n${question}`).join('\n\n');
      return i.editReply({ content: `**${type.name}**: full questions attached.`, files: [new AttachmentBuilder(Buffer.from(text), { name: 'questions.txt' })] });
    }
    if (name === 'appstats') {
      if (!perms.allows('appstats', rank)) return reply('You do not have permission to see this.');
      const key = o.getString('type');
      const lines = Object.entries(data.dropoff[key] || {}).sort((a, b) => b[1] - a[1])
        .map(([n, count]) => `Question ${+n + 1} (${apps.types[key].questions[n]?.[0] || '?'}): ${count} gave up`);
      return reply(`**${apps.types[key].name}**\n${lines.join('\n') || 'Nobody has given up yet.'}`);
    }
  }

  // ---- two staff typing in one ticket ----
  const typing = new Map(), warned = new Map();
  client.on('typingStart', async t => {
    const ticket = data.tickets[t.channel.id];
    if (!ticket || t.user.bot || t.user.id === ticket.owner) return;
    const member = t.member || await t.guild?.members.fetch(t.user.id).catch(() => null);
    if (!member || rankOf(member) === 99) return;
    const now = Date.now();
    const other = typing.get(t.channel.id);
    typing.set(t.channel.id, { id: t.user.id, at: now });
    if (!other || other.id === t.user.id || now - other.at > 10000 || now - (warned.get(t.channel.id) || 0) < 2 * MIN) return;
    warned.set(t.channel.id, now);
    await t.user.send(`✍️ <@${other.id}> is also typing a reply in <#${t.channel.id}>.`).catch(() => {});
  });

  client.on('messageCreate', m => {
    const ticket = data.tickets[m.channelId];
    if (!ticket || m.author.bot) return;
    if (m.author.id === ticket.owner) ticket.ownerWaiting ||= Date.now();
    else delete ticket.ownerWaiting;
    delete ticket.nudged;
    save();
  });

  // ---- returning punished users ----
  client.on('guildMemberAdd', async member => {
    const mod = (data.modlog || []).filter(m => m.user === member.id);
    const cases = Object.values(data.cases || {}).filter(c => c.user === member.id);
    const listed = data.blacklist[member.id];
    if (!mod.length && !cases.length && !listed) return;
    await send(member.guild, logChannel(), await notice({
      target: member.user, heading: 'Returning punished user', icon: '⚠️', pill: 'CHECK', color: '#f43f5e',
      text: `<@${member.id}> (\`${member.id}\`) is back.\n**Mutes and bans:** ${mod.map(m => m.type.toLowerCase()).join(', ') || 'none'}\n**Warns and strikes:** ${cases.length}\n**Staff blacklisted:** ${listed ? 'yes' : 'no'}`,
    })).catch(console.error);
  });

  // ---- timed jobs ----
  async function expireWarns() {
    const month = new Date(Date.now() + TZ).toISOString().slice(0, 7);
    if (!data.warnMonth) { data.warnMonth = month; return save(); } // first run: wait for the next 1st
    if (data.warnMonth === month) return;
    data.warnMonth = month;
    const old = Object.values(data.cases || {}).filter(c => c.type === 'warn' && c.active);
    for (const c of old) { c.active = false; c.expired = true; }
    save();
    for (const guild of client.guilds.cache.values()) {
      for (const id of new Set(old.map(c => c.user))) {
        const member = await guild.members.fetch(id).catch(() => null);
        if (member) await syncPunishRoles(member).catch(console.error);
      }
    }
    if (old.length) await client.users.fetch(CREATOR).then(u => u.send(`🧹 Monthly reset: ${old.length} warn(s) expired.`)).catch(() => {});
  }

  async function reminders() {
    for (const [id, t] of Object.entries(data.tickets)) {
      t.seenAt ||= Date.now();
      const free = !t.claimedBy && !t.freeReminded && t.kind !== 'application' && Date.now() - t.seenAt > ({ urgent: 10, high: 20, low: 60 }[t.priority] * MIN || UNCLAIMED);
      const forgotten = t.claimedBy && !t.nudged && t.ownerWaiting && Date.now() - t.ownerWaiting > UNANSWERED;
      if (!free && !forgotten) continue;
      const channel = await client.channels.fetch(id).catch(() => null);
      if (!channel) continue;
      if (free) t.freeReminded = true; else t.nudged = true;
      save();
      const ping = t.escalated ? config.highStaffRole : pingRole(t.kind);
      await channel.send(free
        ? { content: `⏰ <@&${ping}> this ticket is still not claimed.`, allowedMentions: { roles: [ping] } }
        : { content: `⏰ <@${t.claimedBy}> the user is waiting for your reply.`, allowedMentions: { users: [t.claimedBy] } }).catch(console.error);
    }
  }

  // DMs the creator only when something new goes wrong
  let lastReport = '';
  async function permissionWatch() {
    for (const guild of client.guilds.cache.values()) {
      const report = (await healthCheck(guild)).map(p => `- ${p}`).join('\n');
      if (report && report !== lastReport) {
        const user = await client.users.fetch(CREATOR);
        await user.send(`⚠️ **Something changed in ${guild.name}**\n${report}`.slice(0, 1990));
      }
      lastReport = report;
    }
  }

  client.once('clientReady', async () => {
    for (const guild of client.guilds.cache.values()) lastReport = (await healthCheck(guild).catch(() => [])).map(p => `- ${p}`).join('\n');
    setInterval(() => Promise.all([expireWarns(), reminders()]).catch(console.error), MIN);
    setInterval(() => permissionWatch().catch(console.error), 10 * MIN);
  });

  const closed = closedBy => {
    if (closedBy !== client.user.id) data.closedBy[closedBy] = (data.closedBy[closedBy] || 0) + 1;
  };

  return { names, command, localTime, dropped, copied, closed };
};
