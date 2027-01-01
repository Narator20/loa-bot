// /screenshare tickets with a voice channel, results, evidence and history
const {
  SlashCommandBuilder, ChannelType, PermissionFlagsBits, AttachmentBuilder, MessageFlags, escapeMarkdown,
} = require('discord.js');
const { live, idOf } = require('./ids.js');

const SCREENSHARER = live('1582389513299296259');
const LEAD_FORENSIC = live('1582389511365730344');
const RESULTS = { clean: ['Clean', '#34d399'], unclean: ['Unclean', '#ef4444'], refused: ['Refused', '#f59e0b'] };

module.exports = ({ client, data, save, config, commands, notice, rankOf, HIGH_STAFF, CREATOR, highRoles, access, perms, ticketView, pinChecklist, applyLock }) => {
  data.screenshares ||= {};
  data.nextSession ||= 1;
  data.suspended ||= {};
  const opening = new Set();
  const punishments = () => idOf('punishmentsChannel');
  const suspendedRole = () => idOf('suspendedRole');
  const evidenceChannel = () => config.evidenceChannel || config.reportLogs || config.ticketLogs;
  const stamp = (ms, f = 'f') => `<t:${Math.floor(ms / 1000)}:${f}>`;

  const cmd = (name, text) => new SlashCommandBuilder().setName(name).setDescription(text);
  const userOpt = c => c.addUserOption(o => o.setName('user').setDescription('Player').setRequired(true));
  const sessionOpt = c => c.addIntegerOption(o => o.setName('session').setDescription('Session ID (not needed inside its ticket)').setMinValue(1));
  const list = [
    userOpt(cmd('screenshare', 'Open a screenshare ticket and voice channel'))
      .addStringOption(o => o.setName('reason').setDescription('Why this player is checked').setMaxLength(300)),
    sessionOpt(cmd('ssresult', 'Record the result of a screenshare')
      .addStringOption(o => o.setName('result').setDescription('Outcome').setRequired(true)
        .addChoices(...Object.entries(RESULTS).map(([value, [name]]) => ({ name, value }))))
      .addStringOption(o => o.setName('note').setDescription('Public reason or note').setRequired(true).setMaxLength(400))),
    sessionOpt(cmd('ssevidence', 'Save evidence for a screenshare')
      .addStringOption(o => o.setName('link').setDescription('YouTube, Drive or message link').setMaxLength(400))
      .addAttachmentOption(o => o.setName('file').setDescription('Or upload a file'))
      .addStringOption(o => o.setName('note').setDescription('What it shows').setMaxLength(200))),
    userOpt(cmd('sshistory', 'PC check history of a player')),
    userOpt(cmd('unsuspend', 'Remove the suspended role')),
  ];
  commands.push(...list);
  const names = new Set(list.map(c => c.name));

  const isScreensharer = member => !data.blacklist[member.id] && (rankOf(member) <= HIGH_STAFF
    || member.roles.cache.has(SCREENSHARER) || member.roles.cache.has(LEAD_FORENSIC));
  const allowed = (name, member) => perms.override(name) === undefined
    ? isScreensharer(member) && (name !== 'unsuspend' || rankOf(member) <= HIGH_STAFF)
    : !data.blacklist[member.id] && rankOf(member) <= perms.override(name);

  async function open(i) {
    const { guild, user } = i;
    const target = await guild.members.fetch(i.options.getUser('user').id).catch(() => null);
    if (!target || target.user.bot) return i.editReply('Pick a player who is in this server.');
    if (target.id === user.id) return i.editReply('You cannot screenshare yourself.');
    if (rankOf(target) < rankOf(i.member)) return i.editReply('You cannot screenshare someone ranked above you.');
    const old = Object.values(data.screenshares).find(s => s.user === target.id && !s.closedAt);
    if (old) return i.editReply(`They already have an open session: <#${old.channelId}>`);
    if (opening.has(target.id)) return i.editReply('That session is already being created.');
    opening.add(target.id);
    let channel, voice;
    try {
      const staff = [SCREENSHARER, LEAD_FORENSIC, ...highRoles()].filter((r, n, all) => guild.roles.cache.has(r) && all.indexOf(r) === n);
      const P = PermissionFlagsBits;
      const hidden = { id: guild.id, deny: [P.ViewChannel] };
      const parent = config.screenshareCategory || idOf('ticketCategory');
      const id = data.nextSession++;
      save();
      channel = await guild.channels.create({
        name: `ss-${target.user.username}`, type: ChannelType.GuildText, parent,
        permissionOverwrites: [hidden, ...[target.id, user.id, client.user.id, ...staff]
          .map(x => ({ id: x, allow: Object.keys(access).map(p => P[p]) }))],
      });
      voice = await guild.channels.create({
        name: `SS ${id} · ${target.user.username}`, type: ChannelType.GuildVoice, parent,
        permissionOverwrites: [hidden, ...[target.id, user.id, client.user.id, ...staff]
          .map(x => ({ id: x, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream] }))],
      });
      const reason = i.options.getString('reason') || 'PC check';
      const ticket = data.tickets[channel.id] = { owner: target.id, kind: 'screenshare', session: id, claimedBy: user.id, claimedAt: Date.now(), reason };
      data.screenshares[id] = { id, user: target.id, by: user.id, reason, openedAt: Date.now(), channelId: channel.id, voiceId: voice.id, evidence: [] };
      save();
      await applyLock(channel, ticket);
      const message = await channel.send({ ...await ticketView(ticket), allowedMentions: { users: [target.id] } });
      ticket.messageId = message.id;
      save();
      await channel.send({ content: `<@${target.id}> join <#${voice.id}> and share your screen within **5 minutes**. Do not disconnect, delete or close anything.`, allowedMentions: { users: [target.id] } });
      await pinChecklist(channel, ticket).catch(console.error);
      return i.editReply(`Session #${id} opened: ${channel} · <#${voice.id}>`);
    } catch (e) {
      if (!voice) await channel?.delete().catch(() => {});
      throw e;
    } finally {
      opening.delete(target.id);
    }
  }

  const findSession = i => {
    const id = i.options.getInteger('session') || data.tickets[i.channelId]?.session;
    return data.screenshares[id];
  };

  async function result(i) {
    const s = findSession(i);
    if (!s) return i.editReply('Use this inside a screenshare ticket, or give the session ID.');
    if (s.user === i.user.id) return i.editReply('You cannot record your own result.');
    if (s.result && rankOf(i.member) > HIGH_STAFF) return i.editReply('A result is already recorded. Only High Staff can change it.');
    const key = i.options.getString('result');
    const [name, color] = RESULTS[key];
    const note = i.options.getString('note');
    const channel = await client.channels.fetch(punishments());
    const player = await client.users.fetch(s.user);
    await channel.send({
      ...await notice({ target: player, heading: `Screenshare #${s.id}: ${name}`, icon: '🖥️', pill: name.toUpperCase(), color, by: i.user.username,
        text: `<@${s.user}>\n**Result:** ${name}\n**Note:** ${escapeMarkdown(note)}${key === 'clean' ? '' : `\n**Action:** <@&${suspendedRole()}>`}` }),
      allowedMentions: { users: [s.user] },
    });
    Object.assign(s, { result: key, note, resultBy: i.user.id, resultAt: Date.now() });
    let problem = '';
    if (key !== 'clean') {
      data.suspended[s.user] = { session: s.id, at: Date.now() };
      const member = await i.guild.members.fetch(s.user).catch(() => null);
      if (member) await member.roles.add(suspendedRole(), `Screenshare #${s.id}: ${name}`)
        .catch(e => { problem = `\nI could not give the suspended role: ${e.message}`; });
    }
    save();
    return i.editReply(`Result posted in <#${channel.id}>.${problem}`);
  }

  async function evidence(i) {
    const s = findSession(i);
    if (!s) return i.editReply('Use this inside a screenshare ticket, or give the session ID.');
    let link = i.options.getString('link')?.trim();
    const file = i.options.getAttachment('file');
    if (!link && !file) return i.editReply('Add a link or upload a file.');
    if (link && !/^https:\/\/\S+$/.test(link)) return i.editReply('The link must start with https://');
    if (link && /(cdn|media)\.discordapp\.(com|net)\/(ephemeral-)?attachments/.test(link))
      return i.editReply('Discord file links expire. Use the `file` option so I can keep a copy.');
    const note = i.options.getString('note') || '';
    if (file) {
      if (file.size > 10 * 1024 * 1024) return i.editReply('The file is over 10 MB. Upload it to Drive or YouTube (unlisted) and add the link.');
      const res = await fetch(file.url);
      if (!res.ok) return i.editReply('I could not download that file.');
      const channel = await client.channels.fetch(evidenceChannel());
      const kept = await channel.send({
        content: `📁 Evidence for screenshare #${s.id} · <@${s.user}> · saved by <@${i.user.id}>`,
        files: [new AttachmentBuilder(Buffer.from(await res.arrayBuffer()), { name: file.name })], allowedMentions: { parse: [] },
      });
      s.evidence.push({ url: kept.url, note: note || file.name, by: i.user.id, at: Date.now() });
    }
    if (link) s.evidence.push({ url: link, note, by: i.user.id, at: Date.now() });
    save();
    return i.editReply(`Saved. Session #${s.id} has ${s.evidence.length} evidence item(s).`);
  }

  async function history(i) {
    const id = i.options.getUser('user').id;
    const all = Object.values(data.screenshares).filter(s => s.user === id).sort((a, b) => b.id - a.id);
    const lines = all.map(s => [
      `**#${s.id}** · ${stamp(s.openedAt, 'd')} · **${s.result ? RESULTS[s.result][0] : s.closedAt ? 'No result' : 'Open'}** · by <@${s.by}>`,
      `-# ${s.reason}${s.note ? ` · ${s.note}` : ''}`,
      ...s.evidence.map((e, n) => `-# [Evidence ${n + 1}](<${e.url}>) ${e.note}`),
    ].join('\n'));
    const text = `**PC checks of <@${id}>** (${all.length})\n${lines.join('\n') || 'None'}`;
    return i.editReply({ content: text.slice(0, 1990), allowedMentions: { parse: [] } });
  }

  async function command(i) {
    if (!allowed(i.commandName, i.member)) return i.editReply('Only screensharers and High Staff can use this.');
    if (i.commandName === 'screenshare') return open(i);
    if (i.commandName === 'ssresult') return result(i);
    if (i.commandName === 'ssevidence') return evidence(i);
    if (i.commandName === 'sshistory') return history(i);
    const id = i.options.getUser('user').id;
    const member = await i.guild.members.fetch(id).catch(() => null);
    await member?.roles.remove(suspendedRole(), `Unsuspended by ${i.user.tag}`);
    delete data.suspended[id];
    save();
    return i.editReply('Suspension removed.');
  }

  // Ticket gone: keep the checklist and delete the voice channel
  async function closed(channelId, ticket) {
    const s = Object.values(data.screenshares).find(x => x.channelId === channelId && !x.closedAt);
    if (!s) return;
    s.closedAt = Date.now();
    if (ticket?.ss) s.checklist = ticket.ss;
    save();
    const voice = await client.channels.fetch(s.voiceId).catch(() => null);
    await voice?.delete('Screenshare ticket closed').catch(console.error);
  }
  client.on('channelDelete', c => closed(c.id).catch(console.error));
  client.on('guildMemberAdd', m => {
    if (data.suspended[m.id]) m.roles.add(suspendedRole(), 'Still suspended').catch(console.error);
  });

  return { names, command, closed, isScreensharer, SCREENSHARER, LEAD_FORENSIC };
};
