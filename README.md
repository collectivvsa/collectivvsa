# CollectivvsA

CollectivvsA helps coworkers organize together, for fair pay, safe staffing or a union, while protecting who takes
part. It runs at [collectivvsa.com](https://collectivvsa.com).

## What this repository is

This is the source code of the app that runs at collectivvsa.com. We publish it so that anyone can see for themselves
how the app handles members' information.

Every release that goes live is published here shortly after, exactly as it runs, with three differences:

- **Our internal working notes are removed.** They hold the history of how each decision was made. In their place,
  short notes say what each part of the code does. Nothing else in the code is changed.
- **The CollectivvsA look's pictures are not included:** the avatars, the tutorial pictures, the logos and the icons.
  The code that draws the look is, in `frontend/app/src/themes/collectivvsa/`, under its own notice: you may read it
  and build it to check the site, and nothing more. Without the pictures, a build from this code runs in a plain
  theme.
- **Our tests and development tools are not included.**

We want to be straightforward about one thing: nobody can see from outside which code a server is running, ours or
any other app's. That is why we publish every release, and you are welcome to hold us to it. What runs in your
browser is different, and you can check it yourself, as the next two sections show.

## Checking the website's files

The app runs in your browser, from the files collectivvsa.com sends it. With every release we publish
[website-files.json](website-files.json): each file collectivvsa.com and admin.collectivvsa.com serve, with its
SHA-256, so anyone can compare what the sites send them with a dated public record. To check:

```
node check-website-files.mjs
```

It needs Node.js 22 or later and nothing else. The check sees what the sites send to the computer it runs on.

## Rebuilding the website

You can also build the website from this repository and compare every file of the build with the list:

```
node rebuild-website.mjs
```

It downloads the look's pictures from collectivvsa.com and checks each against the list, builds the web app with the
settings production used, which the list records, and compares every file. It needs Node.js and npm, and takes a few
minutes. Production is built from this same code, with the same pictures, on the Node.js version the list names.

## Where to check what the app promises

| The promise | Where it is done |
| --- | --- |
| What members write in a group is end-to-end encrypted on their devices | `frontend/app/src/crypto/`, `frontend/app/src/features/e2ee/` |
| Each release lists every file the website serves, with its SHA-256, so anyone can compare | `website-files.json`, `check-website-files.mjs` |
| The website is built from this code, and anyone can rebuild it and compare every file | `rebuild-website.mjs` |
| A work email is never stored, only a keyed fingerprint of it | `backend/src/secrets/identityDigest.ts`, `backend/src/auth/normalizeEmail.ts` |
| Whether someone has already joined is checked only after they prove the email is theirs | `backend/src/auth/emailAuthRoutes.ts`, `backend/src/auth/emailChallenge.ts` |
| Each group's two keys are held outside the database and destroyed when the group closes | `backend/src/secrets/`, `backend/src/closeWorker.ts` |
| The app reaches its database through restricted roles, each allowed only what it needs | `backend/src/db/migrations/` |
| Search keeps no index of what members write | `backend/src/search/` |
| Request logs never record query strings | `backend/src/lib/requestLogSerializer.ts` |
| Everything stored about a group is listed in its Data tab | `backend/src/initiatives/dataInventory.ts` |
| A session ends after 30 minutes without use | `backend/src/auth/session.ts` |
| Answering legal process is recorded in an append-only log that can be verified | `backend/src/compliance/`, `backend/scripts/` |

## Building it

Both parts need Node.js 22.

```
cd backend && npm ci && npm run build
cd frontend/app && npm ci && VITE_ALLOW_DRAFT_POLICY=1 npm run build
```

Running it needs PostgreSQL 16 and Redis 7. Its settings are read from environment variables in
`backend/src/config.ts`.

## How it was made

Most of the code was written with an AI coding assistant (Anthropic's Claude), under the strict technical direction of
the CollectivvsA team. The team set the architecture, the threat model and every design decision, and the code is
checked by more than 6,000 automated tests.

## Licence

Copyright (C) 2026 CollectivvsA LLC.

The code is licensed under the GNU Affero General Public License, version 3 ([LICENSE](LICENSE)). The CollectivvsA
name, logo and look, and the text of its policy documents, are not covered by it: see [TRADEMARKS.md](TRADEMARKS.md).
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the open-source packages the app uses and their licences.

## Contributions and security

The app has not yet been audited by an independent security firm. Until it is, this code is the way to check it, and
SECURITY.md says how to report what you find.

This repository does not accept outside contributions for now. To report a security problem, see
[SECURITY.md](SECURITY.md).
