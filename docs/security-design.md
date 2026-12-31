# How the plugin protects your notes and contacts

What you can count on, what you can't, and why. To report a problem, see [SECURITY.md](../SECURITY.md).

## What you can count on

- **Only the text in your People notes is sent**, and only to 2ofMe, over HTTPS.
- **Your password never reaches the plugin.** You sign in to 2ofMe in your browser.
- **The sign-in stays on the device**, in Obsidian's secret storage. It isn't in the plugin's settings file, which travels with your vault.
- **A vault belongs to one 2ofMe account.** Notes are never sent to another one while the plugin is installed.
- **Your text is never overwritten**, and deleting more than 10 notes at once asks you first.

## What you can't count on

- **Someone who can open your vault can read your notes**, contact details included. They are ordinary files.
- **Your other plugins can too.** Obsidian doesn't keep plugins apart.
- **Once a note is in 2ofMe**, [its privacy policy](https://get2ofme.com/privacy) applies, not this page.

## What could go wrong, and what stops it

Three places meet: your vault, 2ofMe's server, and the browser you sign in with. The plugin checks what crosses from one to the next.

```mermaid
flowchart LR
  B["Your browser"] -->|one-time code| P["The plugin"]
  P <-->|HTTPS, with a key| S["2ofMe"]
  P <-->|notes| V["Your vault"]
```

| What could go wrong | What stops it | Where |
|---|---|---|
| Another app catches the one-time code | The code is useless without a secret that never left the plugin (OAuth with PKCE) | `api.ts` |
| A link signs you in to someone else's account | The plugin refuses a sign-in it didn't start, or older than 30 minutes | `api.ts` |
| A stolen key keeps working | A key lasts one hour. Disconnect ends the sign-in on 2ofMe too | `api.ts` |
| A changed setting sends your notes elsewhere | The server's address is fixed when the plugin is built | `esbuild.config.mjs` |
| A person's name writes a file somewhere else | Slashes and other special characters are taken out of file names | `notes.ts` |
| A name or note runs code | Everything is shown as text, never as HTML | `contacts-view.ts` |
| Your notes go to another account | Each request says which account it is for, and 2ofMe refuses the wrong one | `api.ts` |
| A bad library or a leaked key gets in | Every pull request is checked for both, and for security mistakes in the code | `.github/workflows` |
| Someone publishes a fake release | GitHub builds it from this repo and signs it. A published release can't be changed | `release.yml` |

## The rules behind it

- **Ask for little:** the key opens only what the plugin needs.
- **When in doubt, do nothing:** a note whose owner can't be told is neither sent nor deleted.
- **Keep it small:** the published plugin contains no library.
- **Don't invent cryptography:** it uses the browser's own.
