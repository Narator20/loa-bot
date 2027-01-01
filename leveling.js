// Levels 1-500, role rewards, a self-updating top 100 leaderboard and the member dashboard.
// XP is stored by user ID and never deleted, so leaving and rejoining keeps the level
const {
  SlashCommandBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, TextDisplayBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { live, idOf } = require('./ids.js');

const REWARDS = { 10: '1587203112060461086', 25: '1587203141546283200', 50: '1587203217996120154', 100: '1587203257019666597', 250: '1587203287302668330', 500: '1587203326909349969' };
for (const level of Object.keys(REWARDS)) REWARDS[level] = live(REWARDS[level]);
const MAX = 500, TOP = 100, PER_PAGE = 10, COOLDOWN = 60000;
const PAGES = TOP / PER_PAGE;

// Level n to n+1 costs 100 + 10n XP
const xpFor = level => 100 * level + 5 * level * (level - 1);
// XP per counted message: 10 up to level 1, then +2 for each level
const xpPerMessage = level => 10 + 2 * Math.max(0, level - 1);
function levelOf(xp) {
  let level = 0;
  while (level < MAX && xp >= xpFor(level + 1)) level++;
  return level;
}

module.exports = ({ client, data, save, config, commands, rankOf, HIGH_STAFF, BRAND, backdrop, invitedBy }) => {
  data.levels ||= {}; // { userId: { xp, last, text, left } }
  let dirty = false, changed = true;
  const channelId = () => idOf('levelsChannel');

  commands.push(
    new SlashCommandBuilder().setName('leaderboard').setDescription('Server leaderboards')
      .addSubcommand(s => s.setName('levels').setDescription('Top 100 by level')),
    new SlashCommandBuilder().setName('level').setDescription('Manage levels')
      .addSubcommand(s => s.setName('set').setDescription('Set the level of a member (High Staff)')
        .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption(o => o.setName('level').setDescription('0 to 500').setRequired(true).setMinValue(0).setMaxValue(MAX))));
  const names = new Set(['leaderboard', 'level']);

  const ranked = () => Object.entries(data.levels).filter(([, p]) => !p.left && p.xp > 0).sort((a, b) => b[1].xp - a[1].xp);
  const placeOf = userId => ranked().findIndex(([id]) => id === userId) + 1;

  // Keeps only the highest reward role the member has reached
  async function syncRoles(member) {
    const level = levelOf(data.levels[member.id]?.xp || 0);
    const reached = Object.keys(REWARDS).map(Number).filter(n => n <= level).pop();
    const want = REWARDS[reached];
    const remove = Object.values(REWARDS).filter(r => r !== want && member.roles.cache.has(r));
    if (remove.length) await member.roles.remove(remove, 'Level reward');
    if (want && !member.roles.cache.has(want)) await member.roles.add(want, `Reached level ${reached}`);
  }

  client.on('messageCreate', async m => {
    if (!m.guild || m.author.bot || m.webhookId || m.system || !m.member) return;
    if (data.tickets[m.channelId] || data.honeypots?.[m.channelId] || config.noXpChannels?.includes(m.channelId)) return;
    const text = m.content.trim().toLowerCase();
    if (text.length < 5 || /^[!/.?-]/.test(text)) return;
    const p = data.levels[m.author.id] ||= { xp: 0, last: 0 };
    delete p.left;
    if (Date.now() - p.last < COOLDOWN || p.text === text.slice(0, 100)) return;
    const before = levelOf(p.xp);
    if (before >= MAX) return;
    p.xp = Math.min(xpFor(MAX), p.xp + xpPerMessage(before));
    p.last = Date.now();
    p.text = text.slice(0, 100);
    dirty = changed = true;
    const level = levelOf(p.xp);
    if (level === before) return;
    save();
    update(); // new level: refresh the leaderboard right away
    await syncRoles(m.member).catch(e => console.error('Level role:', e.message));
    const target = config.levelUpChannel ? await client.channels.fetch(config.levelUpChannel).catch(() => null) : m.channel;
    const note = await target?.send({ content: `🎉 <@${m.author.id}> reached **level ${level}**!`, allowedMentions: { users: [m.author.id] } }).catch(() => null);
    if (!config.levelUpChannel) setTimeout(() => note?.delete().catch(() => {}), 8000);
  });

  client.on('guildMemberRemove', m => {
    if (!data.levels[m.id]) return;
    data.levels[m.id].left = true;
    changed = true;
    save();
  });
  client.on('guildMemberAdd', member => {
    if (!data.levels[member.id]) return;
    delete data.levels[member.id].left;
    changed = true;
    save();
    syncRoles(member).catch(e => console.error('Level role:', e.message));
  });

  // ---- drawing ----
  function painter(width, height) {
    const canvas = createCanvas(width, height);
    const c = canvas.getContext('2d');
    backdrop(c, width, height);
    const shape = (x, y, w, h, r, fill) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
    const text = (value, x, y, font, fill, max, align = 'left') => { c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(value, x, y, max); };
    const picture = async (user, x, y, size) => {
      const image = await loadImage(user?.displayAvatarURL({ extension: 'png', size: 128 }) || '').catch(() => null);
      if (!image) return shape(x, y, size, size, size / 2, '#3d1f05');
      c.save(); c.beginPath(); c.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); c.clip();
      c.drawImage(image, x, y, size, size); c.restore();
    };
    const bar = (x, y, w, xp) => {
      const level = levelOf(xp);
      const share = level >= MAX ? 1 : (xp - xpFor(level)) / (xpFor(level + 1) - xpFor(level));
      shape(x, y, w, 14, 7, '#3d1f05');
      if (share > 0) shape(x, y, Math.max(14, w * share), 14, 7, '#fbbf24');
    };
    return { canvas, shape, text, picture, bar };
  }
  const gallery = () => new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://levels.png'));

  async function board(page) {
    const all = ranked().slice(0, TOP);
    const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    page = Math.min(Math.max(page, 0), Math.min(pages, PAGES) - 1);
    const rows = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
    const users = await Promise.all(rows.map(([id]) => client.users.fetch(id).catch(() => null)));
    const { canvas, shape, text, picture, bar } = painter(1000, 140 + Math.max(1, rows.length) * 76);
    text(`${BRAND.toUpperCase()} LEVELS`, 500, 68, '44px Pop700', '#ffffff', 940, 'center');
    text(`Top ${TOP} · page ${page + 1} of ${Math.min(pages, PAGES)}`, 500, 108, '22px Pop700', '#fde68a', 940, 'center');
    if (!rows.length) text('No levels yet. Start chatting.', 500, 185, '24px Pop700', '#ffffff', 900, 'center');
    for (const [n, [id, p]] of rows.entries()) {
      const place = page * PER_PAGE + n + 1;
      const y = 130 + n * 76;
      const medal = ['#ffd21f', '#d1d5db', '#d97706'][place - 1];
      shape(30, y, 940, 68, 12, 'rgba(12,7,2,0.9)');
      shape(30, y, 82, 68, 12, medal || '#3d1f05');
      text(`#${place}`, 71, y + 44, '28px Pop700', medal ? '#160c02' : '#ffffff', 74, 'center');
      await picture(users[n], 126, y + 7, 54);
      text(users[n]?.username || id, 196, y + 43, '26px Pop700', '#ffffff', 330);
      bar(545, y + 41, 240, p.xp);
      text(`${p.xp.toLocaleString('en-US')} XP`, 665, y + 30, '17px Pop400', '#fde68a', 240, 'center');
      text(`LVL ${levelOf(p.xp)}`, 950, y + 45, '30px Pop700', '#fbbf24', 150, 'right');
    }
    const file = new AttachmentBuilder(await canvas.encode('png'), { name: 'levels.png' });
    return { file, page, pages: Math.min(pages, PAGES) };
  }

  // shared = the public message. Its buttons open a private copy, so people do not move each other's page
  async function boardView(page, shared) {
    const b = await board(page);
    const tag = shared ? 'open' : 'turn';
    const button = (id, label, disabled, style = ButtonStyle.Secondary) => new ButtonBuilder()
      .setCustomId(`lb:${tag}:${id}`).setLabel(label).setStyle(style).setDisabled(disabled);
    const buttons = shared
      ? [button('1:next', 'Next page', b.pages < 2), button('me', 'My rank', false, ButtonStyle.Primary)]
      : [button('0:first', 'First', b.page === 0), button(`${b.page - 1}:prev`, 'Previous', b.page === 0),
        button(`${b.page + 1}:next`, 'Next', b.page >= b.pages - 1), button(`${b.pages - 1}:last`, 'Last', b.page >= b.pages - 1),
        button('me', 'My rank', false, ButtonStyle.Primary)];
    const box = new ContainerBuilder().setAccentColor(0xfbbf24).addMediaGalleryComponents(gallery());
    if (shared) box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Updates automatically · <t:${Math.floor(Date.now() / 1000)}:R>`));
    box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
    return { components: [box], files: [b.file], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
  }

  async function button(i) {
    const [, mode, target] = i.customId.split(':');
    let page = Number(target);
    if (mode === 'open') await i.deferReply({ flags: MessageFlags.Ephemeral });
    else await i.deferUpdate();
    if (target === 'me') {
      const place = placeOf(i.user.id);
      if (!place || place > TOP) {
        const content = place ? `You are #${place}. Only the top ${TOP} are shown. Use /dashboard for your progress.` : 'You have no XP yet.';
        return mode === 'open' ? i.editReply(content) : i.followUp({ content, flags: MessageFlags.Ephemeral });
      }
      page = Math.floor((place - 1) / PER_PAGE);
    }
    return i.editReply({ ...await boardView(page), attachments: [] });
  }

  // Edits the public message when something changed, and posts it again if it was deleted
  let updating = false, again = false;
  async function update() {
    if (updating) { again = true; return; }
    updating = true;
    try {
      const channel = await client.channels.fetch(channelId());
      const old = data.leaderboardMessage && await channel.messages.fetch(data.leaderboardMessage).catch(() => null);
      if (old && !changed) return;
      changed = false;
      const payload = await boardView(0, true);
      if (old) await old.edit({ ...payload, attachments: [] });
      else {
        data.leaderboardMessage = (await channel.send(payload)).id;
        save();
      }
    } catch (e) {
      changed = true;
      console.error('Leaderboard:', e.message);
    } finally {
      updating = false;
      if (again) { again = false; update(); }
    }
  }
  client.once('clientReady', () => {
    update();
    setInterval(() => {
      if (dirty) { dirty = false; save(); }
      update();
    }, 60000);
  });

  // ---- commands ----
  async function command(i) {
    if (i.commandName === 'leaderboard') return i.editReply(await boardView(0));
    const user = i.options.getUser('user');
    const level = i.options.getInteger('level');
    if (user.bot) return i.editReply('Bots do not have levels.');
    if (user.id === i.user.id && rankOf(i.member) > 0) return i.editReply('You cannot set your own level.');
    const p = data.levels[user.id] ||= { xp: 0, last: 0 };
    p.xp = xpFor(level);
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (member) delete p.left;
    else p.left = true;
    changed = true;
    save();
    let problem = '';
    if (member) await syncRoles(member).catch(e => { problem = ` I could not change the reward role: ${e.message}`; });
    update();
    return i.editReply({ content: `<@${user.id}> is now level ${level}.${problem}`, allowedMentions: { parse: [] } });
  }

  // What a normal member sees on /dashboard: nothing about staff
  async function profile(i, user) {
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const xp = data.levels[user.id]?.xp || 0;
    const level = levelOf(xp);
    const place = placeOf(user.id);
    const { canvas, shape, text, picture, bar } = painter(1000, 420);
    await picture(user, 44, 44, 170);
    text(user.username, 250, 112, '54px Pop700', '#ffffff', 700);
    text(place ? `Rank #${place}` : 'Not ranked yet', 250, 165, '28px Pop700', '#fde68a', 700);
    bar(250, 195, 700, xp);
    text(level >= MAX ? 'Max level reached' : `${(xp - xpFor(level)).toLocaleString('en-US')} / ${(100 + 10 * level).toLocaleString('en-US')} XP to level ${level + 1}`, 250, 240, '20px Pop400', '#ffffff', 700);
    [['LEVEL', String(level)], ['TOTAL XP', xp.toLocaleString('en-US')], ['INVITES', String(invitedBy(user.id).stayed)]].forEach(([label, value], n) => {
      const x = 36 + n * 312;
      shape(x, 272, 304, 112, 16, 'rgba(12,7,2,0.9)');
      text(value, x + 152, 336, '46px Pop700', '#ffffff', 280, 'center');
      text(label, x + 152, 368, '18px Pop700', '#fbbf24', 280, 'center');
    });
    const next = Object.keys(REWARDS).map(Number).find(n => n > level);
    const lines = [
      member?.joinedTimestamp && `**Joined:** <t:${Math.floor(member.joinedTimestamp / 1000)}:D>`,
      `**Account created:** <t:${Math.floor(user.createdTimestamp / 1000)}:D>`,
      next ? `**Next role:** <@&${REWARDS[next]}> at level ${next}` : '**You have the top role.**',
    ].filter(Boolean).join('\n');
    const box = new ContainerBuilder().setAccentColor(0xfbbf24).addMediaGalleryComponents(gallery())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines));
    return i.editReply({
      components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
      files: [new AttachmentBuilder(await canvas.encode('png'), { name: 'levels.png' })],
    });
  }

  const summary = userId => ({ level: levelOf(data.levels[userId]?.xp || 0), place: placeOf(userId) });

  return { names, command, button, profile, summary, REWARDS, channelId };
};
