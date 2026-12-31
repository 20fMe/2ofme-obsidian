# Who decides

[2ofMe](https://get2ofme.com) maintains this plugin. Ideas and changes are welcome from anyone, and a maintainer makes the final decision, in the issue or pull request where it was discussed.

| Role | Who | What they do |
|---|---|---|
| Maintainer | [@samlevan](https://github.com/samlevan) | Decides what goes in, reviews and merges changes, publishes releases, answers security reports |
| Contributor | Anyone who opens an issue or a pull request | Proposes and discusses changes |

## How a change gets in

1. It is a pull request. Nobody can change `main` directly, maintainers included.
2. [The checks](.github/workflows/checks.yml) pass. Nobody can skip them.
3. A maintainer approves it, after its last commit. A maintainer can merge their own.

The review looks for four things: nobody can lose what they wrote, nothing new leaves the vault without the user guide saying so, a test fails without the change, and no real person's details are in it.
