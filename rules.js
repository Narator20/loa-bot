// /rules panel <type>: posts the community, screenshare or staff rules in this channel (High Staff)
const { SlashCommandBuilder, ContainerBuilder } = require('discord.js');
const { idOf } = require('./ids.js');

module.exports = ({ data, config, commands, card, banner, md, line, view, BRAND }) => {
  const TYPES = { community: 'Community', screenshare: 'Screenshare / PC check', staff: 'Staff' };

  commands.push(new SlashCommandBuilder().setName('rules').setDescription('Server rules')
    .addSubcommand(s => s.setName('panel').setDescription('Post a rules panel here')
      .addStringOption(o => o.setName('type').setDescription('Which rules').setRequired(true)
        .addChoices(...Object.entries(TYPES).map(([value, name]) => ({ name, value }))))));

  // Edit the text here. Each rule is [title, description]; numbering is automatic.
  // Discord allows 4000 characters of text in one panel.
  function content(type) {
    const tickets = data.panels?.tickets?.channelId ? `<#${data.panels.tickets.channelId}>` : 'a ticket';
    const help = `<#${idOf('forumChannel')}>`;
    const ideas = `<#${idOf('suggestionChannel')}>`;
    const faq = `<#${idOf('faqChannel')}>`;
    const loa = `<#${config.channels.request}>`;

    if (type === 'community') return {
      color: 0xf97316, pill: 'COMMUNITY', pillColor: '#fb923c', kind: 'support',
      sub: 'Read these before you chat or play', chips: ['BE RESPECTFUL', 'PLAY FAIR'],
      sections: [
        ['💬 Chat', [
          ['English in the main channels', 'Keep main channels in English so everyone and staff can follow.'],
          ['Be respectful', 'No harassment, hate speech, racism or personal attacks.'],
          ['No spam', 'No flooding, excessive caps, emoji spam or mass pings.'],
          ['No self-promotion', 'No ads for servers, apps or socials without staff permission.'],
          ['Keep it safe', 'No NSFW, gore or illegal content. Never share personal info.'],
        ]],
        ['⚔️ Fair play', [
          ['No cheating', 'Hacked clients, macros and unfair mods are not allowed.'],
          ['Honest tier tests', 'No boosting, throwing, buying or selling tiers, or testing on someone else’s account.'],
          ['No evading', 'Do not use alt accounts to get around a punishment or blacklist.'],
        ]],
        ['ℹ️ Help and staff', [
          ['Use the right place', `Help: ${tickets} · Ideas: ${ideas} · Questions: ${help} · FAQ: ${faq}`],
          ['Respect staff decisions', 'Do not argue in public. Appeal with an **Appeal** ticket.'],
        ]],
      ],
      footer: 'Staying here means you accept these rules and Discord’s Terms of Service.',
    };

    if (type === 'screenshare') return {
      color: 0xe11d48, pill: 'PC CHECK', pillColor: '#fda4af', kind: 'report',
      sub: 'What happens when staff check your PC', chips: ['STAY CONNECTED', 'TOUCH NOTHING'],
      sections: [
        ['⚠️ When you are asked', [
          ['Join right away', 'Join the voice channel and share your screen within **5 minutes**.'],
          ['Do not leave', 'Do not disconnect, restart or shut down until the check is finished.'],
          ['Touch nothing', 'Do not delete, rename, move or close anything unless the screensharer asks.'],
          ['No refusing or stalling', 'Refusing, leaving or wiping files can be punished like cheating.'],
          ['Admit early', 'Telling the truth before the check starts may reduce the punishment.'],
        ]],
        ['🛡️ Your privacy', [
          ['Only what is needed', 'Staff never open personal chats, photos or documents.'],
          ['Never give passwords', 'Staff will never ask for passwords, codes, tokens or payment details.'],
          ['Official staff only', `Only a screensharer or High Staff in a server ticket may check you. Report anyone else in ${tickets}.`],
        ]],
        ['📝 For screensharers', [
          ['Explain first', 'Say why you are checking and what you will open before you start.'],
          ['Record proof', 'Fill in the **SS checklist** in the ticket. No proof means no punishment.'],
          ['Keep it private', 'Never share anything you saw outside the case.'],
        ]],
      ],
      footer: 'Think the result is wrong? Open an Appeal ticket.',
    };

    return {
      color: 0x7c3aed, pill: 'STAFF ONLY', pillColor: '#f0abfc', kind: 'application',
      sub: 'The standard for everyone on the team', chips: ['LEAD BY EXAMPLE', 'STAY FAIR'],
      sections: [
        ['👮 Conduct', [
          ['Lead by example', 'Follow every community rule. Stay calm and polite, even when provoked.'],
          ['No power abuse', 'Never punish, test or check someone for personal reasons.'],
          ['Stay neutral', 'If a case involves you or a friend, hand it to someone else.'],
          ['Keep secrets', 'Staff chats, tickets, reports and evidence stay private.'],
          ['No bribes', 'Never accept money or gifts for tiers, roles or decisions.'],
        ]],
        ['🎫 Tickets and punishments', [
          ['Claim before helping', 'Do not reply in someone else’s claimed ticket. Claims end after 24 hours.'],
          ['Proof and reason', 'Every warn, mute or ban needs a clear reason and evidence.'],
          ['Ask when unsure', 'Ask a higher rank before you act. Do not undo another staff member’s action alone.'],
        ]],
        ['📅 Activity', [
          ['Be active', `If you will be away, request an LOA with \`/loa\` in ${loa}.`],
          ['Report problems', 'See staff breaking rules? Open a **Staff Report** ticket.'],
        ]],
      ],
      footer: '3 warns = 1 strike · 3 strikes = demotion by one rank.',
    };
  }

  async function render(type) {
    const rules = content(type);
    const box = new ContainerBuilder().setAccentColor(rules.color)
      .addMediaGalleryComponents(banner())
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(`## 📝 ${BRAND} ${type === 'screenshare' ? 'screenshare' : type} rules`));
    let number = 0;
    for (const [heading, list] of rules.sections) {
      box.addSeparatorComponents(line())
        .addTextDisplayComponents(md(`### ${heading}\n${list.map(([title, text]) => `**${++number}. ${title}**\n· ${text}`).join('\n\n')}`));
    }
    box.addSeparatorComponents(line())
      .addTextDisplayComponents(md(`-# ${rules.footer}\n-# ${BRAND}`));
    return view(box, await card({
      label: BRAND, title: `${type === 'screenshare' ? 'PC Check' : TYPES[type]} Rules`, sub: rules.sub,
      pill: rules.pill, color: rules.pillColor, chips: rules.chips, kind: rules.kind,
    }));
  }

  async function command(i) {
    await i.channel.send(await render(i.options.getString('type')));
    return i.editReply('Rules posted.');
  }

  return { command, render };
};
