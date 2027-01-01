const {
  ContainerBuilder, SectionBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder,
  StringSelectMenuBuilder, MessageFlags,
} = require('discord.js');
const { idOf } = require('./ids.js');

module.exports = ({ client, data, save, config, card, banner, md, line, view, button, BRAND, types, icons }) => {
  data.panels ||= {};
  data.closed ||= {};
  const forum = () => idOf('forumChannel');
  const suggestions = () => idOf('suggestionChannel');

  const website = () => config.website || 'https://mcctiers.us.ci/rankings/overall';

  const state = panel => panel === 'website' ? [website()] : panel === 'tickets' ? ['appeal'] : ['media', ...Object.keys(types).map(k => !!data.closed[k])];
  const OPEN = '🟢 Open';

  async function websiteView() {
    const box = new ContainerBuilder().setAccentColor(0xf97316)
      .addMediaGalleryComponents(banner())
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(`## 🏆 ${BRAND} rankings\nView the global rankings for cracked Minecraft PvP players.`))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md('**⚔️ Get ranked**\n· Take a tier test with one of our testers.\n\n**📈 Climb**\n· Tiers go from LT5 up to HT1.\n\n**💬 Wrong or missing tier?**\n· Open a **Support** ticket and include your tierlist nickname.'))
      .addSeparatorComponents(line())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('View rankings').setURL(website())))
      .addTextDisplayComponents(md(`-# ${BRAND}`));
    // No chips, so the banner shows the HT1 to LT5 tier strip
    return view(box, await card({ label: BRAND, title: 'Rankings', sub: 'See who is on top', pill: 'WEBSITE', color: '#fb923c' }));
  }

  async function render(panel, guildId) {
    if (panel === 'website') return websiteView();
    const link = (text, label, channelId) => new SectionBuilder()
      .addTextDisplayComponents(md(text))
      .setButtonAccessory(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label)
        .setURL(`https://discord.com/channels/${guildId}/${channelId}`));
    const tickets = panel === 'tickets';
    const box = new ContainerBuilder().setAccentColor(tickets ? 0xf97316 : 0xfacc15)
      .addMediaGalleryComponents(banner())
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(tickets
        ? `## 🎫 ${BRAND} tickets\nPick a category below. A private channel opens where our team helps you.`
        : `## 📝 ${BRAND} applications\nPick a role below. The bot sends you the questions in DMs.`))
      .addSeparatorComponents(line());

    if (tickets) {
      box.addTextDisplayComponents(md(
        `**💬 Support** · ${OPEN}\n-# Questions, reports and general help\n\n**🛡️ High Staff** · ${OPEN}\n-# Appeals and private matters\n\n**⚠️ Staff Report** · ${OPEN}\n-# Report a staff member to Regulators and High Staff`));
    } else {
      const info = { staff: 'Help moderate the server', tester: 'Run tier tests for players', screensharer: 'Check players during screenshares', media: 'Make videos or streams for us' };
      const marks = { staff: '👮', tester: '⚔️', screensharer: '🖥️', media: '🎬' };
      box.addTextDisplayComponents(md(Object.entries(types).map(([key, type]) =>
        `${marks[key] || '📝'} **${type.name}** · ${data.closed[key] ? '🔒 **Closed**' : OPEN}\n-# ${info[key] || 'Apply for this role'}`).join('\n\n')));
    }

    box.addSeparatorComponents(line())
      .addTextDisplayComponents(md('**💭 Not one of these?**'))
      .addSectionComponents(link('**ℹ️ Questions**\n-# Ask in the community forum', 'Help', forum()))
      .addSectionComponents(link('**❓ Common answers**\n-# Read the FAQ first', 'FAQ', idOf('faqChannel')))
      .addSectionComponents(link('**💡 Ideas**\n-# Share a suggestion', 'Suggestions', suggestions()))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(tickets
        ? `-# Please only open one ticket per problem · ${BRAND}`
        : `-# Make sure your DMs are open. Staff may open a private ticket with only you and them · ${BRAND}`));
    if (tickets) {
      box.addActionRowComponents(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('ticket:select').setPlaceholder('Open a ticket').addOptions(
          { label: 'Support', value: 'support', emoji: icons('💬'), description: 'Questions, reports and help' },
          { label: 'High Staff', value: 'high', emoji: icons('🛡️'), description: 'Appeals and private matters' },
          { label: 'Staff Report', value: 'report', emoji: icons('⚠️'), description: 'Report a staff member' },
          { label: 'Appeal', value: 'appeal', emoji: icons('📝'), description: 'Appeal a punishment' },
        )));
    }
    if (!tickets) {
      const options = Object.entries(types).filter(([key]) => !data.closed[key]).map(([key, type]) => ({
        label: type.name, value: key, emoji: icons({ staff: '👮', tester: '⚔️', screensharer: '🖥️', media: '🎬' }[key] || '📝'),
      }));
      box.addActionRowComponents(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('app:select').setDisabled(!options.length)
          .setPlaceholder(options.length ? 'Choose an application type' : 'All applications are closed')
          .addOptions(options.length ? options : [{ label: 'Closed', value: 'closed' }])));
    }
    return view(box, await card({
      label: BRAND, title: tickets ? 'Tickets' : 'Applications', pill: 'OPEN', color: tickets ? '#fb923c' : '#facc15',
      sub: tickets ? 'Pick a category and our team will help you' : 'Apply and answer in your DMs',
      chips: tickets ? ['PRIVATE CHANNEL', 'STAFF SUPPORT'] : undefined,
    }));
  }

  async function post(i, panel) {
    const message = await i.channel.send(await render(panel, i.guildId));
    data.panels[panel] = { guildId: i.guildId, channelId: i.channelId, messageId: message.id, sig: JSON.stringify(state(panel)) };
    save();
    return i.editReply('Panel posted.');
  }

  // Updates the counts and open/closed labels on posted panels
  async function refresh() {
    for (const [panel, p] of Object.entries(data.panels)) {
      const sig = JSON.stringify(state(panel));
      if (sig === p.sig) continue;
      const channel = await client.channels.fetch(p.channelId).catch(() => null);
      const message = await channel?.messages.fetch(p.messageId).catch(() => null);
      if (!message) continue;
      await message.edit({ ...await render(panel, p.guildId), attachments: [] });
      p.sig = sig;
      save();
    }
  }

  async function application(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'panel') return post(i, 'applications');
    const key = i.options.getString('type');
    data.closed[key] = sub === 'close';
    save();
    await refresh();
    return i.editReply({ content: `${types[key].name} is now ${sub === 'close' ? 'closed' : 'open'}.`, flags: MessageFlags.SuppressEmbeds });
  }

  return { post, refresh, application };
};
