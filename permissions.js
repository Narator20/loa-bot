const { live } = require('./ids.js');

// Who may use each command. /permissions can override a default; lower number = higher rank
module.exports = ({ data, RANKS, HIGH_STAFF, SR_HELPER }) => {
  data.perms ||= {}; // { command: lowest rank role id }
  const any = RANKS.length - 1;
  const srMod = RANKS.findIndex(r => r[1] === live('1582389495897006090'));
  const DEFAULTS = {
    loa: any, unloa: any, strikes: any, warnings: any, dashboard: null, leaderboard: null, level: HIGH_STAFF, staffhelp: any, timezone: null, withdraw: null,
    mute: SR_HELPER, unmute: SR_HELPER, purge: 9, poll: srMod - 1,
    application: HIGH_STAFF, member: HIGH_STAFF, see: HIGH_STAFF, warn: HIGH_STAFF, unwarn: HIGH_STAFF, strike: HIGH_STAFF,
    unstrike: HIGH_STAFF, promote: HIGH_STAFF, demote: HIGH_STAFF, ticketpanel: HIGH_STAFF, ban: HIGH_STAFF, unban: HIGH_STAFF,
    staff: HIGH_STAFF, softban: HIGH_STAFF, tempban: HIGH_STAFF, plant: 0, rules: HIGH_STAFF, website: HIGH_STAFF,
    task: HIGH_STAFF, stafflist: HIGH_STAFF, ticketblacklist: HIGH_STAFF, appstats: HIGH_STAFF, loacalendar: HIGH_STAFF,
    high: HIGH_STAFF, changelog: any, embed: HIGH_STAFF, roles: any, staffchart: any, invites: any, clients: any,
    incident: any, temprank: HIGH_STAFF, staffsince: HIGH_STAFF, permissions: 0, solve: 1, // solve: Owner and Overseer
    // Screensharers and High Staff unless overridden
    screenshare: null, ssresult: null, ssevidence: null, sshistory: null, unsuspend: HIGH_STAFF,
  };
  const LOCKED = ['permissions', 'plant', 'solve']; // nobody can lower these
  // These check the ticket or the rank in their own code
  const OWN_CHECK = ['add', 'remove', 'priority', 'escalate', 'appquestions'];
  const override = name => {
    const n = RANKS.findIndex(r => r[1] === data.perms[name]);
    return LOCKED.includes(name) || n === -1 ? undefined : n;
  };
  const known = name => Object.hasOwn(DEFAULTS, name) || OWN_CHECK.includes(name);
  // null or undefined = no rank requirement. A command missing from this file is for the Owner only
  const need = name => known(name) ? override(name) ?? DEFAULTS[name] : 0;
  const allows = (name, rank) => need(name) == null || rank <= need(name);
  return { DEFAULTS, need, allows, override, known };
};
