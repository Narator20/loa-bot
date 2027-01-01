// /high result: tier test result with a square banner listing every fight
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const {
  SlashCommandBuilder, ContainerBuilder, AttachmentBuilder, MessageFlags, ModalBuilder,
  TextInputBuilder, TextInputStyle, ActionRowBuilder, escapeMarkdown,
} = require('discord.js');

// name: [normal emoji if no custom one exists, emoji names to look for]
const MODES = {
  Vanilla: ['💎', 'vanilla', 'crystal', 'cpvp'],
  UHC: ['❤️', 'uhc'],
  Pot: ['🧪', 'pot', 'potion', 'diapot'],
  NethOP: ['🔥', 'nethop', 'netherpot', 'nethpot', 'netheritepot'],
  SMP: ['🛡️', 'smp'],
  Sword: ['🗡️', 'sword'],
  Axe: ['🪓', 'axe'],
  Mace: ['🔨', 'mace'],
  Spear: ['🔱', 'spear'],
  SpearMace: ['⚒️', 'spearmace'],
};
const iconFile = mode => path.join(__dirname, 'icons', `${mode.toLowerCase()}.png`);
const TIERS = ['HT1', 'LT1', 'HT2', 'LT2', 'HT3', 'LT3', 'HT4', 'LT4', 'HT5', 'LT5'];
const MAX_FIGHTS = 30;
const MAX_SECTIONS = 4;

module.exports = ({ client, config, banner, md, line, view, backdrop, icons, rankOf, data, HIGH_STAFF, BRAND }) => {
  const drafts = new Map(); // keeps what you typed, so a typo does not lose the list
  const choices = list => list.map(v => ({ name: v, value: v }));
  const RESULT = [{ name: 'Passed', value: 'Passed' }, { name: 'Failed', value: 'Failed' }];

  const command = new SlashCommandBuilder().setName('high').setDescription('High tier commands')
    .addSubcommand(s => s.setName('result').setDescription('Post a tier test result')
      .addUserOption(o => o.setName('player').setDescription('Who was tested').setRequired(true))
      .addStringOption(o => o.setName('nickname').setDescription('Their Minecraft name').setRequired(true).setMaxLength(24))
      .addStringOption(o => o.setName('gamemode').setDescription('Gamemode').setRequired(true).addChoices(...choices(Object.keys(MODES))))
      .addStringOption(o => o.setName('tier').setDescription('Tier they tested for').setRequired(true).addChoices(...choices(TIERS)))
      .addStringOption(o => o.setName('outcome').setDescription('Did they get the tier?').setRequired(true).addChoices(...RESULT))
      .addStringOption(o => o.setName('evaluation').setDescription('Evaluation result').addChoices(...RESULT)));

  const allowed = i => rankOf(i.member) <= HIGH_STAFF && !data.blacklist[i.user.id];
  const deny = (i, content) => i.reply({ content, flags: MessageFlags.Ephemeral });

  // Step 1: the slash command opens a box for the fights
  async function open(i) {
    if (!allowed(i)) return deny(i, 'Only High Staff can post results.');
    const o = i.options;
    const player = o.getUser('player');
    const id = ['high', player.id, o.getString('gamemode'), o.getString('tier'), o.getString('outcome'),
      o.getString('evaluation') || '', o.getString('nickname').replace(/[|`]/g, '').trim()].join('|');
    const input = new TextInputBuilder().setCustomId('fights').setLabel('Winner score loser, one fight per line')
      .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(3000)
      .setPlaceholder('HT3 Fights:\nYuviHD 4-0 Sanitalkun\nYuviHD 4-0 Krrlir (ff at 2-0)\nLT3 Fights:\nYuviHD 4-0 zxlx');
    if (drafts.has(i.user.id)) input.setValue(drafts.get(i.user.id));
    return i.showModal(new ModalBuilder().setCustomId(id).setTitle('Fight results')
      .addComponents(new ActionRowBuilder().addComponents(input)));
  }

  // "HT3 Fights:" starts a section. "Winner 4-0 Loser (note)" is one fight
  function parse(text, nick) {
    const me = nick.toLowerCase();
    const sections = [];
    let count = 0;
    for (const raw of text.split('\n')) {
      const row = raw.replace(/`/g, '').trim();
      if (!row) continue;
      const m = /^(.+?)\s+(\d{1,2})\s*[-–:]\s*(\d{1,2})\s+([^(]+?)\s*(?:\((.*)\))?$/.exec(row);
      if (!m) {
        if (!row.endsWith(':')) return { error: `I cannot read this line: \`${row}\`\nUse \`Winner 4-0 Loser\`. Section titles end with \`:\`` };
        sections.push({ title: row.slice(0, -1).slice(0, 30), fights: [] });
        continue;
      }
      const [, winner, a, b, loser, note] = m;
      if (+a <= +b) return { error: `Write the winner first, with the higher score: \`${row}\`` };
      const won = winner.toLowerCase() === me;
      if (!won && loser.toLowerCase() !== me) return { error: `\`${nick}\` is not in this line: \`${row}\`` };
      if (winner.length > 24 || loser.length > 24) return { error: `That name is too long: \`${row}\`` };
      if (!sections.length) sections.push({ title: 'Fights', fights: [] });
      sections.at(-1).fights.push({ winner, loser, a: +a, b: +b, won, note: (note || '').slice(0, 40) });
      count++;
    }
    const filled = sections.filter(s => s.fights.length);
    if (!count) return { error: 'Add at least one fight.' };
    if (count > MAX_FIGHTS || filled.length > MAX_SECTIONS) return { error: `Maximum ${MAX_FIGHTS} fights and ${MAX_SECTIONS} sections.` };
    return { sections: filled };
  }

  // The emoji for the message text. Your icon file is uploaded to the bot once, as gm_<mode>.
  // config.gamemodeIcons can force another emoji by name or ID
  async function modeEmoji(mode) {
    const clean = n => n.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(mc|gm|tier)/, '');
    const app = await client.application.emojis.fetch().catch(() => null);
    const all = [...client.emojis.cache.values(), ...(app ? app.values() : [])];
    const forced = config.gamemodeIcons?.[mode];
    if (forced) return all.find(e => e.id === forced || e.name === forced);
    const file = iconFile(mode);
    if (!forced && app && fs.existsSync(file)) {
      const name = `gm_${mode.toLowerCase()}`;
      const own = app.find(e => e.name === name)
        || await client.application.emojis.create({ name, attachment: file }).catch(console.error);
      if (own) return own;
    }
    const [, ...names] = MODES[mode];
    return all.find(e => names.includes(clean(e.name || '')));
  }

  async function draw({ player, nick, mode, tier, outcome, evaluation, sections, emoji }) {
    const S = 1000; // square: same width and height, for any number of fights
    const canvas = createCanvas(S, S);
    const c = canvas.getContext('2d');
    const shape = (x, y, w, h, r, fill) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill(); };
    const text = (value, x, y, font, fill, max, align = 'left') => {
      c.font = font; c.fillStyle = fill; c.textAlign = align; c.fillText(value, x, y, max);
    };
    const picture = async (url, x, y, size) => {
      const image = url && await loadImage(url).catch(() => null);
      if (!image) return false;
      c.save(); c.beginPath(); c.roundRect(x, y, size, size, 12); c.clip();
      c.drawImage(image, x, y, size, size); c.restore();
      return true;
    };
    backdrop(c, S, S);

    // Header: player, result, gamemode
    const good = outcome === 'Passed';
    shape(34, 34, 212, 212, 22, '#fde047');
    shape(40, 40, 200, 200, 16, '#1c1005');
    await picture(player.displayAvatarURL({ extension: 'png', size: 256 }), 46, 46, 188);
    text(`${BRAND.toUpperCase()} · HIGH RESULT`, 276, 72, '20px Pop700', '#fbbf24', 480);
    text(nick, 276, 138, '54px Pop700', '#ffffff', 480);
    text(`${tier} ${mode}`, 276, 186, '32px Pop700', '#fde68a', 480);
    let left = 276;
    const pill = (label, fill) => {
      c.font = '18px Pop700';
      const w = c.measureText(label).width + 36;
      shape(left, 204, w, 40, 8, fill);
      text(label, left + 18, 231, '18px Pop700', '#160c02');
      left += w + 10;
    };
    pill(`${outcome.toUpperCase()} ${tier}`, good ? '#34d399' : '#f43f5e');
    if (evaluation) pill(`EVALUATION ${evaluation.toUpperCase()}`, evaluation === 'Passed' ? '#34d399' : '#f43f5e');
    shape(780, 34, 186, 212, 22, '#fde047');
    shape(786, 40, 174, 200, 16, '#1c1005');
    const own = fs.existsSync(iconFile(mode)) && !config.gamemodeIcons?.[mode];
    if (!await picture(own ? iconFile(mode) : emoji?.imageURL({ extension: 'png', size: 128 }), 813, 56, 120))
      text(mode, 873, 128, '32px Pop700', '#fde047', 150, 'center');
    text(mode.toUpperCase(), 873, 220, '22px Pop700', '#ffffff', 160, 'center');

    // Totals
    const fights = sections.flatMap(s => s.fights);
    const wins = fights.filter(f => f.won).length;
    const rounds = fights.reduce(([mine, theirs], f) => f.won ? [mine + f.a, theirs + f.b] : [mine + f.b, theirs + f.a], [0, 0]);
    [`WINS  ${wins}`, `LOSSES  ${fights.length - wins}`, `ROUNDS  ${rounds.join(' - ')}`].forEach((label, n) => {
      const x = 34 + n * 314;
      shape(x, 266, 304, 48, 9, '#fde047');
      shape(x + 2, 268, 300, 44, 7, '#140b04');
      text(label, x + 152, 298, '21px Pop700', '#ffffff', 280, 'center');
    });

    // Fight list: one column for short lists, two for long ones
    const items = sections.flatMap(s => [{ title: s.title }, ...s.fights]);
    const columns = items.length > 12 ? 2 : 1;
    const rows = Math.ceil(items.length / columns);
    const step = Math.min(78, 616 / rows);
    const top = 330 + (616 - rows * step) / 2; // short lists sit in the middle
    const width = columns === 1 ? 932 : 461;
    // One column: rows are only as wide as the longest name and note need
    const widest = (values, font) => { c.font = font; return Math.max(0, ...values.map(v => c.measureText(v).width)); };
    const noteSpace = columns === 1 ? Math.min(150, widest(fights.map(f => f.note), '14px Pop400')) : 0;
    const nameSpace = widest(fights.flatMap(f => [f.winner, f.loser]), `${Math.round(Math.min(24, (step - 4) * 0.52))}px Pop700`);
    const fit = 2 * (48 + nameSpace + 20 + (noteSpace && noteSpace + 16));
    const narrow = Math.min(width, Math.max(420, fit));
    items.forEach((item, n) => {
      const width = columns === 1 ? narrow : 461;
      const x = columns === 1 ? (S - width) / 2 : 34 + Math.floor(n / rows) * (width + 10);
      const y = top + (n % rows) * step;
      const h = step - 4;
      const size = Math.round(Math.min(24, h * 0.52));
      const base = y + h / 2 + size * 0.36;
      if (item.title) return text(item.title.toUpperCase(), x + 4, base, `${size}px Pop700`, '#fbbf24', width - 8);
      shape(x, y, width, h, 8, 'rgba(12,7,2,0.88)');
      shape(x, y, 7, h, 3, item.won ? '#34d399' : '#f43f5e');
      const mid = x + width / 2;
      const name = width / 2 - 62 - (noteSpace && noteSpace + 12);
      text(item.winner, mid - 48, base, `${size}px Pop700`, '#ffffff', name, 'right');
      shape(mid - 38, y + 3, 76, h - 6, 6, item.won ? '#34d399' : '#f43f5e');
      text(`${item.a} - ${item.b}`, mid, base, `${size}px Pop700`, '#160c02', 68, 'center');
      text(item.loser, mid + 48, base, `${size}px Pop400`, '#a8a29e', name, 'left');
      if (item.note && columns === 1) text(item.note, x + width - 12, base, '14px Pop400', '#fde68a', 150, 'right');
    });
    shape(390, 954, 220, 30, 8, '#140b04');
    text('Winner on the left', S / 2, 975, '18px Pop700', '#fde68a', 400, 'center');
    return new AttachmentBuilder(await canvas.encode('png'), { name: 'card.png' });
  }

  // Step 2: build and post the result
  async function submit(i) {
    if (!allowed(i)) return deny(i, 'Only High Staff can post results.');
    const [, userId, mode, tier, outcome, evaluation, nick] = i.customId.split('|');
    const typed = i.fields.getTextInputValue('fights');
    drafts.set(i.user.id, typed);
    const { sections, error } = parse(typed, nick);
    if (error) return deny(i, `${error}\nRun /high result again, your text is still there.`);
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const player = await client.users.fetch(userId);
    const emoji = await modeEmoji(mode);
    const icon = emoji ? `${emoji}` : MODES[mode][0];
    const file = await draw({ player, nick, mode, tier, outcome, evaluation, sections, emoji });
    const list = sections.map(s => `**${escapeMarkdown(s.title)}:**\n${s.fights.map(f =>
      `${f.won ? `Won ${f.a}-${f.b}` : `Lost ${f.b}-${f.a}`} vs. \`${f.won ? f.loser : f.winner}\`${f.note ? ` (${escapeMarkdown(f.note)})` : ''}`).join('\n')}`).join('\n\n');
    const box = new ContainerBuilder().setAccentColor(outcome === 'Passed' ? 0x34d399 : 0xf43f5e)
      .addMediaGalleryComponents(banner())
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(`## ${icon} ${escapeMarkdown(nick)} · ${outcome} ${tier} ${mode}\n<@${userId}> - ${escapeMarkdown(nick)} - Has ${outcome} ${tier} ${mode}${evaluation ? `\n${evaluation} Evaluation` : ''}`))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(list))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(`-# By ${i.user.username} · ${BRAND}`));

    const channel = config.highResults ? await client.channels.fetch(config.highResults) : i.channel;
    await channel.send({ ...view(box, file), allowedMentions: { users: [userId] } });
    drafts.delete(i.user.id);
    return i.editReply(`Result posted in ${channel}.`);
  }

  return { data: command, open, submit, parse, draw };
};
