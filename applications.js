const {
  ContainerBuilder, ActionRowBuilder, ButtonStyle, MessageFlags, FileBuilder,
  AttachmentBuilder, ChannelType, PermissionFlagsBits,
} = require('discord.js');
const { live, idOf } = require('./ids.js');

// Add more application types here: each one gets its own button on the panel (max 5)
const APPLICATIONS = {
  staff: {
    name: 'Staff Application',
    promote: true, // accepting gives the Helper rank
    questions: [
      ['The False Cheating Accusation', 'A highly respected player is accused of cheating during a tier test. The evidence appears convincing, but the accused player claims it was manipulated. The person reporting them is also a staff member. How would you investigate the situation, avoid bias, and reach a fair decision?'],
      ['The Staff Abuse Scenario', 'You discover that a higher-ranking staff member is abusing their permissions by threatening players, deleting criticism, and unfairly punishing people they dislike. They tell you to stay out of it because they outrank you. What exactly would you do, and how would you handle the possibility of retaliation?'],
      ['The Evidence Problem', 'A player submits a report containing screenshots and video clips accusing another player of breaking server rules. However, the evidence is incomplete, some context is missing, and the accused player denies everything. How would you determine whether the evidence is reliable enough to justify punishment?'],
      ['The Conflict of Interest', 'Your close friend is participating in a tier test. During the test, you notice that the tester is making several questionable decisions that could negatively affect your friend\'s result. How would you respond without showing favoritism, interfering unfairly, or damaging the integrity of the test?'],
      ['The Public Controversy', 'A popular player publicly accuses the staff team of manipulating tier placements. Their post starts gaining attention, and several members begin demanding explanations. You know that some of their complaints are valid, but others are exaggerated. How would you handle the situation while maintaining transparency and protecting the server\'s reputation?'],
      ['The Impossible Decision', 'Two staff members give you completely different accounts of the same incident. Both provide evidence, both have good reputations, and neither has a history of misconduct. You are responsible for deciding what happens next. Explain your investigation process and what you would do if you still couldn\'t determine who was telling the truth.'],
      ['The Manipulation Attempt', 'A player repeatedly asks you to give them a higher tier, claiming they deserve it because they are better than several currently ranked players. They offer to provide benefits to you in exchange for helping them. How would you handle the situation, and what steps would you take to prevent future attempts to manipulate the tierlist?'],
      ['The Staff Team Crisis', 'Several staff members become inactive at the same time. Reports are piling up, tier requests are being ignored, and members are becoming frustrated. You are one of the few active staff members, but you cannot handle everything alone. How would you prioritize the workload, communicate with members, and help restore normal staff operations?'],
      ['The Confidential Information Leak', 'You accidentally discover that a staff member has shared private staff discussions and confidential punishment information with regular members. They claim they only did it because they believed the community deserved to know. How would you investigate the leak, determine the appropriate consequences, and prevent similar incidents?'],
      ['The Ultimate Staff Integrity Test', 'Imagine that you have been a staff member for several months. You are respected, trusted, and have access to important permissions. However, you begin making mistakes, becoming inactive, and treating certain members unfairly. Nobody has officially reported you yet. What would you do to hold yourself accountable, regain the team\'s trust, and prove that you still deserve your position?'],
    ],
  },
};

const list = text => text.trim().split('\n').map(l => l.split(' | '));
const LEAD_FORENSIC = live('1582389511365730344');
const BOT_CREATOR = '1405624691426853031';

APPLICATIONS.tester = {
  name: 'Tester Application',
  intro: 'Answer all 10 questions in detail and explain your reasoning and actions. No generic answers like "I would contact High Staff" without why and when. Show fairness, patience, strong PvP knowledge and professionalism.',
  questions: list(`
The Biased Testing Scenario | You are testing a player who is your close friend. During the test, they perform significantly worse than expected, but they insist that you give them a higher tier because you know their actual skill level. What would you do, and how would you ensure your personal relationship does not influence the result?
The Tier Disagreement | You finish testing a player and determine that they deserve Tier 3. However, another experienced tester believes they deserve Tier 2 and strongly disagrees with your evaluation. Both of you have valid arguments. How would you resolve this disagreement without allowing personal opinions to affect the final result?
The Cheating Suspicion | During a tier test, you notice that your opponent consistently reacts unusually quickly and appears to have suspiciously accurate movements. However, you cannot identify any definitive evidence of cheating. Would you continue the test, pause it, or report the player? Explain your complete decision-making process.
The Unfair Advantage | You are assigned to test a player who has significantly higher ping than you. Their connection causes noticeable delays, inconsistent knockback, and occasional lag spikes. How would you ensure the test remains fair, and under what circumstances would you postpone or restart it?
The Score Manipulation | You are testing a player in a best-of-five format. The score is 2–2, and you realize that you accidentally counted one round incorrectly. Correcting the score would change the final result. What would you do, even if it meant delaying the test or disappointing the player?
The Difficult Opponent | You are assigned to test someone who constantly complains, argues about every death, accuses you of being unfair, and refuses to accept your decisions. How would you maintain professionalism, finish the test properly, and prevent the situation from escalating?
The Inconsistent Performance | A player performs exceptionally well during the first half of their test but significantly worse during the second half. Their performance is inconsistent, and you cannot confidently determine their actual skill level. How would you evaluate their placement without unfairly rewarding or punishing them for a few unusually good or bad rounds?
The Testing Protocol Violation | You discover that another tester has been skipping important testing procedures, changing kits without permission, giving players extra attempts, and recording incorrect results. This tester is more experienced and has a higher position than you. How would you handle the situation, and what evidence would you collect?
The Tier Manipulation Attempt | A player offers you money, Discord benefits, or an in-game reward in exchange for a better tier. They also threaten to report you to High Staff if you refuse. Explain exactly how you would respond, document the incident, and protect the integrity of the tierlist.
The Advanced Tester Evaluation | You are assigned to test two players. Player A consistently wins against average opponents but struggles against stronger players. Player B performs inconsistently against average opponents but manages to compete against highly skilled players. Both request the same tier. How would you evaluate their actual skill levels, what factors would influence your decision, and how would you justify the final placements?
`),
};

APPLICATIONS.screensharer = {
  name: 'Screensharer Application',
  role: live('1582389513299296259'), // Mod Forensic, given on accept
  reviewers: { roles: [LEAD_FORENSIC], users: [BOT_CREATOR] },
  intro: 'Answer all 15 questions with detailed technical explanations and investigation steps. Say what each artifact can and cannot prove, never treat one entry as proof of cheating, show Windows 10/11, Minecraft, Java and PC forensics knowledge, and explain how you avoid false accusations and protect privacy.',
  questions: list(`
Prefetch Investigation | During a screenshare, you discover that the Prefetch folder is completely empty. The player claims they have never disabled or cleared Prefetch. Explain how you would investigate whether Prefetch was disabled, manually cleared, or simply never generated. What additional evidence would you examine before reaching a conclusion?
Amcache Analysis | You discover an Amcache entry associated with a suspicious executable, but the player claims the file was never executed. How would you investigate the entry, what information can Amcache provide, and why should it not independently be considered proof of execution?
Shimcache Investigation | Explain what Shimcache (AppCompatCache) records, what information it can preserve about applications, and its limitations. How would you correlate it with other Windows artifacts to strengthen your findings?
BAM/DAM Investigation | You discover suspicious executable paths in the Background Activity Moderator (BAM) registry data. Explain what BAM records, how you would interpret its timestamps, and what additional artifacts you would inspect to determine whether the executable is relevant.
Renamed Executables | A player claims they never used a suspicious Minecraft utility. However, you find evidence suggesting that an executable may have been renamed before use. How would you investigate its original identity and possible execution history using multiple forensic artifacts?
Java Process Investigation | During an SS, you discover that Minecraft was launched through javaw.exe, but the player denies running any additional Java-based applications. How would you investigate potentially suspicious Java activity and distinguish legitimate Minecraft processes from unrelated applications?
Windows Event Logs | You discover that several Windows Event Logs appear to be missing or cleared. How would you determine whether logs were intentionally cleared, disabled, overwritten, or unavailable for another reason? What other evidence could help reconstruct the timeline?
USN Journal Investigation | Explain what the NTFS USN Journal is and how it can help identify file creation, deletion, renaming, and modification activity. What limitations should you consider when using it during a PC check?
Suspicious Process Investigation | A player opens Task Manager, and all visible processes appear normal. However, you suspect an unauthorized program may be running or may have been running previously. How would you investigate processes, execution history, file locations, and related evidence without relying solely on Task Manager?
File Signature and Hash Analysis | You discover an executable with a legitimate-looking filename and icon, but something seems suspicious. How would you examine its digital signature, file hash, metadata, and file origin? How would you distinguish a legitimate executable from a renamed or modified one?
SRUM Investigation | Explain what the System Resource Usage Monitor (SRUM) database stores and how it can assist in investigating application activity. What information can you potentially obtain, and what conclusions would be unreasonable to make from SRUM alone?
Defender History Investigation | Windows Defender has no visible recent detection history, but you suspect a potentially unwanted or malicious application was previously present. How would you investigate Defender-related records and determine whether the absence of detections is meaningful?
Deleted File Investigation | A player claims a suspicious application was downloaded accidentally and immediately deleted without being opened. What artifacts would you inspect to investigate the download, file existence, potential execution, and deletion timeline? How would you distinguish file presence from execution?
Evidence Correlation and False Positives | You discover suspicious information in Prefetch, Amcache, BAM, and the USN Journal. However, the timestamps do not perfectly match, and some artifacts may have been affected by normal Windows activity. How would you correlate these findings, establish a reliable timeline, and avoid falsely accusing an innocent player?
The Ultimate PC Checker Scenario | Prefetch is empty, several suspicious Amcache entries are present, BAM contains unusual executable paths, and a recently deleted executable appears in the evidence. The player claims everything is legitimate and refuses to explain. Describe your complete investigation: which artifacts you examine next, how you correlate and document findings, and what would justify escalating to High Staff.
`),
};

APPLICATIONS.media = {
  name: 'Media Application',
  intro: 'Short, honest answers are fine.',
  questions: list(`
About You | What is your Minecraft name, and which region are you in?
Your Channel | Send a link to your YouTube, TikTok or Twitch.
Audience | How many followers and average views do you have?
Content | What kind of videos or streams do you make?
Upload Schedule | How often do you post or stream?
Why Us | Why do you want to make content for this server?
Ideas | What is one video or stream idea you would make for us?
`),
};

module.exports = ({ client, data, save, config, card, banner, md, line, view, button, send, rankOf, HIGH_STAFF, BRAND, RANKS, applyRank, notice, check, onDrop, onSubmit }) => {
  data.applications ||= {};
  data.rejected ||= {}; // 'userId:type' -> when they were declined
  const COOLDOWN = 7 * 86400000;
  const REQUESTS = () => idOf('applicationRequests');
  const ACCEPTED = () => idOf('applicationAccepted');
  const DECLINED = () => idOf('applicationDeclined');
  const busy = new Set();

  const box = (color = 0x818cf8) => new ContainerBuilder().setAccentColor(color);
  const row = (...buttons) => new ActionRowBuilder().addComponents(buttons);
  // Same card look as strikes. The first line of text is "## icon Heading"
  const simple = (text, ...buttons) => {
    const [first, ...rest] = text.split('\n');
    const [, icon, ...words] = first.split(' ');
    return notice({ heading: words.join(' '), icon, title: BRAND, pill: 'APPLICATION', color: '#8b5cf6', text: rest.join('\n'), row: buttons.length ? row(...buttons) : undefined });
  };

  const question = app => {
    const type = APPLICATIONS[app.type];
    const [title, text] = type.questions[app.answers.length];
    return simple(
      `## 📝 ${type.name}\n${!app.answers.length && type.intro ? `-# ${type.intro}\n` : ''}**Question ${app.answers.length + 1}/${type.questions.length}: ${title}**\n${text}\n-# Answer in one message.`,
      button(`app:cancel:${app.id}`, 'Cancel application', ButtonStyle.Danger),
    );
  };

  // Request and result messages: card, short preview and the full answers as a file
  async function record(userId, app, { heading, pill, color, status, buttons }) {
    const user = await client.users.fetch(userId);
    const type = APPLICATIONS[app.type];
    const full = `${type.name} - ${user.tag} (${user.id})\n\n` + type.questions
      .map(([t, q], n) => `${n + 1}. ${t}\n${q}\n\nAnswer: ${app.answers[n]}\n`).join('\n');
    const max = Math.floor(2600 / type.questions.length); // Discord allows 4000 characters
    const preview = type.questions.map(([t], n) => {
      const a = app.answers[n];
      return `**${n + 1}. ${t}**\n${a.length > max ? `${a.slice(0, max)}…` : a}`;
    }).join('\n');
    const image = await card({
      label: type.name, title: user.username, sub: `${type.questions.length} answers`, pill, color,
      avatar: user.displayAvatarURL({ extension: 'png', size: 256 }),
    });
    const c = box(parseInt(color.slice(1), 16))
      .addMediaGalleryComponents(banner())
      .addTextDisplayComponents(md(`## 📝 ${heading}\n<@${userId}> ${status}`))
      .addSeparatorComponents(line())
      .addTextDisplayComponents(md(preview))
      .addFileComponents(new FileBuilder().setURL('attachment://application.txt'));
    if (buttons) c.addActionRowComponents(buttons);
    c.addTextDisplayComponents(md(buttons
      ? '-# In case of something, you can open a private ticket with only you and the applicant.'
      : `-# ${BRAND}`));
    const payload = view(c, image);
    payload.files.push(new AttachmentBuilder(Buffer.from(full, 'utf8'), { name: 'application.txt' }));
    return payload;
  }

  async function start(i, key) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!APPLICATIONS[key]) return i.editReply('That application no longer exists.');
    if (data.blacklist[i.user.id]) return i.editReply('You are staff blacklisted and cannot apply.');
    let app = data.applications[i.user.id];
    const missing = !app && check(i);
    if (missing) return i.editReply(missing);
    if (app && app.status !== 'answering') return i.editReply('Your application is already waiting for review.');
    const until = (data.rejected[`${i.user.id}:${key}`] || 0) + COOLDOWN;
    if (!app && until > Date.now() && i.user.id !== BOT_CREATOR)
      return i.editReply(`Your last application was declined. You can apply again <t:${Math.ceil(until / 1000)}:R>.`);
    if (!app && data.closed?.[key] && i.user.id !== BOT_CREATOR) return i.editReply('These applications are closed right now.');
    app ||= { id: Date.now().toString(36), type: key, guildId: i.guildId, status: 'answering', answers: [] };
    data.applications[i.user.id] = app;
    try {
      await i.user.send(await question(app)); // pressing Apply again resends the current question
    } catch {
      delete data.applications[i.user.id];
      return i.editReply('I cannot DM you. Turn on Direct Messages for this server and try again.');
    }
    save();
    return i.editReply('Check your DMs.');
  }

  // Why this reviewer cannot decide this application, or null if they can.
  // The website passes member = null for the owner, who logs in without a Discord account
  function denied(member, userId) {
    const app = data.applications[userId];
    if (!app || app.status !== 'pending') return 'This application is no longer pending.';
    if (!member) return null;
    const type = APPLICATIONS[app.type];
    const allowed = type.reviewers
      ? type.reviewers.users.includes(member.id) || type.reviewers.roles.some(r => member.roles.cache.has(r))
      : rankOf(member) <= HIGH_STAFF;
    if (!allowed || data.blacklist[member.id])
      return type.reviewers ? 'Only Lead Forensic or the bot creator can review this.' : 'Only High Staff can do this.';
    if (userId === member.id && member.id !== BOT_CREATOR) return 'You cannot review your own application.';
    return null;
  }

  // Accepts or declines. Used by the Discord buttons and the website, so both do the same thing.
  // Check denied() first. Returns notes about anything that needs attention
  async function decide(guild, member, userId, ok) {
    const app = data.applications[userId], type = APPLICATIONS[app.type], notes = [];
    const by = member ? member.user.username : 'Owner';
    app.status = 'deciding'; // stops a second click, here or on the other side
    try {
      await send(guild, ok ? ACCEPTED() : DECLINED(), {
        ...await record(userId, app, {
          heading: ok ? 'Application accepted' : 'Application declined', pill: ok ? 'ACCEPTED' : 'DECLINED',
          color: ok ? '#34d399' : '#f43f5e', status: `was ${ok ? 'accepted' : 'declined'} by ${member ? `<@${member.id}>` : 'the owner'}.`,
        }),
        allowedMentions: { users: [userId] },
      });
    } catch (e) {
      app.status = 'pending';
      throw e;
    }
    delete data.applications[userId];
    if (!ok) data.rejected[`${userId}:${app.type}`] = Date.now();
    save();
    try {
      if (app.messageId) await (await guild.channels.fetch(REQUESTS())).messages.delete(app.messageId);
    } catch (e) {
      if (e.code !== 10008) { // Unknown Message: already deleted
        console.error(e);
        notes.push('I could not delete the request message in Discord.');
      }
    }
    const user = await client.users.fetch(userId).catch(() => null);
    await user?.send(await simple(`## 🔔 Application ${ok ? 'accepted' : 'declined'}\nYour ${type.name} in ${guild.name} was ${ok ? 'accepted. Staff will contact you soon.' : 'declined. You can apply again in 7 days.'}`)).catch(() => {});
    if (ok && type.role) {
      try {
        const target = await guild.members.fetch(userId);
        await target.roles.add(type.role, `Application accepted by ${by}`);
      } catch (e) {
        console.error(e);
        notes.push(`Accepted, but I could not give the role ${guild.roles.cache.get(type.role)?.name || type.role}: ${e.message}`);
      }
    }
    if (!type.promote) return notes;
    try {
      if (!ok) {
        await send(guild, idOf('staffUpdates'), {
          ...await notice({ target: user, heading: 'Staff application declined', pill: 'DECLINED', color: '#f43f5e', text: `<@${userId}> was not accepted to the staff team.`, by }),
          allowedMentions: { users: [userId] },
        });
        return notes;
      }
      const target = await guild.members.fetch(userId);
      if (rankOf(target) !== 99) notes.push('They are already staff, so no role was changed.');
      else {
        const result = await applyRank(guild, target, 99, RANKS.length - 1, 'promote', by, 'Staff application accepted');
        if (result.error) notes.push(`Helper given, but the post failed: ${result.error}`);
      }
    } catch (e) {
      console.error(e);
      notes.push(`Could not finish: ${e.message}.${ok ? ' Use /promote by hand if needed.' : ''}`);
    }
    return notes;
  }

  async function review(i, action, userId) {
    const no = denied(i.member, userId);
    if (no) return i.reply({ content: no, flags: MessageFlags.Ephemeral });
    if (action === 'ticket') return openTicket(i, userId);
    data.applications[userId].messageId ||= i.message.id;
    const [, notes] = await Promise.all([i.deferUpdate(), decide(i.guild, i.member, userId, action === 'accept')]);
    for (const content of notes) await i.followUp({ content, flags: MessageFlags.Ephemeral });
  }

  // Private channel for just the reviewer and the applicant
  async function openTicket(i, userId) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const old = Object.entries(data.tickets).find(([, t]) => t.kind === 'application' && t.owner === userId && t.reviewer === i.user.id);
    if (old) return i.editReply(`You already have one: <#${old[0]}>`);
    const applicant = await i.guild.members.fetch(userId).catch(() => null);
    if (!applicant) return i.editReply('The applicant is no longer in the server.');
    const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles];
    const channel = await i.guild.channels.create({
      name: `apply-${applicant.user.username}`,
      type: ChannelType.GuildText,
      parent: idOf('ticketCategory'),
      permissionOverwrites: [
        { id: i.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        ...[userId, i.user.id, client.user.id].map(id => ({ id, allow })),
      ],
    });
    data.tickets[channel.id] = { owner: userId, kind: 'application', reviewer: i.user.id, claimedBy: i.user.id };
    save();
    await channel.send({
      ...await notice({
        kind: 'application', target: applicant.user, heading: 'Application ticket', icon: '📝', pill: 'PRIVATE', color: '#c084fc',
        sub: 'Only you and the reviewer', text: `<@${userId}> <@${i.user.id}>\nThis channel is about your application.`,
        row: row(button('ticket:close', 'Close ticket', ButtonStyle.Danger)),
      }),
      allowedMentions: { users: [userId, i.user.id] },
    });
    return i.editReply(`Ticket created: ${channel}`);
  }

  async function handleButton(i) {
    const [type, action, value] = i.customId.split(':');
    if (type === 'appr') return i.inGuild() ? review(i, action, value) : null;
    if (action === 'start') return start(i, value);
    if (action === 'select') return start(i, i.values[0]);
    const app = data.applications[i.user.id];
    if (!app || app.id !== value || app.status !== 'answering')
      return i.reply({ content: 'There is nothing to cancel.', flags: MessageFlags.Ephemeral });
    onDrop(app);
    delete data.applications[i.user.id];
    save();
    return i.reply(await simple('## ❌ Application cancelled\nYou can apply again from the panel.'));
  }

  // Reads answers in DMs
  client.on('messageCreate', async m => {
    if (m.guild || m.author.bot) return;
    const app = data.applications[m.author.id];
    if (!app || app.status !== 'answering' || busy.has(m.author.id)) return;
    busy.add(m.author.id);
    try {
      const answer = [m.content, ...m.attachments.map(a => a.url)].filter(Boolean).join('\n');
      if (!answer) return;
      app.answers.push(answer);
      if (app.answers.length < APPLICATIONS[app.type].questions.length) {
        save();
        await m.channel.send(await question(app));
        return;
      }
      app.status = 'pending';
      try {
        const guild = await client.guilds.fetch(app.guildId);
        app.flag = onSubmit(m.author.id, app);
        const request = await send(guild, REQUESTS(), await record(m.author.id, app, {
          heading: 'New application', pill: 'PENDING', color: '#f59e0b', status: `applied.${app.flag}`,
          buttons: row(
            button(`appr:accept:${m.author.id}`, 'Accept', ButtonStyle.Success),
            button(`appr:decline:${m.author.id}`, 'Decline', ButtonStyle.Danger),
            button(`appr:ticket:${m.author.id}`, 'Open ticket', ButtonStyle.Secondary),
          ),
        }));
        app.messageId = request.id;
      } catch (e) {
        app.status = 'answering';
        app.answers.pop();
        throw e;
      }
      save();
      await m.channel.send(await simple('## ✅ Application sent\nStaff will review it.\n-# In case of something, staff can open a private ticket with only you and them.'));
    } catch (e) {
      console.error(e);
      await m.channel.send('Something went wrong. Send that answer again.').catch(() => {});
    } finally {
      busy.delete(m.author.id);
    }
  });

  return { handleButton, types: APPLICATIONS, denied, decide };
};
