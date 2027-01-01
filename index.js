const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const {
  Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  ChannelType, PermissionFlagsBits, AttachmentBuilder,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  SectionBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, Partials, FileBuilder, escapeMarkdown, ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');

require('dotenv').config();
const config = require('./config.json');
const { live, idOf } = require('./ids.js');
const storage = require('./storage.js');

const TOKEN = process.env.TOKEN;
const CHANNELS = config.channels;
// Highest rank first: [name, role id, LOA limit in days]
const RANKS = config.ranks.map(r => [r.name, r.id, r.loaDays]);
const STAFF_ROLES = [...RANKS.map(r => r[1]), config.mainStaffRole];
const HIGH_STAFF = RANKS.findIndex(r => r[1] === config.highStaffRole);
const SR_HELPER = RANKS.findIndex(r => r[1] === config.muteMinRole);
const DAY = 86400000;
const CREATOR = '1405624691426853031'; // bot creator: highest rank, no limits

// ---------- storage ----------
const { FILE } = storage;
const { data, save, problems: storageProblems } = storage.load();
const perms = require('./permissions.js')({ data, RANKS, HIGH_STAFF, SR_HELPER });

// ---------- helpers ----------
// Lower number = higher rank. 99 = not staff.
function rankOf(member) {
  if (!member) return 99;
  if (member.id === CREATOR || member.id === member.guild.ownerId) return 0;
  const i = RANKS.findIndex(r => member.roles.cache.has(r[1]));
  return i === -1 ? 99 : i;
}
const time = ms => `<t:${Math.floor(ms / 1000)}:f>`;
function parseDuration(text) {
  const m = /^(\d+)\s*([mhd])$/i.exec(text.trim());
  return m ? Number(m[1]) * { m: 60000, h: 3600000, d: DAY }[m[2].toLowerCase()] : 0;
}
const send = async (guild, channelId, payload) =>
  (await guild.channels.fetch(channelId)).send(payload);
const loaEmbed = (userId, loa, title, color) =>
  new EmbedBuilder().setTitle(title).setColor(color).addFields(
    { name: 'Staff', value: `<@${userId}>`, inline: true },
    { name: 'Length', value: `${loa.days} day(s)`, inline: true },
    { name: 'Reason', value: loa.reason },
  ).setTimestamp();

// ---------- commands ----------
const userOpt = (c, required = true) =>
  c.addUserOption(o => o.setName('user').setDescription('User').setRequired(required));
const textOpt = (c, name, description, required = true) =>
  c.addStringOption(o => o.setName(name).setDescription(description).setRequired(required).setMaxLength(400));
const cmd = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description);

const loaCmd = cmd('loa', 'Request a leave of absence')
  .addIntegerOption(o => o.setName('days').setDescription('Number of days').setRequired(true).setMinValue(1).setMaxValue(100000));
textOpt(loaCmd, 'reason', 'Why you need it');

const rankCmd = (name, description, extra = []) => textOpt(userOpt(cmd(name, description))
  .addStringOption(o => o.setName('rank').setDescription('New rank').setRequired(true)
    .addChoices(...RANKS.slice(1).map(r => ({ name: r[0], value: r[1] })), ...extra)), 'reason', 'Reason', false);

const idCmd = (name, description) => cmd(name, description)
  .addIntegerOption(o => o.setName('id').setDescription('Case ID').setRequired(true).setMinValue(1));

const commands = [
  cmd('website', 'Rankings website').addSubcommand(s => s.setName('panel').setDescription('Post the website panel here')),
  cmd('member', 'Member tools').addSubcommand(sc => userOpt(sc.setName('info').setDescription('See important info about a member'), false)),
  ['close', 'open'].reduce((c, sub) => c.addSubcommand(s => s.setName(sub).setDescription(`${sub} an application type`)
    .addStringOption(o => o.setName('type').setDescription('Which application').setRequired(true)
      .addChoices(...['staff', 'tester', 'screensharer', 'media'].map(v => ({ name: v, value: v }))))),
    cmd('application', 'Staff applications').addSubcommand(s => s.setName('panel').setDescription('Post the application panel here'))),
  userOpt(cmd('strikes', 'See strikes'), false),
  userOpt(cmd('warnings', 'See warns'), false),
  textOpt(userOpt(cmd('warn', 'Warn a staff member')), 'reason', 'Reason'),
  idCmd('unwarn', 'Remove a warn'),
  textOpt(userOpt(cmd('strike', 'Give a staff member a strike')), 'reason', 'Reason'),
  idCmd('unstrike', 'Remove a strike'),
  rankCmd('promote', 'Promote a user or add them to the staff'),
  rankCmd('demote', 'Demote a staff member', [{ name: 'Remove from staff', value: 'none' }]),
  loaCmd,
  userOpt(cmd('add', 'Add a user to this ticket')),
  userOpt(cmd('remove', 'Remove an added user from this ticket')),
  cmd('ticketpanel', 'Post the ticket buttons in this channel'),
  cmd('see', 'View staff info').addSubcommand(s => s.setName('loa').setDescription('See active and pending LOAs')),
  userOpt(cmd('unloa', 'End or cancel an LOA'), false),
  textOpt(textOpt(userOpt(cmd('mute', 'Timeout a member')), 'duration', 'e.g. 10m, 2h, 7d (max 28d)'), 'reason', 'Reason'),
  userOpt(cmd('unmute', 'Remove a timeout')),
  textOpt(userOpt(cmd('ban', 'Ban a user')), 'reason', 'Reason'),
  textOpt(cmd('unban', 'Unban a user'), 'userid', 'ID of the banned user'),
  textOpt(userOpt(cmd('softban', 'Kick and delete 7 days of messages')), 'reason', 'Reason'),
  textOpt(textOpt(userOpt(cmd('tempban', 'Ban for a set time')), 'duration', 'e.g. 12h, 7d'), 'reason', 'Reason'),
  cmd('plant', 'Honeypot trap (owner only)')
    .addSubcommand(s => s.setName('trap').setDescription('Softban anyone who posts in a channel')
      .addChannelOption(o => o.setName('channel').setDescription('Trap channel').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(s => s.setName('remove').setDescription('Remove the trap')),
  cmd('high', 'High tests')
    .addSubcommandGroup(g => g.setName('ticket').setDescription('High test tickets')
      .addSubcommand(sc => sc.setName('panel').setDescription('Post the high test ticket panel')))
    .addSubcommand(s => userOpt(s.setName('result').setDescription('Post a high test result'))
      .addStringOption(o => o.setName('outcome').setDescription('Passed or failed').setRequired(true)
        .addChoices({ name: 'Passed', value: 'passed' }, { name: 'Failed', value: 'failed' }))
      .addStringOption(o => o.setName('change').setDescription('Tier change').setRequired(true)
        .addChoices({ name: 'Promoted', value: 'promoted' }, { name: 'Demoted', value: 'demoted' }, { name: 'No change', value: 'same' }))
      .addStringOption(o => o.setName('tier').setDescription('Their tier now').setRequired(true)
        .addChoices(...['HT1', 'LT1', 'HT2', 'LT2', 'HT3', 'LT3', 'HT4', 'LT4', 'HT5', 'LT5'].map(t => ({ name: t, value: t }))))
      .addStringOption(o => o.setName('gamemode').setDescription('Which gamemode').setAutocomplete(true))),
  cmd('staff', 'Staff management')
    .addSubcommand(s => textOpt(userOpt(s.setName('blacklist').setDescription('Remove from staff and block')), 'reason', 'Reason'))
    .addSubcommand(s => userOpt(s.setName('unblacklist').setDescription('Remove from the blacklist'))),
];

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildExpressions,
    GatewayIntentBits.GuildMessageTyping, GatewayIntentBits.GuildInvites,
  ],
  partials: [Partials.Channel], // needed to read DMs
  allowedMentions: { parse: [] },
});

client.setMaxListeners(30); // each module adds its own listeners

async function handleCommand(i) {
  const { guild, member, commandName: name, options } = i;
  const rank = rankOf(member);
  const reply = content => i.editReply({ content });

  if (data.blacklist[i.user.id] && i.user.id !== CREATOR) return reply('You are staff blacklisted.');

  if (name === 'add' || name === 'remove') {
    const ticket = data.tickets[i.channelId];
    if (!ticket) return reply('Use this inside a ticket.');
    if (!isTicketStaff(member, ticket.kind, ticket)) return reply('Only ticket staff can do this.');
    if (!ticket.claimedBy) return reply('Claim the ticket first.');
    if (ticket.claimedBy !== i.user.id && rank > HIGH_STAFF) return reply('Only the claimer or High Staff can do this.');
    const user = options.getUser('user');
    if ([ticket.owner, ticket.claimedBy, client.user.id].includes(user.id)) return reply('You cannot change that user.');
    if (name === 'add') {
      await i.channel.permissionOverwrites.edit(user.id, ACCESS);
      ticket.added = [...new Set([...(ticket.added || []), user.id])];
    }
    else if (!i.channel.permissionOverwrites.cache.has(user.id)) return reply('That user was not added to this ticket.');
    else {
      await i.channel.permissionOverwrites.delete(user.id);
      ticket.added = (ticket.added || []).filter(x => x !== user.id);
    }
    save();
    await i.channel.send(await notice({ target: user, heading: name === 'add' ? 'User added' : 'User removed', icon: '🎫', pill: name === 'add' ? 'ADDED' : 'REMOVED', color: name === 'add' ? '#34d399' : '#f43f5e', text: `<@${user.id}> was ${name === 'add' ? 'added' : 'removed'} by <@${i.user.id}>.` }));
    return reply('Done.');
  }

  // Ranks live in permissions.js and can be changed with /permissions
  const screenshareCommand = screenshare.names.has(name);
  if (!screenshareCommand && !perms.allows(name, rank)) return reply('You do not have permission to use this.');
  const lacking = solve.lacking(i); // the bot itself is missing a permission
  if (lacking) return reply(lacking);

  if (screenshareCommand) return screenshare.command(i);
  if (ticketsPlus.names.has(name)) return ticketsPlus.command(i, rank);
  if (manage.names.has(name)) return manage.command(i, rank);
  if (stats.names.has(name)) return stats.command(i);
  if (levels.names.has(name)) return levels.command(i);
  if (name === 'rules' && options.getSubcommand() === 'panel') return rules.command(i);
  if (name === 'website') return panels.post(i, 'website');
  if (addons.names.has(name)) return addons.command(i, rank);
  if (more.names.has(name)) return more.command(i, rank);
  if (name === 'loacalendar' || name === 'poll') return extras.command(i, rank);
  if (name === 'promote' || name === 'demote') return changeRank(i, rank);
  if (name === 'application') return panels.application(i);
  if (name === 'plant') return trap.command(i);
  if (name === 'solve') return solve.command(i);
  if (name === 'member') {
    const user = options.getUser('user') || i.user;
    const found = await guild.members.fetch(user.id).catch(() => null);
    return i.editReply(await memberCard(guild, user, found, 'Member info'));
  }
  if (name === 'strikes' || name === 'warnings') return listCases(i, name === 'strikes' ? 'strike' : 'warn', rank);
  if (name === 'warn' || name === 'strike') return punish(i, name);
  if (name === 'unwarn' || name === 'unstrike') return removeCase(i, name.slice(2));

  if (name === 'loa') {
    if (i.channelId !== CHANNELS.request) return reply(`Use this in <#${CHANNELS.request}>.`);
    const days = options.getInteger('days');
    const limit = RANKS[rank][2];
    if (days > limit && i.user.id !== CREATOR) return reply(`Your LOA limit is ${limit} days.`);
    if (data.loas[i.user.id]) return reply('You already have a pending or active LOA. Use /unloa first.');
    const loa = { days, reason: options.getString('reason'), status: 'pending' };
    data.loas[i.user.id] = loa; // reserve now so it can't be sent twice
    try {
      const msg = await send(guild, CHANNELS.pending, await notice({
        target: i.user, heading: 'LOA request', icon: '📅', pill: 'PENDING', color: '#f59e0b', sub: `${days} day(s)`,
        text: `<@${i.user.id}> requests **${days} day(s)** of leave.\n**Reason:** ${loa.reason}`,
        row: new ActionRowBuilder().addComponents(
          button(`loa:accept:${i.user.id}`, 'Accept', ButtonStyle.Success),
          button(`loa:decline:${i.user.id}`, 'Decline', ButtonStyle.Danger)),
      }));
      loa.messageId = msg.id;
      save();
    } catch (e) {
      delete data.loas[i.user.id];
      throw e;
    }
    return done(i, { target: i.user, heading: 'LOA request', icon: '📅', pill: 'SENT', color: '#818cf8', sub: `${days} day(s)`, text: 'Your LOA request was sent for approval.' });
  }

  if (name === 'ticketpanel') {
    return panels.post(i, 'tickets');
  }

  if (name === 'see') {
    const lines = Object.entries(data.loas).map(([id, l]) =>
      `<@${id}>: ${l.status === 'active' ? `ends ${time(l.until)}` : `pending (${l.days}d)`}, ${l.reason}`);
    return done(i, { heading: 'Staff LOAs', icon: '📅', title: 'Staff LOAs', pill: `${lines.length} TOTAL`, color: '#818cf8', text: lines.join('\n').slice(0, 3500) || 'No LOAs.' });
  }

  if (name === 'unloa') {
    const target = options.getUser('user') || i.user;
    if (target.id !== i.user.id && rank > HIGH_STAFF) return reply('Only High Staff can remove someone else\'s LOA.');
    if (!data.loas[target.id]) return reply('No LOA found.');
    await removeLoa(guild, target.id);
    const text = `LOA of <@${target.id}> was ended by <@${i.user.id}>.`;
    if (target.id !== i.user.id) await dm(target, { heading: 'Your LOA was ended', icon: '📅', pill: 'ENDED', color: '#94a3b8', text: `Your LOA in ${guild.name} was ended by staff.` });
    await send(guild, CHANNELS.result, await notice({ target, heading: 'LOA ended', icon: '📅', pill: 'ENDED', color: '#94a3b8', text, by: i.user.username }));
    return done(i, { target, heading: 'LOA ended', icon: '📅', pill: 'ENDED', color: '#94a3b8', text });
  }

  if (name === 'unban') {
    const id = options.getString('userid').trim();
    if (!/^\d{17,20}$/.test(id)) return reply('That is not a valid user ID.');
    await guild.bans.remove(id, `By ${i.user.tag}`);
    delete data.tempbans[id];
    save();
    const banned = await client.users.fetch(id).catch(() => null);
    await dm(banned, { heading: 'You were unbanned', pill: 'UNBANNED', color: '#34d399', text: `Your ban in ${guild.name} was removed.` });
    return done(i, { target: banned, heading: 'Unban', pill: 'UNBANNED', color: '#34d399', title: banned?.username || id, text: `Unbanned <@${id}>.` });
  }

  // A command without its own code must never reach the bans below
  if (!['staff', 'mute', 'unmute', 'tempban', 'ban', 'softban'].includes(name)) return reply('This command is not connected to any code yet.');

  // Everything below acts on a user
  const user = options.getUser('user');
  const target = await guild.members.fetch(user.id).catch(() => null);
  const sub = name === 'staff' ? options.getSubcommand() : null;

  if (sub === 'unblacklist') {
    if (!data.blacklist[user.id]) return reply('That user is not blacklisted.');
    delete data.blacklist[user.id];
    save();
    await dm(user, { heading: 'Staff blacklist removed', pill: 'REMOVED', color: '#34d399', text: `Your staff blacklist in ${guild.name} was removed.` });
    return done(i, { target: user, heading: 'Staff unblacklist', pill: 'REMOVED', color: '#34d399', text: `${user} was removed from the staff blacklist.` });
  }

  if (user.id === i.user.id) return reply('You cannot use this on yourself.');
  if (user.id === client.user.id || user.id === guild.ownerId || (rank > 0 && rankOf(target) <= rank))
    return reply('You cannot action someone of equal or higher rank.');

  const reason = options.getString('reason') || 'No reason';
  const audit = `${reason} (by ${i.user.tag})`;

  if (sub === 'blacklist') {
    if (target) await target.roles.remove(STAFF_ROLES.filter(r => target.roles.cache.has(r)), audit);
    data.blacklist[user.id] = { reason, by: i.user.id, at: Date.now() };
    await removeLoa(guild, user.id);
    await dm(user, { heading: 'You were staff blacklisted', pill: 'BLACKLISTED', color: '#f43f5e', text: `You were removed from the staff of ${guild.name} and blacklisted.`, reason });
    return done(i, { target: user, heading: 'Staff blacklist', pill: 'BLACKLISTED', color: '#f43f5e', text: `${user} is now staff blacklisted.`, reason });
  }

  if (name === 'mute' || name === 'unmute') {
    if (!target) return reply('That user is not in the server.');
    const ms = name === 'mute' ? parseDuration(options.getString('duration')) : null;
    if (name === 'mute' && (!ms || ms > 28 * DAY)) return reply('Use a duration like 10m, 2h or 7d (max 28d).');
    await target.timeout(ms, audit);
    await dm(user, name === 'mute'
      ? { heading: 'You were muted', pill: 'MUTED', color: '#f59e0b', sub: options.getString('duration'), text: `You were muted in ${guild.name}.`, reason }
      : { heading: 'You were unmuted', pill: 'UNMUTED', color: '#34d399', text: `Your mute in ${guild.name} was removed.` });
    return done(i, { target: user, heading: name === 'mute' ? 'Mute' : 'Unmute', pill: name === 'mute' ? 'MUTED' : 'UNMUTED', color: name === 'mute' ? '#f59e0b' : '#34d399', sub: name === 'mute' ? options.getString('duration') : '', text: `${user} was ${name}d.`, reason: name === 'mute' ? reason : undefined });
  }

  if (name === 'tempban') {
    const ms = parseDuration(options.getString('duration'));
    if (!ms || ms > 365 * DAY) return reply('Use a duration like 12h or 7d (max 365d).');
    await dm(user, { heading: 'You were temporarily banned', pill: 'TEMPBANNED', color: '#ef4444', sub: options.getString('duration'), text: `You were banned from ${guild.name} for ${options.getString('duration')}.`, reason });
    await guild.bans.create(user.id, { reason: audit });
    data.tempbans[user.id] = Date.now() + ms;
    save();
    return done(i, { target: user, heading: 'Tempban', pill: 'TEMPBANNED', color: '#ef4444', sub: options.getString('duration'), text: `${user} is banned until ${time(data.tempbans[user.id])}.`, reason });
  }

  await dm(user, name === 'ban'
    ? { heading: 'You were banned', pill: 'BANNED', color: '#ef4444', text: `You were banned from ${guild.name}.`, reason }
    : { heading: 'You were softbanned', pill: 'SOFTBANNED', color: '#f59e0b', text: `You were removed from ${guild.name} and your recent messages were deleted. You can rejoin.`, reason });
  await guild.bans.create(user.id, { reason: audit, deleteMessageSeconds: name === 'softban' ? 7 * 86400 : 0 });
  if (name === 'softban') await guild.bans.remove(user.id, 'Softban');
  delete data.tempbans[user.id];
  save();
  return done(i, { target: user, heading: name === 'ban' ? 'Ban' : 'Softban', pill: name === 'ban' ? 'BANNED' : 'SOFTBANNED', color: '#ef4444', text: `${user} was ${name}ned.`, reason });
}

async function removeLoa(guild, userId) {
  const loa = data.loas[userId];
  delete data.loas[userId];
  save();
  if (loa?.status !== 'pending' || !loa.messageId) return;
  const channel = await guild.channels.fetch(CHANNELS.pending);
  await channel.messages.delete(loa.messageId).catch(() => {});
}

async function handleButton(i) {
  const [type, action, userId] = i.customId.split(':');
  if (type === 'ticket') return handleTicket(i, action, userId);
  if (type === 'poll') return extras.vote(i, Number(userId));
  if (type === 'task') return more.taskButton(i);
  if (type !== 'loa') return;
  const rank = rankOf(i.member);
  const deny = content => i.reply({ content, flags: MessageFlags.Ephemeral });
  if (rank > HIGH_STAFF || data.blacklist[i.user.id]) return deny('Only High Staff can do this.');
  if (userId === i.user.id && rank > 0) return deny('You cannot review your own LOA.');
  const loa = data.loas[userId];
  if (!loa || loa.status !== 'pending' || loa.messageId !== i.message.id) return deny('This request is no longer pending.');

  const accepted = action === 'accept';
  if (accepted) {
    loa.status = 'active';
    loa.until = Date.now() + loa.days * DAY;
  } else delete data.loas[userId];
  save();

  await i.deferUpdate();
  const user = await client.users.fetch(userId);
  await dm(user, { heading: accepted ? 'Your LOA was accepted' : 'Your LOA was declined', icon: '📅', pill: accepted ? 'ACCEPTED' : 'DECLINED', color: accepted ? '#34d399' : '#f43f5e', sub: `${loa.days} day(s)`, text: accepted ? `Your LOA ends ${time(loa.until)}.` : 'Your LOA request was declined.' });
  await send(i.guild, CHANNELS.result, {
    ...await notice({
      target: user, heading: accepted ? 'LOA accepted' : 'LOA declined', icon: '📅',
      pill: accepted ? 'ACCEPTED' : 'DECLINED', color: accepted ? '#34d399' : '#f43f5e', sub: `${loa.days} day(s)`, by: i.user.username,
      text: `<@${userId}>'s LOA was ${accepted ? 'accepted' : 'declined'}.\n**Reason:** ${loa.reason}${accepted ? `\n**Ends:** ${time(loa.until)}` : ''}`,
    }),
    allowedMentions: { users: [userId] },
  });
  await i.message.delete();
}

// ---------- tickets ----------
const FONT_DIR = path.join(__dirname, 'node_modules/@fontsource/poppins/files');
for (const w of [400, 700]) GlobalFonts.registerFromPath(path.join(FONT_DIR, `poppins-latin-${w}-normal.woff2`), `Pop${w}`);
const BRAND = config.brand || 'Support';

// Minecraft-style background: night blocks, stepped hills and a gold frame
const DEFAULT_THEME = { edge: '#f97316', light: '#fde047', sky: '#3d1f05', step: '249,115,22' };
// One style per ticket type. glyph() draws its icon on a 128x128 grid
const STYLE = {
  support: { ...DEFAULT_THEME, chips: ['PRIVATE CHANNEL', 'STAFF SUPPORT'],
    glyph: c => { c.roundRect(14, 20, 100, 72, 24); c.moveTo(40, 92); c.lineTo(28, 112); c.lineTo(62, 92); for (const x of [42, 64, 86]) { c.moveTo(x, 56); c.lineTo(x + 1, 56); } } },
  high: { edge: '#dc2626', light: '#fdba74', sky: '#450a0a', step: '220,38,38', chips: ['PRIVATE CHANNEL', 'HIGH STAFF ONLY'],
    glyph: c => { c.moveTo(64, 12); c.lineTo(108, 30); c.bezierCurveTo(108, 80, 90, 102, 64, 116); c.bezierCurveTo(38, 102, 20, 80, 20, 30); c.closePath(); c.moveTo(44, 64); c.lineTo(58, 78); c.lineTo(86, 48); } },
  report: { edge: '#e11d48', light: '#fda4af', sky: '#4c0519', step: '225,29,72', chips: ['PRIVATE CHANNEL', 'REGULATOR + HIGH STAFF'],
    glyph: c => { c.moveTo(64, 16); c.lineTo(116, 108); c.lineTo(12, 108); c.closePath(); c.moveTo(64, 50); c.lineTo(64, 76); c.moveTo(64, 92); c.lineTo(64, 93); } },
  screenshare: { edge: '#e11d48', light: '#fda4af', sky: '#4c0519', step: '225,29,72', chips: ['PRIVATE CHANNEL', 'PC CHECK'],
    glyph: c => { c.roundRect(14, 22, 100, 68, 10); c.moveTo(64, 90); c.lineTo(64, 108); c.moveTo(40, 110); c.lineTo(88, 110); } },
  application: { edge: '#7c3aed', light: '#f0abfc', sky: '#2e1065', step: '124,58,237', chips: ['PRIVATE CHANNEL', 'APPLICATION REVIEW'],
    glyph: c => { c.moveTo(28, 14); c.lineTo(78, 14); c.lineTo(102, 38); c.lineTo(102, 114); c.lineTo(28, 114); c.closePath(); for (const y of [62, 84]) { c.moveTo(46, y); c.lineTo(84, y); } } },
};
function drawGlyph(c, style, x, y, size, alpha = 1) {
  c.save(); c.translate(x, y); c.scale(size / 128, size / 128);
  c.globalAlpha = alpha; c.strokeStyle = style.light; c.lineWidth = 11; c.lineCap = c.lineJoin = 'round';
  c.beginPath(); style.glyph(c); c.stroke(); c.restore();
}

function backdrop(c, w, h, theme = DEFAULT_THEME) {
  c.save();
  c.beginPath(); c.roundRect(0, 0, w, h, 28); c.clip();
  const sky = c.createLinearGradient(0, 0, w, h);
  sky.addColorStop(0, '#140b04'); sky.addColorStop(1, theme.sky);
  c.fillStyle = sky; c.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 30) for (let y = 0; y < h; y += 30) {
    c.fillStyle = `rgba(255,170,40,${((x * 7 + y * 13) / 30 % 11) * 0.006})`;
    c.fillRect(x + 1, y + 1, 28, 28);
  }
  const glow = c.createRadialGradient(w - 90, 40, 10, w - 90, 40, 420);
  glow.addColorStop(0, 'rgba(255,190,40,0.45)'); glow.addColorStop(1, 'rgba(255,120,0,0)');
  c.fillStyle = glow; c.fillRect(0, 0, w, h);
  const steps = [2, 2, 3, 3, 2, 1, 1, 2, 1, 1, 1, 2, 1, 1, 2, 1, 1, 1, 2, 2, 1, 2, 3, 3, 4, 4, 3, 4, 5, 5];
  Array.from({ length: Math.ceil(w / 30) }, (_, i) => steps[i % steps.length]).forEach((n, i) => {
    for (let k = 0; k < n; k++) {
      const y = h - (k + 1) * 22;
      c.fillStyle = `rgba(${theme.step},${k === n - 1 ? 0.55 : 0.25})`;
      c.fillRect(i * 30, y, 29, 21);
    }
  });
  c.restore();
  const edge = c.createLinearGradient(0, 0, w, h);
  edge.addColorStop(0, theme.edge); edge.addColorStop(0.5, theme.light); edge.addColorStop(1, theme.edge);
  c.beginPath(); c.roundRect(4, 4, w - 8, h - 8, 25); c.strokeStyle = edge; c.lineWidth = 8; c.stroke();
}

const logos = new Map();
// Your own file (config.logo) or the server icon
async function serverLogo() {
  const source = config.logo || client.guilds.cache.first()?.iconURL({ extension: 'png', size: 256 });
  if (!source) return null;
  if (!logos.has(source)) logos.set(source, await loadImage(source).catch(() => null));
  return logos.get(source);
}

// Draws the banner image
async function card({ label, title, sub, pill, color, avatar, chips, kind }) {
  const style = STYLE[kind];
  chips ||= style?.chips;
  const canvas = createCanvas(900, 320);
  const c = canvas.getContext('2d');
  const shape = (x, y, w, h, r, fill) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
  backdrop(c, 900, 320, style);
  if (style) drawGlyph(c, style, 726, 122, 125, 0.45);
  const logo = await serverLogo();
  const face = avatar && await loadImage(avatar).catch(() => null);
  const main = face || logo;
  let x = 50;
  if (main) {
    shape(34, 34, 212, 212, 22, style?.light || '#fbbf24');
    shape(40, 40, 200, 200, 16, '#1c1005');
    c.save(); c.beginPath(); c.roundRect(46, 46, 188, 188, 12); c.clip();
    c.drawImage(main, 46, 46, 188, 188); c.restore();
    x = 276;
  }
  const max = (style ? 710 : face && logo ? 770 : 850) - x;
  c.shadowColor = 'rgba(0,0,0,0.8)'; c.shadowBlur = 8;
  const text = (value, y, font, fill) => { c.font = font; c.fillStyle = fill; c.fillText(value, x, y, max); };
  text(label.toUpperCase(), 72, '20px Pop700', '#fbbf24');
  text(title, 134, '48px Pop700', '#ffffff');
  text(sub, 174, '21px Pop400', '#fde68a');
  c.shadowBlur = 0;
  c.font = '18px Pop700';
  shape(x, 193, c.measureText(pill).width + 44, 40, 8, color);
  c.fillStyle = '#160c02'; c.fillText(pill, x + 22, 220);
  if (face && logo) {
    c.save(); c.beginPath(); c.arc(826, 74, 38, 0, Math.PI * 2); c.clip();
    c.drawImage(logo, 788, 36, 76, 76); c.restore();
  }
  if (chips) { // ticket banners: feature badges with a small pixel block instead of tiers
    const width = (832 - (chips.length - 1) * 10) / chips.length;
    chips.forEach((chip, n) => {
      const left = 34 + n * (width + 10);
      shape(left, 262, width, 38, 9, style?.light || '#fbbf24');
      shape(left + 2, 264, width - 4, 34, 7, '#140b04');
      if (style) drawGlyph(c, style, left + 14, 270, 22);
      c.font = '16px Pop700'; c.fillStyle = '#ffffff'; c.fillText(chip, left + 46, 287, width - 60);
    });
    return new AttachmentBuilder(await canvas.encode('png'), { name: 'card.png' });
  }
  // Tier list strip
  const tiers = ['#ffd21f', '#ffb000', '#ff9100', '#f97316', '#ea580c', '#c2410c', '#a8a29e', '#8d8580', '#736b66', '#5c5551'];
  c.textAlign = 'center';
  const labels = ['HT1', 'LT1', 'HT2', 'LT2', 'HT3', 'LT3', 'HT4', 'LT4', 'HT5', 'LT5'].slice(0, kind === 'hightest' ? 6 : 10);
  const width = (835 - (labels.length - 1) * 5.5) / labels.length; // high tests stop at LT3
  labels.forEach((tier, n) => {
    const left = 34 + n * (width + 5.5);
    shape(left, 264, width, 34, 7, tiers[n]);
    c.font = '17px Pop700'; c.fillStyle = '#160c02'; c.fillText(tier, left + width / 2, 287);
  });
  return new AttachmentBuilder(await canvas.encode('png'), { name: 'card.png' });
}

const button = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
// Uses your server's custom icons (by emoji name) instead of the normal emoji, if added
const ICONS = { '🎫': 'mc_ticket', '💬': 'mc_support', '💭': 'mc_support', '🛡': 'mc_shield', '📝': 'mc_apply', 'ℹ': 'mc_help',
  '💡': 'mc_idea', '🔒': 'mc_lock', '⚠': 'mc_warn', '⛔': 'mc_strike', '❌': 'mc_strike', '📅': 'mc_loa', '🔔': 'mc_bell', '🟢': 'mc_open', '✅': 'mc_open', '👮': 'mc_staff', '⚔': 'mc_tester', '🖥': 'mc_screensharer', '❓': 'mc_faq', '🎬': 'mc_media' };
// Also turns typed :mc_name: into your emoji (an existing <:mc_name:id> is left alone)
const named = text => text.replace(/(?<!<a?):(mc_\w+):/g, (typed, name) => `${client.emojis.cache.find(e => e.name === name) || typed}`);
const icons = text => Object.entries(ICONS).reduce((out, [emoji, name]) => {
  const custom = client.emojis.cache.find(e => e.name === name);
  return custom ? out.replace(new RegExp(`${emoji}\uFE0F?`, 'gu'), `${custom}`) : out;
}, named(text));
const md = content => new TextDisplayBuilder().setContent(icons(content));
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const banner = () => new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://card.png'));
const view = (container, file) => ({
  components: [container], files: [file], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
});

async function panelView() {
  const section = (text, id, label, style) => new SectionBuilder()
    .addTextDisplayComponents(md(text)).setButtonAccessory(button(id, label, style));
  const box = new ContainerBuilder().setAccentColor(0x6366f1)
    .addMediaGalleryComponents(banner())
    .addTextDisplayComponents(md(`## 🎫 ${BRAND} Support Center\nPick the ticket that fits your problem. A private channel opens for you.`))
    .addSeparatorComponents(line())
    .addSectionComponents(section('### 💬 Support\nQuestions, reports and general help.', 'ticket:open:support', 'Open ticket', ButtonStyle.Primary))
    .addSectionComponents(section('### 🛡️ High Staff\nStaff reports, appeals and private matters.', 'ticket:open:high', 'Contact', ButtonStyle.Danger))
    .addSeparatorComponents(line())
    .addTextDisplayComponents(md('-# One open ticket of each type per person.'));
  return view(box, await card({ label: BRAND, title: 'Support Center', sub: 'Open a ticket and our staff will help you', pill: 'ONLINE', color: '#34d399' }));
}

async function ticketView(ticket) {
  const owner = await client.users.fetch(ticket.owner);
  const staff = ticket.claimedBy && await client.users.fetch(ticket.claimedBy);
  const high = ticket.kind === 'high';
  const type = TYPES[ticket.kind];
  const color = staff ? '#34d399' : (STYLE[ticket.kind] || DEFAULT_THEME).light;
  const file = await card({
    label: `${type} ticket opened`, color, pill: staff ? 'CLAIMED' : 'OPEN',
    title: staff ? `${staff.username} is helping you` : 'Waiting for staff',
    sub: 'Explain what you need and add screenshots',
    kind: ticket.kind,
    avatar: owner.displayAvatarURL({ extension: 'png', size: 256 }),
  });
  const box = new ContainerBuilder().setAccentColor(parseInt((STYLE[ticket.kind] || DEFAULT_THEME).edge.slice(1), 16))
    .addMediaGalleryComponents(banner())
    .addTextDisplayComponents(md(`## ${MARKS[ticket.kind]} ${type} · ${owner.username}\n<@&${pingRole(ticket.kind)}> <@${owner.id}>\n${staff ? `Claimed by <@${staff.id}>, auto-unclaims <t:${Math.floor((ticket.claimedAt + DAY) / 1000)}:R>` : 'Not claimed yet.'}\n**Status:** ${ticket.claimedBy ? '🔒 Being reviewed' : '🔔 Waiting for staff'}\n**Priority:** ${ticketsPlus.label(ticket)}${addons.localTime(ticket.owner)}${ticket.reason ? `\n\n**Reason:** ${ticket.reason}` : ''}`))
    .addSeparatorComponents(line())
    .addTextDisplayComponents(md('**Please tell us**\n- What the problem is, in a few words.\n- Screenshots or links, if you have them.\n- Your tierlist nickname, if it is about your rank.'))
    .addSeparatorComponents(line())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      staff ? button('ticket:unclaim', 'Unclaim', ButtonStyle.Secondary).setEmoji(icons('🔔')) : button('ticket:claim', 'Claim', ButtonStyle.Success).setEmoji(icons('✅')),
      button('ticket:close', 'Close ticket', ButtonStyle.Danger).setEmoji(icons('🔒')),
      button('ticket:history', 'History', ButtonStyle.Secondary),
      button('ticket:sscheck', 'SS checklist', ButtonStyle.Secondary).setEmoji(icons('📝')),
    ))
    .addTextDisplayComponents(md(`-# ${BRAND} · Staff claim a ticket before helping`));
  return view(box, file);
}

// ---------- SS evidence checklist ----------
// [key, emoji, label, input style, max length, show as code block]
const SS_FIELDS = [
  ['client', '🖥️', 'Client', TextInputStyle.Short, 100],
  ['version', '🏷️', 'Version', TextInputStyle.Short, 100],
  ['jvm', '⚙️', 'JVM args', TextInputStyle.Paragraph, 1000, true],
  ['artifacts', '🔍', 'Suspected artifacts', TextInputStyle.Paragraph, 1500, true],
  ['verdict', '⚖️', 'Verdict', TextInputStyle.Short, 300],
];

function ssView(ticket) {
  const rows = SS_FIELDS.map(([key, emoji, label, , , code]) => {
    const value = ticket.ss?.[key];
    const shown = !value ? '*Not filled*' : code ? `\n\`\`\`\n${value.replace(/```/g, "'''")}\n\`\`\`` : value;
    return `${emoji} **${label}:** ${shown}`;
  });
  const box = new ContainerBuilder().setAccentColor(0xfbbf24)
    .addTextDisplayComponents(md(`### 📝 SS Evidence Checklist\n${rows.join('\n')}${ticket.ssBy ? `\n-# Last updated by <@${ticket.ssBy}>` : ''}`))
    .addActionRowComponents(new ActionRowBuilder().addComponents(button('ticket:ssfill', 'Fill in (staff)', ButtonStyle.Primary)));
  return { components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

async function pinChecklist(channel, ticket) {
  const message = await channel.send(ssView(ticket));
  ticket.ssMessageId = message.id;
  save();
  await message.pin().catch(e => console.error('Could not pin the SS checklist:', e.message));
}

const ssAllowed = (i, ticket) => i.user.id !== ticket.owner && isTicketStaff(i.member, ticket.kind, ticket)
  && (!ticket.claimedBy || ticket.claimedBy === i.user.id || rankOf(i.member) <= HIGH_STAFF);
const SS_DENIED = 'Only the claimer or High Staff can fill this in (any ticket staff if unclaimed), not the ticket opener.';

// Buttons: "SS checklist" on the ticket and "Fill in" on the pinned message
async function handleChecklist(i, ticket) {
  if (!ssAllowed(i, ticket)) return i.reply({ content: SS_DENIED, flags: MessageFlags.Ephemeral });
  const pinned = ticket.ssMessageId && await i.channel.messages.fetch(ticket.ssMessageId).catch(() => null);
  if (!pinned) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await pinChecklist(i.channel, ticket);
    return i.editReply('Checklist added. Press "Fill in" on it.');
  }
  return i.showModal(new ModalBuilder().setCustomId('ss:save').setTitle('SS evidence checklist')
    .addComponents(SS_FIELDS.map(([key, , label, style, max]) => {
      const input = new TextInputBuilder().setCustomId(key).setLabel(label).setStyle(style).setRequired(false).setMaxLength(max);
      if (ticket.ss?.[key]) input.setValue(ticket.ss[key]);
      return new ActionRowBuilder().addComponents(input);
    })));
}

async function saveChecklist(i) {
  const ticket = data.tickets[i.channelId];
  if (!ticket || !ssAllowed(i, ticket)) return i.reply({ content: SS_DENIED, flags: MessageFlags.Ephemeral });
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  ticket.ss = Object.fromEntries(SS_FIELDS.map(([key]) => [key, i.fields.getTextInputValue(key).trim()]));
  ticket.ssBy = i.user.id;
  save();
  const pinned = await i.channel.messages.fetch(ticket.ssMessageId).catch(() => null);
  if (pinned) await pinned.edit(ssView(ticket));
  else await pinChecklist(i.channel, ticket);
  return i.editReply('Checklist saved.');
}

const opening = new Set(); // stops double clicks making two tickets
const highRoles = () => RANKS.slice(0, HIGH_STAFF + 1).map(r => r[1]);
const REGULATOR_ROLE = live('1582389494705823915');
const VERIFIED_TESTER = live('1582389515052515400');
const JOIN_ROLE = live('1576540330050719805');
const REGULATOR = RANKS.findIndex(r => r[1] === REGULATOR_ROLE);
const TYPES = { support: 'Support', high: 'High Staff', report: 'Staff Report', hightest: 'High Test', appeal: 'Appeal', application: 'Application', screenshare: 'Screenshare' };
const MARKS = { support: '💬', high: '🛡️', report: '⚠️', appeal: '📝', screenshare: '🖥️' };
const pingRole = kind => ({ high: config.highStaffRole, hightest: VERIFIED_TESTER, appeal: config.highStaffRole, report: REGULATOR_ROLE, screenshare: screenshare.SCREENSHARER }[kind] || config.mainStaffRole);
const ACCESS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true };

function isTicketStaff(member, kind, ticket) {
  if (data.blacklist[member.id]) return false;
  if (ticket?.escalated) return rankOf(member) <= HIGH_STAFF;
  if (kind === 'screenshare') return screenshare.isScreensharer(member);
  if (kind === 'high' || kind === 'appeal' || kind === 'application') return rankOf(member) <= HIGH_STAFF;
  if (kind === 'report') return rankOf(member) <= REGULATOR;
  if (kind === 'hightest' && member.roles.cache.has(VERIFIED_TESTER)) return true;
  return rankOf(member) < 99 || member.roles.cache.has(config.mainStaffRole);
}

async function refresh(channel, ticket) {
  if (!ticket.messageId) return;
  const message = await channel.messages.fetch(ticket.messageId).catch(() => null);
  if (message) await message.edit({ ...await ticketView(ticket), attachments: [] });
}

async function unclaim(channel, ticket) {
  const previous = ticket.claimedBy;
  ticket.claimedBy = ticket.claimedAt = null;
  save();
  if (previous) await channel.permissionOverwrites.delete(previous);
  await ticketsPlus.applyLock(channel, ticket);
  await refresh(channel, ticket);
}

async function handleTicket(i, action, kind) {
  const { guild, user, member } = i;
  const say = content => i.reply({ content, flags: MessageFlags.Ephemeral });

  if (action === 'open') {
    if (!i.isModalSubmit()) { // ask the questions for this category first
      const no = more.blocked(user.id);
      return no ? say(no) : i.showModal(more.modal(kind, TYPES[kind]));
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const existing = Object.entries(data.tickets).find(([, t]) => t.owner === user.id && t.kind === kind);
    if (existing && user.id !== CREATOR) return i.editReply(`You already have a ticket: <#${existing[0]}>`);
    const no = more.blocked(user.id);
    if (no) return i.editReply(no);
    const key = `${user.id}:${kind}`;
    if (opening.has(key)) return i.editReply('Your ticket is already being created.');
    opening.add(key);
    try {
      const allow = Object.keys(ACCESS).map(p => PermissionFlagsBits[p]);
      const roles = highRoles();
      if (kind === 'support') roles.push(config.mainStaffRole);
      if (kind === 'report') roles.push(REGULATOR_ROLE);
      const channel = await guild.channels.create({
        name: `${{ high: 'high', report: 'report', appeal: 'appeal' }[kind] || 'ticket'}-${user.username}`,
        type: ChannelType.GuildText,
        parent: idOf('ticketCategory'),
        permissionOverwrites: [
          { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...[user.id, client.user.id, ...roles.filter(r => guild.roles.cache.has(r))].map(id => ({ id, allow })),
        ],
      });
      const ticket = data.tickets[channel.id] = { owner: user.id, kind, claimedBy: null, reason: more.answers(i, kind) };
      save();
      const ping = pingRole(kind);
      await ticketsPlus.applyLock(channel, ticket); // staff can read, not write, until claimed
      const message = await channel.send({ ...await ticketView(ticket), allowedMentions: { roles: [ping], users: [user.id] } });
      ticket.messageId = message.id;
      save();
      if (kind === 'report') await pinChecklist(channel, ticket).catch(console.error);
      return i.editReply(`Ticket created: ${channel}`);
    } finally {
      opening.delete(key);
    }
  }

  const ticket = data.tickets[i.channelId];
  if (!ticket) return say('This is not an open ticket.');

  if (action === 'sscheck' || action === 'ssfill') return handleChecklist(i, ticket);

  if (action === 'history') return more.history(i, ticket, user.id !== ticket.owner && isTicketStaff(member, ticket.kind, ticket));

  if (action === 'claim') {
    if (!isTicketStaff(member, ticket.kind, ticket) || user.id === ticket.owner) return say('You cannot claim this ticket.');
    if (ticket.claimedBy) return say(`Already claimed by <@${ticket.claimedBy}>.`);
    ticket.claimedBy = user.id;
    ticket.claimedAt = Date.now();
    ticket.messageId = i.message.id;
    save();
    await i.deferUpdate();
    await ticketsPlus.applyLock(i.channel, ticket);
    stats.bump(user.id, 'claim');
    await more.status(ticket.owner, '**Status:** Being reviewed\nA staff member claimed your ticket.');
    return refresh(i.channel, ticket);
  }

  if (action === 'unclaim') {
    if (ticket.claimedBy !== user.id && rankOf(member) > HIGH_STAFF) return say('Only the claimer or High Staff can unclaim.');
    if (!ticket.claimedBy) return say('This ticket is not claimed.');
    await i.deferUpdate();
    return unclaim(i.channel, ticket);
  }

  if (user.id !== ticket.owner && user.id !== ticket.reviewer && !isTicketStaff(member, ticket.kind, ticket)) return say('You cannot close this ticket.');
  if (ticket.kind === 'screenshare' && user.id === ticket.owner) return say('Only staff can close a screenshare.');
  return askClose(i);
}

// Close button -> optional reason -> 7 second countdown -> transcript and delete
const closingNow = new Set(); // in memory, so a restart never leaves a ticket stuck
function askClose(i) {
  if (closingNow.has(i.channelId)) return i.reply({ content: 'Already closing.', flags: MessageFlags.Ephemeral });
  const input = new TextInputBuilder().setCustomId('why').setLabel('Closing reason (optional)')
    .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300);
  return i.showModal(new ModalBuilder().setCustomId('ticket:closing').setTitle('Close ticket')
    .addComponents(new ActionRowBuilder().addComponents(input)));
}

async function closeTicket(i) {
  const id = i.channelId, ticket = data.tickets[id];
  if (!ticket || closingNow.has(id)) return i.reply({ content: 'This ticket is already closing.', flags: MessageFlags.Ephemeral });
  closingNow.add(id);
  try {
    ticket.closeReason = i.fields.getTextInputValue('why').trim().replace(/@/g, '@\u200b');
    await i.reply({ content: `🔒 This ticket will close in **7 seconds**.${ticket.closeReason ? `\n**Reason:** ${escapeMarkdown(ticket.closeReason)}` : ''}`, allowedMentions: { parse: [] } });
    await new Promise(done => setTimeout(done, 7000));
    if (data.tickets[id]) await finishTicket(i.channel, ticket, i.user.id);
  } finally {
    closingNow.delete(id);
  }
}

// Everything users typed is escaped, so a message cannot run code in the page
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const transcriptPage = (name, rows) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>#${esc(name)}</title><style>
body{background:#1e1f22;color:#dbdee1;font:15px/1.45 system-ui,sans-serif;max-width:850px;margin:auto;padding:20px}
.m{display:flex;gap:12px;margin:16px 0}img.a{width:40px;height:40px;border-radius:50%}
b{color:#fff}small{color:#949ba4;margin-left:8px}p{margin:2px 0;white-space:pre-wrap;word-break:break-word}a{color:#00a8fc}
</style></head><body><h2>#${esc(name)}</h2><small>Times in UTC</small>
${rows.map(r => `<div class="m"><img class="a" src="${esc(r.avatar)}" alt=""><div><b>${esc(r.name)}</b><small>${esc(r.time)}</small><p>${esc(r.text)}</p>${r.files.map(f => `<p><a href="${esc(f.url)}">${esc(f.name)}</a></p>`).join('')}</div></div>`).join('\n')}
</body></html>`;

async function finishTicket(channel, ticket, closedBy) {
  await sendTranscript(channel, ticket, closedBy);
  await screenshare.closed(channel.id, ticket); // saves the checklist, deletes the voice channel
  await channel.delete();
  data.closedLog = [...(data.closedLog || []), { kind: ticket.kind, owner: ticket.owner, claimedBy: ticket.claimedBy, closedBy,
    reason: ticket.closeReason || '', openedAt: channel.createdTimestamp, closedAt: Date.now() }].slice(-5000);
  delete data.tickets[channel.id];
  save();
  addons.closed(closedBy);
  if (closedBy !== client.user.id) stats.bump(closedBy, 'close');
  await more.closed(channel, ticket).catch(console.error);
}

async function sendTranscript(channel, ticket, closedBy) {
  const messages = [];
  let before;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    messages.push(...batch.values());
    if (batch.size < 100) break;
    before = batch.last().id;
  }
  const rows = messages.reverse().map(m => ({
    name: m.member?.displayName || m.author.username,
    avatar: m.author.displayAvatarURL({ extension: 'png', size: 64 }),
    time: m.createdAt.toISOString().slice(5, 16).replace('T', ' '),
    text: m.cleanContent,
    files: [...m.attachments.values()],
  })).filter(r => r.text || r.files.length);
  if (ticket.ssMessageId) rows.unshift({ // always at the top, in the same order
    name: 'SS evidence checklist', avatar: client.user.displayAvatarURL({ extension: 'png', size: 64 }),
    time: new Date().toISOString().slice(5, 16).replace('T', ' '), files: [],
    text: SS_FIELDS.map(([key, , label]) => `${label}: ${ticket.ss?.[key] || 'Not filled'}`).join('\n'),
  });
  const text = [`#${channel.name} (times in UTC)`, '',
    ...rows.map(r => `[${r.time}] ${r.name}: ${[r.text, ...r.files.map(f => f.url)].filter(Boolean).join(' ')}`)].join('\n');
  const html = transcriptPage(channel.name, rows);
  const owner = await client.users.fetch(ticket.owner).catch(() => null);
  const type = TYPES[ticket.kind] || 'Support';
  const logs = (ticket.kind === 'screenshare' && (config.ssLogs || config.reportLogs))
    || (ticket.kind === 'report' && config.reportLogs) || config.ticketLogs;
  await send(channel.guild, logs, await notice({
    target: owner, kind: ticket.kind, heading: 'Ticket closed', icon: '🎫', pill: 'CLOSED', color: '#94a3b8', sub: `#${channel.name}`,
    text: [
      `**Ticket:** #${channel.name}`,
      `**Type:** ${type}`,
      `**Opened by:** <@${ticket.owner}>`,
      `**Reason:** ${ticket.reason || 'Not given'}`,
      `**Claimed by:** ${ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Nobody'}`,
      `**Closed by:** <@${closedBy}>`,
      `**Close reason:** ${ticket.closeReason ? escapeMarkdown(ticket.closeReason) : 'Not given'}`,
      `**Closed:** ${time(Date.now())}`,
    ].join('\n'),
    attach: [
      new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: 'transcript.txt' }),
      new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: 'transcript.html' }),
    ],
  }));
}

// Safety net: staff cannot type before claiming, even if a role or admin permission overrides the lock
client.on('messageCreate', async m => {
  const ticket = data.tickets[m.channelId];
  if (!ticket || m.author.bot || [ticket.owner, ticket.claimedBy, ticket.reviewer].includes(m.author.id) || ticket.added?.includes(m.author.id)) return;
  const member = m.member || await m.guild?.members.fetch(m.author.id).catch(() => null);
  if (!member) return;
  const rank = rankOf(member);
  const isStaff = rank < 99 || member.roles.cache.has(config.mainStaffRole) || member.roles.cache.has(VERIFIED_TESTER);
  if (!isStaff || rank === 0) return; // owner and bot creator are never blocked
  if (ticket.claimedBy && rank <= HIGH_STAFF && !['high', 'appeal'].includes(ticket.kind)) return;
  await m.delete().catch(console.error);
  const why = ticket.claimedBy ? `only <@${ticket.claimedBy}> can reply to this claimed ticket.` : 'claim the ticket before you reply.';
  const note = await m.channel.send(await notice({ target: m.author, heading: 'Ticket locked', icon: '🔒', pill: 'LOCKED', color: '#f59e0b', text: `<@${m.author.id}>, ${why}` })).catch(() => null);
  setTimeout(() => note?.delete().catch(() => {}), 5000);
});

client.on('channelDelete', channel => {
  if (!data.tickets[channel.id]) return;
  delete data.tickets[channel.id];
  save();
});

// ---------- card replies ----------
// One look for every command: banner card + headline + footer
async function notice({ target, heading, icon = '🛡️', pill, color, title, sub = '', text, by, reason, row, attach, kind }) {
  const file = await card({
    label: heading, title: title || target?.username || BRAND, sub, pill, color, kind,
    avatar: target?.displayAvatarURL?.({ extension: 'png', size: 256 }),
  });
  const box = new ContainerBuilder().setAccentColor(parseInt(color.slice(1), 16))
    .addMediaGalleryComponents(banner())
    .addTextDisplayComponents(md(`## ${icon} ${heading}\n${text}`))
    .addSeparatorComponents(line());
  if (row) box.addActionRowComponents(row);
  for (const f of attach || []) box.addFileComponents(new FileBuilder().setURL(`attachment://${f.name}`));
  const small = [by && `By ${by}`, reason].filter(Boolean).join(' · ');
  box.addTextDisplayComponents(md(`${small ? `-# ${small}\n` : ''}**${BRAND}**`));
  const payload = view(box, file);
  payload.files.push(...attach || []);
  return payload;
}
const done = async (i, o) => i.editReply(await notice({ by: i.user.username, ...o }));
// Tells the person what happened to them. Fails quietly if their DMs are closed.
const dm = async (user, o) => {
  if (!user) return;
  if (/^(MUTED|BANNED|TEMPBANNED|SOFTBANNED)$/.test(o.pill)) more.record(user.id, o.pill);
  try { await user.send(await notice({ target: user, icon: '🔔', ...o })); } catch {}
};

async function listCases(i, type, rank) {
  const target = i.options.getUser('user') || i.user;
  if (target.id !== i.user.id && rank > HIGH_STAFF) return i.editReply({ content: 'Only High Staff can view other people\'s records.' });
  const all = Object.values(data.cases).filter(c => c.user === target.id && c.type === type).sort((a, b) => b.id - a.id);
  const status = c => c.active ? 'Active' : c.convertedTo ? `Became strike #${c.convertedTo}` : c.removedBy ? 'Removed' : 'Reset';
  const lines = all.slice(0, 10).map(c => `**#${c.id}** · ${status(c)} · ${c.reason.slice(0, 60)} · <t:${Math.floor(c.at / 1000)}:d>`);
  return i.editReply(await notice({
    target, heading: `${label(type)}s`, icon: type === 'warn' ? '⚠️' : '⛔', color: type === 'warn' ? '#f59e0b' : '#ef4444',
    pill: `${active(target.id, type).length}/3 ACTIVE`, sub: `${all.length} total`, text: lines.join('\n') || 'No records.',
  }));
}

// ---------- promote / demote ----------
async function changeRank(i, rank) {
  const { guild, options, commandName: name } = i;
  const reply = content => i.editReply({ content });
  const user = options.getUser('user');
  const target = await guild.members.fetch(user.id).catch(() => null);
  if (!target || user.bot) return reply('Pick a member of this server.');
  if (user.id === i.user.id || user.id === guild.ownerId) return reply('You cannot change that user.');
  if (data.blacklist[user.id]) return reply('That user is staff blacklisted.');

  const roleId = options.getString('rank');
  const next = roleId === 'none' ? 99 : RANKS.findIndex(r => r[1] === roleId);
  const current = rankOf(target);
  if (rank > 0 && (current <= rank || next <= rank)) return reply('You can only manage ranks below your own.');
  if (name === 'promote' && next >= current) return reply('That is not higher than their current rank.');
  if (name === 'demote' && (current === 99 || next <= current)) return reply('That is not lower than their current rank.');

  const result = await applyRank(guild, target, current, next, name, i.user.username, options.getString('reason'));
  return reply(result.error
    ? `Roles changed, but I could not post in <#${result.channelId}>: ${result.error}`
    : `Done. Staff update posted in <#${result.channelId}>.`);
}

// Gives the staff update card and roles for a rank change. Returns { channelId, error? }
async function applyRank(guild, target, current, next, name, by, reason) {
  const roleId = next === 99 ? null : RANKS[next][1];
  const add = next === 99 ? [] : [roleId, config.mainStaffRole];
  if (next < HIGH_STAFF) add.push(config.highStaffRole); // ranks above High Staff keep its command role
  const remove = STAFF_ROLES.filter(r => !add.includes(r) && target.roles.cache.has(r));
  const audit = `${name} by ${by}`;
  if (remove.length) await target.roles.remove(remove, audit);
  if (add.length) await target.roles.add(add, audit);
  if (next === 99) await removeLoa(guild, target.id);

  const rankName = next === 99 ? 'Member' : RANKS[next][0];
  delete data.tempRanks[target.id]; // a real rank change replaces a temporary one
  if (next === 99) delete data.staffSince[target.id];
  else if (current === 99) data.staffSince[target.id] = Date.now();
  ((data.rankHistory ||= {})[target.id] ||= []).push({ rank: rankName, at: Date.now(), by });
  save();
  const [title, pill, sentence] =
    next === 99 ? ['Farewell from the staff', 'Left the staff', 'is no longer part of the staff.']
    : name === 'demote' ? ['Rank changed', 'Demoted', `was demoted to **${rankName}**.`]
    : current === 99 ? ['Welcome to the staff', 'Joined the staff', `joins the staff as **${rankName}**.`]
    : ['Congratulations', 'Promoted', `was promoted to **${rankName}**.`];
  const color = name === 'promote' ? '#34d399' : '#f43f5e';
  await dm(target.user, {
    heading: title, pill, color, sub: rankName, reason,
    text: next === 99 ? `You are no longer part of the staff of ${guild.name}.`
      : name === 'demote' ? `You were demoted to **${rankName}** in ${guild.name}.`
      : current === 99 ? `You joined the staff of ${guild.name} as **${rankName}**.`
      : `You were promoted to **${rankName}** in ${guild.name}.`,
  });
  const file = await staffCard(guild, target, { title, pill, rankName, color, by });
  const box = new ContainerBuilder().setAccentColor(parseInt(color.slice(1), 16))
    .addMediaGalleryComponents(banner())
    .addTextDisplayComponents(md(`## 🛡️ Staff update\n<@${target.id}> ${sentence}`))
    .addSeparatorComponents(line())
    .addTextDisplayComponents(md(`-# By ${by}${reason ? ` · ${reason}` : ''}\n**${BRAND}**`));
  const channelId = idOf('staffUpdates'); // staff movement
  try {
    await send(guild, channelId, { ...view(box, file), allowedMentions: { users: [target.id] } });
  } catch (e) {
    console.error(e);
    return { channelId, error: e.message };
  }
  return { channelId };
}

// ---------- warns and strikes ----------
// 3 active warns -> 1 strike. 3 active strikes -> demoted one rank. Both reset afterwards.
data.cases ||= {};
data.nextCase ||= 1;
const active = (userId, type) => Object.values(data.cases).filter(c => c.user === userId && c.type === type && c.active);
const label = type => (type === 'warn' ? 'Warn' : 'Strike');

function addCase(type, userId, by, reason) {
  const id = data.nextCase++;
  return (data.cases[id] = { id, type, user: userId, by, reason, at: Date.now(), active: true });
}

// Shows the current warn and strike level as roles
async function syncPunishRoles(member) {
  const want = [config.warnRoles[active(member.id, 'warn').length - 1], config.strikeRoles[active(member.id, 'strike').length - 1]].filter(Boolean);
  const remove = [...config.warnRoles, ...config.strikeRoles].filter(r => !want.includes(r) && member.roles.cache.has(r));
  const add = want.filter(r => !member.roles.cache.has(r));
  if (remove.length) await member.roles.remove(remove, 'Warn/strike sync');
  if (add.length) await member.roles.add(add, 'Warn/strike sync');
}

const WARN_LOG = () => idOf('warnLogs');
const STRIKE_LOG = () => idOf('strikeLogs');

// Posts a warn or strike card in its own channel
async function postCase(guild, c, { heading, pill, color, text }) {
  const user = await client.users.fetch(c.user).catch(() => null);
  const by = c.by === client.user.id ? 'Automatic' : (await client.users.fetch(c.by).catch(() => null))?.username;
  const sub = `Warns ${active(c.user, 'warn').length}/3 · Strikes ${active(c.user, 'strike').length}/3`;
  return send(guild, c.type === 'warn' ? WARN_LOG() : STRIKE_LOG(), {
    ...await notice({ target: user, heading, icon: c.type === 'warn' ? '⚠️' : '⛔', pill, color, sub, text, by, reason: c.reason }),
    allowedMentions: { users: [c.user] },
  }).catch(console.error);
}

async function punish(i, type) {
  const { guild, options } = i;
  const reply = content => i.editReply({ content });
  const user = options.getUser('user');
  const target = await guild.members.fetch(user.id).catch(() => null);
  const rank = rankOf(i.member);
  if (!target || user.bot || user.id === i.user.id || user.id === guild.ownerId) return reply('You cannot use this on that user.');
  if (rankOf(target) === 99) return reply('That user is not staff.');
  if (rank > 0 && rankOf(target) <= rank) return reply('You can only use this on staff below your rank.');

  const reason = options.getString('reason');
  const first = addCase(type, user.id, i.user.id, reason);
  const notes = [`${label(type)} #${first.id} issued to ${user}.`];
  let strike = type === 'strike' ? first : null;
  if (type === 'warn' && active(user.id, 'warn').length >= 3) {
    strike = addCase('strike', user.id, client.user.id, 'Reached 3 warns');
    for (const w of active(user.id, 'warn')) { w.active = false; w.convertedTo = strike.id; }
    notes.push(`3 warns reached, so strike #${strike.id} was issued automatically.`);
  }
  const demote = strike && active(user.id, 'strike').length >= 3;
  if (demote) {
    for (const s of active(user.id, 'strike')) s.active = false;
    notes.push('3 strikes reached, so they were demoted automatically.');
  }
  save();
  await syncPunishRoles(target);
  if (demote) {
    const current = rankOf(target);
    await applyRank(guild, target, current, current + 1 >= RANKS.length ? 99 : current + 1, 'demote', client.user.username, '3 strikes');
  }
  const [icon, color] = type === 'warn' ? ['Warn', '#f59e0b'] : ['Strike', '#ef4444'];
  await postCase(guild, first, { heading: `${icon} #${first.id}`, pill: icon.toUpperCase(), color, text: notes.join('\n') });
  if (strike && strike !== first)
    await postCase(guild, strike, { heading: `Strike #${strike.id}`, pill: 'STRIKE', color: '#ef4444', text: `${user} reached 3 warns, so a strike was issued automatically.` });
  const levels = `Warns ${active(user.id, 'warn').length}/3 · Strikes ${active(user.id, 'strike').length}/3`;
  await dm(user, { heading: `You received a ${type}`, pill: type.toUpperCase(), color, sub: levels, text: `You received a ${type} in ${guild.name}.`, reason });
  if (strike && strike !== first)
    await dm(user, { heading: 'You received a strike', pill: 'STRIKE', color: '#ef4444', sub: levels, text: 'You reached 3 warns, so you received a strike.' });
  return reply(notes.join('\n'));
}

async function removeCase(i, type) {
  const reply = content => i.editReply({ content });
  const found = data.cases[i.options.getInteger('id')];
  if (!found || found.type !== type) return reply(`No ${type} with that ID.`);
  if (!found.active) return reply(found.convertedTo ? `That warn became strike #${found.convertedTo}. Use /unstrike on it.` : 'That one is already removed.');
  if (found.user === i.user.id && rankOf(i.member) > 0) return reply('You cannot remove your own.');
  found.active = false;
  found.removedBy = i.user.id;
  save();
  const target = await i.guild.members.fetch(found.user).catch(() => null);
  if (target) await syncPunishRoles(target);
  await postCase(i.guild, found, { heading: `${label(type)} #${found.id} removed`, pill: 'REMOVED', color: '#22c55e', text: `<@${found.user}>'s ${type} was removed by <@${i.user.id}>.` });
  await dm(await client.users.fetch(found.user).catch(() => null), { heading: `Your ${type} was removed`, pill: 'REMOVED', color: '#34d399', text: `${label(type)} #${found.id} was removed from your record.` });
  return reply(`${label(type)} #${found.id} removed.`);
}


async function staffCard(guild, member, { title, pill, rankName, color, by }) {
  const canvas = createCanvas(900, 440);
  const c = canvas.getContext('2d');
  const shape = (x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
  const box = (x, y, w, h, r, fill) => { shape(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
  backdrop(c, 900, 440);
  box(385, 28, 487, 384, 22, '#2b1a06');

  // Left picture: your own image, or the server icon
  const avatar = member.displayAvatarURL({ extension: 'png', size: 256 });
  const source = config.staffImage || guild.iconURL({ extension: 'png', size: 512 }) || avatar;
  const picture = await loadImage(source).catch(() => loadImage(avatar));
  const scale = Math.max(330 / picture.width, 384 / picture.height);
  const w = picture.width * scale, h = picture.height * scale;
  c.save(); shape(28, 28, 330, 384, 22); c.clip();
  c.drawImage(picture, 193 - w / 2, 220 - h / 2, w, h); c.restore();

  c.textAlign = 'center';
  const text = (value, y, font, fill) => { c.font = font; c.fillStyle = fill; c.fillText(value, 628, y, 450); };
  text('STAFF UPDATE', 68, '17px Pop700', color);
  text(title, 112, '34px Pop700', '#ffffff');
  const face = await loadImage(avatar);
  c.save(); c.beginPath(); c.arc(628, 188, 52, 0, Math.PI * 2); c.clip();
  c.drawImage(face, 576, 136, 104, 104); c.restore();
  c.beginPath(); c.arc(628, 188, 56, 0, Math.PI * 2); c.strokeStyle = color; c.lineWidth = 6; c.stroke();
  const shown = member.displayName.replace(/[^\x20-\x7E]/g, '').trim() || member.user.username;
  text(shown, 280, '30px Pop700', '#ffffff');
  text(`@${member.user.username}`, 304, '16px Pop400', '#94a3b8');
  text(rankName, 338, '24px Pop700', color);
  c.font = '18px Pop700';
  const pw = c.measureText(pill).width + 44;
  box(628 - pw / 2, 353, pw, 32, 16, color);
  text(pill, 375, '18px Pop700', '#0b1020');
  const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  text(`by ${by} · ${date}`, 403, '14px Pop400', '#94a3b8');
  return new AttachmentBuilder(await canvas.encode('png'), { name: 'card.png' });
}

const apps = require('./applications.js')({ client, data, save, config, card, banner, md, line, view, button, send, rankOf, HIGH_STAFF, BRAND, RANKS, applyRank, notice, check: i => more.requirements(i),
  onDrop: app => addons.dropped(app), onSubmit: (id, app) => addons.copied(id, app) });

const panels = require('./panels.js')({ client, data, save, config, card, banner, md, line, view, button, BRAND, types: apps.types, icons });

const rules = require('./rules.js')({ data, config, commands, card, banner, md, line, view, BRAND });

const trap = require('./trap.js')({ client, data, save, config, card, banner, md, line, view, rankOf, BRAND, STYLE, notice, dm, incident: (guild, entry) => manage.addIncident(guild, entry) });

const high = require('./high.js')({ client, data, banner, md, view, rankOf, HIGH_STAFF, BRAND, backdrop, serverLogo, perms });

// Audit log: who used which command, where and when
const COMMAND_LOG = idOf('commandLogs');
const optionText = o => {
  if (o.options) return [o.name, ...o.options.map(optionText)].join(' '); // subcommands
  const value = o.user ? `<@${o.user.id}>` : o.role ? `<@&${o.role.id}>` : o.channel ? `<#${o.channel.id}>` : String(o.value);
  return `${o.name}: ${value}`;
};
const COMMAND_EMOJI = { high: '⚔️', promote: '📈', demote: '📉', warn: '⚠️', unwarn: '✅', warnings: '📋', strike: '⛔', unstrike: '✅', strikes: '📋', ban: '🔨', unban: '🔓', softban: '🧹', tempban: '⏳', mute: '🔇', unmute: '🔊', loa: '📅', unloa: '📅', see: '👀', staff: '👮', application: '📝', ticketpanel: '🎫', add: '➕', remove: '➖', plant: '🪤', rules: '📜', website: '🌐', solve: '🛠️' };
const commandEmoji = name => COMMAND_EMOJI[name] || '⚡';

// Small wide banner: avatar, command and who used it
async function logBanner(user, command) {
  const canvas = createCanvas(900, 180);
  const c = canvas.getContext('2d');
  backdrop(c, 900, 180);
  const face = await loadImage(user.displayAvatarURL({ extension: 'png', size: 128 })).catch(() => null);
  c.beginPath(); c.roundRect(26, 26, 128, 128, 18); c.fillStyle = '#fbbf24'; c.fill();
  if (face) { c.save(); c.beginPath(); c.roundRect(31, 31, 118, 118, 14); c.clip(); c.drawImage(face, 31, 31, 118, 118); c.restore(); }
  const text = (value, y, font, fill) => { c.font = font; c.fillStyle = fill; c.fillText(value, 180, y, 580); };
  text('COMMAND LOG', 58, '20px Pop700', '#fbbf24');
  text(`/${command}`, 110, '46px Pop700', '#ffffff');
  text(`used by ${user.username}`, 146, '22px Pop400', '#fde68a');
  const logo = await serverLogo();
  if (logo) { c.save(); c.beginPath(); c.arc(828, 90, 44, 0, Math.PI * 2); c.clip(); c.drawImage(logo, 784, 46, 88, 88); c.restore(); }
  return new AttachmentBuilder(await canvas.encode('png'), { name: 'card.png' });
}

async function logCommand(i) {
  const options = i.options.data.map(optionText).join(' · ').slice(0, 1000);
  const box = new ContainerBuilder().setAccentColor(0xfbbf24)
    .addMediaGalleryComponents(banner())
    .addTextDisplayComponents(md([
      `👤 <@${i.user.id}> \`${i.user.id}\``,
      `${commandEmoji(i.commandName)} **/${i.commandName}** ${options}`,
      `-# 📍 <#${i.channelId}> · 🕒 <t:${Math.floor(i.createdTimestamp / 1000)}:f>`,
    ].join('\n')));
  await send(i.guild, COMMAND_LOG, view(box, await logBanner(i.user, i.commandName)));
}

// ---------- member info (High Staff) ----------
async function memberCard(guild, user, member, heading) {
  const stamp = ms => `<t:${Math.floor(ms / 1000)}:f> (<t:${Math.floor(ms / 1000)}:R>)`;
  const rank = member ? rankOf(member) : 99;
  const count = type => Object.values(data.cases || {}).filter(c => c.user === user.id && c.type === type && c.active).length;
  const warns = count('warn'), strikes = count('strike');
  const flags = [
    Date.now() - user.createdTimestamp < 7 * DAY && 'Account is less than 7 days old',
    !user.avatar && 'No profile picture',
    user.bot && 'This is a bot',
    data.blacklist[user.id] && 'Staff blacklisted',
    member?.communicationDisabledUntilTimestamp > Date.now() && `Muted until ${stamp(member.communicationDisabledUntilTimestamp)}`,
    !member && 'Not in the server',
  ].filter(Boolean);
  const roles = member ? [...member.roles.cache.values()].filter(r => r.id !== guild.id)
    .sort((a, b) => b.position - a.position).slice(0, 15).map(r => `<@&${r.id}>`).join(' ') : '';
  return notice({
    target: user, heading, icon: '🛡️', title: user.username, sub: `ID ${user.id}`,
    pill: flags.length ? 'CHECK' : 'OK', color: flags.length ? '#f59e0b' : '#34d399',
    text: [
      `<@${user.id}>`,
      `👮 **Username:** \`${user.username}\``,
      `💬 **Display name:** ${escapeMarkdown(user.globalName || user.username)}`,
      `📝 **Nickname:** ${member?.nickname ? escapeMarkdown(member.nickname) : 'None'}`,
      `ℹ️ **User ID:** \`${user.id}\``,
      `📅 **Account created:** ${stamp(user.createdTimestamp)}`,
      member?.joinedTimestamp && `🔔 **Joined:** ${stamp(member.joinedTimestamp)}`,
      `👮 **Members in server:** ${guild.memberCount}`,
      `🛡️ **Staff rank:** ${rank < 99 ? RANKS[rank][0] : 'Not staff'}`,
      `⚠️ **Warns:** ${warns}/3 · ⛔ **Strikes:** ${strikes}/3`,
      roles && `🔒 **Roles:** ${roles}`,
      flags.length ? `\n⚠️ **Check:**\n${flags.map(f => `- ${f}`).join('\n')}` : '\n✅ Nothing unusual',
    ].filter(Boolean).join('\n'),
  });
}

client.on('guildMemberAdd', async member => {
  try {
    await send(member.guild, idOf('memberInfo'), await memberCard(member.guild, member.user, member, 'Member joined'));
  } catch (e) {
    console.error('Member info:', e.message);
  }
});

const extras = require('./extras.js')({ client, data, save, commands, notice, backdrop, rankOf, RANKS, HIGH_STAFF, BRAND, perms });

const more = require('./more.js')({ client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, BRAND, CREATOR, backdrop, handleTicket, finishTicket, COMMAND_LOG, perms, icons });

const stats = require('./stats.js')({ client, data, save, commands, rankOf, backdrop });
const levels = require('./leveling.js')({ client, data, save, config, commands, rankOf, HIGH_STAFF, BRAND, backdrop, invitedBy: stats.invitedBy });
const addons = require('./addons.js')({ client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, CREATOR, apps, healthCheck, syncPunishRoles, pingRole, backdrop, perms, stats, levels });
const manage = require('./management.js')({ client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, BRAND, perms, icons, incidentChannel: config.incidentLogs || COMMAND_LOG });
const ticketsPlus = require('./ticketsplus.js')({ client, data, save, config, commands, notice, rankOf, HIGH_STAFF, CREATOR, highRoles, access: ACCESS, isTicketStaff, refresh });
const screenshare = require('./screenshare.js')({ client, data, save, config, commands, notice, rankOf, HIGH_STAFF, CREATOR, highRoles, access: ACCESS, perms, ticketView, pinChecklist, applyLock: ticketsPlus.applyLock });

const highTickets = require('./hightickets.js')({ client, data, save, config, notice, rankOf, RANKS, HIGH_STAFF, finishTicket, askClose, blocked: more.blocked, perms, applyLock: ticketsPlus.applyLock, stats });

// Discord rejects duplicate names. Subcommands of a repeated name are merged into the first one (/rules panel + /rules search)
let registered;
function uniqueCommands() {
  if (registered) return registered;
  registered = [];
  for (const c of commands) {
    const first = registered.find(x => x.name === c.name);
    if (!first) { registered.push(c); continue; }
    const added = c.options.filter(o => !first.options.some(x => x.toJSON().name === o.toJSON().name));
    if ([...first.options, ...c.options].every(o => (o.toJSON().type) <= 2)) first.options.push(...added);
    else console.warn(`Skipped duplicate command /${c.name}`);
  }
  return registered;
}

const solve = require('./solve.js')({ client, data, save, config, commands, uniqueCommands, perms, storage, storageProblems,
  joinRole: JOIN_ROLE, screenshare, levels, more, highTickets, rankOf });
// ---------- web panel ----------
function startWebPanel({ client, data, save, config, RANKS, perms, appTypes, denied, decide, addChange, refreshPanels, rankOf, HIGH_STAFF }) {
  const http = require('http');
  const crypto = require('crypto');
const CHANNEL_KEYS = ['ticketLogs', 'reportLogs', 'warnLogs', 'strikeLogs', 'commandLogs', 'trapLogs', 'incidentLogs',
  'punishmentsChannel', 'evidenceChannel', 'ssLogs', 'changelogChannel', 'memberInfo', 'staffUpdates', 'highResults'];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hash = v => crypto.createHash('sha256').update(v).digest();

  const password = process.env.PANEL_PASSWORD;
  if (!password || password.length < 10) return console.log('Web panel is off. Set PANEL_PASSWORD (10+ characters) in .env to turn it on.');
  // PANEL_HOST=ip:port in .env opens it on a hosted bot. Without it, only this computer can reach it
  const publicHost = process.env.PANEL_HOST;
  if (publicHost && (password.length < 16 || !/^[^\s/:]+:\d+$/.test(publicHost)))
    return console.log('Web panel is off. Hosted mode needs PANEL_HOST=ip:port and a PANEL_PASSWORD of 16+ characters.');
  const port = publicHost ? Number(publicHost.split(':')[1]) : Number(config.panelPort) || 3000;
  const sessions = new Map(); // token -> account email, or '' for the owner
  const accounts = () => data.panelAccounts ||= {}; // passwords are stored only as salted hashes
  const scramble = (pass, salt) => crypto.scryptSync(pass, salt, 32);
  const seal = pass => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: scramble(pass, salt).toString('hex') }; };
  const matches = (pass, saved) => !!saved && crypto.timingSafeEqual(scramble(pass || '', saved.salt), Buffer.from(saved.hash, 'hex'));
  const find = email => Object.hasOwn(accounts(), email) ? accounts()[email] : null;
  const codes = new Map(); // email -> sign-up waiting for its Discord code

  // Read from Discord on every request, so removing a role removes access at once
  async function discordRole(id) {
    const member = id && await client.guilds.cache.first()?.members.fetch(id).catch(() => null);
    if (!member || data.blacklist?.[id]) return null;
    const rank = rankOf(member);
    if (rank <= HIGH_STAFF) return 'admin';
    return rank < 99 || member.roles.cache.has(config.mainStaffRole) ? 'viewer' : null;
  }
  const dm = async (id, text) => (await client.users.fetch(id)).send(text);

  let failures = 0;
  setInterval(() => { failures = 0; }, 60000).unref();

  const name = id => esc(client.users.cache.get(id)?.username || id || 'none');
  const when = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  const table = (head, rows) => rows.length
    ? `<div class="scroll"><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`
    : '<p>Nothing here yet.</p>';
  const TABS = { // id: [label, icon paths]
    overview: ['Home', '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'],
    system: ['Bot health', '<rect x="6" y="6" width="12" height="12"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'],
    activity: ['Activity', '<path d="M3 12h4l3 8 4-16 3 8h4"/>'],
    tickets: ['Tickets', '<path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM14 6v12"/>'],
    apps: ['Applications', '<path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h6M9 17h6"/>'],
    lookup: ['Member lookup', '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'],
    community: ['Community', '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M19 15a7 7 0 0 1 3 6"/>'],
    settings: ['Settings', '<path d="M3 7h10M19 7h2M3 17h2M11 17h10"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>'],
    records: ['Records', '<path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4"/>'],
    accounts: ['Accounts', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'],
    password: ['Password', '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'],
  };
  const link = id => `<a href="#${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${TABS[id][1]}</svg>${TABS[id][0]}</a>`;
  const ACTIVE = ['body:not(:has(.tab:target)) nav a[href="#overview"]', ...Object.keys(TABS).map(id => `body:has(#${id}:target) nav a[href="#${id}"]`), 'body:has(.letter:target) nav a[href="#apps"]'].join(',');
  // Runs in the browser: animated core, live readings and sounds.
  // The page still works without it. No backticks or ${} in here
  const SCRIPT = String.raw`(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); }, all = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var live = null, up = true, TAU = Math.PI * 2;
  var stored = function (box, key, value) { // storage can be blocked by the browser
    try { if (value === undefined) return box().getItem(key); box().setItem(key, value); } catch (e) { return null; }
  };
  var local = function () { return localStorage; };

  // ---- sounds, off until turned on ----
  var sound = stored(local, 'sound') === 'on', audio;
  function beep(from, to, length) {
    if (!sound) return;
    audio = audio || new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + length);
  }
  var out = $('nav form');
  if (out) {
    var toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'sound';
    var label = function () { toggle.textContent = sound ? 'Sound: on' : 'Sound: off'; toggle.setAttribute('aria-pressed', sound); };
    label();
    toggle.onclick = function () { sound = !sound; stored(local, 'sound', sound ? 'on' : 'off'); label(); beep(500, 1100, 0.18); };
    out.before(toggle);
  }
  document.addEventListener('click', function (e) { if (e.target.closest('a,button') && !e.target.closest('.sound')) beep(1200, 800, 0.06); });

  // ---- the core ----
  var canvas = $('#core');
  if (canvas) {
    var c = canvas.getContext('2d'), size = 0, seen = true, running = false, last = 0, clock = 0, slow = 0;
    var mx = 0, my = 0, px = 0, py = 0, energy = 0, points = [], count = 1100;
    for (var i = 0; i < count; i++) { // even spread over a sphere
      var y = 1 - 2 * (i + 0.5) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      points.push([Math.cos(a) * r, y, Math.sin(a) * r, Math.random() * TAU]);
    }
    points.sort(function () { return Math.random() - 0.5; }); // so fewer points still cover the sphere
    var ink = function (alpha) { return (up ? 'rgba(124,196,232,' : 'rgba(240,147,127,') + alpha + ')'; };
    var fit = function () {
      var d = Math.min(devicePixelRatio || 1, 2);
      size = canvas.clientWidth; canvas.width = canvas.height = Math.round(size * d);
      c.setTransform(d, 0, 0, d, 0, 0);
      if (still) draw();
    };
    var arc = function (radius, from, to, width, alpha) {
      c.beginPath(); c.arc(0, 0, radius, from, to); c.lineWidth = width; c.strokeStyle = ink(alpha); c.stroke();
    };
    var orbit = function (radius, tilt, turn, alpha) { // a ring seen in perspective, with a bright spot on it
      c.save(); c.rotate(tilt); c.scale(1, 0.32 + 0.1 * Math.sin(clock * 0.3 + tilt));
      arc(radius, 0, TAU, 1, alpha); arc(radius, turn, turn + 0.7, 2.5, 0.85);
      c.restore();
    };
    function draw() {
      if (!size) return;
      var R = size / 2, t = clock, k, n;
      c.clearRect(0, 0, size, size); c.save(); c.translate(R, R);
      c.globalCompositeOperation = 'lighter';
      var pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
      var glow = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.62);
      glow.addColorStop(0, ink(0.34 + 0.12 * pulse + energy * 0.2)); glow.addColorStop(0.3, ink(0.1)); glow.addColorStop(1, ink(0));
      c.fillStyle = glow; c.fillRect(-R, -R, size, size);

      // sphere of particles with a scan band moving through it
      var ry = t * 0.22 + px * 0.6, rx = 0.35 + py * 0.5, sy = Math.sin(ry), cy = Math.cos(ry), sx = Math.sin(rx), cx = Math.cos(rx);
      var scan = Math.sin(t * 0.7) * 1.15, radius = R * 0.49;
      c.fillStyle = ink(1);
      for (k = 0; k < count; k++) {
        var p = points[k], wave = 1 + 0.035 * Math.sin(t * 2 + p[3]) + energy * 0.12 * Math.sin(p[1] * 9 - t * 7);
        var x = (p[0] * cy + p[2] * sy) * wave, z = (p[2] * cy - p[0] * sy) * wave, yy = p[1] * wave;
        var y2 = yy * cx - z * sx, z2 = yy * sx + z * cx, depth = (z2 + 1.3) / 2.3;
        var lit = Math.max(0, 1 - Math.abs(p[1] - scan) * 7), s = 0.8 + depth * 1.6 + lit * 1.1, f = 1 / (1.35 - z2 * 0.28);
        c.globalAlpha = Math.min(1, Math.max(0.05, depth * depth * 0.95 + lit * 0.6));
        c.fillRect(x * radius * f * 1.3 - s / 2, y2 * radius * f * 1.3 - s / 2, s, s);
      }
      c.globalAlpha = 1;

      orbit(R * 0.6, -0.42 + px * 0.12, t * 0.9, 0.22);
      orbit(R * 0.56, 0.75 + px * 0.12, -t * 1.2, 0.18);

      // rotating technical rings
      c.save(); c.rotate(t * 0.12);
      for (k = 0; k < 3; k++) arc(R * 0.66, k * TAU / 3, k * TAU / 3 + 1.35, 1.5, 0.5);
      c.restore(); c.save(); c.rotate(-t * 0.2);
      arc(R * 0.7, 0, 0.9, 5, 0.4); arc(R * 0.7, 2.4, 2.9, 5, 0.4); arc(R * 0.7, 4.1, 5.4, 1, 0.5);
      c.restore();

      // waveform ring: reacts to the pointer and to each reading that arrives
      c.beginPath();
      for (k = 0; k <= 180; k++) {
        var w = k / 180 * TAU;
        var h = R * 0.765 + Math.sin(w * 12 + t * 3) * Math.sin(w * 5 - t * 1.7) * R * (0.008 + energy * 0.035);
        if (k) c.lineTo(Math.cos(w) * h, Math.sin(w) * h); else c.moveTo(Math.cos(w) * h, Math.sin(w) * h);
      }
      c.lineWidth = 1.2; c.strokeStyle = ink(0.6); c.stroke();

      // 24-hour dial: every segment is one hour of real messages today, midnight at the top
      var hours = live ? live.hours : [], most = Math.max.apply(null, [1].concat(hours)), now = live ? live.hour : -1;
      for (n = 0; n < 24; n++) {
        var from = n / 24 * TAU - TAU / 4 + 0.025, to = from + TAU / 24 - 0.05, long = R * 0.09 * Math.sqrt((hours[n] || 0) / most);
        arc(R * 0.83, from, to, 1.5, n === now ? 1 : 0.3);
        if (long > 0.5) arc(R * 0.845 + long / 2, from, to, long, n === now ? 0.85 : 0.42);
      }
      c.restore();
    }
    var frame = function (ms) {
      if (!running) return;
      var dt = Math.min(ms - last, 60); last = ms;
      clock += dt / 1000; energy *= Math.pow(0.35, dt / 1000);
      px += (mx - px) * 0.06; py += (my - py) * 0.06;
      if (dt > 24) { if (++slow > 40 && count > 300) { count = Math.round(count * 0.7); slow = 0; } } else if (slow) slow--;
      draw(); requestAnimationFrame(frame);
    };
    var check = function () { // stops completely while the core cannot be seen
      var go = seen && !document.hidden && !still;
      if (go && !running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
      running = go;
    };
    new ResizeObserver(fit).observe(canvas);
    new IntersectionObserver(function (e) { seen = e[e.length - 1].isIntersecting; check(); }).observe(canvas);
    document.addEventListener('visibilitychange', check);
    addEventListener('pointermove', function (e) {
      mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5;
      if (canvas.contains(e.target)) energy = Math.min(1, energy + 0.03);
    }, { passive: true });
    var repaint = function () { energy = Math.min(1, energy + 0.35); if (still) draw(); };
  }

  // ---- live readings ----
  if (!$('[data-live]')) return;
  var set = function (key, text) { all('[data-live="' + key + '"]').forEach(function (e) { if (e.textContent !== text) e.textContent = text; }); };
  var gb = function (n) { return (n / 1073741824).toFixed(1) + ' GB'; };
  var span = function (s) { var d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60; return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + 'm'; };
  var ms = function (n) { return n == null ? 'Unavailable' : n + ' ms'; };
  var status = function (id, ok, text) { var e = $(id); if (!e) return; e.textContent = text; e.classList.toggle('down', !ok); };
  var trips = [];
  function graph(key, values, max) {
    var g = $('[data-graph="' + key + '"]');
    if (!g || !g.clientWidth) return;
    var d = Math.min(devicePixelRatio || 1, 2), w = g.clientWidth, h = g.clientHeight, x = g.getContext('2d'), open = false;
    g.width = w * d; g.height = h * d; x.scale(d, d);
    var top = max || Math.max.apply(null, [50].concat(values)) * 1.2;
    x.strokeStyle = 'rgba(134,163,179,.16)'; x.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach(function (q) { x.beginPath(); x.moveTo(0, Math.round(h * q) + 0.5); x.lineTo(w, Math.round(h * q) + 0.5); x.stroke(); });
    x.beginPath();
    values.forEach(function (v, n) {
      if (v == null) { open = false; return; }
      var X = w - (values.length - 1 - n) * w / 59, Y = h - 2 - v / top * (h - 6);
      if (open) x.lineTo(X, Y); else x.moveTo(X, Y);
      open = true;
    });
    x.strokeStyle = '#7cc4e8'; x.lineWidth = 2; x.lineJoin = 'round'; x.stroke();
  }
  function show() {
    var s = live, now = s.history[s.history.length - 1] || {};
    set('cpu', now.cpu == null ? 'Measuring' : now.cpu + '%');
    set('ram', now.ram + '%');
    set('ramfull', gb(s.memUsed) + ' of ' + gb(s.memTotal));
    set('diskfull', s.disk ? gb(s.disk.used) + ' of ' + gb(s.disk.total) : 'Unavailable');
    set('ping', ms(s.ping)); set('trip', ms(trips[trips.length - 1]));
    set('uptime', span(s.uptime)); set('host', span(s.hostUptime)); set('bot', Math.round(s.botMemory / 1048576) + ' MB');
    set('messages', String(s.messages)); set('open', String(s.open)); set('unclaimed', String(s.unclaimed));
    status('#st-link', true, 'Bot is running');
    status('#st-discord', s.discord, s.discord ? 'Connected to Discord' : 'Not connected to Discord');
    graph('cpu', s.history.map(function (x) { return x.cpu; }), 100);
    graph('ram', s.history.map(function (x) { return x.ram; }), 100);
    graph('trip', trips);
  }
  function poll() {
    if (document.hidden) return setTimeout(poll, 2000);
    var began = performance.now();
    fetch('/live', { signal: AbortSignal.timeout(8000) }).then(function (r) {
      if (r.status === 401) { location.reload(); throw new Error('signed out'); }
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (s) {
      trips = trips.concat(Math.round(performance.now() - began)).slice(-60);
      live = s; up = s.discord; show(); if (repaint) repaint();
    }).catch(function () {
      if (up) beep(420, 180, 0.4);
      up = false; status('#st-link', false, 'Lost connection to the bot'); if (repaint) repaint();
    }).then(function () { setTimeout(poll, 2000); });
  }
  addEventListener('hashchange', function () { if (live) show(); });
  poll();
})();
`;
  const SCRIPT_HASH = hash(SCRIPT).toString('base64'); // the only script the browser may run

  // Computer readings, one every 2 seconds, last 2 minutes kept
  const os = require('os');
  const vitals = [];
  const cores = () => os.cpus().reduce((sum, { times: t }) => ({ idle: sum.idle + t.idle, all: sum.all + t.user + t.nice + t.sys + t.idle + t.irq }), { idle: 0, all: 0 });
  let before = cores();
  const measure = () => {
    const now = cores(), spent = now.all - before.all;
    vitals.push({ cpu: spent > 0 ? Math.round(100 * (1 - (now.idle - before.idle) / spent)) : null, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())) });
    if (vitals.length > 60) vitals.shift();
    before = now;
  };
  setInterval(measure, 2000).unref();
  function live() {
    const open = Object.values(data.tickets), row = data.hourly?.[dayKey(0)] || [];
    let disk = null; // some hosts do not allow reading it
    try { const d = fs.statfsSync('.'); if (d.blocks) disk = { total: d.blocks * d.bsize, used: (d.blocks - d.bfree) * d.bsize }; } catch {}
    return {
      history: vitals.length ? vitals : [{ cpu: null, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())) }],
      memTotal: os.totalmem(), memUsed: os.totalmem() - os.freemem(), disk,
      uptime: process.uptime(), hostUptime: os.uptime(), botMemory: process.memoryUsage().rss,
      discord: client.isReady(), ping: client.ws.ping >= 0 ? Math.round(client.ws.ping) : null,
      open: open.length, unclaimed: open.filter(t => !t.claimedBy).length,
      messages: sum(row), hours: row, hour: new Date(Date.now() + TZ).getUTCHours(),
    };
  }

  const page = (body, cls = '') => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Jarvis</title><style>
:root{color-scheme:dark;--bg:#16181b;--card:#1d2024;--raise:#282c31;--line:#30353b;--text:#eceae6;--mute:#a5a49e;--accent:#7cc4e8;--fill:#2b7499;--good:#8cc99a;--bad:#f0937f}
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#454b52 transparent}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:15px/1.55 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-underline-offset:3px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

.app{display:grid;grid-template-columns:232px minmax(0,1fr)}
nav{position:sticky;top:0;height:100vh;padding:28px 12px 16px;border-right:1px solid var(--line);display:flex;flex-direction:column;gap:1px;overflow-y:auto}
nav b{font-size:18px;font-weight:600;line-height:1.3;padding:0 12px 24px}
nav b small{display:block;font-size:14px;font-weight:400;color:var(--mute)}
nav a,nav button{display:flex;align-items:center;gap:12px;padding:8px 12px;border:0;border-radius:6px;color:var(--mute);font-weight:400;text-decoration:none;white-space:nowrap;transition:background .15s,color .15s}
nav a:hover,nav button:hover{background:var(--card);color:var(--text)}
nav a:focus-visible,nav button:focus-visible{outline-offset:-2px}
nav svg{width:17px;height:17px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
${ACTIVE}{background:var(--raise);color:var(--text)}
nav .sound{margin-top:auto}
nav form{margin-top:auto}nav .sound+form{margin-top:0}
nav button{width:100%;background:none}

main{min-width:0;width:100%;max-width:1120px;margin:0 auto;padding:44px 40px 80px}
.tab{display:none;scroll-margin-top:100vh}
.tab:target,main:not(:has(.tab:target)) #overview{display:block}
h1{margin:0 0 24px;font-size:30px;line-height:1.2;font-weight:600;letter-spacing:-.015em;text-wrap:balance}
h1:has(+.sub){margin-bottom:4px}
.sub{margin:0 0 24px}
h3{margin:0 0 14px;font-size:16px;font-weight:600}
h3:last-child{margin-bottom:0}
p{margin:0 0 12px;color:var(--mute);max-width:70ch}
p:last-child{margin-bottom:0}
section{border-top:1px solid var(--line);padding:22px 0 0;margin-bottom:40px;min-width:0}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:40px;margin-bottom:40px}
.two section{margin:0}

.hello{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:48px;align-items:center;margin-bottom:36px}
.hello h1{font-size:38px;margin-bottom:12px}
.hello .lead{font-size:18px;line-height:1.55;color:var(--text);max-width:46ch;margin-bottom:22px}
.hello canvas{display:block;width:100%;aspect-ratio:1}
.todo{list-style:none;margin:0 0 22px;padding:0}
.todo li{padding:9px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
.todo b{font-weight:600}
.status{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 20px;font-size:14px;color:var(--mute)}
.status li::before{content:"";display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:50%;background:var(--good)}
.status .down{color:var(--bad)}.status .down::before{background:var(--bad)}
.graphs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:36px;margin-bottom:40px}
.graphs section{margin:0}
.graphs h3{display:flex;justify-content:space-between;gap:12px}
.graphs h3 b{font-weight:400;color:var(--text);font-variant-numeric:tabular-nums}
.graphs canvas{display:block;width:100%;height:120px}
.graphs p{margin-top:8px;font-size:13px}

.tiles{display:flex;flex-wrap:wrap;gap:20px 56px;margin-bottom:40px}
.tile{color:var(--mute)}
.tile strong{display:block;font-size:28px;line-height:1.3;font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}

.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{color:var(--mute);font-size:13px;font-weight:400;white-space:nowrap}
td,th{text-align:left;padding:10px 16px 10px 0;border-bottom:1px solid var(--line)}
td:last-child,th:last-child{padding-right:0}
tr:last-child td{border-bottom:0;padding-bottom:2px}

.heat{display:grid;gap:3px;min-width:560px;align-items:center;font-size:12px;color:var(--mute)}
.heat span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.heat i{height:22px;border-radius:3px;background:var(--card);overflow:hidden}
.heat i:hover{outline:1px solid var(--accent)}
.heat u{display:block;height:100%;background:var(--accent)}
.bars{display:flex;gap:4px;height:170px}
.bars div{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;text-align:center;font-size:12px;color:var(--mute)}
.bars u{background:var(--accent);border-radius:3px 3px 0 0;margin-bottom:4px}
.bars div:hover u{background:#b5dff3}

input,select,button{font:inherit;padding:9px 12px;border-radius:6px;border:1px solid #434950;background:var(--card);color:var(--text);max-width:100%}
input:hover,select:hover{border-color:#666d75}
input::placeholder{color:var(--mute)}
button{background:var(--fill);border-color:var(--fill);color:#fff;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s}
button:hover{background:#246483;border-color:#246483}
.inline{display:flex;flex-wrap:wrap;gap:8px}
.inline input{flex:1 1 200px;min-width:0}
.inline+.scroll,.inline+p{margin-top:18px}
.stack{display:grid;gap:16px;max-width:380px}
.stack button{justify-self:start}
.field{display:grid;gap:6px;color:var(--mute);font-size:14px}
.field input{width:100%;font-size:15px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;margin-bottom:18px}
.row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0;padding-bottom:0}
.row span:first-of-type{flex:1;min-width:0}
.state{color:var(--bad);font-size:14px;font-weight:600}
.state.on{color:var(--good)}
.row button,td button{padding:5px 12px;background:var(--raise);border-color:var(--line);color:var(--text)}
.row button{min-width:68px}
.mails{padding:0}
.mail{display:grid;grid-template-columns:36px 150px minmax(0,1fr) auto;gap:14px;align-items:center;padding:14px 8px;border-bottom:1px solid var(--line);color:var(--mute);text-decoration:none;transition:background .15s}
.mail:last-child{border-bottom:0}.mail:hover{background:var(--card)}.mail:focus-visible{outline-offset:-2px}
.mail span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mail b{font-weight:400;margin-right:8px}.mail.new .who,.mail.new b{color:var(--text);font-weight:600}
.mail .info{text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
.face{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;flex:none;background:var(--raise);color:var(--accent);font-style:normal;font-weight:600}
.back{display:inline-block;margin-bottom:16px;text-decoration:none}.back:hover{text-decoration:underline}
.letter section{max-width:760px;border:0;padding:0}.letter p b{color:var(--text)}
.letter header{display:flex;gap:14px;align-items:center;padding-bottom:20px;margin-bottom:24px;border-bottom:1px solid var(--line)}
.letter header div{min-width:0}.letter h1{font-size:24px;margin:0;overflow-wrap:anywhere}
.actions{position:sticky;bottom:0;padding:16px 0;background:var(--bg);border-top:1px solid var(--line)}
.letter .answer{color:var(--text);white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:24px;padding:12px 14px;background:var(--card);border-radius:6px}
.quiet{background:var(--raise);border-color:var(--line);color:var(--bad)}
.quiet:hover,.row button:hover,td button:hover{background:#343940;border-color:#4b525a}
td button{color:var(--bad)}

.login{display:grid;place-items:center;align-content:center;padding:20px}
.login>canvas{width:180px;aspect-ratio:1;margin-bottom:12px}
.login section{width:min(360px,100%);border:0;padding:0;margin:0}
.login h1{font-size:28px;margin-bottom:6px}
.login form{max-width:none;margin:24px 0}
.login .stack button{width:100%;justify-self:stretch;padding:11px}
.login p b{color:var(--text);font-size:18px;overflow-wrap:anywhere;user-select:all}

@media(max-width:1080px){.hello{grid-template-columns:minmax(0,1fr) 220px;gap:28px}}
@media(max-width:820px){
.app{display:block}
nav{height:auto;scrollbar-width:none;z-index:2;flex-direction:row;overflow-x:auto;padding:0 8px;background:var(--bg);border-right:0;border-bottom:1px solid var(--line)}
nav b{display:none}nav form,nav .sound{margin:0}nav button{width:auto}
nav{gap:4px;padding:8px}
main{padding:24px 16px 48px}
.hello{display:flex;flex-direction:column;align-items:stretch}.hello canvas{width:200px;order:-1}.hello h1{font-size:30px}.hello .lead{font-size:17px}
.mails{padding:0}.mail{grid-template-columns:36px minmax(0,1fr);gap:2px 12px;padding:14px 0}.mail .face{grid-row:1/4}.mail .info{text-align:left}.mail br{display:none}
input,select,.field input{font-size:16px}
.tiles{display:grid;grid-template-columns:1fr 1fr}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
</style><body class="${cls}">${body}<script>${SCRIPT}</script></body></html>`;

  const input = (type, id, hint, extra = '') => `<label class="field">${hint}<input type="${type}" name="${id}" ${extra}></label>`;
  const box = (title, note, action, fields, button, link = '<a href="/">Back to log in</a>') => page(`<canvas id="core" aria-hidden="true"></canvas><section><h1>${title}</h1><p>${note}</p><form class="stack" method="post" action="/${action}">${fields}<button>${button}</button></form><p>${link}</p></section>`, 'login');
  const newPass = input('password', 'password', 'Password (10+ characters)', 'required minlength="10" maxlength="100"');
  const mail = input('email', 'email', 'Email', 'required maxlength="100"');
  const login = note => box('Log in', note || `This panel is for ${esc(config.brand || 'server')} staff.`, 'login', input('email', 'email', 'Email') + input('password', 'password', 'Password', 'required'), 'Log in', 'New here? <a href="/signup">Create an account</a></p><p>Forgot your password? Ask the owner for a new one.');
  const signup = note => box('Create account', note || 'For server staff. The bot sends a code to your Discord DMs.', 'signup', mail + newPass + input('text', 'discord', 'Your Discord user ID', 'required pattern="[0-9]{17,20}"'), 'Send code');
  const verify = (email, note) => box('Enter the code', note || 'If that ID belongs to a staff member, the code is in their Discord DMs. It lasts 10 minutes.', 'verify', `<input type="hidden" name="email" value="${esc(email)}">` + input('text', 'code', '6-digit code', 'required'), 'Create account');


  const TZ = 4 * 3600000, DAY = 86400000;
  const dayKey = ago => new Date(Date.now() + TZ - ago * DAY).toISOString().slice(0, 10);
  const sum = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const hours = [...Array(24).keys()];
  const cell = (v, max, tip) => `<i title="${esc(tip)}: ${v}"><u style="opacity:${v ? (0.18 + 0.82 * v / max).toFixed(2) : 0}"></u></i>`;
  const heat = (cols, head, rows) => { // rows: [label, values, tooltips]
    const max = Math.max(1, ...rows.flatMap(r => r[1]));
    return `<div class="scroll"><div class="heat" style="grid-template-columns:110px repeat(${cols},1fr)"><span></span>${head.map(h => `<span>${h}</span>`).join('')}${rows.map(([l, v, tips]) => `<span>${l}</span>${v.map((n, x) => cell(n, max, tips[x])).join('')}`).join('')}</div></div>`;
  };
  const bars = values => { const max = Math.max(1, ...values); return `<div class="bars">${values.map((v, h) => `<div title="${h}:00, ${v}"><u style="height:${v / max * 85}%"></u>${h % 3 ? '&nbsp;' : h}</div>`).join('')}</div>`; };

  function home(role, email, people = [], found, reviewer) {
    const options = list => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    const form = (action, inner, button, cls = 'inline') => `<form class="${cls}" method="post" action="/${action}#settings">${inner}<button>${button}</button></form>`;
    const commands = Object.keys(perms.DEFAULTS).filter(k => !['permissions', 'plant', 'solve', 'timezone', 'withdraw'].includes(k));
    const history = data.closedLog || [], open = Object.values(data.tickets);
    const closedSince = ms => history.filter(t => t.closedAt > Date.now() - ms).length;

    const dates = [...Array(14).keys()].reverse().map(dayKey);
    const ids = [...new Set(dates.flatMap(d => Object.keys(data.activity?.[d] || {})))];
    const staff = ids.map(id => [id, dates.map(d => sum(data.activity[d]?.[id]))])
      .sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 25);
    const closes = {};
    for (const day of Object.values(data.activity || {})) for (const [id, r] of Object.entries(day)) if (r.close) closes[id] = (closes[id] || 0) + r.close;

    const week = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const [d, row] of Object.entries(data.hourly || {})) {
      const n = (new Date(d).getUTCDay() + 6) % 7;
      row.forEach((v, h) => { week[n][h] += v; });
    }
    const byHour = hours.map(h => week.reduce((a, r) => a + r[h], 0));
    const busiest = sum(byHour) ? `${byHour.indexOf(Math.max(...byHour))}:00` : 'No data';
    const opened = Array(24).fill(0);
    const starts = [...history.map(t => t.openedAt), ...Object.keys(data.tickets).map(id => Number(BigInt(id) >> 22n) + 1420070400000)];
    for (const ms of starts) if (ms) opened[new Date(ms + TZ).getUTCHours()]++;
    const kinds = {};
    for (const t of history) kinds[t.kind] = (kinds[t.kind] || 0) + 1;
    const born = id => Number(BigInt(id) >> 22n) + 1420070400000;
    const span = ms => { const m = Math.floor(ms / 60000); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor(m / 60) % 24}h`; };
    const timed = history.filter(t => t.openedAt);
    const avg = timed.length ? span(timed.reduce((a, t) => a + t.closedAt - t.openedAt, 0) / timed.length) : 'No data';
    const away = Object.entries(data.loas || {}).filter(([, l]) => l.status === 'active' && l.until > Date.now());
    const totals = {};
    for (const d of dates.slice(-7)) for (const [id, r] of Object.entries(data.activity?.[d] || {})) {
      totals[id] ||= {};
      for (const [k, v] of Object.entries(r)) totals[id][k] = (totals[id][k] || 0) + v;
    }
    const weekly = Object.entries(totals).sort((a, b) => sum(b[1]) - sum(a[1]));
    const level = xp => { let n = 0; while (n < 500 && xp >= 100 * (n + 1) + 5 * (n + 1) * n) n++; return n; };
    const inviters = {};
    for (const x of Object.values(data.invites || {})) if (x.inviter && !x.left) inviters[x.inviter] = (inviters[x.inviter] || 0) + 1;
    const tile = (label, value, key) => `<div class="tile"><strong${key ? ` data-live="${key}"` : ''}>${value}</strong>${label}</div>`;
    const graph = (title, key, note) => `<section><h3>${title}<b data-live="${key}">...</b></h3><canvas data-graph="${key}" role="img" aria-label="${title}, last 2 minutes"></canvas><p>${note}</p></section>`;
    const pending = Object.entries(data.loas || {}).filter(([, l]) => l.status === 'pending');
    const attention = [
      ...pending.map(([id, l]) => ['LOA to review', name(id), esc(`${l.days} days: ${l.reason}`)]),
      ...Object.entries(data.applications || {}).filter(([, a]) => a.status === 'pending').map(([id, a]) => ['Application to review', name(id), esc(a.type)]),
      ...(data.incidents || []).filter(x => x.open).map(x => ['Open incident', x.user ? name(x.user) : 'Nobody', esc(x.details)]),
      ...Object.values(data.tasks || {}).filter(t => t.due < Date.now()).map(t => ['Overdue task', name(t.user), esc(t.text)]),
    ];
    const clock = new Date(Date.now() + TZ).getUTCHours(), me = email && find(email)?.discord;
    const greeting = `Good ${clock < 5 || clock >= 18 ? 'evening' : clock < 12 ? 'morning' : 'afternoon'}${me ? `, ${name(me)}` : ''}`;
    const free = open.filter(t => !t.claimedBy).length;
    const summary = (!open.length ? 'There are no open tickets.'
      : `${open.length === 1 ? 'There is 1 open ticket' : `There are ${open.length} open tickets`}${!free ? ', all claimed.' : `, and ${free} still need${free === 1 ? 's' : ''} someone.`}`)
      + (!attention.length ? ' Nothing else needs attention.' : attention.length === 1 ? ' One other thing needs attention:' : ' A few other things need attention:');
    let profile = found === null ? '<section>No member found. Try their user ID.</section>' : '';
    if (found) {
      const cases = Object.values(data.cases || {}).filter(c => c.user === found);
      const count = type => cases.filter(c => c.type === type && c.active).length;
      profile = `<section><h3>${name(found)} (${esc(found)})</h3></section><div class="tiles">${tile('Level', level(data.levels?.[found]?.xp || 0))}${tile('Open tickets', open.filter(t => t.owner === found).length)}${tile('Closed tickets', history.filter(t => t.owner === found).length)}${role === 'viewer' ? '' : tile('Active warns', count('warn')) + tile('Active strikes', count('strike'))}</div>
${role === 'viewer' ? '' : `<section><h3>Warns and strikes</h3>${table(['When', 'Type', 'Reason', 'By', 'Active'], cases.slice(-15).reverse().map(c => [when(c.at + TZ).slice(0, 10), esc(c.type), esc(c.reason), name(c.by), c.active ? 'Yes' : 'No']))}</section>`}
<section><h3>Screenshares</h3>${table(['ID', 'Result', 'Note'], Object.values(data.screenshares || {}).filter(x => x.user === found).map(x => [x.id, esc(x.result || 'none'), esc(x.note || '')]))}</section>`;
    }
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

    // Applications work like email: a list, and each one opens as its own page (#app-<user id>)
    const inbox = () => {
      const started = a => parseInt(a.id, 36) || 0;
      const mails = Object.entries(data.applications || {})
        .sort(([, a], [, b]) => (b.status === 'pending') - (a.status === 'pending') || started(b) - started(a));
      const kind = a => esc(appTypes[a.type]?.name || a.type);
      const state = a => a.status === 'answering' ? 'Still answering' : a.status === 'pending' ? 'Waiting for review' : 'Being decided';
      const date = a => started(a) ? when(started(a) + TZ) : '';
      const face = id => `<i class="face" aria-hidden="true">${esc([...(client.users.cache.get(id)?.username || '?')][0].toUpperCase())}</i>`;
      const rows = mails.map(([id, a]) => `<a class="mail${a.status === 'pending' ? ' new' : ''}" href="#app-${esc(id)}">${face(id)}<span class="who">${name(id)}</span><span class="about"><b>${kind(a)}</b> ${esc((a.answers[0] || 'No answers yet').slice(0, 160))}</span><span class="info">${state(a)} <br>${date(a)}</span></a>`).join('');
      const actions = (id, a) => {
        if (a.status !== 'pending') return '';
        const no = denied(reviewer, id);
        return `<div class="actions">${no ? `<p>${esc(no)}</p>` : `<form class="inline" method="post" action="/review#apps"><input type="hidden" name="user" value="${esc(id)}"><input type="hidden" name="app" value="${esc(a.id)}"><button name="decision" value="accept">Accept</button><button class="quiet" name="decision" value="decline">Decline</button></form>`}</div>`;
      };
      const open = ([id, a]) => `<div class="tab letter" id="app-${esc(id)}"><a class="back" href="#apps">&larr; All applications</a><section><header>${face(id)}<div><h1>${name(id)}</h1><p>${kind(a)}, started ${date(a)}. ${state(a)}.</p></div></header>${a.answers.map((answer, n) => `<p><b>${n + 1}. ${esc(appTypes[a.type]?.questions?.[n]?.[0])}</b><br>${esc(appTypes[a.type]?.questions?.[n]?.[1])}</p><p class="answer">${esc(answer)}</p>`).join('') || '<p>No answers yet.</p>'}${actions(id, a)}</section></div>`;
      return `<div class="tab" id="apps"><h1>Applications</h1><section${rows ? ' class="mails"' : ''}>${rows || '<p>No applications right now.</p>'}</section></div>${mails.map(open).join('')}`;
    };

    const html = page(`<div class="app"><nav><b>Jarvis<small>${esc(config.brand || 'Bot')} staff panel</small></b>${['overview', 'system', 'activity', 'tickets', ...(role === 'viewer' ? [] : ['apps']), 'lookup', 'community', ...(role === 'viewer' ? [] : ['settings']), 'records', ...(role === 'owner' ? ['accounts'] : []), ...(role === 'owner' || email ? ['password'] : [])].map(link).join('')}${form('logout', '', 'Log out')}</nav><main>
<div class="tab" id="overview"><div class="hello"><div><h1>${greeting}</h1><p class="lead">${summary}</p>
${attention.length ? `<ul class="todo">${attention.slice(0, 6).map(([what, who, details]) => `<li><b>${what}</b>: ${who}, ${details}</li>`).join('')}${attention.length > 6 ? `<li>and ${attention.length - 6} more</li>` : ''}</ul>` : ''}
<ul class="status"><li id="st-link">Bot is running</li><li id="st-discord"${client.isReady() ? '>Connected to Discord' : ' class="down">Not connected to Discord'}</li></ul></div>
<canvas id="core" role="img" aria-label="Animated sphere. The ring around it shows messages for each hour of today."></canvas></div>
<div class="tiles">${tile('Open tickets', open.length, 'open')}${tile('Unclaimed', open.filter(t => !t.claimedBy).length, 'unclaimed')}${tile('Closed in 7 days', closedSince(7 * DAY))}${tile('Messages today', sum(data.hourly?.[dayKey(0)]), 'messages')}</div>
<div class="two"><section><h3>Waiting longest</h3>${table(['Type', 'Opened by', 'Open for', 'Claimed by'], Object.entries(data.tickets).sort((a, b) => born(a[0]) - born(b[0])).slice(0, 8).map(([id, t]) => [esc(t.kind), name(t.owner), span(Date.now() - born(id)), t.claimedBy ? name(t.claimedBy) : 'Nobody']))}</section>
<section><h3>On LOA now</h3>${table(['Staff', 'Back on'], away.map(([id, l]) => [name(id), when(l.until + TZ).slice(0, 10)]))}</section></div></div>
<div class="tab" id="system"><h1>Bot health</h1><p class="sub">How the computer that runs the bot is doing right now.</p>
<div class="graphs">${graph('CPU', 'cpu', '0 to 100%, last 2 minutes')}${graph('Memory', 'ram', '0 to 100%, last 2 minutes')}${graph('Your connection to the bot', 'trip', 'Reply time since you opened this page')}</div>
<section><h3>Details</h3>${table(['Reading', 'Now'], [['Memory used', 'ramfull'], ['Storage used', 'diskfull'], ['Memory used by the bot', 'bot'], ['Discord ping', 'ping'], ['Bot uptime', 'uptime'], ['Computer uptime', 'host']].map(([l, k]) => [l, `<span data-live="${k}">...</span>`]).concat([['Processor', esc(os.cpus()[0]?.model.trim() || 'Unavailable')], ['GPU', 'The bot cannot read this']]))}</section>
</div><div class="tab" id="activity"><h1>Activity</h1>
<section><h3>Staff totals, last 7 days</h3>${table(['Staff', 'Messages', 'Claims', 'Closes', 'Commands'], weekly.map(([id, r]) => [name(id), r.msg || 0, r.claim || 0, r.close || 0, r.cmd || 0]))}</section>
<section><h3>Staff heatmap, last 14 days</h3>${staff.length ? heat(14, dates.map(d => d.slice(8)), staff.map(([id, v]) => [name(id), v, dates])) : '<p>No staff activity yet.</p>'}</section>
<section><h3>Most busy hours</h3>${heat(24, hours.map(h => h % 3 ? '' : h), week.map((v, n) => [days[n], v, hours.map(h => `${days[n]} ${h}:00`)]))}</section>
</div><div class="tab" id="tickets"><h1>Tickets</h1>
<div class="two"><section><h3>Tickets opened by hour</h3>${bars(opened)}</section>
<section><h3>Tickets closed by staff, last 90 days</h3>${table(['Staff', 'Closed'], Object.entries(closes).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => [name(id), n]))}</section>
<section><h3>Closed by type</h3>${table(['Type', 'Closed'], Object.entries(kinds).map(([k, n]) => [esc(k), n]))}</section>
<section><h3>Open now</h3>${table(['Type', 'Opened by', 'Claimed by', 'Priority'], open.map(t => [esc(t.kind), name(t.owner), name(t.claimedBy), esc(t.priority || 'default')]))}</section></div>
<section><h3>Recently closed</h3>${table(['Closed', 'Type', 'Opened by', 'Closed by', 'Reason'], history.slice(-25).reverse().map(t => [when(t.closedAt + TZ), esc(t.kind), name(t.owner), name(t.closedBy), esc(t.reason || 'Not given')]))}</section>
</div>${role === 'viewer' ? '' : inbox()}<div class="tab" id="lookup"><h1>Member lookup</h1><section><form class="inline" method="get" action="/#lookup"><input name="q" aria-label="Username or user ID" placeholder="Username or user ID" required maxlength="40"><button>Search</button></form></section>${profile}</div><div class="tab" id="community"><h1>Community</h1><div class="two">
<section><h3>Top levels</h3>${table(['Member', 'Level', 'XP'], Object.entries(data.levels || {}).filter(([, p]) => !p.left && p.xp > 0).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10).map(([id, p]) => [name(id), level(p.xp), p.xp]))}</section>
<section><h3>Top inviters</h3>${table(['Member', 'Still here'], Object.entries(inviters).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => [name(id), n]))}</section></div></div>
<div class="tab" id="settings"><h1>Settings</h1><p class="sub">Changes save right away.</p>
<section><h3>Applications</h3>${Object.entries(appTypes).map(([k, t]) => form('application', `<input type="hidden" name="type" value="${esc(k)}"><span>${esc(t.name)}</span><span class="state${data.closed?.[k] ? '' : ' on'}">${data.closed?.[k] ? 'Closed' : 'Open'}</span>`, data.closed?.[k] ? 'Open' : 'Close', 'row')).join('')}</section>
<section><h3>Command ranks</h3>${form('permission', `<select name="command" aria-label="Command">${options(commands.map(c => [c, `/${c}`]))}</select><select name="rank" aria-label="Lowest rank">${options([['', 'Default'], ...RANKS.map(r => [r[1], r[0]])])}</select>`, 'Save rank')}
${table(['Command', 'Lowest rank'], Object.keys(data.perms).map(k => [`/${esc(k)}`, esc(RANKS.find(r => r[1] === data.perms[k])?.[0])]))}</section>
<section><h3>Channels</h3><p>IDs saved to config.json. Restart the bot after changing commandLogs.</p>
<form method="post" action="/channels#settings"><div class="grid">${CHANNEL_KEYS.map(k => `<label class="field">${k}<input name="${k}" value="${esc(config[k])}" pattern="[0-9]{17,20}"></label>`).join('')}</div><button>Save channels</button></form></section>
<section><h3>Changelog</h3>${form('changelog', '<input name="title" aria-label="Title" placeholder="Title" required maxlength="100"><input name="changes" aria-label="Changes" placeholder="Changes, separated by ;" required maxlength="1500">', 'Add entry')}
${table(['When', 'Title', 'Changes'], (data.changelog || []).slice(-10).reverse().map(c => [when(c.at), esc(c.title), esc(c.changes)]))}</section>
</div><div class="tab" id="records"><h1>Records</h1>
<section><h3>Screenshares</h3>${table(['ID', 'Player', 'Result', 'Evidence'], Object.values(data.screenshares || {}).slice(-20).reverse().map(s => [s.id, name(s.user), esc(s.result || 'none'),
      s.evidence.filter(e => e.url.startsWith('https://')).map((e, n) => `<a href="${esc(e.url)}" rel="noreferrer noopener" target="_blank">${n + 1}</a>`).join(' ')]))}</section>
<section><h3>Incidents</h3>${table(['ID', 'Severity', 'State', 'Details'], (data.incidents || []).slice(-20).reverse().map(x => [x.id, esc(x.severity), x.open ? 'open' : 'closed', esc(x.details)]))}</section>
<section><h3>Banned clients</h3>${table(['Name', 'Info', 'Detection'], Object.values(data.clients || {}).map(c => [esc(c.name), esc(c.info), esc(c.detection)]))}</section>
</div>${email ? `<div class="tab" id="password"><h1>Password</h1><p class="sub">Change your own password.</p><section><form class="stack" method="post" action="/password#password">${input('password', 'current', 'Current or temporary password', 'required')}${newPass}<button>Change password</button></form></section></div>` : ''}</main></div>`);
    const shown = role === 'viewer' ? html.replace(/<div class="tab" id="settings">[\s\S]*?(?=<div class="tab" id="records">)/, '') : html;
    if (role === 'owner') return shown.replace('</main>', `<div class="tab" id="password"><h1>Reset a password</h1><p class="sub">Makes a new password you can send to that person.</p><section><form class="stack" method="post" action="/reset">${input('email', 'email', 'Their email', 'required')}<button>Create new password</button></form></section></div><div class="tab" id="accounts"><h1>Accounts</h1><p class="sub">${people.length} registered.</p><section>${table(['Email', 'Discord', 'Access now', 'Registered', 'Last login', ''], people.map(([mail, a, access]) => [esc(mail), name(a.discord), access === 'admin' ? 'High Staff' : access ? 'Staff' : 'None', when(a.created + TZ), a.lastLogin ? when(a.lastLogin + TZ) : 'Never',
        `<form method="post" action="/remove#accounts"><input type="hidden" name="email" value="${esc(mail)}"><button>Remove</button></form>`]))}</section></div></main>`);
    return shown;
  }

  async function act(path, f) {
    if (path === '/application' && Object.hasOwn(appTypes, f.type)) {
      data.closed[f.type] = !data.closed[f.type];
      save();
      await refreshPanels().catch(console.error);
    } else if (path === '/permission' && Object.hasOwn(perms.DEFAULTS, f.command) && !['permissions', 'plant', 'solve'].includes(f.command)) {
      if (RANKS.some(r => r[1] === f.rank)) data.perms[f.command] = f.rank;
      else delete data.perms[f.command];
      addChange(`Permissions for /${f.command}`, 'Changed in the web panel', 'web panel');
    } else if (path === '/channels') {
      const file = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
      for (const key of CHANNEL_KEYS) {
        const value = (f[key] || '').trim();
        if (/^\d{17,20}$/.test(value)) file[key] = config[key] = value;
        else if (!value) { delete file[key]; delete config[key]; }
      }
      fs.writeFileSync('./config.json', JSON.stringify(file, null, 2));
    } else if (path === '/changelog' && f.title && f.changes) addChange(f.title.slice(0, 100), f.changes.slice(0, 1500), 'web panel');
  }

  const server = http.createServer(async (req, res) => {
    const reply = (status, html, headers = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; connect-src 'self'; script-src 'sha256-" + SCRIPT_HASH + "'", 'referrer-policy': 'same-origin', ...headers });
      res.end(html);
    };
    try {
      const hosts = publicHost ? [publicHost] : [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host)) return reply(403, 'Forbidden'); // blocks DNS rebinding
      const token = /(?:^|; )s=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
      const who = token ? sessions.get(token) : undefined;
      const role = who === '' ? 'owner' : who ? await discordRole(find(who)?.discord) : null;
      const authed = !!role;
      if (req.method === 'GET' && req.url === '/live')
        return authed ? reply(200, JSON.stringify(live()), { 'content-type': 'application/json' }) : reply(401, '');
      const people = role === 'owner' && req.method === 'GET'
        ? await Promise.all(Object.entries(accounts()).map(async ([mail, a]) => {
          await client.users.fetch(a.discord).catch(() => null); // so the table shows names
          return [mail, a, await discordRole(a.discord)];
        })) : [];
      let found; // member lookup: undefined = no search, null = not found
      const q = req.method === 'GET' && authed ? new URL(req.url, 'http://x').searchParams.get('q')?.trim().slice(0, 40) : '';
      if (q) {
        const hit = /^\d{17,20}$/.test(q) ? null : await client.guilds.cache.first()?.members.search({ query: q, limit: 1 }).catch(() => null);
        found = /^\d{17,20}$/.test(q) ? q : hit?.first()?.id || null;
        if (found) await client.users.fetch(found).catch(() => null);
      }
      if (req.method === 'GET' && authed) await Promise.all(Object.keys(data.applications || {}).map(id => client.users.fetch(id).catch(() => null)));
      // The signed-in staff member, or null for the owner (no Discord account)
      const reviewer = role === 'admin' ? await client.guilds.cache.first().members.fetch(find(who).discord) : null;
      if (req.method === 'GET') return reply(200, authed ? home(role, who, people, found, reviewer) : req.url === '/signup' ? signup() : login());
      if (req.method !== 'POST' || (req.headers.origin && !hosts.map(h => `http://${h}`).includes(req.headers.origin))) return reply(403, 'Forbidden');
      let body = '';
      for await (const chunk of req) if ((body += chunk).length > 20000) return reply(413, 'Too large');
      const f = Object.fromEntries(new URLSearchParams(body));
      const back = cookie => reply(303, '', { location: '/', ...(cookie && { 'set-cookie': cookie }) });
      const email = (f.email || '').trim().toLowerCase();
      const limited = () => failures >= 8;
      const start = who => {
        const fresh = crypto.randomBytes(32).toString('hex');
        sessions.set(fresh, who);
        return back(`s=${fresh}; HttpOnly; SameSite=Strict; Path=/`);
      };
      const validEmail = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/.test(email) && email.length <= 100;
      if (req.url === '/signup') {
        if (limited()) return reply(429, signup('Too many tries. Wait a minute.'));
        failures++;
        if (!validEmail || (f.password || '').length < 10 || !/^\d{17,20}$/.test(f.discord || ''))
          return reply(400, signup('Check your email, Discord ID and password (10+ characters).'));
        const waiting = [...codes.values()].some(c => c.discord === f.discord && c.until - Date.now() > 540000);
        if (!waiting && await discordRole(f.discord)) {
          const code = String(crypto.randomInt(100000, 1000000));
          const sent = await dm(f.discord, `Your bot panel sign-up code: **${code}**\nIf you did not ask for it, do not share it.`).then(() => true, () => false);
          if (!sent) return reply(400, signup('I could not DM you. Allow DMs from this server and try again.'));
          codes.set(email, { ...seal(f.password), discord: f.discord, code, tries: 0, until: Date.now() + 600000 });
        }
        return reply(200, verify(email));
      }
      if (req.url === '/verify') {
        const wait = codes.get(email);
        if (!wait || wait.until < Date.now() || ++wait.tries > 5) { codes.delete(email); return reply(400, signup('That code expired. Start again.')); }
        if ((f.code || '').trim() !== wait.code) return reply(400, verify(email, 'Wrong code. Try again.'));
        codes.delete(email);
        if (find(email)?.discord && find(email).discord !== wait.discord) return reply(409, signup('That email is already used.'));
        for (const [other, a] of Object.entries(accounts())) if (a.discord === wait.discord) delete accounts()[other];
        for (const [t, owner] of sessions) if (owner === email) sessions.delete(t);
        accounts()[email] = { salt: wait.salt, hash: wait.hash, discord: wait.discord, created: Date.now() };
        save();
        return start(email);
      }
      if (req.url === '/login') {
        if (limited()) return reply(429, login('Too many tries. Wait a minute.'));
        if (!email) { // owner: PANEL_PASSWORD from .env
          if (crypto.timingSafeEqual(hash(f.password || ''), hash(password))) return start('');
        } else {
          const account = find(email);
          if (account?.discord && (matches(f.password, account) || (account.temp?.until > Date.now() && matches(f.password, account.temp)))) {
            if (!await discordRole(account.discord)) return reply(403, login('Your Discord account has no staff role.'));
            account.lastLogin = Date.now();
            save();
            return start(email);
          }
        }
        failures++;
        return reply(401, login('Wrong email or password.'));
      }
      if (!authed) return reply(401, login());
      if (req.url === '/logout') { sessions.delete(token); return back('s=; Max-Age=0; Path=/'); }
      if (req.url === '/remove') {
        if (role !== 'owner') return reply(403, 'Forbidden');
        if (find(email)) {
          delete accounts()[email];
          save();
          for (const [t, owner] of sessions) if (owner === email) sessions.delete(t);
        }
        return back();
      }
      if (req.url === '/reset') {
        if (role !== 'owner') return reply(403, 'Forbidden');
        const account = find(email), show = (title, note) => reply(200, page(`<section><h1>${title}</h1><p>${note}</p><a href="/#password">Back</a></section>`, 'login'));
        if (!account) return show('Not found', 'No account uses that email.');
        const pass = crypto.randomBytes(9).toString('base64url');
        Object.assign(account, seal(pass));
        delete account.temp;
        save();
        for (const [t, owner] of sessions) if (owner === email) sessions.delete(t);
        return show('New password', `Send this to them now, it is shown only once:</p><p><b>${pass}</b></p><p>They should change it in the Password tab.`);
      }
      if (req.url === '/password') {
        const account = who && find(who);
        if (!account || limited()) return reply(403, 'Not allowed right now. Wait a minute and try again.');
        const ok = matches(f.current, account) || (account.temp?.until > Date.now() && matches(f.current, account.temp));
        if (!ok || (f.password || '').length < 10) { failures++; return reply(400, page('<section><h1>Password not changed</h1><p>Check your current password. The new one needs 10+ characters.</p><a href="/#password">Back</a></section>', 'login')); }
        Object.assign(account, seal(f.password));
        delete account.temp;
        save();
        for (const [t, owner] of sessions) if (owner === who && t !== token) sessions.delete(t);
        return reply(200, page('<section><h1>Password changed</h1><a href="/">Back to the panel</a></section>', 'login'));
      }
      if (role === 'viewer') return reply(403, 'View only');
      if (req.url === '/review') {
        const show = (status, title, lines) => reply(status, page(`<section><h1>${title}</h1>${lines.map(l => `<p>${esc(l)}</p>`).join('')}<a href="/#apps">Back to applications</a></section>`, 'login'));
        const app = Object.hasOwn(data.applications || {}, f.user) ? data.applications[f.user] : null;
        // The id check stops an old page from deciding a newer application
        const no = !app || app.id !== f.app ? 'This application is no longer pending.' : denied(reviewer, f.user);
        if (no) return show(409, 'Nothing changed', [no]);
        if (!['accept', 'decline'].includes(f.decision)) return reply(400, 'Bad request');
        const ok = f.decision === 'accept', guild = client.guilds.cache.get(app.guildId) || client.guilds.cache.first();
        try {
          const notes = await decide(guild, reviewer, f.user, ok);
          return show(200, ok ? 'Application accepted' : 'Application declined', notes.length ? notes : ['Everything was done in Discord too.']);
        } catch (e) {
          console.error('Web panel review:', e);
          return show(502, 'Nothing changed', [`Discord did not accept the result post: ${e.message}. The application is still pending.`]);
        }
      }
      await act(req.url, f);
      return back();
    } catch (e) {
      console.error('Web panel:', e);
      return reply(500, 'Something failed. Check the console.');
    }
  });
  server.on('error', e => console.error('Web panel could not start:', e.message));
  server.listen(port, publicHost ? '0.0.0.0' : '127.0.0.1', () => console.log(`Web panel: http://${publicHost || `127.0.0.1:${port}`}`));
  return server;
}
// Drops saved tickets whose channel no longer exists (left behind by the failed closes)
client.once('clientReady', async () => {
  for (const id of Object.keys(data.tickets)) {
    const gone = await client.channels.fetch(id).then(() => false, e => e.code === 10003); // Unknown Channel
    if (gone) { delete data.tickets[id]; save(); }
  }
});

// Messages per hour (Georgian time) for the panel's busy hours chart
let hoursChanged = false;
client.on('messageCreate', m => {
  if (!m.guild || m.author.bot) return;
  const now = new Date(Date.now() + 4 * 3600000);
  data.hourly ||= {};
  const row = data.hourly[now.toISOString().slice(0, 10)] ||= Array(24).fill(0);
  row[now.getUTCHours()]++;
  hoursChanged = true;
});
setInterval(() => {
  if (!hoursChanged) return;
  hoursChanged = false;
  for (const d of Object.keys(data.hourly).sort().slice(0, -90)) delete data.hourly[d];
  save();
}, 60000).unref();

startWebPanel({ client, data, save, config, RANKS, perms, appTypes: apps.types, denied: apps.denied, decide: apps.decide, addChange: manage.addChange, refreshPanels: panels.refresh, rankOf, HIGH_STAFF });

client.on('interactionCreate', async i => {
  try {
    if (i.isButton() && /^appr?:/.test(i.customId)) return await apps.handleButton(i); // some are in DMs
    if (i.isStringSelectMenu() && i.customId === 'app:select') {
      await apps.handleButton(i);
      if (data.panels.applications) data.panels.applications.sig = null; // reset the dropdown
      return await panels.refresh();
    }
    if (i.isButton() && i.customId.startsWith('tk2:')) return await more.reopen(i); // from DMs
    if ((i.isButton() || i.isStringSelectMenu()) && i.inGuild() && i.customId.startsWith('ht:')) return await highTickets.handle(i);
    if (!i.inGuild()) return;
    if (i.isButton() && i.customId.startsWith('lb:')) return await levels.button(i);
    if (i.customId?.startsWith('emb:')) return await manage.component(i);
    if (i.isButton() && i.customId.startsWith('solve:')) return await solve.button(i);
    if (i.isButton()) return await handleButton(i);
    if (i.isStringSelectMenu() && i.customId === 'ticket:select') {
      await handleTicket(i, 'open', i.values[0]);
      if (data.panels.tickets) data.panels.tickets.sig = null; // redraw so the dropdown resets
      return await panels.refresh();
    }
    if (i.isModalSubmit() && i.customId === 'ticket:closing') return await closeTicket(i);
    if (i.isModalSubmit() && i.customId === 'ss:save') return await saveChecklist(i);
    if (i.isModalSubmit() && i.customId.startsWith('ticket:reason:')) return await handleTicket(i, 'open', i.customId.split(':')[2]);
    if (i.isChatInputCommand() && i.commandName === 'high' && i.options.getSubcommandGroup(false) === 'ticket') return await highTickets.panel(i);
    if (i.isAutocomplete() && i.commandName === 'high') return await high.suggest(i);
    if (i.isModalSubmit() && i.customId.startsWith('high:')) return await high.submit(i);
    if (!i.isChatInputCommand()) return;
    if (rankOf(i.member) < 99) stats.bump(i.user.id, 'cmd');
    logCommand(i).catch(e => console.error('Command log failed:', e.message)); // not awaited, so the command isn't slowed down
    if (i.commandName === 'high') return await high.command(i); // opens a text box, so no defer first
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await handleCommand(i);
  } catch (e) {
    console.error(e);
    if (i.isAutocomplete()) return;
    const content = 'Something failed. Check my permissions, role position and the console.';
    await (i.deferred || i.replied ? i.followUp({ content, flags: MessageFlags.Ephemeral }) : i.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});
  }
});

// Blacklisted users can't keep staff roles
async function enforceBlacklist(member) {
  if (!data.blacklist[member.id]) return;
  const roles = STAFF_ROLES.filter(r => member.roles.cache.has(r));
  if (roles.length) await member.roles.remove(roles, 'Staff blacklisted').catch(console.error);
}
client.on('guildMemberAdd', enforceBlacklist);

// Join role: every new member (not bots) gets the Members role
client.on('guildMemberAdd', member => {
  if (!member.user.bot) member.roles.add(JOIN_ROLE, 'Join role').catch(console.error);
});
client.on('guildMemberUpdate', (_, member) => enforceBlacklist(member));

// Ends expired LOAs and tempbans
async function checkExpired() {
  for (const guild of client.guilds.cache.values()) {
    for (const [id, ticket] of Object.entries(data.tickets)) {
      if (!ticket.claimedAt || Date.now() - ticket.claimedAt < DAY) continue;
      const channel = await guild.channels.fetch(id).catch(() => null);
      if (!channel) continue;
      await unclaim(channel, ticket)
        .then(async () => channel.send(await notice({ heading: 'Ticket unclaimed', icon: '🎫', title: 'Ticket unclaimed', pill: 'OPEN', color: '#818cf8', text: 'This ticket was unclaimed after 24 hours.' })))
        .catch(console.error);
    }
    for (const [id, loa] of Object.entries(data.loas)) {
      if (loa.status !== 'active' || loa.until > Date.now()) continue;
      delete data.loas[id];
      save();
      await client.users.fetch(id)
        .then(async user => send(guild, CHANNELS.result, await notice({ target: user, heading: 'LOA ended', icon: '📅', pill: 'ENDED', color: '#94a3b8', text: `<@${id}>'s LOA has ended.` })))
        .catch(console.error);
    }
    for (const [id, until] of Object.entries(data.tempbans)) {
      if (until > Date.now()) continue;
      try {
        await guild.bans.remove(id, 'Tempban expired');
      } catch (e) {
        if (e.code !== 10026) { console.error(e); continue; } // 10026 = already unbanned
      }
      delete data.tempbans[id];
      save();
    }
  }
}

client.once('clientReady', async () => {
  await client.application.commands.set([]); // clears old global commands
  for (const guild of client.guilds.cache.values()) await guild.commands.set(uniqueCommands());
  console.log(`Logged in as ${client.user.tag}`);
  await checkExpired();
  setInterval(checkExpired, 60000);
  setInterval(() => panels.refresh().catch(console.error), 30000);
});

// Invited to a server while running: add the commands right away, so /solve can be used there
client.on('guildCreate', guild => guild.commands.set(uniqueCommands()).catch(e => console.error('Commands:', e.message)));

// ---------- daily backup of data.json to the bot creator's DMs ----------
// 7:47 PM in Georgia (UTC+4, no daylight saving) is 15:47 UTC
function lastSlot(now = Date.now()) {
  const slot = new Date(now).setUTCHours(15, 47, 0, 0);
  return slot > now ? slot - DAY : slot;
}
async function backup() {
  if ((data.lastBackup || 0) >= lastSlot()) return; // already sent for the latest 7:47 PM
  try {
    save();
    const user = await client.users.fetch(CREATOR);
    const date = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10); // Georgian date
    await user.send({
      content: `💾 Bot backup ${date}. Keep this private. To restore, stop the bot and upload it as data.json.`,
      files: [new AttachmentBuilder(FILE, { name: `data-${date}.json` })],
    });
    data.lastBackup = Date.now();
    save();
  } catch (e) {
    console.error('Backup failed:', e.message);
  }
}
client.once('clientReady', () => {
  backup();
  setInterval(backup, 30000); // checks every 30 seconds, sends once a day
});

// ---------- startup check: DMs the creator anything that would stop the bot working ----------
async function healthCheck(guild) {
  const me = await guild.members.fetchMe();
  const P = PermissionFlagsBits;
  const problems = [];

  const needed = ['ManageRoles', 'ManageChannels', 'BanMembers', 'ModerateMembers', 'ManageMessages', 'MentionEveryone', 'ManageGuild'];
  for (const name of needed) if (!me.permissions.has(P[name])) problems.push(`Missing server permission: **${name}**`);

  const channels = {
    'LOA request': config.channels.request, 'LOA results': config.channels.result, 'LOA pending': config.channels.pending,
    'Staff movement': idOf('staffUpdates'), 'Warn log': WARN_LOG(), 'Strike log': STRIKE_LOG(),
    'Ticket logs': config.ticketLogs, 'Report logs': config.reportLogs, 'Application requests': config.applicationRequests,
    'Accepted applications': config.applicationAccepted, 'Declined applications': config.applicationDeclined,
    'Member info': idOf('memberInfo'), 'Command log': COMMAND_LOG, 'High results': config.highResults,
    Punishments: idOf('punishmentsChannel'), Levels: levels.channelId(),
  };
  for (const [label, id] of Object.entries(channels)) {
    if (!id) continue;
    const channel = await guild.channels.fetch(id).catch(() => null);
    if (!channel) { problems.push(`${label}: channel \`${id}\` not found, or I cannot see it`); continue; }
    const perms = channel.permissionsFor(me);
    const missing = ['ViewChannel', 'SendMessages', 'AttachFiles'].filter(n => !perms.has(P[n]));
    if (missing.length) problems.push(`${label} <#${id}>: missing ${missing.join(', ')}`);
  }

  const category = config.ticketCategory && await guild.channels.fetch(config.ticketCategory).catch(() => null);
  if (config.ticketCategory && !category) problems.push('Ticket category not found, or I cannot see it');
  else if (category && !category.permissionsFor(me).has([P.ViewChannel, P.ManageChannels])) problems.push('Ticket category: I need View Channel and Manage Channels');

  // Roles the bot gives or removes must exist and sit below its own role (Owner is left out)
  const roles = new Set([...RANKS.slice(1).map(r => r[1]), config.mainStaffRole, ...config.warnRoles, ...config.strikeRoles,
    JOIN_ROLE, screenshare.SCREENSHARER, idOf('suspendedRole'), ...Object.values(levels.REWARDS)]);
  for (const id of roles) {
    const role = guild.roles.cache.get(id);
    if (!role) problems.push(`Role \`${id}\` does not exist`);
    else if (role.position >= me.roles.highest.position) problems.push(`Move my role above **${role.name}**`);
  }
  return problems;
}

client.once('clientReady', async () => {
  try {
    const user = await client.users.fetch(CREATOR);
    for (const guild of client.guilds.cache.values()) {
      const problems = await healthCheck(guild);
      const report = problems.length
        ? `⚠️ **Startup check · ${guild.name}** (${problems.length} to fix)\n${problems.map(p => `- ${p}`).join('\n')}`
        : `✅ **Startup check · ${guild.name}**: everything looks good.`;
      await user.send(report.slice(0, 1990));
    }
  } catch (e) {
    console.error('Startup check failed:', e.message);
  }
});

client.login(TOKEN);
