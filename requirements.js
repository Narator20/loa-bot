// What every command needs. /solve checks all of it, so a new command only needs one entry here
// (and its rank in permissions.js). A registered command that is missing here is reported by /solve.
//
//   roles, channels  keys from resources() in solve.js
//   uses             bot permissions it needs somewhere; /solve checks them
//   must             bot permissions it cannot run without; checked by /solve and every time the command is used
//   here             bot permissions it always needs in the channel it is used in; checked every time it is used
//   tables           tables from storage.js
//   intents, events  gateway intents and client events it depends on
const POST = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory'];
const HERE = ['ViewChannel', 'SendMessages', 'AttachFiles'];
const STAFF = ['ranks', 'mainStaffRole'];
const TICKET = { roles: STAFF, channels: ['ticketCategory', 'ticketLogs'], uses: [...POST, 'ManageChannels', 'ManageRoles', 'ManageMessages', 'PinMessages', 'MentionEveryone'],
  tables: ['tickets', 'ticketHistory', 'closedLog', 'cooldowns', 'ticketBans'], events: ['messageCreate', 'channelDelete'], intents: ['GuildMessages', 'MessageContent'] };
const CASE = { roles: ['ranks', 'mainStaffRole', 'warnRoles', 'strikeRoles'], channels: ['warnLogs', 'strikeLogs', 'staffUpdates'],
  uses: [...POST, 'ManageRoles'], tables: ['cases', 'rankHistory'], intents: ['GuildMembers'] };
const RANK = { roles: STAFF, channels: ['staffUpdates'], must: ['ManageRoles'], uses: POST,
  tables: ['staffSince', 'rankHistory', 'tempRanks', 'loas', 'blacklist'], events: ['guildMemberUpdate'], intents: ['GuildMembers'] };
const BAN = { roles: ['ranks'], must: ['BanMembers'], tables: ['tempbans', 'modlog'], events: ['guildMemberAdd'], intents: ['GuildMembers'] };
const MUTE = { roles: ['ranks'], must: ['ModerateMembers'], tables: ['modlog'], intents: ['GuildMembers'] };
const LOA = { roles: STAFF, channels: ['channels.request', 'channels.pending', 'channels.result'], uses: POST, tables: ['loas', 'loaHistory'], events: ['clientReady'] };
const SS = { roles: ['ranks', 'screensharer', 'leadForensic'], tables: ['screenshares'] };

module.exports = {
  // setup
  solve: { roles: STAFF, uses: ['ManageRoles', 'ManageChannels'], tables: ['systemLog', 'resourceNames'], intents: ['Guilds', 'GuildMembers'] },
  permissions: { roles: ['ranks'], tables: ['perms', 'changelog'] },
  staffhelp: { roles: ['ranks', 'screensharer', 'leadForensic'], tables: ['perms'] },
  roles: { roles: ['ranks'], tables: ['perms'], intents: ['GuildMembers'] },

  // tickets (appeals are a ticket type)
  ticketpanel: { ...TICKET, channels: [...TICKET.channels, 'forumChannel', 'faqChannel', 'suggestionChannel'], tables: [...TICKET.tables, 'panels'], here: HERE },
  add: TICKET,
  remove: TICKET,
  priority: TICKET,
  escalate: TICKET,
  ticketblacklist: { tables: ['ticketBans'] },

  // moderation
  ban: BAN, unban: BAN, softban: BAN, tempban: { ...BAN, events: ['clientReady', 'guildMemberAdd'] },
  mute: MUTE, unmute: MUTE,
  purge: { channels: ['commandLogs'], here: ['ViewChannel', 'ReadMessageHistory', 'ManageMessages'], intents: ['MessageContent'] },
  plant: { channels: ['trapLogs'], uses: [...POST, 'BanMembers', 'ManageMessages'], tables: ['honeypots', 'incidents'], events: ['messageCreate'], intents: ['GuildMessages', 'MessageContent'] },
  incident: { channels: ['commandLogs'], uses: POST, tables: ['incidents'], events: ['guildMemberAdd'] },
  member: { roles: ['ranks'], tables: ['cases', 'blacklist'], intents: ['GuildMembers'] },

  // staff
  warn: CASE, unwarn: CASE, warnings: CASE, strike: CASE, unstrike: CASE, strikes: CASE,
  promote: RANK, demote: RANK,
  temprank: { ...RANK, must: [], uses: [...POST, 'ManageRoles'], events: ['clientReady'] },
  staff: { roles: STAFF, uses: ['ManageRoles'], tables: ['blacklist', 'loas'], events: ['guildMemberAdd', 'guildMemberUpdate'], intents: ['GuildMembers'] },
  staffsince: { tables: ['staffSince'] },
  stafflist: { roles: STAFF, channels: ['staffList'], uses: POST, events: ['guildMemberUpdate', 'guildMemberRemove'], intents: ['GuildMembers'] },
  staffchart: { roles: ['ranks'], tables: ['activity'], events: ['messageCreate'], intents: ['GuildMessages'] },
  task: { uses: POST, tables: ['tasks'], events: ['clientReady'] },
  loa: LOA, unloa: LOA, see: { tables: ['loas'] }, loacalendar: { tables: ['loas', 'loaHistory'] },

  // screenshares
  screenshare: { ...SS, channels: ['ticketCategory', 'ticketLogs'], uses: [...POST, 'ManageChannels', 'ManageRoles', 'ManageMessages', 'PinMessages', 'Connect', 'Speak', 'Stream'],
    tables: ['screenshares', 'tickets'], events: ['channelDelete'] },
  ssresult: { ...SS, roles: [...SS.roles, 'suspendedRole'], channels: ['punishmentsChannel'], uses: [...POST, 'ManageRoles'], tables: ['screenshares', 'suspended'], events: ['guildMemberAdd'] },
  ssevidence: { ...SS, channels: ['evidenceChannel'], uses: POST },
  sshistory: SS,
  unsuspend: { roles: ['suspendedRole'], uses: ['ManageRoles'], tables: ['suspended'] },
  clients: { tables: ['clients'] },

  // applications and tests
  application: { roles: [...STAFF, 'screensharer', 'leadForensic'], channels: ['applicationRequests', 'applicationAccepted', 'applicationDeclined', 'staffUpdates', 'ticketCategory', 'forumChannel', 'faqChannel', 'suggestionChannel'],
    uses: [...POST, 'ManageRoles', 'ManageChannels'], tables: ['applications', 'rejected', 'closed', 'panels'], events: ['messageCreate'], intents: ['DirectMessages', 'MessageContent'] },
  appquestions: { roles: ['ranks'] },
  appstats: { tables: ['dropoff'] },
  withdraw: { channels: ['applicationRequests'], tables: ['applications'] },
  high: { roles: ['tiers', 'verifiedTester', 'mainStaffRole'], channels: ['highResults', 'highCategories', 'ticketLogs'], uses: [...POST, 'ManageChannels', 'ManageRoles', 'MentionEveryone'], tables: ['tickets'], intents: ['GuildMembers'] },

  // server
  rules: { channels: ['rulesPublic', 'rulesStaff', 'forumChannel', 'faqChannel', 'suggestionChannel', 'channels.request'], uses: POST, tables: ['panels'], intents: ['MessageContent'] },
  website: { uses: POST, tables: ['panels'], here: HERE },
  changelog: { uses: POST, tables: ['changelog'] },
  embed: { uses: POST },
  poll: { roles: ['joinRole'], uses: [...POST, 'MentionEveryone'], tables: ['polls'], here: HERE, events: ['clientReady'] },
  invites: { uses: ['ManageGuild'], tables: ['invites'], events: ['inviteCreate', 'inviteDelete', 'guildMemberAdd'], intents: ['GuildInvites', 'GuildMembers'] },
  leaderboard: { channels: ['levelsChannel'], uses: POST, tables: ['levels'], events: ['messageCreate'], intents: ['GuildMessages', 'MessageContent'] },
  level: { roles: ['rewards'], channels: ['levelsChannel'], uses: ['ManageRoles'], tables: ['levels'] },
  dashboard: { roles: ['ranks', 'rewards'], tables: ['levels', 'cases', 'loas', 'tasks', 'activity', 'staffSince'] },
  timezone: { tables: ['timezones'] },
};
