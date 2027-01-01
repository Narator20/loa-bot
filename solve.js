// /solve: checks roles, channels, permissions, data and commands. The check changes no role or channel.
// Its buttons (Fix permissions, Create roles, Create channels, Solve all) repair what is safe to repair.
// It never deletes anything, and never points a setting at an existing role or channel by guessing
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  ChannelType, MessageFlags, GatewayIntentBits, PermissionFlagsBits, PermissionsBitField, escapeMarkdown,
} = require('discord.js');
const ids = require('./ids.js');
const requirements = require('./requirements.js');

const SNOWFLAKE = /^\d{17,20}$/;
const COLORS = { ok: 0x34d399, warn: 0xfbbf24, error: 0xef4444, busy: 0x818cf8 };
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const POST = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory'];
// What the bot needs in each kind of channel
const BOT_NEEDS = { post: POST, read: ['ViewChannel', 'ReadMessageHistory'], link: [], category: [...POST, 'ManageChannels'] };
// Never copied from one staff role to another: these are reported instead
const POWERFUL = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers', 'MentionEveryone', 'ManageGuildExpressions', 'ManageEvents'];
// What each button may change
const ACTIONS = {
  scan: {}, permissions: { permissions: true }, roles: { roles: true }, channels: { channels: true },
  all: { permissions: true, roles: true, channels: true },
};
const STEPS = ['Database', 'Server scan', 'Bot permissions', 'Roles', 'Channels', 'Role hierarchy', 'Channel permissions', 'Commands'];
const SECTIONS = {
  ok: '✅ Configured', created: '🆕 Newly created', repaired: '🔧 Repaired', missing: '❓ Missing configuration',
  permission: '🔐 Permission problems', database: '🗄️ Database problems', command: '⚙️ Command dependency problems',
};

// New order for all roles, lowest first. New rank roles go next to their neighbour, then the rank roles that the bot can
// move are sorted within the places they already have. `limit` is the bot's highest role: nothing at or above it moves
function arrange(order, ranks, fresh, limit, sort = true) {
  const list = order.filter(id => !fresh.includes(id));
  for (const id of [...ranks].reverse()) { // lowest rank first
    if (!fresh.includes(id)) continue;
    const n = ranks.indexOf(id);
    const below = ranks.slice(n + 1).find(r => list.includes(r));
    const above = ranks.slice(0, n).reverse().find(r => list.includes(r));
    const at = below ? list.indexOf(below) + 1 : above ? list.indexOf(above) : 1; // 0 is @everyone
    list.splice(Math.max(1, Math.min(at, list.indexOf(limit))), 0, id);
  }
  if (!sort) return list;
  const top = list.indexOf(limit);
  const places = list.map((id, at) => at).filter(at => at < top && ranks.includes(list[at]));
  const sorted = places.map(at => list[at]).sort((a, b) => ranks.indexOf(b) - ranks.indexOf(a));
  places.forEach((at, n) => { list[at] = sorted[n]; });
  return list;
}

module.exports = ({ client, data, save, config, commands, uniqueCommands, perms, storage, storageProblems, joinRole, screenshare, levels, more, highTickets, rankOf }) => {
  commands.push(new SlashCommandBuilder().setName('solve').setDescription('Check, repair and set up everything the bot needs (Owner and Overseer)'));
  const busy = new Set();
  let needsRestart = false; // something was created since the bot started

  // Every role and channel the bot uses. IDs come from config.json (or the fallback in ids.js), read again on each run.
  // group = the key used in requirements.js. An unset channel is skipped unless it is `required`
  function resources() {
    const role = (group, label, id, more) => ({ kind: 'role', group, label, id: () => id && ids.live(id), given: true, ...more });
    const key = (name, label, more) => ({ kind: 'channel', group: name, label, id: () => ids.idOf(name), key: name, use: 'post', ...more });
    const fixed = (group, label, id, more) => ({ kind: 'channel', group, label, id: () => ids.live(id), use: 'post', ...more });
    const list = (name, label) => (config[name] || []).map((id, n) => role(name, `${label} ${n + 1}`, id, { key: name }));
    return [
      ...(config.ranks || []).map((r, n) => role('ranks', r.name, r.id, { rank: n, given: n > 0 })), // Owner is never given by the bot
      role('mainStaffRole', 'Staff', null, { id: () => ids.idOf('mainStaffRole'), key: 'mainStaffRole', required: true }),
      ...list('warnRoles', 'Warn'), ...list('strikeRoles', 'Strike'),
      role('joinRole', 'Members', joinRole),
      role('verifiedTester', 'Verified Tester', highTickets.VERIFIED_TESTER, { given: false }),
      role('screensharer', 'Mod Forensic', screenshare.SCREENSHARER),
      role('leadForensic', 'Lead Forensic', screenshare.LEAD_FORENSIC, { given: false }),
      role('suspendedRole', 'Suspended', null, { id: () => ids.idOf('suspendedRole'), key: 'suspendedRole' }),
      ...Object.entries(levels.REWARDS).map(([level, id]) => role('rewards', `Level ${level}`, id)),
      ...Object.entries(highTickets.MODES).flatMap(([mode, list]) => list.map((id, n) => role('tiers', `${mode} ${highTickets.TIERS[n]}`, id, { given: false }))),

      // hidden: normal members must not see it. audience: who sees it instead (see audienceOf). act: the audience has to work in it
      key('channels.request', 'loa-requests', { hidden: true, audience: 'staff', act: true, required: true }),
      key('channels.pending', 'loa-pending', { hidden: true, audience: 'high', act: true, required: true }),
      key('channels.result', 'loa-results', { hidden: true, audience: 'staff', required: true }),
      key('staffUpdates', 'staff-movement', { audience: 'staff' }),
      key('warnLogs', 'warn-logs', { hidden: true, audience: 'high' }),
      key('strikeLogs', 'strike-logs', { hidden: true, audience: 'high' }),
      key('ticketLogs', 'ticket-logs', { hidden: true, audience: 'high', required: true }),
      key('commandLogs', 'command-logs', { hidden: true, audience: 'high' }),
      key('trapLogs', 'trap-logs', { hidden: true, audience: 'high' }),
      key('memberInfo', 'member-info', { hidden: true, audience: 'high' }),
      key('applicationRequests', 'application-requests', { hidden: true, audience: 'reviewers', act: true }),
      key('applicationAccepted', 'applications-accepted', { audience: 'high', sensitive: 'the full application answers' }),
      key('applicationDeclined', 'applications-declined', { audience: 'high', sensitive: 'the full application answers' }),
      key('evidenceChannel', 'ss-evidence', { hidden: true, audience: 'screenshare' }),
      key('ssLogs', 'ss-logs', { hidden: true, audience: 'screenshare' }),
      ...['reportLogs', 'incidentLogs', 'purgeLogs'].map(name => key(name, name.replace('Logs', '-logs'), { hidden: true, audience: 'high' })),
      key('punishmentsChannel', 'punishments'),
      key('levelsChannel', 'levels'),
      key('highResults', 'high-results'),
      key('changelogChannel', 'changelog'),
      key('levelUpChannel', 'level-ups'),
      fixed('staffList', 'staff-list', more.STAFF_LIST),
      fixed('rulesPublic', 'rules', more.RULES.public, { use: 'read' }),
      fixed('rulesStaff', 'staff-rules', more.RULES.staff, { use: 'read', hidden: true, audience: 'staff' }),
      key('forumChannel', 'help-forum', { use: 'link', type: ChannelType.GuildForum }),
      key('suggestionChannel', 'suggestions', { use: 'link' }),
      key('faqChannel', 'faq', { use: 'link' }),
      key('ticketCategory', 'Tickets', { use: 'category' }),
      key('screenshareCategory', 'Screenshares', { use: 'category' }),
      ...Object.entries(highTickets.CATEGORIES).map(([mode, id]) => fixed('highCategories', `${mode} high tests`, id, { use: 'category' })),
    ];
  }
  // Forums only exist in community servers. Elsewhere a text channel does the same job
  const typeOf = (r, guild) => r.use === 'category' ? ChannelType.GuildCategory : r.type === ChannelType.GuildForum && !guild.features.includes('COMMUNITY') ? ChannelType.GuildText : r.type ?? ChannelType.GuildText;
  const typeFits = (r, channel) => r.use === 'link' || (r.use === 'category' ? channel.type === ChannelType.GuildCategory : TEXT.includes(channel.type));

  // Refuses early when the bot itself lacks something the command cannot do without
  function lacking(i) {
    const need = requirements[i.commandName], me = i.guild?.members.me;
    if (!need || !me) return null;
    const missing = [
      ...(need.must || []).filter(p => !me.permissions.has(PermissionFlagsBits[p])),
      ...(i.appPermissions && !i.channel?.isThread?.() ? (need.here || []).filter(p => !i.appPermissions.has(PermissionFlagsBits[p])) : []),
    ];
    return missing.length ? `I need these permissions first: **${missing.join(', ')}**. An Owner or Overseer can run /solve to check everything.` : null;
  }

  // ---------- one run ----------
  async function run(guild, { by = 'someone', action = 'all', step = async () => {}, confirm = async () => false } = {}) {
    const report = { sections: Object.fromEntries(Object.keys(SECTIONS).map(k => [k, []])), stats: {}, errors: 0, warnings: 0, todo: { permissions: 0, roles: 0, channels: 0 } };
    const fix = ACTIONS[action];
    const ok = text => report.sections.ok.push({ text });
    const created = text => report.sections.created.push({ text });
    const repaired = text => report.sections.repaired.push({ text });
    const warn = (section, text) => { report.warnings++; report.sections[section].push({ level: 'warn', text }); };
    const error = (section, text) => { report.errors++; report.sections[section].push({ level: 'error', text }); };
    const broken = new Map(); // group -> reasons, used for the command check
    const breaks = (r, reason) => broken.set(r.group, [...(broken.get(r.group) || []), `${r.label} ${reason}`]);
    const reason = `/solve by ${by}`;
    const why = e => e.code === 50013 || e.code === 50001 ? 'Discord says I do not have permission' : e.message;

    // ---- database ----
    await step(0);
    for (const p of storageProblems) warn('database', p);
    const tables = storage.repair(data);
    tables.created.forEach(created);
    tables.repaired.forEach(repaired);
    tables.problems.forEach(p => warn('database', p));
    try {
      save();
      report.stats.Database = 'Initialized';
      ok(`Database: ${Object.keys(storage.TABLES).length} tables, version ${data.schemaVersion}`);
    } catch (e) {
      report.stats.Database = 'Cannot save';
      error('database', `I cannot write data.json (${e.message}). Check the free disk space and file permissions on the host`);
    }

    // ---- scan ----
    await step(1);
    let me = await guild.members.fetchMe({ force: true });
    let roles = await guild.roles.fetch();
    let channels = (await guild.channels.fetch()).filter(Boolean);
    const all = resources();
    const pool = r => r.kind === 'role' ? roles : channels;
    const find = r => pool(r).get(r.id());
    const wanted = r => r.id() || r.required;

    const rankIds = (config.ranks || []).map(r => r.id);
    if (!rankIds.length) error('missing', '`ranks` in config.json is empty, so nobody counts as staff');
    for (const [n, r] of (config.ranks || []).entries()) {
      if (!r.id) error('missing', `Rank ${r.name} has no \`id\` in config.json`);
      else if (rankIds.indexOf(r.id) !== n) error('missing', `config.json uses the same role ID for the ranks ${config.ranks[rankIds.indexOf(r.id)].name} and ${r.name}`);
      if (!Number.isInteger(r.loaDays)) warn('missing', `Rank ${r.name} has no \`loaDays\` in config.json`);
    }
    for (const key of ['highStaffRole', 'muteMinRole']) if (!rankIds.includes(config[key])) error('missing', `\`${key}\` in config.json must be one of the role IDs in \`ranks\``);

    // None of the saved IDs exist here: a new server, or the wrong one. Building here moves the whole setup, so ask first
    const absent = all.filter(r => wanted(r) && !find(r) && fix[`${r.kind}s`]);
    if (absent.length && !all.some(find) && !await confirm(new Set(absent.map(r => r.id() || r.key)).size)) {
      report.cancelled = true;
      return report;
    }

    // ---- the bot's own permissions ----
    await step(2);
    const has = p => me.permissions.has(PermissionFlagsBits[p]);
    const needed = [...new Set(['ManageRoles', 'ManageChannels',
      ...Object.values(requirements).flatMap(n => [...(n.must || []), ...(n.uses || []), ...(n.here || [])])])].filter(p => PermissionFlagsBits[p]);
    const lost = needed.filter(p => !has(p));
    report.stats['Bot permissions'] = lost.length ? `${lost.length} missing` : 'Verified';
    if (lost.length) error('permission', `My role is missing: **${lost.join(', ')}**. Turn them on in Server Settings > Roles, or open this link and choose this server: ${client.generateInvite({ scopes: ['bot', 'applications.commands'], permissions: [...new Set([...needed, ...me.permissions.toArray()])] })}`);
    else ok(`Bot permissions: all ${needed.length}`);

    // ---- create what is missing ----
    const backup = `./config.backup-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.json`;
    const nameOf = r => data.resourceNames[r.id()] || r.label;
    const fresh = [], counted = new Set();
    // Points the settings at the new resource straight away, so an interrupted run never creates it twice
    function adopt(r, made) {
      const from = r.id();
      if (from) data.perms = Object.fromEntries(Object.entries(data.perms).map(([k, v]) => [k, v === from ? made.id : v]));
      ids.change(from ? { from, to: made.id } : { key: r.key, to: made.id }, backup);
      data.resourceNames[made.id] = made.name;
      save();
      pool(r).set(made.id, made);
      fresh.push(made.id);
      needsRestart = true;
      created(`${r.kind === 'role' ? 'Role' : 'Channel'} **${escapeMarkdown(made.name)}** \`${made.id}\`${from ? `, instead of the missing \`${from}\`` : ''}`);
    }
    async function build(r, make) {
      const id = r.id(), name = nameOf(r);
      const label = `${r.kind === 'role' ? 'Role' : 'Channel'} **${escapeMarkdown(name)}**${r.key ? ` (\`${r.key}\`)` : ''}`;
      const state = !id ? 'is not set in config.json' : SNOWFLAKE.test(id) ? `\`${id}\` does not exist in this server` : `has an invalid ID: \`${id}\``;
      const permission = r.kind === 'role' ? 'ManageRoles' : 'ManageChannels';
      const twin = pool(r).find(x => x.name.toLowerCase() === name.toLowerCase() && (r.kind === 'role' || x.type === typeOf(r, guild)));
      let problem;
      if (!has(permission)) problem = `Give me ${permission} and run /solve again`;
      else if (twin) problem = `There is already one with that name (\`${twin.id}\`). I did not use it without asking. If it is the right one, put that ID in ${r.key || r.rank !== undefined ? 'config.json' : `config.json as \`"replacedIds": { "${id}": "${twin.id}" }\``} and restart. If not, rename it and run /solve again`;
      else if (!fix[`${r.kind}s`]) {
        if (!id || !counted.has(id)) report.todo[`${r.kind}s`]++; // two settings can share one channel
        counted.add(id);
        problem = `Press **Create ${r.kind}s**`;
      } else if (r.audience && lonely(r).length) {
        report.todo.channels++;
        problem = `It is private, and the role ${lonely(r).join(', ')} that must see it does not exist yet. Press **Create roles** first`;
      } else {
        try {
          return adopt(r, await make(name));
        } catch (e) {
          problem = `I could not create it: ${why(e)}`;
        }
      }
      error('missing', `${label} ${state}. ${problem}`);
      breaks(r, 'is missing');
    }

    // Roles that must be able to see a private channel, but do not exist
    const lonely = r => all.filter(x => x.kind === 'role' && !find(x) && (x.id() === config.highStaffRole
      || (r.audience === 'staff' && x.group === 'mainStaffRole')
      || (['reviewers', 'screenshare'].includes(r.audience) && x.group === 'leadForensic') || (r.audience === 'screenshare' && x.group === 'screensharer'))).map(x => `**${x.label}**`);

    await step(3);
    // Colours and permissions are left empty on purpose: the bot does the work, so a new role needs no power in Discord
    const roleList = all.filter(r => r.kind === 'role');
    for (const r of [...roleList].reverse()) { // lowest rank first
      if (!find(r) && wanted(r)) { await build(r, name => guild.roles.create({ name, permissions: [], reason })); await step(3); }
    }

    await step(4);
    // wide: also name every rank above High Staff, so nobody loses a channel when it gets hidden.
    // Otherwise High Staff is enough, because the ranks above it have that role too
    const audienceOf = (r, wide = true) => !r.audience ? [] : [
      ...(wide ? (config.ranks || []).slice(0, (config.ranks || []).findIndex(x => x.id === config.highStaffRole) + 1).map(x => x.id) : r.audience === 'staff' ? [] : [config.highStaffRole]),
      ...(r.audience === 'staff' ? [config.mainStaffRole] : []),
      ...(r.audience === 'reviewers' ? [screenshare.LEAD_FORENSIC] : []), // they review screensharer applications
      ...(r.audience === 'screenshare' ? [screenshare.SCREENSHARER, screenshare.LEAD_FORENSIC] : []),
    ].map(ids.live).filter(id => roles.has(id));
    const channelList = all.filter(r => r.kind === 'channel');
    const P = PermissionFlagsBits;
    const staffHome = () => channelList.filter(r => r.audience && r.use !== 'category').map(r => find(r)?.parentId).find(id => id && channels.has(id));
    for (const r of [...channelList].sort((a, b) => (b.use === 'category') - (a.use === 'category'))) {
      if (find(r) || !wanted(r)) continue;
      await build(r, name => {
        const type = typeOf(r, guild), own = BOT_NEEDS[r.use].filter(has).map(p => P[p]);
        const overwrites = [
          { id: guild.id, deny: r.audience || r.use === 'category' ? [P.ViewChannel] : r.use === 'link' ? [] : [P.SendMessages] },
          ...(own.length ? [{ id: me.id, allow: own }] : []),
          ...audienceOf(r).map(id => ({ id, allow: [P.ViewChannel, P.ReadMessageHistory, ...(r.key === 'channels.request' ? [P.UseApplicationCommands] : [])] })),
        ];
        return guild.channels.create({ name, type, reason, permissionOverwrites: overwrites, ...(r.audience && staffHome() && { parent: staffHome() }) });
      });
      await step(4);
    }
    if (fresh.length) { // read the real state again before checking it
      me = await guild.members.fetchMe({ force: true });
      roles = await guild.roles.fetch();
      channels = (await guild.channels.fetch()).filter(Boolean);
    }
    for (const r of all) if (find(r)) data.resourceNames[r.id()] = find(r).name;

    // ---- role hierarchy ----
    await step(5);
    const inOrder = () => [...roles.values()].sort((a, b) => a.comparePositionTo(b)).map(r => r.id);
    const ranks = (config.ranks || []).map(r => r.id).filter(id => roles.has(id));
    const limit = me.roles.highest.id;
    let hierarchy = 'Verified';
    const before = inOrder(), after = arrange(before, ranks, fresh.filter(id => ranks.includes(id)), limit, !!fix.permissions);
    const changed = after.some((id, n) => before[n] !== id);
    if (changed && has('ManageRoles')) {
      try {
        await guild.roles.setPositions(after.slice(0, after.indexOf(limit)).map((role, position) => ({ role, position })).slice(1)); // all below my role, without @everyone
        repaired('Staff roles put in the order of `ranks` in config.json');
        roles = await guild.roles.fetch();
      } catch (e) {
        error('permission', `I could not sort the staff roles: ${why(e)}`);
        hierarchy = 'Needs attention';
      }
    }
    const now = inOrder(), wrong = ranks.filter((id, n) => n && now.indexOf(id) > now.indexOf(ranks[n - 1]));
    if (!fix.permissions && has('ManageRoles') && arrange(now, ranks, [], limit).some((id, n) => now[n] !== id)) {
      hierarchy = 'Needs attention';
      report.todo.permissions++;
      warn('permission', 'The staff roles are not in the order of `ranks` in config.json. Press **Fix permissions**');
    } else if (wrong.length) {
      hierarchy = 'Needs attention';
      warn('permission', `These staff roles are higher than the rank above them: ${wrong.map(id => `<@&${id}>`).join(' ')}. Move them in Server Settings > Roles, in this order: ${config.ranks.map(r => r.name).join(', ')}`);
    }
    const tooHigh = roleList.filter(r => r.given && find(r) && now.indexOf(r.id()) >= now.indexOf(limit));
    if (tooHigh.length) {
      hierarchy = 'Needs attention';
      error('permission', `Move my role **${escapeMarkdown(me.roles.highest.name)}** above ${tooHigh.map(r => `<@&${r.id()}>`).join(' ')}. I cannot give or remove roles that are above mine, and I cannot move my own role up`);
      tooHigh.forEach(r => breaks(r, 'is above my role'));
    }
    const managed = roleList.filter(r => find(r)?.managed);
    if (managed.length) error('missing', `These belong to another bot or integration, so I cannot give them: ${managed.map(r => `<@&${r.id()}>`).join(' ')}`);

    // Higher ranks keep the Discord permissions of lower ranks. Everybody also has the Staff role, and High Staff and above the High Staff role
    const bits = id => roles.get(id)?.permissions.bitfield || 0n;
    const high = (config.ranks || []).findIndex(r => r.id === config.highStaffRole);
    const effective = n => new PermissionsBitField(bits(guild.id) | bits(config.mainStaffRole) | bits(config.ranks[n].id) | (n <= high ? bits(config.highStaffRole) : 0n));
    const gaps = new Map(), waiting = new Map(); // permission -> ranks without it: decide by hand, or fixed by the button
    let lower = 0n;
    for (let n = (config.ranks || []).length - 1; n >= 0; n--) {
      const { id, name } = config.ranks[n], role = roles.get(id);
      if (!role) continue;
      const mine = effective(n);
      if (n > high && mine.has(P.Administrator)) warn('permission', `<@&${id}> (${name}) has Administrator in Discord. That gets around every rank limit in this bot`);
      const gap = mine.missing(lower).filter(p => p !== 'Administrator');
      const give = gap.filter(p => !POWERFUL.includes(p) && has(p)), rest = gap.filter(p => !give.includes(p));
      if (give.length && has('ManageRoles') && now.indexOf(id) < now.indexOf(limit)) {
        if (!fix.permissions) for (const p of give) waiting.set(p, [...(waiting.get(p) || []), `<@&${id}>`]);
        else try {
          await role.setPermissions(role.permissions.bitfield | new PermissionsBitField(give).bitfield, reason);
          repaired(`<@&${id}> now also has what lower ranks have: ${give.join(', ')}`);
        } catch (e) {
          rest.push(...give);
        }
      } else rest.push(...give);
      for (const p of rest) gaps.set(p, [...(gaps.get(p) || []), `<@&${id}>`]);
      lower |= mine.bitfield & ~P.Administrator;
    }
    for (const [p, list] of gaps) warn('permission', `A lower staff rank has **${p}** in Discord, but these higher ranks do not: ${list.reverse().join(' ')}. Decide by hand who should have it`);
    for (const [p, list] of waiting) {
      report.todo.permissions++;
      warn('permission', `These ranks miss **${p}**, which a lower rank has: ${list.reverse().join(' ')}. Press **Fix permissions**`);
    }
    const memberPower = [guild.id, ids.live(joinRole)].filter(id => roles.has(id)).map(id => [id, POWERFUL.filter(p => (bits(id) & P[p]) === P[p])]).filter(([, p]) => p.length);
    for (const [id, p] of memberPower) error('permission', `Normal members have dangerous permissions through ${id === guild.id ? '@everyone' : `<@&${id}>`}: ${p.join(', ')}. Turn them off in Server Settings > Roles`);
    report.stats['Role hierarchy'] = hierarchy;
    if (hierarchy === 'Verified') ok('Role hierarchy: staff ranks in order, and my role is above every role I give');

    // ---- channels ----
    await step(6);
    let blocked = 0;
    const byId = new Map(); // one channel can have several jobs
    for (const r of channelList) if (find(r)) byId.set(r.id(), [...(byId.get(r.id()) || []), r]);
    for (const [id, jobs] of byId) {
      const channel = channels.get(id), names = `<#${id}> (${jobs.map(r => r.key || r.label).join(', ')})`;
      const misfit = jobs.filter(r => !typeFits(r, channel));
      if (misfit.length) {
        blocked++;
        error('missing', `${names} is the wrong type of channel (${ChannelType[channel.type]}). It must be a ${misfit[0].use === 'category' ? 'category' : 'text channel'}`);
        misfit.forEach(r => breaks(r, 'is the wrong type of channel'));
        continue;
      }
      if (jobs.every(r => r.use === 'link')) continue;

      // The bot first, so hiding the channel can never lock it out
      const everyone = roles.get(guild.id), members = roles.get(ids.live(joinRole));
      const seen = [everyone, members].some(role => role && channel.permissionsFor(role).has(P.ViewChannel));
      const secret = jobs.filter(r => r.hidden), open = jobs.filter(r => !r.hidden);
      const hide = seen && secret.length > 0 && !open.length;
      const allowed = channel.permissionsFor(me), own = channel.permissionOverwrites.cache.get(me.id);
      const short = [...new Set(jobs.flatMap(r => BOT_NEEDS[r.use]))].filter(p => !allowed.has(P[p])
        || (hide && !has('Administrator') && !own?.allow.has(P[p]))); // it may only see the channel through @everyone
      const did = []; // one line in the report for each channel
      let ready = true;
      if (short.length) {
        try {
          if (short.some(p => !has(p))) throw new Error(`turn on ${short.filter(p => !has(p)).join(', ')} for my role first`);
          if (fix.permissions) await channel.permissionOverwrites.edit(me.id, Object.fromEntries(short.map(p => [p, true])), { reason });
          else if (short.some(p => !allowed.has(P[p]))) jobs.forEach(r => breaks(r, `lacks ${short.filter(p => !allowed.has(P[p])).join(', ')}`));
          did.push(`access for me (${short.join(', ')})`);
        } catch (e) {
          ready = false;
          blocked++;
          error('permission', `${names}: I am missing ${short.join(', ')} (${why(e)}). Edit the channel, open Permissions, add my role and allow them`);
          jobs.forEach(r => breaks(r, `lacks ${short.join(', ')}`));
        }
      }

      const audience = !ready ? [] : [...new Set(secret.filter(r => r.act || hide).flatMap(r => audienceOf(r, hide)))].filter(id => !roles.get(id).permissions.has(P.Administrator));
      try {
        // People who work in the channel must see it. A private log keeps the access you gave it
        const opened = [];
        for (const role of audience) {
          const missing = ['ViewChannel', 'ReadMessageHistory', ...(jobs.some(r => r.key === 'channels.request') ? ['UseApplicationCommands'] : [])]
            .filter(p => !channel.permissionsFor(role)?.has(P[p]) || (hide && p === 'ViewChannel' && !channel.permissionOverwrites.cache.get(role)?.allow.has(P.ViewChannel)));
          if (!missing.length) continue;
          if (fix.permissions) await channel.permissionOverwrites.edit(role, Object.fromEntries(missing.map(p => [p, true])), { reason });
          opened.push(`<@&${role}>`);
        }
        if (opened.length) did.push(`access for ${opened.join(' ')}`);
        if (seen && secret.length && open.length) {
          warn('permission', `${names} is used for private logs and for something public, and normal members can see it. Use two channels`);
        } else if (hide && ready) {
          if (fix.permissions) await channel.permissionOverwrites.edit(guild.id, { ViewChannel: false }, { reason });
          if (fix.permissions && members && channel.permissionOverwrites.cache.get(members.id)?.allow.has(P.ViewChannel)) await channel.permissionOverwrites.edit(members.id, { ViewChannel: null }, { reason });
          did.push('hidden from normal members');
        }
      } catch (e) {
        blocked++;
        error('permission', `${names}: I could not change who can see it (${why(e)}). ${hide ? 'Normal members can see it now, so deny View Channel for @everyone by hand' : 'Allow View Channel for the staff who work in it'}`);
      }
      if (did.length && fix.permissions) repaired(`${names}: ${did.join('; ')}`);
      else if (did.length) {
        blocked++;
        report.todo.permissions++;
        warn('permission', `${names} needs: ${did.join('; ')}. Press **Fix permissions**`);
      }
      const sensitive = seen && jobs.find(r => r.sensitive);
      if (sensitive) warn('permission', `${names}: normal members can see this channel, and it shows ${sensitive.sensitive}. I left it alone in case that is what you want`);
    }
    const unset = channelList.filter(r => !r.id());
    if (unset.length) ok(`Optional settings left empty: ${unset.map(r => `\`${r.key}\``).join(', ')}`);

    // Same names are reported, never merged or deleted
    for (const [kind, list] of [['roles', roles], ['channels', channels]]) {
      const names = new Map();
      for (const x of list.values()) { const k = kind === 'roles' ? x.name.toLowerCase() : `${x.type}:${x.parentId || ''}:${x.name}`; names.set(k, [...(names.get(k) || []), x.id]); }
      const used = new Set(all.map(r => r.id()));
      for (const same of names.values()) if (same.length > 1 && same.some(id => used.has(id)))
        warn('missing', `${same.length} ${kind} have the name **${escapeMarkdown(list.get(same[0]).name)}**: ${same.map(id => `${kind === 'roles' ? `<@&${id}>` : `<#${id}>`} \`${id}\`${used.has(id) ? ' (used by the bot)' : ''}`).join(', ')}. Delete the extra one if you do not need it`);
    }
    const count = list => { const real = [...new Set(list.filter(wanted).map(r => r.id() || r.key))]; return `${real.filter(id => pool(list[0]).has(id)).length}/${real.length}`; };
    const [chats, categories] = [channelList.filter(r => r.use !== 'category'), channelList.filter(r => r.use === 'category')];
    report.stats = { 'Staff roles': count(roleList.filter(r => r.rank !== undefined || r.group === 'mainStaffRole')), 'All bot roles': count(roleList), Channels: count(chats), Categories: count(categories),
      'Channel permissions': blocked ? `${blocked} to fix` : 'Verified', ...report.stats };
    ok(`Roles: ${report.stats['All bot roles']} · Channels: ${report.stats.Channels} · Categories: ${report.stats.Categories}`);

    // ---- commands ----
    await step(7);
    const groups = new Set(all.map(r => r.group)), list = uniqueCommands();
    let good = 0;
    for (const { name } of list) {
      const need = requirements[name], problems = [];
      if (!perms.known(name)) warn('command', `\`/${name}\` has no rank in permissions.js, so only the Owner can use it`);
      if (!need) { warn('command', `\`/${name}\` is not in requirements.js. I do not know what it needs, so add an entry for it`); continue; }
      for (const g of [...(need.roles || []), ...(need.channels || [])]) {
        if (!groups.has(g)) problems.push(`unknown role or channel key \`${g}\` in requirements.js`);
        else if (broken.has(g)) { const b = broken.get(g); problems.push(b.length > 2 ? `${b.slice(0, 2).join(', ')} and ${b.length - 2} more` : b.join(', ')); }
      }
      const permissions = [...new Set([...(need.must || []), ...(need.uses || []), ...(need.here || [])])];
      const unknown = permissions.filter(p => !PermissionFlagsBits[p]), off = permissions.filter(p => PermissionFlagsBits[p] && !has(p));
      if (unknown.length) problems.push(`unknown permission ${unknown.join(', ')} in requirements.js`);
      if (off.length) problems.push(`I am missing ${off.join(', ')}`);
      for (const t of need.tables || []) if (!data[t]) problems.push(`table \`${t}\` is missing, add it to storage.js`);
      for (const intent of need.intents || []) if (!GatewayIntentBits[intent] || !client.options.intents.has(GatewayIntentBits[intent])) problems.push(`intent ${intent} is off in index.js`);
      for (const event of need.events || []) if (!client.listenerCount(event) && event !== 'clientReady') problems.push(`nothing listens to the ${event} event`); // clientReady listeners are used up at startup
      if (problems.length) error('command', `\`/${name}\`: ${problems.join('; ')}`);
      else good++;
    }
    for (const name of Object.keys(requirements)) if (!list.some(c => c.name === name)) warn('command', `requirements.js lists \`/${name}\`, but that command does not exist`);
    report.stats.Commands = `${good}/${list.length}`;
    if (good === list.length) ok(`Commands: all ${good} have what they need`);
    try {
      const live = new Set((await guild.commands.fetch()).map(c => c.name));
      if (live.size !== list.length || list.some(c => !live.has(c.name))) {
        await guild.commands.set(list);
        repaired('Slash commands registered again in this server');
      }
    } catch (e) {
      error('command', `I could not check the registered slash commands: ${why(e)}`);
    }

    data.systemLog.push({ at: Date.now(), type: 'solve', action, guild: guild.id, by, errors: report.errors, warnings: report.warnings,
      created: report.sections.created.map(x => x.text), repaired: report.sections.repaired.map(x => x.text) });
    data.systemLog = data.systemLog.slice(-50);
    save();
    return report;
  }

  // ---------- what the user sees ----------
  const brand = () => (config.brand || 'Server').toUpperCase();
  const mark = x => x.level === 'error' ? '🔴 ' : x.level === 'warn' ? '🟡 ' : '🟢 ';

  // Discord allows 6000 characters in all embeds together, so long lists are cut here and complete in the file
  function dashboard(report, seconds) {
    const level = report.errors ? 'error' : report.warnings ? 'warn' : 'ok';
    const main = new EmbedBuilder().setColor(COLORS[level]).setTitle(`${brand()} STAFF BOT: SYSTEM DIAGNOSTICS`)
      .setDescription(`**SYSTEM STATUS: ${{ ok: '🟢 OPERATIONAL', warn: '🟡 WORKING, WITH WARNINGS', error: '🔴 NEEDS ATTENTION' }[level]}**\n\n**Infrastructure**\n${Object.entries(report.stats).map(([k, v]) => `- ${k}: **${v}**`).join('\n')}${needsRestart ? '\n\n⚠️ **Restart the bot now.** New roles and channels are saved in config.json and fully used after a restart.' : ''}`)
      .setFooter({ text: `${report.errors} errors, ${report.warnings} warnings, ${seconds}s` }).setTimestamp();
    const color = { ok: COLORS.ok, created: COLORS.ok, repaired: COLORS.ok };
    const embeds = [main];
    for (const [key, title] of Object.entries(SECTIONS)) {
      const items = report.sections[key];
      if (!items.length) continue;
      const lines = [];
      let used = 0;
      for (const x of items) {
        const text = `${mark(x)}${x.text}`;
        if (used + text.length > 640) break;
        lines.push(text);
        used += text.length + 1;
      }
      if (!lines.length) lines.push(`${mark(items[0])}${items[0].text.slice(0, 600)}…`);
      if (lines.length < items.length) lines.push(`*and ${items.length - lines.length} more in the file*`);
      embeds.push(new EmbedBuilder().setColor(color[key] ?? (items.some(x => x.level === 'error') ? COLORS.error : COLORS.warn)).setTitle(`${title} (${items.length})`).setDescription(lines.join('\n')));
    }
    const text = Object.entries(SECTIONS).filter(([k]) => report.sections[k].length)
      .map(([k, title]) => `${title}\n${report.sections[k].map(x => `  ${x.level ? `[${x.level}] ` : ''}${x.text}`).join('\n')}`).join('\n\n');
    // Grey when there is nothing left for that button
    const { permissions, roles, channels } = report.todo, total = permissions + roles + channels;
    const button = (id, label, n, style) => new ButtonBuilder().setCustomId(`solve:${id}`).setLabel(n ? `${label} (${n})` : label).setStyle(style).setDisabled(!n);
    const buttons = new ActionRowBuilder().addComponents(
      button('permissions', 'Fix permissions', permissions, ButtonStyle.Primary), button('roles', 'Create roles', roles, ButtonStyle.Primary),
      button('channels', 'Create channels', channels, ButtonStyle.Primary), button('all', 'Solve all', total, ButtonStyle.Success));
    return { content: '', embeds, components: [buttons], attachments: [], allowedMentions: { parse: [] }, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: 'solve-report.txt' })] };
  }

  const progress = (n, made) => ({ content: '', components: [], attachments: [], embeds: [new EmbedBuilder().setColor(COLORS.busy).setTitle(`${brand()} STAFF BOT: SCANNING`)
    .setDescription(`\`${'█'.repeat(n * 2).padEnd(STEPS.length * 2, '░')}\` ${Math.round(100 * n / STEPS.length)}%\n\n${STEPS.map((s, at) => `${at < n ? '✅' : at === n ? '⏳' : '▫️'} ${s}`).join('\n')}${made ? `\n\nStill working (${made})` : ''}`)] });

  // One check, or one button press. i is the command or the button, already deferred
  async function perform(i, action, confirmed) {
    if (busy.size) return i.followUp({ content: '/solve is already running. Wait for it to finish.', flags: MessageFlags.Ephemeral });
    busy.add(i.guildId);
    const started = Date.now();
    let last = -1, shown = 0, ticks = 0;
    const step = async n => {
      ticks = n === last ? ticks + 1 : 0;
      if (n === last && Date.now() - shown < 3000) return; // do not hit Discord's rate limit
      last = n; shown = Date.now();
      await i.editReply(progress(n, ticks)).catch(() => {});
    };
    const confirm = async missing => {
      if (confirmed) return true;
      const button = (id, label, style) => new ButtonBuilder().setCustomId(`solve:${id}`).setLabel(label).setStyle(style);
      await i.editReply({
        content: '', attachments: [],
        embeds: [new EmbedBuilder().setColor(COLORS.warn).setTitle('Set the bot up in this server?')
          .setDescription(`None of the roles and channels in config.json exist here. Is this a new server?\n\nIf you continue, I create **${missing}** of them here and save their IDs. **The bot then belongs to this server and stops working in the old one.** The old config.json is kept as a backup file.\n\nIf this is the wrong server, press Cancel. Nothing has been created or moved.`)],
        components: [new ActionRowBuilder().addComponents(button(`${action}:yes`, 'Set up this server', ButtonStyle.Success), button('scan', 'Cancel', ButtonStyle.Secondary))],
      });
      return false;
    };
    try {
      const report = await run(i.guild, { by: i.user.username, action, step, confirm });
      if (report.cancelled) return; // the question is on screen, its buttons continue from there
      const view = dashboard(report, Math.round((Date.now() - started) / 1000));
      // The reply can only be edited for 15 minutes. A very large setup is sent by DM instead, where buttons cannot work
      return await i.editReply(view).catch(async e => {
        console.error('Solve report:', e.message);
        await i.user.send({ ...view, components: [], attachments: undefined });
      });
    } finally {
      busy.delete(i.guildId);
    }
  }

  const command = i => perform(i, 'scan');

  // The buttons keep working after a restart, so the rank is checked again on every press
  async function button(i) {
    const [, action, yes] = i.customId.split(':');
    if (data.blacklist[i.user.id] || !perms.allows('solve', rankOf(i.member)) || !Object.hasOwn(ACTIONS, action))
      return i.reply({ content: 'You do not have permission to use this.', flags: MessageFlags.Ephemeral });
    await i.deferUpdate();
    return perform(i, action, yes === 'yes');
  }

  return { command, button, run, lacking, resources, dashboard };
};
module.exports.arrange = arrange;
