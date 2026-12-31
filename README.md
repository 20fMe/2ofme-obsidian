# 2ofMe for Obsidian

Keep one note per person from [2ofMe](https://get2ofme.com) in your Obsidian vault.

- **See who someone is.** Their job, company, email, phone, LinkedIn and when you last talked are at the top of their note, kept up to date.
- **What you write in a person's note goes to 2ofMe**, for a better brief on them. Company notes and all your other notes stay in Obsidian.

**Status:** in development. It isn't open to 2ofMe accounts yet.

## What it does in your vault

- It makes two folders, People and Companies, in the folder you pick. It changes no note outside them.
- In its own notes it writes only its own Properties. An update never changes your text, nor a Property you wrote or corrected yourself.
- A note is known by its `2ofMe ID`. Take that out, or move the note out of the People folder, and it is an ordinary note of yours again.
- Any note in the People folder with a `2ofMe ID` counts as that person's note, also one you put there yourself, and what is written in it is sent. A duplicate of a note stays yours alone.
- A note you delete, or empty, is deleted in 2ofMe too. More than 10 at once: it asks first.
- It talks to 2ofMe only. You sign in in your browser, once on each device, and the sign-in stays there, in Obsidian's secret storage.
- 2ofMe's server keeps the text of your people's notes, and counts how often the plugin reads people, and saves and removes notes. The plugin itself measures nothing. See [2ofMe's privacy policy](https://get2ofme.com/privacy).

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or later. Use a test vault, not your real one.

1. Clone this repo into your test vault, at `.obsidian/plugins/2ofme`:

   ```bash
   git clone https://github.com/20fMe/2ofme-obsidian.git .obsidian/plugins/2ofme
   ```

2. In that folder, install and build:

   ```bash
   npm install
   npm run dev
   ```

3. In Obsidian, open **Settings → Community plugins** and turn on **2ofMe**.

`npm run dev` rebuilds each time you save a file. Reload Obsidian to see the change. To use a 2ofMe of your own, name it when you start: `TWOOFME_SERVER=http://localhost:8000 npm run dev`. A published build always uses 2ofMe's.

## Make a change

1. Create a branch.
2. Add a test for what you change, in `tests/`. The tests run the plugin in a vault in memory, against a made-up 2ofMe: you need neither Obsidian nor an account.
3. Run `npm run build`, `npm run lint` and `npm test`.
4. Open a pull request. The same checks run on it, with a scan of the libraries and one for secrets.

Never commit an API key or anyone's contact details: this repo is public.

## License

[MIT](LICENSE)
