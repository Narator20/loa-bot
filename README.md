# Discord LOA Bot (discord.js v14)

## Included features
- `/loa` works only in the configured normal LOA channel.
- The bot identifies the member's rank role and enforces its maximum duration.
- Requests are sent to the Pending LOA channel with Accept / Decline buttons.
- Only members with the configured High Staff role can review requests.
- Accepting adds the LOA role and posts the approved request in Accepted LOA.
- Declining asks the reviewer for a reason and posts the result in Declined LOA.
- The bot prevents duplicate pending/active requests.
- Approved timed LOAs automatically lose the LOA role after their requested number of days.
- Requests are saved in `data.json`, so they survive bot restarts.

## Duration policy
Administrator, Server Manager, and Overseer have a maximum of 60 days (2 x 30-day months).
Owner has no configured maximum; they still enter a positive number of days, and that duration is used for automatic role removal.
If a member has multiple configured rank roles, the largest allowance applies.

## Setup (Windows PowerShell)
1. Install Node.js (Node 20 or newer recommended).
2. Extract this folder somewhere convenient.
3. Open PowerShell in this folder and run:
   ```powershell
   npm install
   ```
4. Copy `.env.example` to `.env`.
5. In the Discord Developer Portal, create a bot and copy its token into `.env`:
   `DISCORD_TOKEN=YOUR_REAL_BOT_TOKEN`
6. Also add the bot application's Client ID to `.env`:
   `CLIENT_ID=YOUR_APPLICATION_CLIENT_ID`
7. Optional but recommended: put your server ID in `.env`:
   `GUILD_ID=YOUR_SERVER_ID`
   Guild registration makes `/loa` appear faster. If blank, it registers globally and may take longer.
8. Invite the bot with the `bot` and `applications.commands` scopes. Give it these permissions:
   - Manage Roles
   - View Channels
   - Send Messages
   - Embed Links
   - Read Message History
9. In Discord Developer Portal > Bot, enable **Server Members Intent**.
10. Make sure the bot's highest role is above the LOA role and any roles it needs to manage.
11. Register the slash command:
   ```powershell
   npm run deploy
   ```
12. Start the bot:
   ```powershell
   npm start
   ```

## Important
- Never share your bot token. Do not upload `.env` or `data.json` publicly.
- Keep the bot running for expiry checks to happen. If it is offline when an LOA expires, it will remove the role after it comes back online.
- The bot must remain in the server and have access to all four configured channels.
- This version treats one month as 30 days, so the 60-day ranks can request up to 60 days.
