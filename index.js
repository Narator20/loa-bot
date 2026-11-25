require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const {
  Client,
  GatewayIntentBits,
  Events,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField
} = require("discord.js");

const config = require("./config.json");
const TOKEN = process.env.DISCORD_TOKEN;
const DATA_FILE = path.join(__dirname, "data.json");

if (!TOKEN) {
  console.error("Missing DISCORD_TOKEN. Create a .env file and add your bot token.");
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) return { requests: {} };
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return parsed && parsed.requests ? parsed : { requests: {} };
  } catch (error) {
    console.error("Could not read data.json:", error);
    return { requests: {} };
  }
}

let db = loadData();

function saveData() {
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db, null, 2));
  fs.renameSync(tempFile, DATA_FILE);
}

function getRank(member) {
  const matches = Object.entries(config.roles.ranks)
    .filter(([, rank]) => member.roles.cache.has(rank.id));

  if (!matches.length) return null;

  // If a member has multiple listed rank roles, the role with the largest
  // allowance applies. Owner (null maxDays) is unlimited.
  matches.sort((a, b) => {
    const aDays = a[1].maxDays === null ? Infinity : a[1].maxDays;
    const bDays = b[1].maxDays === null ? Infinity : b[1].maxDays;
    return bDays - aDays;
  });

  return { name: matches[0][0], ...matches[0][1] };
}

function hasActiveRequest(userId) {
  const now = Date.now();
  return Object.values(db.requests).some(req =>
    req.userId === userId &&
    (req.status === "pending" ||
     (req.status === "approved" && (req.expiresAt === null || req.expiresAt > now)))
  );
}

function formatDuration(days) {
  return days === 1 ? "1 day" : `${days} days`;
}

function requestEmbed(req, status = "PENDING") {
  const embed = new EmbedBuilder()
    .setTitle(`LOA Request — ${status}`)
    .setColor(status === "APPROVED" ? 0x2ecc71 : status === "DECLINED" ? 0xe74c3c : 0xf1c40f)
    .addFields(
      { name: "Member", value: `<@${req.userId}>`, inline: true },
      { name: "Rank", value: req.rankName, inline: true },
      { name: "Duration", value: req.days === null ? "No limit (Owner)" : formatDuration(req.days), inline: true },
      { name: "Reason", value: req.reason, inline: false },
      { name: "Request ID", value: `\`${req.id}\``, inline: true }
    )
    .setTimestamp(new Date(req.createdAt));

  if (req.reviewedBy) {
    embed.addFields({ name: status === "APPROVED" ? "Accepted by" : "Declined by", value: `<@${req.reviewedBy}>`, inline: true });
  }
  if (req.expiresAt) {
    embed.addFields({ name: "LOA ends", value: `<t:${Math.floor(req.expiresAt / 1000)}:F>`, inline: true });
  }
  if (req.declineReason) {
    embed.addFields({ name: "Decline reason", value: req.declineReason, inline: false });
  }
  return embed;
}

function reviewButtons(id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`loa_accept:${id}`)
      .setLabel("Accept")
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`loa_decline:${id}`)
      .setLabel("Decline")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

async function getTextChannel(guild, id) {
  const channel = await guild.channels.fetch(id).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.send) return null;
  return channel;
}

async function sendResolvedCopy(guild, req, status) {
  const channelId = status === "APPROVED" ? config.channels.accepted : config.channels.declined;
  const channel = await getTextChannel(guild, channelId);
  if (!channel) {
    console.error(`Could not find ${status} channel ${channelId}`);
    return;
  }
  await channel.send({ embeds: [requestEmbed(req, status)] });
}

async function disablePendingMessage(guild, req, status) {
  if (!req.pendingChannelId || !req.pendingMessageId) return;
  const channel = await getTextChannel(guild, req.pendingChannelId);
  if (!channel) return;
  const message = await channel.messages.fetch(req.pendingMessageId).catch(() => null);
  if (!message) return;
  await message.edit({
    embeds: [requestEmbed(req, status)],
    components: [reviewButtons(req.id, true)]
  }).catch(console.error);
}

async function handleApproval(interaction, approve) {
  const reviewer = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  if (!reviewer || !reviewer.roles.cache.has(config.roles.highStaff)) {
    return interaction.reply({ content: "You are not allowed to review LOA requests.", ephemeral: true });
  }

  const id = interaction.customId.split(":")[1];
  const req = db.requests[id];
  if (!req) return interaction.reply({ content: "This LOA request could not be found.", ephemeral: true });
  if (req.status !== "pending") {
    return interaction.reply({ content: "This request has already been reviewed.", ephemeral: true });
  }

  const guild = interaction.guild;
  const member = await guild.members.fetch(req.userId).catch(() => null);

  if (approve) {
    if (!member) {
      return interaction.reply({ content: "The member is no longer in this server, so the request cannot be approved.", ephemeral: true });
    }

    const loaRole = await guild.roles.fetch(config.roles.loa).catch(() => null);
    if (!loaRole) {
      return interaction.reply({ content: "The configured LOA role was not found. Check config.json.", ephemeral: true });
    }

    try {
      await member.roles.add(loaRole, `LOA request ${id} approved by ${interaction.user.tag}`);
    } catch (error) {
      console.error("Could not add LOA role:", error);
      return interaction.reply({
        content: "I could not give the LOA role. Check that my bot role is above the LOA role and has Manage Roles permission.",
        ephemeral: true
      });
    }

    req.status = "approved";
    req.reviewedBy = interaction.user.id;
    req.reviewedAt = Date.now();
    req.expiresAt = req.days === null ? null : Date.now() + req.days * 24 * 60 * 60 * 1000;
    saveData();

    await interaction.update({
      embeds: [requestEmbed(req, "APPROVED")],
      components: [reviewButtons(id, true)]
    });
    await sendResolvedCopy(guild, req, "APPROVED");
    if (req.expiresAt) {
      await interaction.followUp({
        content: `Accepted. <@${req.userId}> received the LOA role for ${formatDuration(req.days)}.`,
        ephemeral: true
      }).catch(() => {});
    } else {
      await interaction.followUp({
        content: `Accepted. <@${req.userId}> received the LOA role with no automatic expiry.`,
        ephemeral: true
      }).catch(() => {});
    }
  } else {
    const modal = new ModalBuilder()
      .setCustomId(`loa_decline_reason:${id}`)
      .setTitle("Decline LOA request");

    const reasonInput = new TextInputBuilder()
      .setCustomId("decline_reason")
      .setLabel("Reason for declining")
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setMaxLength(500)
      .setPlaceholder("Explain why this LOA request is declined.");

    modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
    await interaction.showModal(modal);
  }
}

async function expireRequests() {
  for (const req of Object.values(db.requests)) {
    if (req.status !== "approved" || !req.expiresAt || req.expiresAt > Date.now()) continue;

    const guild = await client.guilds.fetch(req.guildId).catch(() => null);
    if (guild) {
      const member = await guild.members.fetch(req.userId).catch(() => null);
      if (member && member.roles.cache.has(config.roles.loa)) {
        await member.roles.remove(config.roles.loa, `LOA request ${req.id} expired`).catch(console.error);
      }
      const channel = await getTextChannel(guild, config.channels.accepted);
      if (channel) {
        await channel.send({ content: `LOA ended for <@${req.userId}> (request \`${req.id}\`).` }).catch(console.error);
      }
    }

    req.status = "expired";
    req.expiredAt = Date.now();
    saveData();
  }
}

client.once(Events.ClientReady, readyClient => {
  console.log(`LOA bot is online as ${readyClient.user.tag}`);
  setInterval(() => expireRequests().catch(console.error),
    Math.max(1, config.settings.checkExpiredEveryMinutes || 1) * 60 * 1000);
  expireRequests().catch(console.error);
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === "loa") {
      if (interaction.channelId !== config.channels.request) {
        return interaction.reply({
          content: `Please submit LOA requests only in <#${config.channels.request}>.`,
          ephemeral: true
        });
      }

      const commandMember = await interaction.guild.members.fetch(interaction.user.id);
      const rank = getRank(commandMember);
      if (!rank) {
        return interaction.reply({ content: "You do not have a staff rank eligible to request an LOA.", ephemeral: true });
      }

      if (hasActiveRequest(interaction.user.id)) {
        return interaction.reply({ content: "You already have a pending or active LOA.", ephemeral: true });
      }

      const modal = new ModalBuilder()
        .setCustomId("loa_submit")
        .setTitle("Submit an LOA request");

      const daysInput = new TextInputBuilder()
        .setCustomId("days")
        .setLabel(rank.maxDays === null ? "Duration in days (Owner has no limit)" : `Duration in days (maximum ${rank.maxDays})`)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(5)
        .setPlaceholder(rank.maxDays === null ? "Example: 7" : `1-${rank.maxDays}`);

      const reasonInput = new TextInputBuilder()
        .setCustomId("reason")
        .setLabel("Reason for your LOA")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(config.settings.maxReasonLength || 800)
        .setPlaceholder("Explain why you need a Leave of Absence.");

      modal.addComponents(
        new ActionRowBuilder().addComponents(daysInput),
        new ActionRowBuilder().addComponents(reasonInput)
      );
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId === "loa_submit") {
      if (interaction.channelId !== config.channels.request) {
        return interaction.reply({ content: `Submit LOAs only in <#${config.channels.request}>.`, ephemeral: true });
      }

      const member = await interaction.guild.members.fetch(interaction.user.id);
      const rank = getRank(member);
      if (!rank) return interaction.reply({ content: "You no longer have an eligible staff rank.", ephemeral: true });
      if (hasActiveRequest(interaction.user.id)) {
        return interaction.reply({ content: "You already have a pending or active LOA.", ephemeral: true });
      }

      const rawDays = interaction.fields.getTextInputValue("days").trim();
      if (!/^\d+$/.test(rawDays)) {
        return interaction.reply({ content: "Duration must be a whole number of days.", ephemeral: true });
      }
      const days = Number(rawDays);
      if (!Number.isSafeInteger(days) || days < 1) {
        return interaction.reply({ content: "Duration must be at least 1 day.", ephemeral: true });
      }
      if (rank.maxDays !== null && days > rank.maxDays) {
        return interaction.reply({ content: `Your rank (${rank.name}) allows a maximum of ${rank.maxDays} days.`, ephemeral: true });
      }

      const reason = interaction.fields.getTextInputValue("reason").trim();
      if (!reason) return interaction.reply({ content: "Please provide a reason.", ephemeral: true });

      const pendingChannel = await getTextChannel(interaction.guild, config.channels.pending);
      if (!pendingChannel) {
        return interaction.reply({ content: "The Pending LOA channel could not be found. Check config.json.", ephemeral: true });
      }

      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const req = {
        id,
        guildId: interaction.guildId,
        userId: interaction.user.id,
        rankName: rank.name,
        rankRoleId: rank.id,
        days,
        reason,
        status: "pending",
        createdAt: Date.now(),
        pendingChannelId: config.channels.pending,
        pendingMessageId: null,
        reviewedBy: null,
        reviewedAt: null,
        expiresAt: null
      };

      const pendingMessage = await pendingChannel.send({
        content: `<@&${config.roles.highStaff}> — new LOA request`,
        embeds: [requestEmbed(req, "PENDING")],
        components: [reviewButtons(id)]
      });

      req.pendingMessageId = pendingMessage.id;
      db.requests[id] = req;
      saveData();

      return interaction.reply({
        content: `Your LOA request has been submitted and is now pending review. Request ID: \`${id}\`.`,
        ephemeral: true
      });
    }

    if (interaction.isButton() && interaction.customId.startsWith("loa_accept:")) {
      return handleApproval(interaction, true);
    }

    if (interaction.isButton() && interaction.customId.startsWith("loa_decline:")) {
      return handleApproval(interaction, false);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("loa_decline_reason:")) {
      const reviewer = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!reviewer || !reviewer.roles.cache.has(config.roles.highStaff)) {
        return interaction.reply({ content: "You are not allowed to decline LOA requests.", ephemeral: true });
      }

      const id = interaction.customId.split(":")[1];
      const req = db.requests[id];
      if (!req || req.status !== "pending") {
        return interaction.reply({ content: "This request has already been reviewed or could not be found.", ephemeral: true });
      }

      req.status = "declined";
      req.reviewedBy = interaction.user.id;
      req.reviewedAt = Date.now();
      req.declineReason = interaction.fields.getTextInputValue("decline_reason").trim();
      saveData();

      await disablePendingMessage(interaction.guild, req, "DECLINED");
      await sendResolvedCopy(interaction.guild, req, "DECLINED");
      return interaction.reply({ content: `LOA request \`${id}\` declined.`, ephemeral: true });
    }
  } catch (error) {
    console.error("Interaction error:", error);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "Something went wrong. Please contact server management.", ephemeral: true }).catch(() => {});
    }
  }
});

client.login(TOKEN);
