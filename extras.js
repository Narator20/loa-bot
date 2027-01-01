// /loacalendar (High Staff) and /poll (created by staff above Sr. Moderator, anyone can vote)
const {
  SlashCommandBuilder, ContainerBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MediaGalleryBuilder, MediaGalleryItemBuilder, TextDisplayBuilder, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const { createCanvas } = require('@napi-rs/canvas');
const { live } = require('./ids.js');

const DAY = 86400000;
const MEMBERS = live('1576540330050719805'); // pinged when a poll starts
const TZ = 4 * 3600000; // Georgian time
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

module.exports = ({ client, data, save, commands, notice, backdrop, rankOf, BRAND, perms }) => {
  data.loaHistory ||= {};
  data.polls ||= {};

  const calendarCmd = new SlashCommandBuilder().setName('loacalendar').setDescription('See who is on LOA this month')
    .addIntegerOption(o => o.setName('month').setDescription('Month number, 1-12').setMinValue(1).setMaxValue(12));
  const pollCmd = new SlashCommandBuilder().setName('poll').setDescription('Start a poll in this channel')
    .addStringOption(o => o.setName('question').setDescription('What to ask').setRequired(true).setMaxLength(200))
    .addStringOption(o => o.setName('option1').setDescription('First choice').setRequired(true).setMaxLength(60))
    .addStringOption(o => o.setName('option2').setDescription('Second choice').setRequired(true).setMaxLength(60));
  for (const n of [3, 4, 5]) pollCmd.addStringOption(o => o.setName(`option${n}`).setDescription('Another choice').setMaxLength(60));
  pollCmd.addIntegerOption(o => o.setName('hours').setDescription('How long it runs (default 24)').setMinValue(1).setMaxValue(336));
  commands.push(calendarCmd, pollCmd);

  // Remembers accepted LOAs, so ended ones still show on the calendar
  function record() {
    let changed = false;
    const live = new Set();
    for (const [user, l] of Object.entries(data.loas)) {
      if (l.status !== 'active') continue;
      const key = `${user}:${l.until}`;
      live.add(key);
      if (!data.loaHistory[key]) { data.loaHistory[key] = { user, from: l.until - l.days * DAY, until: l.until }; changed = true; }
    }
    for (const [key, h] of Object.entries(data.loaHistory)) {
      if (!live.has(key) && h.until > Date.now()) { h.until = Date.now(); changed = true; } // ended early
    }
    if (changed) save();
  }

  async function calendar(i) {
    record();
    const now = new Date(Date.now() + TZ);
    const year = now.getUTCFullYear();
    const month = (i.options.getInteger('month') || now.getUTCMonth() + 1) - 1;
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7; // Monday first
    const start = Date.UTC(year, month, 1) - TZ;
    const list = Object.values(data.loaHistory).filter(h => h.from < start + days * DAY && h.until > start);
    const names = {};
    for (const h of list) {
      names[h.user] ||= (await client.users.fetch(h.user).catch(() => null))?.username || h.user;
    }

    const rows = Math.ceil((offset + days) / 7);
    const canvas = createCanvas(1000, 170 + rows * 120);
    const c = canvas.getContext('2d');
    const text = (value, x, y, font, fill, max) => { c.font = font; c.fillStyle = fill; c.fillText(value, x, y, max); };
    backdrop(c, canvas.width, canvas.height);
    text(`${MONTHS[month]} ${year} · LOA calendar`, 38, 72, '38px Pop700', '#ffffff', 920);
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((d, n) => text(d, 44 + n * 133, 120, '20px Pop700', '#fbbf24'));
    for (let day = 1; day <= days; day++) {
      const at = offset + day - 1;
      const x = 34 + (at % 7) * 133, y = 134 + Math.floor(at / 7) * 120;
      const from = start + (day - 1) * DAY;
      const away = [...new Set(list.filter(h => h.from < from + DAY && h.until > from).map(h => names[h.user]))];
      c.fillStyle = away.length ? 'rgba(120,53,15,0.95)' : 'rgba(12,7,2,0.85)';
      c.beginPath(); c.roundRect(x, y, 127, 114, 10); c.fill();
      text(String(day), x + 9, y + 26, '19px Pop700', '#fde68a');
      away.slice(0, 3).forEach((name, n) => text(name, x + 9, y + 52 + n * 20, '14px Pop400', '#ffffff', 110));
      if (away.length > 3) text(`+${away.length - 3} more`, x + 9, y + 110, '13px Pop700', '#fbbf24');
    }
    const lines = list.map(h => `<@${h.user}>: <t:${Math.floor(h.from / 1000)}:d> to <t:${Math.floor(h.until / 1000)}:d>`);
    const box = new ContainerBuilder().setAccentColor(0xf97316)
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://calendar.png')))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${lines.join('\n').slice(0, 3000) || 'Nobody is on LOA this month.'}\n-# ${BRAND}`));
    return i.editReply({
      components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
      files: [new AttachmentBuilder(await canvas.encode('png'), { name: 'calendar.png' })],
    });
  }

  function render(p) {
    const votes = Object.values(p.votes);
    const lines = p.options.map((o, n) => {
      const count = votes.filter(v => v === n).length;
      const share = votes.length ? count / votes.length : 0;
      const bar = '█'.repeat(Math.round(share * 12)).padEnd(12, '░');
      return `**${n + 1}. ${o}**\n\`${bar}\` ${Math.round(share * 100)}% · ${count} vote${count === 1 ? '' : 's'}`;
    });
    const buttons = new ActionRowBuilder().addComponents(p.options.map((o, n) =>
      new ButtonBuilder().setCustomId(`poll:vote:${n}`).setLabel(`${n + 1}. ${o}`.slice(0, 80)).setStyle(ButtonStyle.Secondary)));
    return notice({
      heading: 'Poll', icon: '📝', title: p.closed ? 'Poll closed' : 'Cast your vote', pill: p.closed ? 'CLOSED' : 'OPEN',
      color: p.closed ? '#94a3b8' : '#fbbf24', sub: `${votes.length} votes`, by: p.by, row: p.closed ? undefined : buttons,
      text: `<@&${MEMBERS}>\n**${p.question}**\n\n${lines.join('\n')}\n\n${p.closed ? 'This poll has ended.' : `Ends <t:${Math.floor(p.ends / 1000)}:R>`}`,
    });
  }

  async function startPoll(i) {
    const o = i.options;
    const poll = {
      question: o.getString('question'), options: [1, 2, 3, 4, 5].map(n => o.getString(`option${n}`)).filter(Boolean),
      votes: {}, ends: Date.now() + (o.getInteger('hours') || 24) * 3600000, channelId: i.channelId, by: i.user.username,
    };
    const message = await i.channel.send({ ...await render(poll), allowedMentions: { roles: [MEMBERS] } });
    data.polls[message.id] = poll;
    save();
    return i.editReply('Poll posted.');
  }

  async function vote(i, n) {
    const poll = data.polls[i.message.id];
    if (!poll || poll.closed || Date.now() > poll.ends) return i.reply({ content: 'This poll has ended.', flags: MessageFlags.Ephemeral });
    poll.votes[i.user.id] = n; // voting again changes your choice
    save();
    await i.deferUpdate();
    await i.message.edit({ ...await render(poll), attachments: [] });
  }

  async function tick() {
    record();
    for (const [id, poll] of Object.entries(data.polls)) {
      if (poll.closed || poll.ends > Date.now()) continue;
      poll.closed = true;
      save();
      const channel = await client.channels.fetch(poll.channelId).catch(() => null);
      const message = await channel?.messages.fetch(id).catch(() => null);
      await message?.edit({ ...await render(poll), attachments: [] });
    }
  }
  client.once('clientReady', () => setInterval(() => tick().catch(console.error), 60000));

  function command(i, rank) {
    if (i.commandName === 'loacalendar') {
      return perms.allows('loacalendar', rank) ? calendar(i) : i.editReply('You do not have permission to see the calendar.');
    }
    return perms.allows('poll', rank) ? startPoll(i) : i.editReply('You do not have permission to start polls.');
  }

  return { command, vote };
};
