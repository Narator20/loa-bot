// /high ticket panel: players with LT3 or above can open a high test ticket for that gamemode
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType, PermissionFlagsBits, MessageFlags,
} = require('discord.js');
const { live } = require('./ids.js');

const VERIFIED_TESTER = live('1582389515052515400');
const CREATOR = '1405624691426853031';
const TIERS = ['HT1', 'LT1', 'HT2', 'LT2', 'HT3', 'LT3'];
const MODES = { // role ids in the same order as TIERS
  Sword: ['1582417780362448958', '1582417783818297445', '1582417789497643028', '1582417793293484183', '1582417796438950009', '1582417799656112280'],
  Axe: ['1582417817452548106', '1582417820447146037', '1582417825270734898', '1582417828433109093', '1582417831075643425', '1582417836117336184'],
  Vanilla: ['1582417853066518690', '1582417856446861423', '1582417859739525233', '1582417863786893474', '1582417866869706822', '1582417870372212806'],
  NethPot: ['1582417889267421345', '1582417894711754803', '1582417898616397925', '1582417901674303659', '1582417905214291968', '1582417909345685564'],
  Pot: ['1582417927557091548', '1582417930849882315', '1582417936910389378', '1582417940517757049', '1582417943722201158', '1582417946939236513'],
  UHC: ['1582417965700223079', '1582417968825110538', '1582417971974897765', '1582417975376609282', '1582417980967624978', '1582417984159350905'],
  SMP: ['1582418003956605089', '1582418010289737758', '1582418013129412644', '1582418016652763259', '1582418019899015218', '1582418023678214165'],
  Mace: ['1582418044188237855', '1582418049578041437', '1582418054439248013', '1582418057916194918', '1582418061238214780', '1582418064572416110'],
  SpearMace: ['1582418082121515100', '1582418085628084318', '1582418089255895060', '1582418097875321007', '1582418101071511585', '1582418104447664179'],
};

const CATEGORIES = {
  Sword: '1582418534133276682', Axe: '1582418538235297792', Vanilla: '1582418541460725830',
  NethPot: '1582418544178761880', Pot: '1582418547944988682', UHC: '1582418551606874273',
  SMP: '1582418556405157888', Mace: '1582418559714463755', SpearMace: '1582418562717327444',
};
for (const mode of Object.keys(MODES)) {
  MODES[mode] = MODES[mode].map(live);
  CATEGORIES[mode] = live(CATEGORIES[mode]);
}

module.exports = ({ client, data, save, config, notice, rankOf, RANKS, HIGH_STAFF, finishTicket, askClose, blocked, perms, applyLock, stats }) => {
  const opening = new Set();
  const tierOf = (member, mode) => TIERS[MODES[mode].findIndex(id => member.roles.cache.has(id))];
  const isHandler = member => !data.blacklist[member.id]
    && (rankOf(member) < 99 || member.roles.cache.has(VERIFIED_TESTER) || member.roles.cache.has(config.mainStaffRole));
  const button = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  const lockedRoles = () => [VERIFIED_TESTER, config.mainStaffRole];

  async function panel(i) {
    if (!perms.allows('high', rankOf(i.member))) return i.reply({ content: 'Only High Staff can post this panel.', flags: MessageFlags.Ephemeral });
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const menu = new StringSelectMenuBuilder().setCustomId('ht:select').setPlaceholder('Choose your gamemode')
      .addOptions(Object.keys(MODES).map(mode => ({ label: mode, value: mode, emoji: '⚔️', description: `Needs ${mode} LT3 or above` })));
    await i.channel.send(await notice({
      kind: 'hightest', heading: 'High tests', icon: '⚔️', title: 'High Test Tickets', pill: 'LT3+', color: '#fbbf24', sub: 'Pick your gamemode to open a ticket',
      text: 'You need **LT3 or above** in a gamemode to open a high test ticket for it.\nA verified tester or staff member will claim your ticket.',
      row: new ActionRowBuilder().addComponents(menu),
    }));
    return i.editReply('High test panel posted.');
  }

  async function view(guild, ticket) {
    const owner = await client.users.fetch(ticket.owner);
    const claimed = ticket.claimedBy;
    return notice({
      kind: 'hightest', target: owner, heading: `${ticket.mode} high test`, icon: '⚔️', title: owner.username, sub: `Current tier: ${ticket.tier}`,
      pill: claimed ? 'CLAIMED' : 'WAITING', color: claimed ? '#34d399' : '#fbbf24',
      text: `<@&${VERIFIED_TESTER}> <@&${config.mainStaffRole}> <@${ticket.owner}>\n**Gamemode:** ${ticket.mode} · **Tier:** ${ticket.tier}\n**Status:** ${claimed ? `Claimed by <@${claimed}>` : 'Waiting for a tester'}\n\nSend your Minecraft name, region and when you are free.`,
      row: new ActionRowBuilder().addComponents(
        claimed ? button('ht:unclaim', 'Unclaim', ButtonStyle.Secondary) : button('ht:claim', 'Claim', ButtonStyle.Success),
        button('ht:close', 'Close ticket', ButtonStyle.Danger)),
    });
  }

  async function open(i, mode) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const { guild, user, member } = i;
    const tier = tierOf(member, mode) || (user.id === CREATOR && 'LT3');
    if (!tier) return i.editReply(`You need ${mode} LT3 or above to open this ticket.`);
    const no = blocked(user.id);
    if (no) return i.editReply(no);
    const old = Object.entries(data.tickets).find(([, t]) => t.kind === 'hightest' && t.owner === user.id && t.mode === mode);
    if (old) return i.editReply(`You already have one: <#${old[0]}>`);
    const key = `${user.id}:${mode}`;
    if (opening.has(key)) return i.editReply('Your ticket is already being created.');
    opening.add(key);
    try {
      const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles];
      const roles = [...lockedRoles(), ...RANKS.slice(0, HIGH_STAFF + 1).map(r => r[1])].filter(r => guild.roles.cache.has(r));
      const channel = await guild.channels.create({
        name: `high-${mode}-${user.username}`.toLowerCase(),
        type: ChannelType.GuildText,
        parent: CATEGORIES[mode],
        permissionOverwrites: [
          { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...[user.id, client.user.id, ...roles].map(id => ({ id, allow })),
        ],
      });
      const ticket = data.tickets[channel.id] = { owner: user.id, kind: 'hightest', mode, tier, claimedBy: null, reason: `${mode} high test (${tier})` };
      save();
      await applyLock(channel, ticket);
      await channel.send({ ...await view(guild, ticket), allowedMentions: { roles: lockedRoles(), users: [user.id] } });
      return i.editReply(`Ticket created: ${channel}`);
    } finally {
      opening.delete(key);
    }
  }

  async function handle(i) {
    if (i.customId === 'ht:select') {
      await open(i, i.values[0]);
      return i.message.edit({ components: i.message.components }).catch(() => {}); // reset the dropdown
    }
    const say = content => i.reply({ content, flags: MessageFlags.Ephemeral });
    const ticket = data.tickets[i.channelId];
    if (!ticket) return say('This is not an open ticket.');
    const blockedByEscalation = ticket.escalated && rankOf(i.member) > HIGH_STAFF && i.user.id !== ticket.owner;
    if (blockedByEscalation) return say('This ticket was escalated to High Staff.');
    const { user, member, channel } = i;
    const action = i.customId.split(':')[1];

    if (action === 'close') {
      if (user.id !== ticket.owner && !isHandler(member)) return say('You cannot close this ticket.');
      return askClose(i);
    }

    const previous = ticket.claimedBy;
    if (action === 'claim') {
      if (!isHandler(member) || user.id === ticket.owner) return say('Only a verified tester or staff can claim this.');
      if (previous) return say(`Already claimed by <@${previous}>.`);
      ticket.claimedBy = user.id;
      stats.bump(user.id, 'claim');
    } else {
      if (previous !== user.id && rankOf(member) > HIGH_STAFF) return say('Only the claimer or High Staff can unclaim.');
      ticket.claimedBy = null;
    }
    save();
    await i.deferUpdate();
    if (!ticket.claimedBy && previous) await channel.permissionOverwrites.delete(previous);
    await applyLock(channel, ticket);
    await i.message.edit({ ...await view(i.guild, ticket), attachments: [] });
  }

  return { panel, handle, MODES, TIERS, CATEGORIES, VERIFIED_TESTER };
};
