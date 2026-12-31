# Security

**Found a security problem? Please report it privately**, not in a public issue: [report it on GitHub](https://github.com/20fMe/2ofme-obsidian/security/advisories/new). Only the people who maintain this plugin can read it.

Say what someone could do with it, and the steps to see it happen. Leave out real people's names, contact details and notes.

This is also the place for a problem in how the plugin signs in or talks to 2ofMe.

## What happens next

1. A maintainer answers within 14 days, and usually sooner.
2. We check it, then fix it privately, with you if you like.
3. We publish the fix and what it was about, and thank you by name unless you'd rather not.

Fixes go into the newest [release](https://github.com/20fMe/2ofme-obsidian/releases). Older ones don't get them.

How the plugin protects notes and contacts: [security design](docs/security-design.md).

## Check a release is ours

Each file in a release was built by GitHub from the code in this repo. To check one you downloaded, with [GitHub's command line](https://cli.github.com):

```bash
gh attestation verify main.js -R 20fMe/2ofme-obsidian
```
