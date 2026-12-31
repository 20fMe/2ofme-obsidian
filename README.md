# 2ofMe for Obsidian

[![Checks: build, tests, library vulnerabilities and secrets](https://github.com/20fMe/2ofme-obsidian/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/20fMe/2ofme-obsidian/actions/workflows/checks.yml?query=branch%3Amain)
[![CodeQL: security scan of the code](https://github.com/20fMe/2ofme-obsidian/actions/workflows/github-code-scanning/codeql/badge.svg?branch=main)](https://github.com/20fMe/2ofme-obsidian/actions/workflows/github-code-scanning/codeql?query=branch%3Amain)

Your contacts from [2ofMe](https://get2ofme.com), in Obsidian: a list of everyone, and a note for each person. What you write in a note goes to 2ofMe, and makes that person's brief better.

2ofMe is an app that keeps track of the people you know, from your email, calendar and messages. The plugin is free, and needs a 2ofMe account.

![The Contacts list in Obsidian: each person's photo, name and job, company, email and the day you last talked](docs/images/contacts.png)

> **Status: in development.** It isn't in Obsidian's plugin directory yet, so you [install it by hand](#install-it-by-hand). Try it in a new, empty vault first.

## Is it for me?

**Yes, if** you use 2ofMe, and you like to write about people in Obsidian.

- **You see everyone in one list.** The people you talked to last come first. Sort it, filter it, or click a name to open the note.
- **You open a note and know who it is.** Job, company, email, phone, LinkedIn and the day you last talked stay up to date.
- **You write once.** 2ofMe uses your words in the brief you read before you meet.
- **You see who you know at a company.** Each company has a note too, with its people.

![Dana Ortiz's note in Obsidian: job, company, email, phone, LinkedIn and the day you last talked are at the top, with your own words below](docs/images/note.png)

![Fieldstone's note in Obsidian: its website, industry and size, and the two people you know there](docs/images/company.png)

**Not yet, if** you don't have a 2ofMe account: the plugin does nothing without one. It also makes new notes, and doesn't fill in the ones you already have about people, unless a note in its folder already has a person's `2ofMe ID`: what you wrote in that one is sent.

## I want to use it

1. [Install it by hand](#install-it-by-hand).
2. In its settings, press **Connect 2ofMe**. Your browser opens: sign in and press **Allow**.
3. Pick who gets a note, and where the notes go.
4. Press **Create notes**.

Next: [the user guide](docs/user-guide.md).

### Install it by hand

You need Obsidian 1.13 or later.

1. From the newest [release](https://github.com/20fMe/2ofme-obsidian/releases), download `main.js`, `manifest.json` and `styles.css`. No release there yet? [Build it](CONTRIBUTING.md#run-it) instead.
2. In Obsidian, open **Settings → Community plugins**. If it asks, turn on community plugins.
3. Next to **Installed plugins**, press the folder icon. In the folder that opens, make one named `2ofme`, and put the three files in it.
4. Back in Obsidian, press the reload icon beside the folder icon, then turn on **2ofMe**.

To update it, replace the three files with the new ones, then turn 2ofMe off and on.

## What happens to my notes?

- **Sent to 2ofMe:** only what you write in the notes of its People folder. All your other notes stay in Obsidian.
- **Kept as you wrote it:** an update never changes your text.
- **Deleted in both places:** delete a person's note in Obsidian, and 2ofMe deletes what you wrote in it.
- **Where it connects:** only to 2ofMe, to read your people and their photos, and save your notes.
- **Counted:** how often the plugin reads your people, and saves or deletes notes.

More: [what is sent, and what deleting does](docs/user-guide.md#what-goes-to-2ofme), and [2ofMe's privacy policy](https://get2ofme.com/privacy).

## I'm a developer

| I want to | Start here |
|---|---|
| Run it on my computer | [Run it](CONTRIBUTING.md#run-it) |
| Understand the code | [How the code is organized](CONTRIBUTING.md#how-the-code-is-organized) |
| Change something | [Make a change](CONTRIBUTING.md#make-a-change) |
| See what is planned | [Roadmap](ROADMAP.md) |
| Know who decides, and how | [Who decides](GOVERNANCE.md) |
| See how notes and contacts are protected | [Security design](docs/security-design.md) |
| Report a security problem | [Privately](SECURITY.md), never in an issue |
| Report a bug | [Issues](https://github.com/20fMe/2ofme-obsidian/issues). They are public: leave out names, contact details and your notes |

[MIT license](LICENSE)
