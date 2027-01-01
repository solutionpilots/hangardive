# Contributing

Bug reports and small fixes are welcome. For anything bigger, open an issue first, so that we agree on the way before you spend time on it.

## Report a problem

Use the form for bugs. Say what you asked the agent to do, what happened, and the versions of HangarDive and macOS. Leave out passwords, keys and private pages, also in pictures. Security problems go another way: [SECURITY.md](SECURITY.md).

## Change something

1. Read [Architecture](docs/development/architecture.md).
2. Set up and run the tests as in [Run and test](docs/development/testing.md). `npm test` needs no virtual machine. The tests that open windows run on GitHub for every pull request, not on your Mac: `npm run test:app` starts only with `HANGARDIVE_TEST_WINDOWS=1`.
3. A change to what asks the person, to logins or to the network needs a test that fails without it.
4. Update the page in `docs` that describes what you changed, and add a line to [CHANGELOG.md](CHANGELOG.md).

Texts in the app and in the docs are short and plain, so that people understand them who do not write software.

What you contribute is under the [Apache License 2.0](LICENSE), like the rest.
