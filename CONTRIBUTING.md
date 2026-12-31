# Contributing

How to run the plugin, find your way in the code, and change it. What it does for the person using it is in the [user guide](docs/user-guide.md).

## Run it

You need [Node.js](https://nodejs.org) 22 or later. Use a test vault, not your real one.

1. Clone this repo into your test vault, at `.obsidian/plugins/2ofme`:

   ```bash
   git clone https://github.com/20fMe/2ofme-obsidian.git .obsidian/plugins/2ofme
   ```

2. In that folder, install and build. It rebuilds each time you save a file:

   ```bash
   npm install
   npm run dev
   ```

3. In Obsidian, open **Settings → Community plugins** and turn on **2ofMe**. Reload Obsidian to see a change.

Connecting needs a 2ofMe account. Without one, use [the tests](#make-a-change): they need neither an account nor Obsidian.

To use another server, name it when you start: `TWOOFME_SERVER=http://localhost:8000 npm run dev`. A published build always uses 2ofMe's.

## How the code is organized

```mermaid
flowchart LR
  S["2ofMe"] -->|people, companies| A["api.ts"]
  A --> M["main.ts"]
  M -->|Properties| N["notes.ts"]
  N --> V["Your vault"]
  V -->|what you write| M
  M -->|text, deletes| A
  A --> S
```

| File | What it does |
|---|---|
| `src/main.ts` | Decides when to sync, send and delete |
| `src/api.ts` | Signs in, and makes every request to 2ofMe |
| `src/notes.ts` | Finds, makes and fills in the notes |
| `src/contacts.ts`, `src/contacts-view.ts` | The Contacts file, and how the list looks |
| `src/photos.ts` | Downloads people's photos, and keeps them on the device |
| `src/state.ts` | What the plugin remembers: `TwoOfMeData` travels with the vault, `ThisDevice` stays on the device |
| `src/settings.ts`, `src/folder-picker.ts` | The settings page, and its folder list |
| `tests/world.ts` | A made-up vault and a made-up 2ofMe, with the real plugin between them |

2ofMe's server isn't in this repo. `Server`, in `tests/world.ts`, shows what it answers.

## Make a change

1. Create a branch.
2. Add a test in `tests/` that fails without your change. Losing someone's writing is the worst thing this plugin can do, so anything that writes, sends or deletes needs one. So does every new feature and every bug you fix.
3. Run `npm run build`, `npm run lint` and `npm test`. The code follows [Obsidian's plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines) and strict TypeScript. The linter checks both, and a warning counts as an error.
4. If people will notice the change, update the [user guide](docs/user-guide.md).
5. Open a pull request. The same checks run on it, with a scan of the libraries and one for secrets. [How it is reviewed](GOVERNANCE.md#how-a-change-gets-in).

By opening a pull request, you say that you wrote the change or have the right to share it, under this project's [MIT license](LICENSE). Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

**This repo is public.** Never commit a key, or anyone's name, contact details or notes. Everyone in the tests is made up.

## Publish a release

For maintainers.

1. In a pull request, run `npm version <number> --no-git-tag-version`. Merge it.
2. Tag that commit with the number alone, such as `0.2.0`, and push the tag. GitHub builds the files and makes a draft release.
3. Write what changed for the person using it, and any security problem it fixes. Then publish it.
