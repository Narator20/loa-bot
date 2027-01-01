// Changelog, embed builder, role directory, banned clients, incidents, temporary ranks
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType,
  ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, PermissionFlagsBits, escapeMarkdown,
} = require('discord.js');
const { idOf } = require('./ids.js');

const DAY = 86400000;
const SEVERITY = { low: '#34d399', medium: '#fbbf24', high: '#f97316', critical: '#ef4444' };

module.exports = ({ client, data, save, config, commands, notice, send, rankOf, RANKS, HIGH_STAFF, BRAND, perms, icons, incidentChannel }) => {
  data.changelog ||= [];
  data.clients ||= {};
  data.incidents ||= [];
  data.tempRanks ||= {};
  data.staffSince ||= {};
  if (!data.clientsSeeded) {
    for (const [type, names] of Object.entries(require('./banned.js'))) {
      for (const name of names.split(', ')) data.clients[`c:${name.toLowerCase()}`] ||= { name, info: type, detection: '', at: Date.now() };
    }
    data.clientsSeeded = true;
    save();
  }
  const drafts = new Map(); // embed builder, one per person
  const stamp = (ms, f = 'd') => `<t:${Math.floor(ms / 1000)}:${f}>`;

  const cmd = (name, text) => new SlashCommandBuilder().setName(name).setDescription(text);
  const str = (s, name, text, max = 400, required = true) => s.addStringOption(o => o.setName(name).setDescription(text).setRequired(required).setMaxLength(max));
  const userOpt = (s, required = true) => s.addUserOption(o => o.setName('user').setDescription('User').setRequired(required));
  const sub = (c, name, text, build = s => s) => c.addSubcommand(s => build(s.setName(name).setDescription(text)));
  const choice = (s, name, text, values) => s.addStringOption(o => o.setName(name).setDescription(text).setRequired(true)
    .addChoices(...values.map(v => ({ name: v, value: v }))));

  const changelog = cmd('changelog', 'Bot and staff system updates');
  sub(changelog, 'add', 'Add an update (High Staff)', s => str(str(s, 'title', 'Short title', 100), 'changes', 'Separate lines with ;', 1500));
  sub(changelog, 'view', 'Recent updates');
  const clients = cmd('clients', 'Banned client database');
  sub(clients, 'search', 'Find a client', s => str(s, 'name', 'Name or part of it', 50));
  sub(clients, 'list', 'All banned clients, mods and cheats');
  sub(clients, 'add', 'Add or update (High Staff)', s => str(str(str(s, 'name', 'Client name', 50), 'info', 'What it is', 300), 'detection', 'Signs to look for', 500, false));
  sub(clients, 'remove', 'Remove (High Staff)', s => str(s, 'name', 'Exact name', 50));
  const incident = cmd('incident', 'Security incident reports');
  sub(incident, 'report', 'Record suspicious activity', s => str(userOpt(str(choice(s, 'severity', 'How serious', Object.keys(SEVERITY)), 'details', 'What happened', 800), false), 'evidence', 'Link', 300, false));
  sub(incident, 'list', 'Recent incidents');
  sub(incident, 'close', 'Mark as handled (High Staff)', s => str(s.addIntegerOption(o => o.setName('id').setDescription('Incident ID').setRequired(true)), 'outcome', 'What was done', 300));
  const temprank = cmd('temprank', 'Temporary staff ranks');
  sub(temprank, 'give', 'Give a rank for a set time', s => str(str(userOpt(s).addStringOption(o => o.setName('rank').setDescription('Rank').setRequired(true)
    .addChoices(...RANKS.slice(1).map(r => ({ name: r[0], value: r[1] })))), 'duration', 'e.g. 12h or 7d', 10), 'reason', 'Why', 300));
  sub(temprank, 'end', 'End it now', s => userOpt(s));
  sub(temprank, 'list', 'Active temporary ranks');
  const permissions = cmd('permissions', 'Which rank can use which command (owner)');
  sub(permissions, 'set', 'Set the lowest rank allowed', s => str(s, 'command', 'Command name without /', 32).addStringOption(o => o.setName('rank')
    .setDescription('Lowest rank').setRequired(true).addChoices(...RANKS.map(r => ({ name: r[0], value: r[1] })))));
  sub(permissions, 'reset', 'Back to the default', s => str(s, 'command', 'Command name without /', 32));
  sub(permissions, 'view', 'See all command ranks');
  const embed = cmd('embed', 'Build an announcement with menus');
  const roles = cmd('roles', 'Staff ranks and what they can do');
  const staffsince = userOpt(cmd('staffsince', 'Set when someone joined the staff'));
  str(staffsince, 'date', 'YYYY-MM-DD', 10);
  const list = [changelog, clients, incident, temprank, permissions, embed, roles, staffsince];
  commands.push(...list);
  const names = new Set(list.map(c => c.name));

  const reply = (i, content) => i.editReply({ content: content.slice(0, 1990), allowedMentions: { parse: [] } });

  function addChange(title, changes, by) {
    data.changelog.push({ title, changes, by, at: Date.now() });
    data.changelog = data.changelog.slice(-200);
    save();
  }

  // ---- incidents ----
  async function addIncident(guild, { severity, details, user, evidence, by }) {
    const entry = { id: (data.incidents.at(-1)?.id || 0) + 1, severity, details, user, evidence, by, at: Date.now(), open: true };
    data.incidents.push(entry);
    save();
    await send(guild, incidentChannel, await notice({
      heading: `Incident #${entry.id}`, icon: '⚠️', title: `${severity.toUpperCase()} incident`, pill: severity.toUpperCase(), color: SEVERITY[severity],
      text: [user && `**User:** <@${user}> \`${user}\``, `**Details:** ${escapeMarkdown(details)}`, evidence && `**Evidence:** ${evidence}`,
        `**Reported by:** ${by ? `<@${by}>` : 'Automatic'}`].filter(Boolean).join('\n'),
    }));
    return entry;
  }

  // ---- temporary ranks ----
  const staffRoleIds = () => [...RANKS.map(r => r[1]), config.mainStaffRole];
  async function endTemp(guild, userId) {
    const t = data.tempRanks[userId];
    if (!t) return false;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) {
      const keep = data.blacklist[userId] ? [] : t.previous;
      const remove = staffRoleIds().filter(r => member.roles.cache.has(r) && !keep.includes(r));
      if (remove.length) await member.roles.remove(remove, 'Temporary rank ended');
      const add = keep.filter(r => !member.roles.cache.has(r));
      if (add.length) await member.roles.add(add, 'Temporary rank ended');
    }
    delete data.tempRanks[userId];
    save();
    await client.users.fetch(userId).then(u => u.send(`⌛ Your temporary rank in ${guild.name} has ended.`)).catch(() => {});
    return true;
  }

  async function tempCommand(i, rank) {
    const action = i.options.getSubcommand();
    if (action === 'list') {
      return reply(i, Object.entries(data.tempRanks).map(([id, t]) => `<@${id}>: <@&${t.role}> until ${stamp(t.until, 'f')} (${t.reason})`).join('\n') || 'No temporary ranks.');
    }
    const user = i.options.getUser('user');
    const target = await i.guild.members.fetch(user.id).catch(() => null);
    if (!target || user.bot || user.id === i.user.id || user.id === i.guild.ownerId) return reply(i, 'You cannot use this on that user.');
    if (rank > 0 && rankOf(target) <= rank) return reply(i, 'You can only manage ranks below your own.');
    if (action === 'end') return reply(i, await endTemp(i.guild, user.id) ? 'Temporary rank ended.' : 'They have no temporary rank.');
    const role = i.options.getString('rank');
    const next = RANKS.findIndex(r => r[1] === role);
    const m = /^(\d+)\s*([hd])$/i.exec(i.options.getString('duration').trim());
    const ms = m ? m[1] * (m[2].toLowerCase() === 'h' ? 3600000 : DAY) : 0;
    if (!ms || ms > 90 * DAY) return reply(i, 'Use a duration like 12h or 7d (max 90d).');
    if (data.blacklist[user.id]) return reply(i, 'That user is staff blacklisted.');
    if (data.tempRanks[user.id]) return reply(i, 'They already have a temporary rank. End it first.');
    if (rank > 0 && next <= rank) return reply(i, 'You can only give ranks below your own.');
    if (next >= rankOf(target)) return reply(i, 'That is not higher than their current rank.');
    const add = [role, config.mainStaffRole, ...(next < HIGH_STAFF ? [config.highStaffRole] : [])].filter(r => !target.roles.cache.has(r));
    const previous = staffRoleIds().filter(r => target.roles.cache.has(r));
    await target.roles.add(add, `Temporary rank by ${i.user.tag}`);
    const until = Date.now() + ms;
    data.tempRanks[user.id] = { role, previous, until, by: i.user.id, reason: i.options.getString('reason') };
    save();
    await send(i.guild, idOf('staffUpdates'), {
      ...await notice({ target: user, heading: 'Temporary rank', icon: '🛡️', pill: RANKS[next][0], color: '#818cf8', by: i.user.username,
        text: `<@${user.id}> is **${RANKS[next][0]}** until ${stamp(until, 'f')}.\n**Reason:** ${data.tempRanks[user.id].reason}` }),
      allowedMentions: { users: [user.id] },
    });
    return reply(i, 'Temporary rank given.');
  }

  // ---- embed builder ----
  const hasContent = e => e.data.title || e.data.description || e.data.fields?.length || e.data.image;
  const builderView = d => ({
    content: '**Embed builder** · edit, then pick a channel to send it.',
    embeds: [hasContent(d.embed) ? d.embed : new EmbedBuilder().setDescription('*Empty. Press "Edit text".*')],
    components: [
      new ActionRowBuilder().addComponents([['text', 'Edit text', ButtonStyle.Primary], ['field', 'Add field', ButtonStyle.Secondary],
        ['clear', 'Clear fields', ButtonStyle.Secondary], ['cancel', 'Cancel', ButtonStyle.Danger]]
        .map(([id, label, style]) => new ButtonBuilder().setCustomId(`emb:${id}`).setLabel(label).setStyle(style))),
      new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('emb:send').setPlaceholder('Send to channel')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    ],
    allowedMentions: { parse: [] },
  });

  const modal = (id, title, fields) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(fields.map(([key, label, max, long, value]) => {
    const input = new TextInputBuilder().setCustomId(key).setLabel(label).setMaxLength(max).setRequired(false)
      .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short);
    if (value) input.setValue(value);
    return new ActionRowBuilder().addComponents(input);
  }));

  async function component(i) {
    const action = i.customId.split(':')[1];
    const d = drafts.get(i.user.id);
    const say = content => i.reply({ content, flags: MessageFlags.Ephemeral });
    if (!d || !perms.allows('embed', rankOf(i.member))) return say('This builder expired. Run /embed again.');
    if (action === 'text') {
      const e = d.embed.data;
      return i.showModal(modal('emb:savetext', 'Edit embed', [['title', 'Title', 256, false, e.title], ['description', 'Text', 4000, true, e.description],
        ['color', 'Color, like #f97316', 7, false, d.color], ['image', 'Image link (https)', 500, false, e.image?.url], ['footer', 'Footer', 200, false, e.footer?.text]]));
    }
    if (action === 'field') return i.showModal(modal('emb:savefield', 'Add field', [['name', 'Heading', 256], ['value', 'Text', 1024, true]]));
    if (action === 'cancel') {
      drafts.delete(i.user.id);
      return i.update({ content: 'Cancelled.', embeds: [], components: [] });
    }
    if (action === 'clear') d.embed.setFields();
    if (action === 'savetext') {
      const get = k => i.fields.getTextInputValue(k).trim();
      const color = get('color'), image = get('image');
      if (color && !/^#?[0-9a-f]{6}$/i.test(color)) return say('Use a color like #f97316.');
      if (image && !/^https:\/\/\S+$/.test(image)) return say('The image link must start with https://');
      d.color = color;
      d.embed.setTitle(get('title') || null).setDescription(get('description') || null).setImage(image || null)
        .setColor(color ? parseInt(color.replace('#', ''), 16) : 0xf97316).setFooter(get('footer') ? { text: get('footer') } : null);
    }
    if (action === 'savefield') {
      const name = i.fields.getTextInputValue('name').trim(), value = i.fields.getTextInputValue('value').trim();
      if (!name || !value) return say('A field needs a heading and text.');
      if ((d.embed.data.fields?.length || 0) >= 25) return say('An embed can have 25 fields.');
      d.embed.addFields({ name, value });
    }
    const length = JSON.stringify(d.embed.data).length;
    if (length > 6000) return say('The embed is too long for Discord. Shorten it.');
    if (action === 'send') {
      if (!hasContent(d.embed)) return say('Add some text first.');
      const channel = await i.guild.channels.fetch(i.values[0]);
      if (!channel.permissionsFor(i.member).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return say('You cannot post in that channel.');
      await channel.send({ embeds: [d.embed], allowedMentions: { parse: [] } });
      drafts.delete(i.user.id);
      return i.update({ content: `Sent to ${channel}.`, embeds: [], components: [] });
    }
    return i.update(builderView(d));
  }

  // ---- commands ----
  async function command(i, rank) {
    const { commandName: name, options: o, user } = i;
    const action = o.getSubcommand(false);
    const high = rank <= HIGH_STAFF;

    if (name === 'embed') {
      const d = { embed: new EmbedBuilder().setColor(0xf97316) };
      drafts.set(user.id, d);
      return i.editReply(builderView(d));
    }
    if (name === 'temprank') return tempCommand(i, rank);
    if (name === 'changelog') {
      if (action === 'view') return reply(i, icons(data.changelog.slice(-6).reverse()
        .map(c => `**${c.title}** · ${stamp(c.at)}\n${c.changes.split(';').map(x => `- ${x.trim()}`).join('\n')}`).join('\n\n') || 'No updates yet.'));
      if (!high) return reply(i, 'Only High Staff can add updates.');
      const title = o.getString('title'), changes = o.getString('changes');
      addChange(title, changes, user.username);
      const channel = config.changelogChannel ? await client.channels.fetch(config.changelogChannel) : i.channel;
      await channel.send(await notice({ heading: title, icon: '📝', title: 'Changelog', pill: 'UPDATE', color: '#fbbf24', by: user.username,
        text: changes.split(';').map(x => `- ${x.trim()}`).join('\n') }));
      return reply(i, 'Update saved and posted.');
    }
    if (name === 'clients') {
      const show = c => `**${escapeMarkdown(c.name)}**: ${c.info}${c.detection ? `\n-# Detection: ${c.detection}` : ''}`;
      const all = Object.values(data.clients);
      if (action === 'list') {
        const groups = {};
        for (const c of all) (groups[Object.hasOwn(require('./banned.js'), c.info) ? c.info : 'Added by staff'] ||= []).push(c.name);
        const text = Object.entries(groups).map(([type, list]) => `**${type}** (${list.length})\n${list.sort().join(', ')}`).join('\n\n');
        if (text.length <= 1900) return reply(i, text || 'The database is empty.');
        return i.editReply({ content: `${all.length} entries, full list attached.`, files: [{ attachment: Buffer.from(text), name: 'banned-list.txt' }] });
      }
      const value = o.getString('name').trim(), key = value.toLowerCase();
      if (action === 'search') return reply(i, all.filter(c => `${c.name} ${c.info} ${c.detection}`.toLowerCase().includes(key)).slice(0, 8).map(show).join('\n') || 'No match.');
      if (!high) return reply(i, 'Only High Staff can change the database.');
      if (action === 'remove') {
        if (!Object.hasOwn(data.clients, `c:${key}`)) return reply(i, 'No client with that name.');
        delete data.clients[`c:${key}`];
      } else data.clients[`c:${key}`] = { name: value, info: o.getString('info'), detection: o.getString('detection') || '', by: user.id, at: Date.now() };
      save();
      return reply(i, 'Database updated.');
    }
    if (name === 'incident') {
      if (action === 'report') {
        const entry = await addIncident(i.guild, { severity: o.getString('severity'), details: o.getString('details'), user: o.getUser('user')?.id, evidence: o.getString('evidence'), by: user.id });
        return reply(i, `Incident #${entry.id} recorded.`);
      }
      if (action === 'list') return reply(i, data.incidents.slice(-10).reverse()
        .map(x => `**#${x.id}** ${x.severity} · ${x.open ? 'Open' : `Closed: ${x.outcome}`} · ${stamp(x.at)} · ${x.details.slice(0, 80)}`).join('\n') || 'No incidents.');
      if (!high) return reply(i, 'Only High Staff can close incidents.');
      const found = data.incidents.find(x => x.id === o.getInteger('id'));
      if (!found) return reply(i, 'No incident with that ID.');
      Object.assign(found, { open: false, outcome: o.getString('outcome'), closedBy: user.id });
      save();
      return reply(i, `Incident #${found.id} closed.`);
    }
    if (name === 'permissions') {
      if (action === 'view') return reply(i, Object.keys(perms.DEFAULTS).map(k => {
        const n = perms.need(k);
        return `\`/${k}\` ${n == null ? 'everyone or role based' : RANKS[n]?.[0] || 'staff'}${perms.override(k) === undefined ? '' : ' *(changed)*'}`;
      }).join('\n'));
      const key = o.getString('command').replace('/', '').trim().toLowerCase();
      if (!Object.hasOwn(perms.DEFAULTS, key) || ['permissions', 'plant', 'solve', 'timezone', 'withdraw'].includes(key)) return reply(i, 'That command cannot be changed.');
      if (action === 'reset') delete data.perms[key];
      else data.perms[key] = o.getString('rank');
      addChange(`Permissions for /${key}`, action === 'reset' ? 'Reset to default' : `Lowest rank: ${RANKS.find(r => r[1] === data.perms[key])[0]}`, user.username);
      return reply(i, 'Saved.');
    }
    if (name === 'roles') {
      await i.guild.members.fetch().catch(() => {});
      const lines = RANKS.map(([rankName, id], n) => {
        const own = Object.keys(perms.DEFAULTS).filter(k => perms.need(k) === n).map(k => `/${k}`);
        return `**${rankName}** <@&${id}> · ${i.guild.roles.cache.get(id)?.members.size || 0} member(s)\n-# Adds: ${own.join(' ') || 'no new commands'}`;
      });
      return reply(i, `**Staff ranks, highest first**\n-# Each rank can also use everything listed under the ranks below it\n${lines.join('\n')}`);
    }
    const target = o.getUser('user'), date = Date.parse(`${o.getString('date')}T12:00:00Z`);
    if (!date || date > Date.now()) return reply(i, 'Use a past date as YYYY-MM-DD.');
    data.staffSince[target.id] = date;
    save();
    return reply(i, 'Saved.');
  }

  client.on('guildMemberAdd', m => {
    if (data.blacklist[m.id]) addIncident(m.guild, { severity: 'medium', details: 'A staff-blacklisted user rejoined.', user: m.id }).catch(console.error);
  });
  client.once('clientReady', () => setInterval(async () => {
    for (const [id, t] of Object.entries(data.tempRanks)) {
      if (t.until > Date.now()) continue;
      for (const guild of client.guilds.cache.values()) await endTemp(guild, id).catch(console.error);
    }
  }, 60000));

  return { names, command, component, addIncident, addChange };
};
