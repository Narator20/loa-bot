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
