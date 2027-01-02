# Nexling Discord Bot

A Discord bot built with [Sapphire Framework](https://www.sapphirejs.dev/).

## Setup

1. Install dependencies: `npm install`
2. Create `.env` with `TOKEN` (see `.env.example`; optionally `TZ`, the default timezone for reminder times, and `LOG_LEVEL`)
3. Run: `npm run dev`
4. Test: `npm test` (uses an in-memory database)

The database is created in `data/` and migrated automatically on startup.

### Backups

The database is backed up to `data/backups/` every day, and before an update changes its structure. If that fails, for example because the disk is full, it is logged and the bot updates anyway. Backups are deleted after 7 days, except for the newest one. They are on the same disk as the database, so copy the folder somewhere else too if you want to survive losing that disk.

To restore one:

1. Stop the bot
2. Move `data/nexus.db`, and `data/nexus.db-journal` if there is one, somewhere else
3. Copy the backup to `data/nexus.db`
4. Start the bot

If you restore a backup because an update went wrong, first set the image in `compose.prod.yaml` to the version from before that update, such as `ghcr.io/delemangi/nexling-discord-bot:sha-1234567` for commit `1234567`. Otherwise the same update is made again when the bot starts. Versions from before the bot was renamed from Nexus are at `ghcr.io/delemangi/nexus-discord-bot`.

Everything since the backup is undone: reminders that were sent since then are sent again, and data that people deleted with `/my-data delete` is back.

### Dashboard

People can change the settings of servers they manage on a website too, which is part of the bot. To turn it on:

1. In the [Discord Developer Portal](https://discord.com/developers/applications), open your app, go to OAuth2, and add `https://example.com/callback` to the redirects, with your own domain
2. Set `DASHBOARD_URL` to your address, such as `https://example.com`, and `CLIENT_SECRET` to the client secret from the same page
3. Let a web server with HTTPS, such as Caddy, pass requests for your domain to port 3000. Keep that port closed to everyone else, as logins are limited by the address that the web server passes on. If it is behind a proxy such as Cloudflare, it has to pass on the address of the visitor, as the last one in `X-Forwarded-For`

It only works at that exact address. `/health` answers 200 while the bot is connected to Discord. People have to log in again when the bot restarts.

## Commands

### General

- `/ping` - Replies with Pong!
- `/statistics` - View server statistics (members, boosts, channels, roles, emojis, etc.)

### Your data

- `/my-data export` - Get a file with what the bot has stored about you
- `/my-data delete` - Delete your reminders and timezone, in every server

Warnings, timeouts, kicks, bans, lockdowns, temporary voice channels, tickets and starboard posts belong to the server, so `/my-data delete` keeps them. When the bot is removed from a server, all data of that server, including the reminders for its channels, is deleted after 30 days, unless the bot is added back before. Reminders set in a DM, or in a channel that their owner could not write in, are kept, as they are not for a channel of the server. Deleted data stays in the bot's backups for up to 7 more days, and in backups of the whole server for as long as those are kept after that.

### Reminders

- `/reminder create message:"..." when:"in 2 hours" [repeat]` - Create a reminder, optionally repeating every day, weekday, week or month; delivered reminders can be snoozed (at most 50 reminders per user)
- `/reminder edit reminder:... [message] [when] [repeat]` - Change the text, time or repeat of a reminder
- `/reminder list` - List your reminders
- `/reminder delete [reminder]` - Delete a reminder (pick one, or leave empty for buttons)
- `/reminder timezone [zone]` - View or set your timezone for reminder times
- `/admin-reminders user:@user [delete]` - View, or delete, reminders of a specific user, also after they left

Reminders are sent in the channel they were set in, or in a DM if their owner cannot write there. Those for a channel are deleted when they come due after their owner has left the server.

### Moderation

- `/warn user:@user reason:"..."` - Warn a member, who gets the reason in a DM (requires Timeout Members)
- `/history user:@user [page] [delete]` - View someone's warnings, timeouts, kicks and bans, also after they left (requires Timeout Members), or delete a warning (only the moderator who gave it, or with Manage Server)
- `/purge count:50 [user] [bots] [contains]` - Bulk delete messages (1-100, requires Manage Messages), optionally only from a user, from bots, or containing some text; pinned messages are kept
- `/lockdown activate [duration]` - Lock the server's channels, as no access or read-only, optionally excluding some channels, categories and roles, and ending by itself after a while (requires Administrator)
- `/lockdown deactivate` - End the lockdown and restore the previous permissions
- `/lockdown status` - View the active lockdown
- `/timeout duration:30` - Timeout yourself for a specified duration

Timeouts, kicks and bans are recorded no matter who or what made them, including Discord's own menus, AutoMod and other bots, except timeouts people gave themselves with `/timeout`. This needs the View Audit Log permission, and only covers what happens while the bot is running.

### Temporary voice channels

Members who join the channel set with `/config temporary-voice channel` are moved to a new voice channel of their own. It is in the same category, with the same permissions and user limit, and is deleted once everyone has left. Its owner can rename it or change its user limit in the channel's settings; a limit equal to the number of people in it keeps others out.

The bot needs the Manage Channels, Move Members, View Channel and Connect permissions. It also needs every permission that is allowed or denied in the joined channel's settings, such as Speak, to set it in the new channels too. For Manage Permissions, that means Administrator. `/config temporary-voice status` lists what is missing. No channels are made during a lockdown.

### Tickets

Members open a ticket with a button to talk to the staff in private. Each ticket is a private thread of the channel with the button, which the staff role is added to, and everyone can have one open at a time. The one who opened it and staff can close it, which locks the thread.

The bot needs the View Channel, Send Messages, Create Private Threads, Send Messages in Threads, Manage Threads and Read Message History permissions in that channel. It also has to be able to mention the staff role: allow anyone to mention it, or give the bot Mention Everyone. Members with Manage Threads can see every ticket, as Discord lets them see all private threads.

### Message log

Shows staff what a message said before it was edited or deleted, which Discord does not. It is off until an admin chooses a channel, and refuses channels that everyone in the server can see. It leaves out messages from channels that someone who can see the log cannot see, from private threads, such as tickets, and from bots. Messages from age-restricted channels are only shown if the log is age-restricted too.

Messages are only kept in memory, for up to a day and at most 1,000 in each server. So changes of older messages, and of ones from before the bot last restarted, are not shown. It does not say who deleted a message: Discord's audit log does, when it was not the author.

When many messages are changed at once, they are posted together as a file. If changes of more than 1,000 messages wait, the log says how many it left out. Choosing another channel, or turning the log off, makes the bot forget the messages it kept.

The bot needs the View Channel, Send Messages and Attach Files permissions in that channel.

### Configuration (Admin)

- `/setup` - View what is set up in this server, what is not, and which permissions the bot misses
- `/config temporary-voice channel channel:#channel` - Set the voice channel that members join to get their own
- `/config temporary-voice disable` / `status` - Turn this off, or view whether it works
- `/config modlog channel channel:#channel` - Post warnings, timeouts, kicks and bans in a channel
- `/config modlog disable` / `status` - Stop posting them, or view where they are posted
- `/config message-log channel channel:#channel` - Post what messages said before they were edited or deleted, in a channel that not everyone can see
- `/config message-log disable` / `status` - Stop posting them, or view where they are posted
- `/config tickets channel channel:#channel role:@role` - Post a button to open tickets in a channel, and set the role that answers them
- `/config tickets transcripts [channel]` - Post the conversations of closed tickets in a channel that not everyone can see (empty to stop)
- `/config tickets disable` / `status` - Stop people from opening tickets, or view whether they can
- `/config starboard channel:#channel` - Set the starboard channel
- `/config starboard threshold count:3` - Set the star threshold (default: 3)
- `/config starboard disable` - Disable starboard
- `/config starboard status` - View current starboard settings
- `/config starboard emoji [emoji]` - Set the starboard emoji (a custom emoji from this server works too; empty for ⭐)
- `/config starboard ignore channel:#channel` / `unignore` - Keep a channel and its threads off the starboard, or allow it again
- `/starboard top [by]` - Show the most starred messages or members

Posts are updated when the original message is edited, and removed when it is deleted.

Messages from channels that people who can see the starboard may not have access to, including private threads, are never posted on it. Posts from channels that become private or NSFW later stay, but are no longer updated.

## Privacy and terms

The [privacy policy](PRIVACY.md) and [terms of service](TERMS.md) are for the bot that is run by the owner of this repository. If you run your own copy, write your own.
