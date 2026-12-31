# Using 2ofMe in Obsidian

| I want to know | Section |
|---|---|
| How to choose who gets a note, and where | [Set it up](#set-it-up) |
| What is at the top of a note, and what I can change | [What comes from 2ofMe](#what-comes-from-2ofme) |
| How to see everyone, and change what the list shows | [The Contacts list](#the-contacts-list) |
| What leaves Obsidian, and when | [What goes to 2ofMe](#what-goes-to-2ofme) |
| What happens when I delete, move or copy a note | [Delete, move or copy a note](#delete-move-or-copy-a-note) |
| How it works on several devices | [Several devices](#several-devices) |
| What a message means | [When something goes wrong](#when-something-goes-wrong) |
| How to stop | [Disconnect or uninstall](#disconnect-or-uninstall) |

## Set it up

![The plugin's settings: who gets a note, where the notes go, and Sync now](images/settings.png)

- **Who gets a note** follows how close you are in 2ofMe. It starts at Friendly or closer, and each choice says how many people it is.
- **Where your notes go**: the plugin makes two folders, People and Companies, in the folder you pick. Rename them if you like.
- **Create notes** makes one note per person, one per company they work at, and [Contacts](#the-contacts-list), a list of everyone. They are new notes: the ones you already have don't change, unless [their Properties have a `2ofMe ID`](#delete-move-or-copy-a-note).

## What comes from 2ofMe

The details are in Obsidian's Properties, at the top of the note. They are updated when Obsidian opens, then every hour.

| Note | Properties |
|---|---|
| A person | Job, Company, Email, Phone, LinkedIn, Last talked |
| A company | Website, Industry, Size, People |

- **Your text is never changed**, and neither are Properties you add.
- **You can correct a detail.** Change a phone number, and yours stays. Empty it, and 2ofMe's comes back.
- **`2ofMe ID` says whose note it is.** Keep it: the plugin uses it to find the note after you rename it.

## The Contacts list

![The Contacts list: each person's photo, name and job, company, email and the day you last talked](images/contacts.png)

Open **Contacts**, next to the People and Companies folders. Click a name or a company to open its note.

- **Change what it shows** with Obsidian's own buttons above it: Sort, Filter, Properties and Search. An update never changes your choices. The name always comes first, with the job under it unless Job has a column.
- **Photos** come from LinkedIn, through 2ofMe. They stay on each device, outside your vault, so they are never synced. Someone with no photo shows their initials.
- **You deleted the list?** It comes back when you change **Who gets a note**, then press **Create notes**.
- **There is no list?** It uses Bases, one of Obsidian's core plugins. Turn it on in **Settings → Core plugins**, then turn 2ofMe off and on.

## What goes to 2ofMe

**What you write in a person's note**, below the Properties. 2ofMe's AI reads it to write that person's brief.

It goes two minutes after you stop writing, when you leave the note, or when you press **Sync now**. On a computer, the bottom of the window then says "Sent to 2ofMe at 2:14 PM". On a phone, the plugin's settings say if something is still waiting.

**Everything else stays in Obsidian**: company notes, and every note outside the People folder.

2ofMe also counts how often the plugin reads your people and saves or deletes notes. See [its privacy policy](https://get2ofme.com/privacy).

## Delete, move or copy a note

| You | What happens in 2ofMe |
|---|---|
| Delete or empty a person's note | What you wrote is deleted a minute later, with the details 2ofMe took from it. The person stays |
| Put it back within that minute | Nothing changes |
| Delete or empty more than 10 notes at once | Obsidian asks first. Until you say yes, 2ofMe keeps them |
| Move a note out of the People folder | 2ofMe keeps what it has. The note is no longer updated or sent |
| Take out its `2ofMe ID` | The same |
| Duplicate a note | The copy is yours alone: never updated, never sent. Do it while the plugin is on: if the first note is gone before the plugin sees both, the copy counts as that person's note |
| Put a note with a `2ofMe ID` in the People folder yourself | It counts as that person's note, and is sent |

**To get a deleted person's note back**, change **Who gets a note**, then press **Create notes**. It comes without your old text.

**Someone removed from 2ofMe, or less close now**, keeps their note in Obsidian. It stops being updated.

## Several devices

- Sign in once on each device. The sign-in stays on it, in Obsidian's secret storage.
- If you change the same note on two devices, the last one to send it wins.
- A vault belongs to one 2ofMe account. For two accounts, use two vaults.

## When something goes wrong

| You see | What to do |
|---|---|
| Not sent to 2ofMe yet | Nothing: it tries again by itself |
| Sign in to 2ofMe again | Open the plugin's settings and connect. What was waiting then goes |
| The notes in this vault belong to another 2ofMe account | Sign in with the first account, or use another vault |
| Not sent to 2ofMe | The person was removed from 2ofMe, or the note's Properties can't be read. Your note stays in Obsidian, and **Sync now** says which one it is |

Something else? [Contact 2ofMe](https://get2ofme.com/support/).

## Disconnect or uninstall

- **Disconnect** stops all updates and sends on this device, and deletes the photos from it. Your notes stay, in Obsidian and in 2ofMe.
- **Uninstall** leaves the photos on the device: press Disconnect first to delete them. It also makes the vault forget which account it belongs to. If someone then connects another account, the notes of people that account also has go to it.
