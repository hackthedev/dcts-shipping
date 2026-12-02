# Discord Bridge

Syncs messages between DCTS channels and Discord channels in both directions.

## Setup

1. Create an application with a bot in the Discord developer portal and enable the **Message Content Intent**.
2. Invite the bot with the permissions *View Channels*, *Send Messages* and *Manage Webhooks*.
3. Copy this folder to `plugins/discord-bridge`.
4. Open the plugin settings and fill in:
   - `token`: the bot token
   - `channels`: linked channels as `dctsChannelId=discordChannelId`, separated by commas
5. Restart the server.

The token can also be set with the `DISCORD_BOT_TOKEN` environment variable.

## Notes

- Messages from Discord are shown under a member with the Discord name and avatar.
- Without *Manage Webhooks* the bot posts DCTS messages itself and prefixes them with the author name.
- Edits, deletions, replies and reactions are not synced.
