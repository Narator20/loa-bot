const {
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ContainerBuilder, TextDisplayBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { live } = require('./ids.js');

const DAY = 86400000, HOUR = 3600000;
const RULES = { public: live('1582458621810319371'), staff: live('1582389556949553306') };
const STAFF_LIST = live('1586484997227937966');
const LIMITS = { open: 2, cooldown: 10 * 60000, accountDays: 30, serverDays: 7 };
const FORMS = { // [question, long answer?]
  support: [['What do you need help with?', true], ['Your Minecraft name', false]],
  report: [['Who are you reporting?', false], ['What happened?', true], ['Evidence (links)', true]],
  appeal: [['Which punishment are you appealing?', false], ['Why should it be lifted?', true]],
  high: [['Subject', false], ['Details', true]],
};

module.exports = ctx => {
  const { client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, BRAND, CREATOR, backdrop, handleTicket, finishTicket, COMMAND_LOG, perms, icons } = ctx;
  for (const key of ['ticketBans', 'ticketHistory', 'cooldowns', 'tasks']) data[key] ||= {};
  data.modlog ||= [];
  const stamp = (ms, f = 'R') => `<t:${Math.floor(ms / 1000)}:${f}>`;
  const card = o => notice({ icon: '📝', pill: 'INFO', color: '#fbbf24', title: BRAND, ...o });
  const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

  // ---- commands ----
  const cmd = (name, text) => new SlashCommandBuilder().setName(name).setDescription(text);
  const user = (c, required = true) => c.addUserOption(o => o.setName('user').setDescription('User').setRequired(required));
  const str = (c, name, required = true) => c.addStringOption(o => o.setName(name).setDescription(name).setRequired(required).setMaxLength(300));
  const int = (c, name, max, required = true) => c.addIntegerOption(o => o.setName(name).setDescription(name).setRequired(required).setMinValue(1).setMaxValue(max));
  const list = [
    int(cmd('purge', 'Delete recent messages'), 'amount', 100)
      .addUserOption(o => o.setName('user').setDescription('Only from this user'))
      .addStringOption(o => o.setName('keyword').setDescription('Only containing this'))
      .addBooleanOption(o => o.setName('links').setDescription('Only messages with links')),
    cmd('task', 'Staff to-dos').addSubcommand(s => { user(s.setName('assign').setDescription('Give someone a task')); str(s, 'task'); return int(s, 'days', 90); }),
    cmd('rules', 'Server rules').addSubcommand(s => str(s.setName('search').setDescription('Find a rule'), 'words')
      .addBooleanOption(o => o.setName('staff').setDescription('Search staff rules (staff only)'))),
    cmd('staffhelp', 'Commands you can use'),
    cmd('stafflist', 'Post the self-updating staff list'),
    cmd('ticketblacklist', 'Block someone from tickets')
      .addSubcommand(s => { user(s.setName('add').setDescription('Block')); int(s, 'days', 365); return str(s, 'reason'); })
      .addSubcommand(s => user(s.setName('remove').setDescription('Unblock'))),
  ];
  commands.push(...list);
  const names = new Set(list.map(c => c.name));

  // ---- ticket forms and limits ----
  const modal = (kind, title) => new ModalBuilder().setCustomId(`ticket:reason:${kind}`).setTitle(`${title} Ticket`)
    .addComponents(FORMS[kind].map(([label, long], n) => new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId(`q${n}`).setLabel(label).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(true).setMaxLength(long ? 400 : 100))));
  const answers = (i, kind) => i.reason || FORMS[kind].map(([label], n) => `\n> **${label}** ${i.fields.getTextInputValue(`q${n}`)}`).join('');

  function blocked(id) {
    if (id === CREATOR) return null;
    const ban = data.ticketBans[id];
    if (ban?.until > Date.now()) return `You are blocked from tickets until ${stamp(ban.until, 'f')}: ${ban.reason}`;
    if (Object.values(data.tickets).filter(t => t.owner === id && t.kind !== 'screenshare').length >= LIMITS.open) return `You can have ${LIMITS.open} open tickets at most.`;
    const wait = (data.cooldowns[id] || 0) + LIMITS.cooldown;
    return wait > Date.now() ? `Please wait, you can open a new ticket ${stamp(wait)}.` : null;
  }

  // ---- history, status, close and reopen ----
  async function history(i, ticket, allowed) {
    if (!allowed) return i.reply({ content: 'Only staff can see this.', flags: MessageFlags.Ephemeral });
    const tickets = (data.ticketHistory[ticket.owner] || []).slice(-5).reverse()
      .map(t => `- ${stamp(t.at, 'd')} ${t.kind}: ${t.reason.replace(/\n|> |\*\*/g, ' ').slice(0, 80)}`);
    const cases = Object.values(data.cases || {}).filter(c => c.user === ticket.owner).slice(-5).map(c => `- ${c.type} #${c.id}${c.active ? '' : ' (old)'}: ${c.reason.slice(0, 60)}`);
    const mod = data.modlog.filter(m => m.user === ticket.owner).slice(-5).map(m => `- ${m.type.toLowerCase()} ${stamp(m.at, 'd')}`);
    const show = a => a.join('\n') || 'None';
    return i.reply({ flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
      content: `**Past tickets**\n${show(tickets)}\n**Warns and strikes**\n${show(cases)}\n**Mutes and bans**\n${show(mod)}`.slice(0, 1990) });
  }

  async function status(userId, text, row) {
    const target = await client.users.fetch(userId).catch(() => null);
    await target?.send(await card({ target, heading: 'Ticket update', icon: '🎫', text, row })).catch(() => {});
  }

  async function closed(channel, ticket) {
    const all = data.ticketHistory[ticket.owner] ||= [];
    const entry = { kind: ticket.kind, reason: ticket.reason || 'Not given', at: Date.now(), guildId: channel.guild.id };
    all.push(entry);
    if (ticket.kind !== 'screenshare') data.cooldowns[ticket.owner] = Date.now();
    save();
    if (!FORMS[ticket.kind]) return;
    await status(ticket.owner, `**Status:** Resolved\nYour ${ticket.kind} ticket was closed. You can reopen it for 48 hours.`,
      new ActionRowBuilder().addComponents(button(`tk2:reopen:${entry.at}`, 'Reopen', ButtonStyle.Primary)));
  }

  async function reopen(i) {
    const entry = data.ticketHistory[i.user.id]?.find(t => String(t.at) === i.customId.split(':')[2]);
    if (!entry || entry.reopened || Date.now() - entry.at > 2 * DAY) return i.reply('This ticket can no longer be reopened.');
    const ban = data.ticketBans[i.user.id];
    if (ban?.until > Date.now()) return i.reply('You are blocked from tickets.');
    entry.reopened = true;
    await i.deferReply();
    const guild = await client.guilds.fetch(entry.guildId);
    const member = await guild.members.fetch(i.user.id);
    delete data.cooldowns[i.user.id];
    return handleTicket({ guild, user: i.user, member, reason: entry.reason, isModalSubmit: () => true,
      deferReply: async () => {}, editReply: c => i.editReply(c) }, 'open', entry.kind);
  }

  // Auto-close: only when staff replied last and the opener stays quiet
  client.on('messageCreate', m => {
    const t = data.tickets[m.channelId];
    if (!t || m.author.bot || !FORMS[t.kind]) return;
    if (m.author.id === t.owner) { delete t.waiting; delete t.reminded; } else t.waiting = Date.now();
    save();
  });

  // ---- applications ----
  function requirements(i) {
    if (i.user.id === CREATOR) return null;
    if (Date.now() - i.user.createdTimestamp < LIMITS.accountDays * DAY) return `Your account must be at least ${LIMITS.accountDays} days old.`;
    if (Date.now() - (i.member?.joinedTimestamp || 0) < LIMITS.serverDays * DAY) return `You must be in the server for ${LIMITS.serverDays} days first.`;
    const punished = Object.values(data.cases || {}).some(c => c.user === i.user.id && c.type === 'strike' && c.active)
      || data.modlog.some(m => m.user === i.user.id && Date.now() - m.at < 30 * DAY);
    return punished ? 'You have a recent serious punishment, so you cannot apply yet.' : null;
  }

  // ---- staff list: wide banners stacked, so Discord shows them large ----
  // Discord limits full member requests, so ask once and then use the cache, which stays up to date
  let loaded = false;
  async function allMembers(guild) {
    if (loaded) return guild.members.cache;
    const members = await guild.members.fetch();
    loaded = true;
    return members;
  }

  async function staffList(guild) {
    const members = [...(await allMembers(guild)).values()].filter(m => !m.user.bot);
    const blocks = []; // one per rank that has people, split if very large
    RANKS.forEach(([rank], n) => {
      // No High Staff section: people show under their highest other rank
      const people = n === HIGH_STAFF ? [] : members.filter(m => RANKS.findIndex((r, k) => k !== HIGH_STAFF && m.roles.cache.has(r[1])) === n);
      for (let at = 0; at < people.length; at += 12) blocks.push({ rank, total: people.length, people: people.slice(at, at + 12) });
    });
    // One wide picture (no gaps between images): ranks run down the left column, then the right
    const tall = b => 62 + Math.ceil(b.people.length / 2) * 74;
    const staff = members.filter(m => m.roles.cache.has(config.mainStaffRole)).length;
    const high = members.filter(m => m.roles.cache.has(config.highStaffRole)).length;
    const full = blocks.reduce((h, b) => h + tall(b), 0);
    const columns = [[], []];
    let filled = 0;
    for (const b of blocks) {
      columns[filled + tall(b) / 2 > full / 2 ? 1 : 0].push(b);
      filled += tall(b);
    }
    const height = 142 + Math.max(...columns.map(col => col.reduce((h, b) => h + tall(b), 0))) + 20;
    const canvas = createCanvas(1400, height);
    const c = canvas.getContext('2d');
    const shape = (x, y, w, h, r, fill) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
    const text = (value, x, y, font, fill, max, align = 'left') => { c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(value, x, y, max); };
    backdrop(c, 1400, height);
    text(`${BRAND.toUpperCase()} STAFF`, 700, 74, '56px Pop700', '#ffffff', 1300, 'center');
    text(`${staff} staff  ·  ${high} high staff`, 700, 118, '30px Pop700', '#fde68a', 1300, 'center');
    for (const [side, col] of columns.entries()) {
      const left = 30 + side * 678;
      let y = 142;
      for (const b of col) {
        shape(left, y, 662, 48, 10, '#fbbf24');
        text(b.rank.toUpperCase(), left + 18, y + 35, '30px Pop700', '#160c02', 540);
        text(String(b.total), left + 644, y + 35, '30px Pop700', '#160c02', 80, 'right');
        const avatars = await Promise.all(b.people.map(m => loadImage(m.displayAvatarURL({ extension: 'png', size: 128 })).catch(() => null)));
        b.people.forEach((m, n) => {
          const x = left + (n % 2) * 335, py = y + 56 + Math.floor(n / 2) * 74;
          shape(x, py, 327, 66, 12, 'rgba(12,7,2,0.9)');
          c.save(); c.beginPath(); c.arc(x + 35, py + 33, 27, 0, Math.PI * 2); c.clip();
          c.fillStyle = '#3d1f05'; c.fillRect(x + 8, py + 6, 54, 54);
          if (avatars[n]) c.drawImage(avatars[n], x + 8, py + 6, 54, 54);
          c.restore();
          const name = m.displayName.replace(/[^\x20-\x7E]/g, '').trim() || m.user.username;
          text(name, x + 72, py + 44, '30px Pop700', '#ffffff', 244);
        });
        y += tall(b);
      }
    }
    const files = [new AttachmentBuilder(await canvas.encode('png'), { name: 'staff0.png' })];
    const box = new ContainerBuilder().setAccentColor(0xf97316);
    for (const [index] of files.entries())
      box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://staff${index}.png`)));
    box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Updates automatically · ${stamp(Date.now())}`));
    return { components: [box], flags: MessageFlags.IsComponentsV2, files };
  }
  let timer;
  function updateList() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const saved = data.staffList;
      const channel = saved && await client.channels.fetch(STAFF_LIST).catch(() => null);
      const message = await channel?.messages.fetch(saved).catch(() => null);
      if (message) await message.edit({ ...await staffList(channel.guild), attachments: [] }).catch(console.error);
    }, 5000);
  }
  const staffRoles = m => [...RANKS.map(r => r[1]), config.mainStaffRole].filter(id => m.roles.cache.has(id)).join();
  client.on('guildMemberUpdate', (old, now) => { if (old.partial || staffRoles(old) !== staffRoles(now)) updateList(); });
  client.on('guildMemberRemove', updateList);

  // ---- command handling ----
  async function command(i, rank) {
    const { options: o, guild, channel, commandName: name } = i;
    const reply = content => i.editReply({ content: content.slice(0, 1990), allowedMentions: { parse: [] } });
    if (!perms.allows(name, rank)) return reply('You do not have permission to use this.');

    if (name === 'purge') {
      const who = o.getUser('user'), word = o.getString('keyword')?.toLowerCase(), links = o.getBoolean('links');
      const found = [...(await channel.messages.fetch({ limit: 100 })).values()].filter(m => !m.pinned
        && Date.now() - m.createdTimestamp < 14 * DAY && (!who || m.author.id === who.id)
        && (!word || m.content.toLowerCase().includes(word)) && (!links || /https?:\/\/|discord\.gg\//i.test(m.content))).slice(0, o.getInteger('amount'));
      if (!found.length) return reply('Nothing matched in the last 100 messages.');
      const log = found.reverse().map(m => `[${m.createdAt.toISOString()}] ${m.author.tag} (${m.author.id}): ${m.content} ${[...m.attachments.values()].map(a => a.url).join(' ')}`).join('\n');
      const deleted = await channel.bulkDelete(found, true);
      await send(guild, config.purgeLogs || COMMAND_LOG, { content: `🧹 <@${i.user.id}> purged ${deleted.size} messages in <#${channel.id}>`,
        files: [new AttachmentBuilder(Buffer.from(log), { name: 'purged.txt' })] }).catch(console.error);
      return reply(`Deleted ${deleted.size} messages.`);
    }
    if (name === 'task') {
      const target = o.getUser('user'), id = Date.now().toString(36);
      const task = { user: target.id, text: o.getString('task'), due: Date.now() + o.getInteger('days') * DAY };
      await channel.send({ ...await card({ target, heading: 'New task', icon: '📅', pill: 'TO DO',
        text: `<@${target.id}>\n${task.text}\n**Due:** ${stamp(task.due, 'f')} (${stamp(task.due)})`,
        row: new ActionRowBuilder().addComponents(button(`task:done:${id}`, 'Done', ButtonStyle.Success)) }), allowedMentions: { users: [target.id] } });
      data.tasks[id] = task;
      save();
      return reply('Task assigned.');
    }
    if (name === 'rules') {
      const staff = o.getBoolean('staff');
      if (staff && rank > RANKS.length - 1) return reply('Only staff can search staff rules.');
      const rules = await client.channels.fetch(staff ? RULES.staff : RULES.public);
      const texts = c => [c.content, ...(c.components || []).map(texts)].filter(Boolean).join('\n');
      const all = [...(await rules.messages.fetch({ limit: 50 })).values()].reverse().flatMap(m => [m.content,
        ...m.embeds.flatMap(e => [e.title, e.description, ...e.fields.map(f => `${f.name}: ${f.value}`)]),
        ...m.components.map(c => texts(c.toJSON()))]).filter(Boolean).join('\n').split('\n');
      const words = o.getString('words').toLowerCase().split(/\s+/);
      const hits = all.filter(line => words.every(w => line.toLowerCase().includes(w))).slice(0, 8);
      if (!hits.length) return reply(`No rule matches that. Check <#${rules.id}>.`);
      const answer = `📜 **Rules: ${o.getString('words')}**\n${hits.join('\n')}\n-# From <#${rules.id}>`.slice(0, 1990);
      if (staff) return reply(answer); // staff rules stay private
      await channel.send({ content: answer, allowedMentions: { parse: [] } });
      return reply('Posted.');
    }
    if (name === 'staffhelp') {
      const HIGH = 'high', SS = 'screenshare'; // extra limits on top of the command's own rank
      const help = {
        '🎫 Tickets': [['/add', 'add someone to a claimed ticket'], ['/remove', 'remove an added user'], ['/priority', 'set ticket priority'],
          ['/escalate', 'send to higher management'], ['/ticketpanel', 'post the ticket panel'], ['/ticketblacklist add', 'block from tickets'], ['/ticketblacklist remove', 'unblock']],
        '🔨 Moderation': [['/mute', 'timeout a member'], ['/unmute', 'remove a timeout'], ['/purge', 'delete messages'], ['/ban', 'ban'], ['/unban', 'unban by ID'],
          ['/softban', 'kick and delete messages'], ['/tempban', 'ban for a set time'], ['/plant trap', 'set a trap channel'], ['/plant remove', 'remove the trap']],
        '🖥️ Screenshare': [['/screenshare', 'open a PC check', SS], ['/ssresult', 'record the result', SS], ['/ssevidence', 'save evidence', SS],
          ['/sshistory', 'past checks', SS], ['/unsuspend', 'remove suspension', SS], ['/clients search', 'find a banned client'], ['/clients list', 'all banned clients'],
          ['/clients add', 'add a client', HIGH], ['/clients remove', 'remove a client', HIGH]],
        '⚠️ Warns, strikes and safety': [['/warnings', 'see warns'], ['/strikes', 'see strikes'], ['/warn', 'warn staff'], ['/unwarn', 'remove a warn'],
          ['/strike', 'strike staff'], ['/unstrike', 'remove a strike'], ['/incident report', 'record suspicious activity'], ['/incident list', 'recent incidents'], ['/incident close', 'close an incident', HIGH]],
        '👮 Staff management': [['/promote', 'raise a rank'], ['/demote', 'lower a rank'], ['/temprank give', 'temporary rank'], ['/temprank end', 'end it'],
          ['/temprank list', 'active temporary ranks'], ['/staff blacklist', 'remove and block'], ['/staff unblacklist', 'unblock'], ['/staffsince', 'set a join date'],
          ['/stafflist', 'post the staff list'], ['/task assign', 'give a task'], ['/permissions set', 'change command ranks'], ['/permissions reset', 'restore a default'], ['/permissions view', 'see command ranks'], ['/solve', 'check and repair the whole server setup']],
        '📅 LOA and profile': [['/loa', 'request leave'], ['/unloa', 'end a leave'], ['/see loa', 'all leaves'], ['/loacalendar', 'LOA calendar'],
          ['/dashboard', 'staff profile'], ['/timezone', 'share your local time'], ['/staffchart', 'activity chart'], ['/roles', 'ranks and permissions']],
        '📝 Applications and tests': [['/application panel', 'post the panel'], ['/application open', 'open a type'], ['/application close', 'close a type'],
          ['/appquestions', 'read the questions'], ['/appstats', 'where applicants quit'], ['/withdraw', 'withdraw your application'],
          ['/high result', 'post a test result'], ['/high ticket panel', 'post the high test panel']],
        '💬 Server and announcements': [['/changelog view', 'recent updates'], ['/changelog add', 'add an update', HIGH], ['/embed', 'build an announcement'],
          ['/poll', 'start a poll'], ['/rules panel', 'post rules'], ['/rules search', 'find a rule'], ['/website panel', 'post the rankings link'], ['/member info', 'look up a member'],
          ['/invites', 'who invited whom'], ['/leaderboard levels', 'top 100 by level'], ['/level set', 'set a member\'s level'], ['/staffhelp', 'this list']],
      };
      const roles = i.member.roles.cache;
      const screensharer = rank <= HIGH_STAFF || roles.has(live('1582389513299296259')) || roles.has(live('1582389511365730344'));
      const usable = ([command, , extra]) => {
        const key = command.slice(1).split(' ')[0];
        if (extra === SS) return perms.override(key) !== undefined ? perms.allows(key, rank) : screensharer && (key !== 'unsuspend' || rank <= HIGH_STAFF);
        return perms.allows(key, rank) && (extra !== HIGH || rank <= HIGH_STAFF);
      };
      const pages = ['**Your commands**'];
      for (const [title, list] of Object.entries(help)) {
        const lines = list.filter(usable).map(([command, text]) => `\`${command}\` ${text}`);
        if (!lines.length) continue;
        const block = icons(`\n\n**${title}**\n${lines.join('\n')}`);
        if (pages.at(-1).length + block.length > 1990) pages.push(block.trim());
        else pages[pages.length - 1] += block;
      }
      await i.editReply({ content: pages[0], allowedMentions: { parse: [] } });
      for (const content of pages.slice(1)) await i.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    if (name === 'ticketblacklist') {
      const target = o.getUser('user');
      if (o.getSubcommand() === 'remove') delete data.ticketBans[target.id];
      else data.ticketBans[target.id] = { until: Date.now() + o.getInteger('days') * DAY, reason: o.getString('reason') };
      save();
      return reply(`Ticket blacklist updated for <@${target.id}>.`);
    }
    try {
      const listChannel = await client.channels.fetch(STAFF_LIST);
      const sent = await listChannel.send(await staffList(guild));
      const old = data.staffList && await listChannel.messages.fetch(data.staffList).catch(() => null);
      data.staffList = sent.id;
      save();
      await old?.delete().catch(() => {});
    } catch (e) {
      console.error(e);
      return reply(`Could not post the staff list in <#${STAFF_LIST}>: ${e.message}`);
    }
    return reply(`Staff list posted in <#${STAFF_LIST}>.`);
  }

  async function taskButton(i) {
    const id = i.customId.split(':')[2], task = data.tasks[id];
    const say = content => i.reply({ content, flags: MessageFlags.Ephemeral });
    if (!task) return say('This task is already finished.');
    if (i.user.id !== task.user && rankOf(i.member) > HIGH_STAFF) return say('This is not your task.');
    delete data.tasks[id];
    save();
    await i.message.delete();
    await i.channel.send({ content: `✅ <@${i.user.id}> finished: ${task.text}`, allowedMentions: { parse: [] } });
  }

  async function tick() {
    for (const [id, t] of Object.entries(data.tickets)) {
      if (!t.waiting || t.closing) continue;
      const quiet = Date.now() - t.waiting;
      if (quiet < DAY) continue;
      const channel = await client.channels.fetch(id).catch(() => null);
      if (!channel) continue;
      if (quiet >= 2 * DAY && t.reminded) {
        t.closing = true;
        await finishTicket(channel, t, client.user.id).catch(console.error);
        t.closing = false;
      } else if (!t.reminded) {
        await channel.send({ content: `⏳ <@${t.owner}>, please reply. This ticket closes ${stamp(Math.max(t.waiting + 2 * DAY, Date.now() + DAY / 2))} without an answer.`, allowedMentions: { users: [t.owner] } });
        t.reminded = true;
        t.waiting = Math.max(t.waiting, Date.now() - 36 * HOUR); // at least 12 hours after the reminder
        save();
      }
    }
    for (const task of Object.values(data.tasks)) {
      if (task.late || task.due > Date.now()) continue;
      task.late = true;
      save();
      await client.users.fetch(task.user).then(u => u.send(`⏰ Your task is overdue: ${task.text}`)).catch(() => {});
    }
  }
  client.once('clientReady', () => { setInterval(() => tick().catch(console.error), 60000); updateList(); });

  return { RULES, STAFF_LIST, names, command, modal, answers, blocked, history, status, closed, reopen, requirements, taskButton, record: (id, type) => { data.modlog.push({ user: id, type, at: Date.now() }); save(); } };
};
