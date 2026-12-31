# 2ofMe for Obsidian

Keep one note per person from [2ofMe](https://get2ofme.com) in your Obsidian vault.

- **See who someone is.** Their job, company, email, phone, LinkedIn and when you last talked are at the top of their note, kept up to date.
- **What you write in a person's note goes to 2ofMe**, for a better brief on them. Company notes and all your other notes stay in Obsidian.

**Status:** in development. It isn't open to 2ofMe accounts yet.

## What it does in your vault

- It makes two folders, People and Companies, in the folder you pick. It changes no note outside them.
- In its own notes it writes only its own Properties. An update never changes your text.
- A note you delete, or empty, is deleted in 2ofMe too. More than 10 at once: it asks first.
- It talks to 2ofMe only. You sign in in your browser, and the sign-in stays on this device, in Obsidian's secret storage.

## Run it on your computer

You need [Node.js](https://nodejs.org) 20 or later. Use a test vault, not your real one.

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

`npm run dev` rebuilds each time you save a file. Reload Obsidian to see the change.

## Make a change

1. Create a branch.
2. Run `npm run build` and `npm run lint`.
3. Open a pull request.

Never commit an API key or anyone's contact details: this repo is public.

## License

[MIT](LICENSE)
