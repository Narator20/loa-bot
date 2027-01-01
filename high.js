// /high result: asks for the fights, then posts a result card. Drawing comes from highresult.js
const {
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ContainerBuilder,
  SeparatorBuilder, MessageFlags, escapeMarkdown,
} = require('discord.js');
const config = require('./config.json');

const MODES = ['Vanilla', 'UHC', 'Pot', 'NethOP', 'SMP', 'Sword', 'Axe', 'Mace', 'Spear', 'SpearMace'];
const CHANGE = { promoted: 'Promoted to', demoted: 'Demoted to', same: 'No change, stays' };

module.exports = deps => {
  const { client, data, banner, md, view, rankOf, BRAND, perms } = deps;
  const { parse, draw } = require('./highresult.js')({ ...deps, config });
  const drafts = new Map(); // keeps your text if there is a typo
  const allowed = i => perms.allows('high', rankOf(i.member)) && !data.blacklist[i.user.id];
  const deny = (i, content) => i.reply({ content, flags: MessageFlags.Ephemeral });

  const suggest = i => {
    const typed = i.options.getFocused().toLowerCase();
    return i.respond(MODES.filter(m => m.toLowerCase().includes(typed)).map(m => ({ name: m, value: m })));
  };

  async function command(i) {
    if (!allowed(i)) return deny(i, 'Only High Staff can post results.');
    const o = i.options;
    const player = o.getUser('user');
    const typed = (o.getString('gamemode') || '').toLowerCase();
    const mode = MODES.find(m => m.toLowerCase() === typed) || 'Overall';
    const draft = drafts.get(i.user.id) || {};
    const field = (id, label, style, max, value, placeholder) => {
      const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(true).setMaxLength(max);
      if (value) input.setValue(value);
      if (placeholder) input.setPlaceholder(placeholder);
      return new ActionRowBuilder().addComponents(input);
    };
    return i.showModal(new ModalBuilder().setTitle('High test result')
      .setCustomId(['high', player.id, mode, o.getString('tier'), o.getString('outcome'), o.getString('change')].join(':'))
      .addComponents(
        field('nick', 'Their Minecraft name', TextInputStyle.Short, 24, draft.nick),
        field('fights', 'Winner score loser, one fight per line', TextInputStyle.Paragraph, 3000, draft.fights,
          'HT3 Fights:\nSteve 4-0 Alex\nSteve 4-2 Notch (close)'),
      ));
  }

  async function submit(i) {
    if (!allowed(i)) return deny(i, 'Only High Staff can post results.');
    const [, userId, mode, tier, result, change] = i.customId.split(':');
    const nick = i.fields.getTextInputValue('nick').replace(/`/g, '').trim();
    const fights = i.fields.getTextInputValue('fights');
    drafts.set(i.user.id, { nick, fights });
    const { sections, error } = parse(fights, nick);
    if (error) return deny(i, `${error}\nRun /high result again, your text is still there.`);
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const outcome = result === 'passed' ? 'Passed' : 'Failed';
    const player = await client.users.fetch(userId);
    const file = await draw({ player, nick, mode, tier, outcome, evaluation: '', sections });
    const list = sections.map(s => `**${escapeMarkdown(s.title)}:**\n${s.fights.map(f =>
      `${f.won ? `Won ${f.a}-${f.b}` : `Lost ${f.b}-${f.a}`} vs. \`${f.won ? f.loser : f.winner}\`${f.note ? ` (${escapeMarkdown(f.note)})` : ''}`).join('\n')}`).join('\n\n');
    const box = new ContainerBuilder().setAccentColor(outcome === 'Passed' ? 0x34d399 : 0xf43f5e)
      .addMediaGalleryComponents(banner())
      .addTextDisplayComponents(md(`## ⚔️ ${escapeMarkdown(nick)} · ${outcome} ${mode}\n<@${userId}> · ${CHANGE[change]} **${tier}**`))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(md(list.slice(0, 3200)))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(md(`-# By ${i.user.username} · ${BRAND}`));

    const channel = config.highResults ? await client.channels.fetch(config.highResults) : i.channel;
    await channel.send({ ...view(box, file), allowedMentions: { users: [userId] } });
    drafts.delete(i.user.id);
    return i.editReply(`Result posted in ${channel}.`);
  }

  return { suggest, command, submit };
};
