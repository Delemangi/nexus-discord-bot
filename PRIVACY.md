# Privacy policy

Last updated: January 2, 2027

This policy is about the Nexling Discord bot that is run by Stefan Milev ([Delemangi](https://github.com/Delemangi) on GitHub), called "the bot" below. Its source code is public, so others can run their own copy. This policy does not cover those: ask whoever runs them.

Questions and requests: [milev.stefan@gmail.com](mailto:milev.stefan@gmail.com)

## What is stored

People, servers, channels and messages are stored as their Discord IDs, which are numbers.

| What | When | How long |
| --- | --- | --- |
| Your reminders: their text, time, repeat, timezone, and the channel and server | You create one | Until they are sent or deleted. Sent ones are kept for another day, so that you can snooze them |
| Your timezone | You set it | Until you delete it |
| Warnings, and timeouts, kicks and bans, also when they are undone: who, by whom, when, and the reason | A moderator warns someone, or a server lets the bot see its audit log | Until the server's data is deleted. Moderators can delete warnings |
| Starboard posts: the message, its author, the number of stars, and the post | A message gets enough stars | Until the bot sees that the message was deleted, or the server's data is deleted |
| Temporary voice channels: the channel and its owner | You join the channel that makes them | Until the channel is deleted |
| Open tickets: who opened them, when, and their thread, but not what is said in them | You open one | Until the ticket is closed, the bot sees that its thread was deleted, or the server's data is deleted |
| Lockdowns: who started them, the reason, and the permissions to restore, including those of single members | An administrator starts one | Until the lockdown ends |
| Server settings | An administrator changes them | Until the server's data is deleted |

When the bot is removed from a server, the data of that server is deleted after 30 days, unless the bot is added back before. What the bot posted in the server's channels stays on Discord until someone deletes it there. Reminders set in a DM, or in a channel that their owner could not write in, are kept, as they belong to their owner.

## Why it may be used

Under the GDPR, there has to be a legal basis for using personal data:

- **To provide what you asked for**, under the [terms of service](TERMS.md): your reminders, timezone, temporary voice channels and tickets, and logging in on the website.
- **Legitimate interests:** servers need to moderate, to lock their channels, to show popular messages, and to know what was said in messages that broke their rules, and the bot has to be kept working and safe from abuse. This covers moderation records, lockdowns, the starboard, the message log, copies of tickets, server settings, logs and backups.

No decisions about you are made automatically from this data.

## Messages

The bot receives the messages of the channels it can see. It keeps recent ones in memory for about an hour, or for up to a day in servers that turned on the message log, and never stores their text on disk. It uses them for four things:

- **Starboard:** a message with enough stars is copied, with its files, to the server's starboard channel on Discord. The bot updates the copy when the message is edited, and removes it when the message is deleted. It cannot always do so, for example while it is offline, or when the whole channel is deleted. Moderators can delete copies that stay behind.
- **Message log:** servers can choose a channel where messages that are edited or deleted are posted, with who wrote them and what they said before. It is off unless a server turns it on, and cannot be a channel that everyone in the server can see. Messages in private threads, in channels that some readers of the log cannot see, and those of bots, are left out. What is posted there stays on Discord until someone deletes it there, so the staff of a server can still read a message after you delete it.
- **Tickets:** when a ticket is closed, the bot can copy its conversation, as a text file with everyone's names and IDs, to a channel of the server on Discord. Servers choose whether to do that, and where. It cannot be a channel that everyone in the server can see. The bot does not keep the file. It stays on Discord until someone deletes it there, and so does the ticket's thread.
- **`/purge`:** recent messages are searched for the ones a moderator wants to delete.

Messages are never used to train AI models.

## Dashboard

If you log in on the bot's website, Discord tells the bot your ID, your name, and which servers you are in. The bot keeps your ID, your name, and the IDs of the servers that you can manage in memory, until you log out, for at most a day. It does not store them, and does not keep access to your Discord account.

The website uses two cookies, which are only needed to log in: one while you log in, for at most 10 minutes, and one that keeps you logged in, for at most a day. It does not track you. Your IP address is kept in memory for a minute when you log in, to stop abuse.

## Logs

To find problems and abuse, the bot logs which commands are used, by whom (username and ID), in which server, and with which options. The text and time of reminders, as they were typed, the reasons of warnings and lockdowns, and the text that `/purge` searches for are left out. Changes of settings on the website are logged with who made them, by ID. Errors are logged too, and can contain usernames and IDs.

Logs are not deleted after a fixed time. In the bot's log files, new ones replace the oldest ones once there are about 50 MB. The system that the bot runs on can keep another copy, until the bot is updated.

## Backups

The database is backed up every day, and those backups are deleted after 7 days, or later if the bot is offline or cannot make a new one. Hetzner also backs up the whole server every day, and keeps the last 7 of those backups. As they contain the bot's own backups, deleted data can stay in them for up to about 14 days. If a backup has to be restored, data that was deleted after it was made comes back, and has to be deleted again.

## Who can see it

- **Administrators of a server** can see, and delete, the reminders that you set in its channels, including their text.
- **Moderators of a server** can see its warnings, timeouts, kicks and bans, with the reasons.
- **Anyone who can see the channel** can see what the bot posts in it: reminders, the starboard, and the moderation log. Servers can choose a channel for that log, where warnings, timeouts, kicks and bans are posted with their reasons. Those posts stay when a warning is deleted.
- **The staff of a server** can read its tickets, which are private threads: the role that the server chose, and everyone who can manage threads. Anyone who can see the channel for conversations of closed tickets can read those.
- **Anyone who can see the channel for the message log**, if the server has one, can read messages that were edited or deleted.
- **Anyone who can see the server's audit log** on Discord can see the reason of a lockdown.
- **Discord**, which everything the bot sends and receives goes through. See [Discord's privacy policy](https://discord.com/privacy).
- **Hetzner**, the company whose servers the bot runs on, in Germany. See [Hetzner's privacy policy](https://www.hetzner.com/legal/privacy-policy/).
- **Cloudflare**, which visits to the bot's website go through, to protect it from attacks. It sees your IP address and the pages you open, and can read what the website and you send each other. What you do on Discord does not go through it. See [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- **The person who runs the bot**, who only looks at it to keep the bot working, to deal with abuse, or to answer a request.

Data is not sold, used for ads, or shared with anyone else, unless the law requires it.

## Your choices

- `/my-data export` gives you a file with what is stored about you. It leaves out other people, and the reasons of timeouts, kicks and bans.
- `/my-data delete` deletes your reminders and timezone, in every server.
- For anything else, including warnings, other records of a server, or logs, or if you cannot use the commands, send an email to the address above. Include your Discord user ID. You may be asked to show that the account is yours.
- Server owners can have the data of their server deleted right away in the same way, instead of after 30 days.

Under the GDPR and similar laws, you can also ask, by email, to:

- see or get a copy of your data
- correct it
- delete it, or limit how it is used
- object to uses that are based on legitimate interests

You can also complain to the data protection authority of the country you live in.

## Children

The bot is only for people who are old enough to use Discord in their country.

## Changes

Changes to this policy are published on this page, with a new date at the top. Earlier versions are in the [history of this file](https://github.com/Delemangi/nexling-discord-bot/commits/main/PRIVACY.md).
