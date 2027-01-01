// Claim-to-type lock, /priority and /escalate
const { SlashCommandBuilder, OverwriteType } = require('discord.js');

const LEVELS = { low: '🟢 Low', medium: '🟡 Medium', high: '🟠 High', urgent: '🔴 Urgent' };
const ORDER = Object.keys(LEVELS);

module.exports = ({ client, data, save, config, commands, notice, rankOf, HIGH_STAFF, CREATOR, highRoles, access, isTicketStaff, refresh }) => {
  const names = new Set(['priority', 'escalate']);
  commands.push(
    new SlashCommandBuilder().setName('priority').setDescription('Set the priority of this ticket')
      .addStringOption(o => o.setName('level').setDescription('Priority').setRequired(true)
        .addChoices(...ORDER.map(v => ({ name: LEVELS[v].slice(3), value: v })))),
    new SlashCommandBuilder().setName('escalate').setDescription('Send this ticket to higher management')
      .addStringOption(o => o.setName('reason').setDescription('Why').setRequired(true).setMaxLength(300)),
  );

  const priorityOf = t => t.priority || (['report', 'high'].includes(t.kind) ? 'high' : 'medium');
  const label = t => `${LEVELS[priorityOf(t)]}${t.escalated ? ' · ⏫ Escalated' : ''}`;

  // Staff roles can read but not write. Only the claimer writes (High Staff too, once claimed)
  async function applyLock(channel, ticket) {
    const high = new Set(highRoles());
    for (const o of [...channel.permissionOverwrites.cache.values()]) {
      if (o.type !== OverwriteType.Role || o.id === channel.guild.id) continue;
      const write = !!ticket.claimedBy && high.has(o.id) && !['high', 'appeal'].includes(ticket.kind);
      await channel.permissionOverwrites.edit(o.id, { SendMessages: write });
    }
    if (ticket.claimedBy) await channel.permissionOverwrites.edit(ticket.claimedBy, access);
  }

  async function escalate(i, ticket, rank) {
    const reason = i.options.getString('reason');
    const level = ticket.escalated || 0;
    if (level >= 2) return i.editReply('This ticket is already at the highest level.');
    if (level === 1 && rank > HIGH_STAFF) return i.editReply('Only High Staff can escalate it further.');
    const previous = ticket.claimedBy;
    ticket.escalated = level + 1;
    ticket.priority = level ? 'urgent' : ORDER[Math.max(2, ORDER.indexOf(priorityOf(ticket)))];
    let ping;
    if (!level) {
      ticket.claimedBy = ticket.claimedAt = null;
      save();
      const high = highRoles().filter(r => i.guild.roles.cache.has(r));
      for (const o of [...i.channel.permissionOverwrites.cache.values()]) {
        if (o.type === OverwriteType.Role && o.id !== i.guild.id && !high.includes(o.id))
          await i.channel.permissionOverwrites.edit(o.id, { ViewChannel: false, SendMessages: false });
      }
      for (const id of high) await i.channel.permissionOverwrites.edit(id, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false });
      if (previous && previous !== ticket.owner) await i.channel.permissionOverwrites.delete(previous).catch(console.error);
      await applyLock(i.channel, ticket);
      await refresh(i.channel, ticket);
      ping = { text: `<@&${config.highStaffRole}>`, mentions: { roles: [config.highStaffRole] } };
    } else {
      save();
      const users = [...new Set([i.guild.ownerId, CREATOR])];
      for (const id of users) await i.channel.permissionOverwrites.edit(id, access).catch(console.error);
      ticket.added = [...new Set([...(ticket.added || []), ...users])];
      save();
      ping = { text: users.map(id => `<@${id}>`).join(' '), mentions: { users } };
    }
    await i.channel.send({
      ...await notice({ heading: 'Ticket escalated', icon: '⚠️', pill: `LEVEL ${ticket.escalated}`, color: '#f43f5e', by: i.user.username,
        text: `${ping.text}\n**Reason:** ${reason}\n**Priority:** ${LEVELS[ticket.priority]}${level ? '' : '\nHigh Staff must claim it before replying.'}` }),
      allowedMentions: ping.mentions,
    });
    return i.editReply('Ticket escalated.');
  }

  async function command(i, rank) {
    const ticket = data.tickets[i.channelId];
    if (!ticket) return i.editReply('Use this inside a ticket.');
    if (ticket.kind === 'application') return i.editReply('This does not apply to application tickets.');
    if (!isTicketStaff(i.member, ticket.kind, ticket)) return i.editReply('Only staff for this ticket can do this.');
    if (i.commandName === 'escalate') return escalate(i, ticket, rank);
    ticket.priority = i.options.getString('level');
    delete ticket.freeReminded;
    save();
    await refresh(i.channel, ticket);
    const urgent = ticket.priority === 'urgent';
    await i.channel.send({
      ...await notice({ heading: 'Priority changed', icon: '🎫', pill: ticket.priority.toUpperCase(), color: urgent ? '#f43f5e' : '#fbbf24',
        by: i.user.username, text: `${urgent ? `<@&${config.highStaffRole}>\n` : ''}This ticket is now **${LEVELS[ticket.priority]}**.` }),
      allowedMentions: { roles: urgent ? [config.highStaffRole] : [] },
    });
    return i.editReply('Priority saved.');
  }

  // Locks tickets that were opened before this update
  client.once('clientReady', async () => {
    for (const [id, ticket] of Object.entries(data.tickets)) {
      const channel = await client.channels.fetch(id).catch(() => null);
      if (!channel) continue;
      if (ticket.kind === 'application' && !ticket.claimedBy) { ticket.claimedBy = ticket.reviewer; save(); }
      await applyLock(channel, ticket).catch(console.error);
    }
  });

  return { names, command, applyLock, priorityOf, label };
};
