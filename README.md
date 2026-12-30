# 2ofMe for Obsidian

A plugin that will sync people from [2ofMe](https://get2ofme.com) into your Obsidian vault, one note per person.

**Status:** just started. The code is still Obsidian's [sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin). It doesn't connect to 2ofMe yet.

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
