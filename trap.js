// /plant trap and /plant remove: anyone who is not staff and types in a trap channel gets softbanned
const { ContainerBuilder, MessageFlags } = require('discord.js');
const { idOf } = require('./ids.js');

module.exports = ({ client, data, save, config, card, banner, md, line, view, rankOf, BRAND, STYLE, dm, incident }) => {
  data.honeypots ||= {}; // { channelId: warningMessageId }
  data.trapCaught ||= 0;
  const busy = new Set(); // one softban per person, even if they spam
  const TRAP_LOG = idOf('trapLogs');

  // Honey jar look for the banner
  STYLE.honeypot = {
    edge: '#f59e0b', light: '#fbbf24', sky: '#5c3a05', step: '245,158,11',
    glyph: c => { c.roundRect(28, 36, 72, 80, 20); c.roundRect(36, 14, 56, 22, 6); c.moveTo(46, 62); c.lineTo(64, 78); c.lineTo(82, 62); },
  };

  async function warningView() {
    const file = await card({
      label: `${BRAND} security`, title: 'Honeypot', sub: 'Just read. Never type.',
      pill: 'ARMED', color: '#f59e0b', kind: 'honeypot', chips: ['DO NOT POST', 'INSTANT SOFTBAN'],
    });
    const box = new ContainerBuilder().setAccentColor(0xf59e0b)
      .addMediaGalleryComponents(banner())
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md('## 🍯 Do NOT send anything here\nThis channel is a trap for hacked accounts and scam bots.'))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md('**💸 "MrBeast is giving away $2,500!"**\n-# He is not. Post it here and you are gone.\n\n**🔨 What happens**\n-# Any message = softban, and your last 7 days of messages are deleted\n\n**🔑 Got caught?**\n-# Change your password, turn on 2FA, then rejoin'))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(`**🪤 Caught so far: ${data.trapCaught}**\n-# ${BRAND} security`));
    return view(box, file);
  }

  const fetchWarning = async (channelId, messageId) => {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    return messageId ? channel?.messages.fetch(messageId).catch(() => null) : null;
  };

  // Short message in the trap channel that deletes itself
  async function note(channel, content) {
    const sent = await channel.send({ content, allowedMentions: { parse: [] } }).catch(() => null);
    setTimeout(() => sent?.delete().catch(() => {}), 6000);
  }

  // Download attachments first, because the softban deletes the message
  const copyFiles = async m => (await Promise.all([...m.attachments.values()]
    .filter(a => a.size <= 8 * 1024 * 1024).slice(0, 3)
    .map(async a => {
      try {
        const res = await fetch(a.url);
        return res.ok ? { attachment: Buffer.from(await res.arrayBuffer()), name: a.name } : null;
      } catch { return null; }
    }))).filter(Boolean);

  async function logTrap(m, result, files) {
    try {
      const channel = await client.channels.fetch(TRAP_LOG);
      const text = (m.content || '(no text)').replace(/```/g, "'''").slice(0, 1400);
      await channel.send({
        content: `🪤 **Trap log**\n👤 <@${m.author.id}> \`${m.author.tag}\` \`${m.author.id}\`\n📍 <#${m.channelId}> · <t:${Math.floor(m.createdTimestamp / 1000)}:f>\n⚖️ **${result}**\n\`\`\`\n${text}\n\`\`\`${m.attachments.size ? `📎 ${m.attachments.size} attachment(s)` : ''}`,
        files, allowedMentions: { parse: [] },
      });
    } catch (e) {
      console.error('Trap log failed:', e.message);
    }
  }

  async function command(i) {
    const reply = content => i.editReply({ content, flags: MessageFlags.SuppressEmbeds });

    if (i.options.getSubcommand() === 'remove') {
      const traps = Object.entries(data.honeypots);
      if (!traps.length) return reply('There is no trap to remove.');
      data.honeypots = {};
      save();
      for (const [channelId, messageId] of traps) {
        const warning = await fetchWarning(channelId, messageId);
        await warning?.delete().catch(console.error);
      }
      return reply('The trap is removed.');
    }

    const channel = i.options.getChannel('channel');
    if (data.tickets[channel.id]) return reply('You cannot trap a ticket.');
    if (channel.id in data.honeypots) return reply(`${channel} is already a trap.`);
    const warning = await channel.send(await warningView());
    data.honeypots[channel.id] = warning.id;
    save();
    return reply(`The trap is now on in ${channel}.`);
  }

  client.on('messageCreate', async m => {
    if (!m.guild || m.author.bot || m.webhookId || m.system || !(m.channelId in data.honeypots)) return;
    if (busy.has(m.author.id)) return;
    busy.add(m.author.id);
    let files = [];
    try {
      const member = m.member || await m.guild.members.fetch(m.author.id).catch(() => null);
      if (member && (rankOf(member) < 99 || member.roles.cache.has(config.mainStaffRole))) {
        await m.delete().catch(console.error);
        return await note(m.channel, `<@${m.author.id}> you are staff, so you were not banned. The trap is working.`);
      }
      files = await copyFiles(m);
      if (member && !member.bannable) {
        await m.delete().catch(console.error);
        await logTrap(m, 'Not banned: check my permissions and role position', files);
        return await note(m.channel, 'I cannot ban this user. Give me Ban Members and move my role higher.');
      }
      // DM first, because after the ban the bot may not be able to reach them
      await dm(m.author, {
        heading: 'You were softbanned', pill: 'SOFTBANNED', color: '#f59e0b', reason: 'Trap channel',
        text: `You typed in the trap channel of ${m.guild.name}.\n\n**If your account was hacked:** change your password, turn on 2FA and remove unknown apps in Settings → Authorized Apps.\n\nYour recent messages were deleted. You can rejoin once your account is safe.`,
      });
      await m.guild.bans.create(m.author.id, { reason: 'Softban: typed in trap channel', deleteMessageSeconds: 7 * 86400 });
      await m.guild.bans.remove(m.author.id, 'Softban');
      data.trapCaught++;
      save();
      await logTrap(m, 'Softbanned', files);
      await incident(m.guild, { severity: 'medium', details: 'Posted in the trap channel and was softbanned. Possible hacked account.', user: m.author.id }).catch(console.error);
      const warning = await fetchWarning(m.channelId, data.honeypots[m.channelId]);
      await warning?.edit({ ...await warningView(), attachments: [] });
    } catch (e) {
      console.error(e);
      await logTrap(m, `Error: ${e.message}`, files);
      await note(m.channel, `Trap error: ${e.message}`);
    } finally {
      busy.delete(m.author.id);
    }
  });

  return { command };
};