# Contributing to Companion Atlas

Bug reports, ideas and pull requests are welcome.

- For anything bigger than a small fix, open an issue first. It saves you from building something that does not fit.
- Report a security problem privately. [SECURITY.md](SECURITY.md) says how.

## Making a change

The [README](README.md) covers setup. Run these from the repository root before you open a pull request:

```sh
npm test          # story schema, viewer and server
npm run build     # type check and production build
npm run test:ci   # when you change a workflow or anything in scripts/ci
```

- Add a test for behaviour that would hurt if it broke.
- This repository is public. Leave out keys, tokens, private addresses and anyone's real memories, and use made-up accounts and stories in screenshots and tests.
- A new package needs a licence on the list in [`scripts/third-party-notices.mjs`](scripts/third-party-notices.mjs). The app builds stop on any other.
- For a picture, sound or data file that you did not make, say in the pull request where it comes from and what its licence is.

## The licence of your contribution

Companion Atlas is published under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). LifeScope Inc., doing business as Companion Intelligence, may also offer it under other terms, for example in the app stores. That is possible only with the right to do so for every part of it. So by opening a pull request:

1. You confirm that the contribution is your own work, or that you have the right to contribute it, and you name anything in it that is by someone else.
2. You give LifeScope Inc. a perpetual, irrevocable, worldwide, royalty-free right to use, change and distribute your contribution, and to license it under other terms, commercial ones included.

You keep your copyright, and you can use your contribution anywhere else you like.
