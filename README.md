# Fumble

Dating for people who are done with the big apps. A warm, human dating app: real accounts, photos, profiles, preferences, swiping, matches and chat.

**Preview (GitHub Pages):** https://dedomenici.github.io/fumble/ runs in *local preview mode*: everything works inside your browser, saved only on your device.
**Live server:** run it yourself with \`npm start\`, or deploy to Render (below) for real multi-user dating. The static preview shows a banner saying it is local; the live server shows no debug banner (admins see server info in the Mod tab).

Sign-up is open by default; set `REQUIRE_INVITE=true` to make it invite-only. There is no site-wide password unless `SITE_PASSWORD` is set.

## Try it

1. **Demo mode (admins only):** the demo login is no longer shown on the public landing page. Admins find it in the **Mod** tab under **Debug & Demo Mode** (or use \`demo@fumble.app\` / \`fumble123\` while demo profiles exist). Maya and Jonah have already liked the demo user, so liking them back is an instant match. Priya and Sam are already matches with chats.
2. Or **create an account** (no invite code needed unless `REQUIRE_INVITE=true`; invite links like `/?invite=CODE` still credit the person who invited you): Maya and Jonah will already like you, and Priya is a match who says hello, so matching and chat can be tried straight away.

## Features

- **Invites:** sign-up is open by default (set `REQUIRE_INVITE=true` for invite-only). Each member gets a quota of invites (default 5, `DEFAULT_INVITE_QUOTA`), creates shareable links (`/?invite=CODE`) in the **Invites** tab, can revoke unused ones, and sees who joined. Admins have unlimited invites.
- **Moderation:** accounts listed in `ADMIN_EMAIL` (or signed up with the one-time founder code) get a **Mod** tab: searchable directory of all users with full profile, photos, email, inviter and stats; direct moderator messages to any user (shown to them in Matches as "Moderator / Fumble Team", and they can reply); invite quota controls and invite code generator; delete user; a **Debug & Demo Mode** panel (backend URL, storage mode, invite-only status, real vs demo user counts, version/commit, demo login details, and buttons to add or clear the seeded demo profiles; clearing only removes seeded `@fumble.app` demo accounts).
- **Optional site password gate:** off by default. Set `SITE_PASSWORD` to turn it on (server-checked cookie).
- **Accounts:** sign up, log in, log out. Passwords hashed with \`crypto.scrypt\`; sessions in an httpOnly cookie (or a bearer token for cross-site use).
- **Photos:** upload up to 5 profile photos (multipart on the server, stored in the database with EXIF/GPS metadata stripped), with preview, delete and reorder. Photos are compressed in the browser before upload to low-res JPEG (max ~800 px, ~80–120 KB or less) to keep storage and bandwidth tiny.
- **Profile:** display name, date of birth, gender, location, bio, and five grounded prompts ("What I'm done with on dating apps", "A good Sunday, for me, looks like", …).
- **Preferences:** interested in, age range, looking for, distance.
- **Discover:** swipe cards with touch or mouse drag, plus accessible Pass / Like buttons and arrow keys. Filtered by both people's preferences. Mutual likes make a match, with an "It's a fumble!" moment.
- **Undo, report, block:** an Undo button brings back your last swipe (within 24 hours; refused if the match already has messages). A Report flag on each card, and a ⋮ menu in chat with Report and Block, send reports to the moderator. Blocking removes the match and hides both people from each other everywhere.
- **Moderation:** the admin Mod tab has a Reports queue (open first) with Inspect profile, Message user, Delete user and Mark resolved.
- **Chat:** matches list and saved 1-to-1 threads, refreshed live by polling every 2.5 s.
- Demo profiles use illustrated placeholder portraits, not photos of real people.

## Run the full app locally

\`\`\`bash
npm install
npm start          # http://localhost:3000
\`\`\`

Demo profiles are seeded automatically on first start in development (not on production startup unless `AUTO_SEED=true`; in production use the Mod tab). \`npm run seed -- --force\` recreates them.

## Deploy the real multi-user backend

**Render (Blueprint):** in the Render Dashboard choose *New → Blueprint* and pick this repo. \`render.yaml\` sets everything up. Optionally set \`SITE_PASSWORD\`, and \`TURSO_DATABASE_URL\` + \`TURSO_AUTH_TOKEN\` from a free [Turso](https://turso.tech) database so data survives restarts (Render's free plan has no persistent disk).

**Any Node host:** \`npm ci --omit=dev && npm start\` with the variables in \`.env.example\`.

**Connect the GitHub Pages preview to a live server:** set \`"apiBase"\` in \`public/brand.json\` to the server URL, or open the Pages URL with \`?api=https://your-server\`. The Pages origin is allowed by CORS by default (\`CORS_ORIGINS\`).

## Security

- **Passwords:** `crypto.scrypt` (N=32768, r=8, p=1) with a random 16-byte salt per user. Sign-up needs 8+ characters and rejects common passwords and passwords containing the email.
- **Sessions:** 32-byte random tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Only the SHA-256 hash of each token is stored. Sessions expire, are rotated on login and deleted on logout.
- **Site gate (only if `SITE_PASSWORD` is set):** the password and gate token are compared in constant time.
- **Admin API:** every `/api/admin/*` route requires a logged-in admin (401 logged out, 403 otherwise). Admin responses never include password hashes or session tokens.
- **Rate limits** (HTTP 429 with `Retry-After`): site password 20 per IP / 15 min, login 20 per IP / 15 min, sign-up 15 per IP / hour, photo uploads 40 per user / 15 min, messages 40 per user / minute, swipes 120 per user / minute, invite creation 20 per user / hour, moderator replies 20 per user / minute, admin writes 60 per admin / minute. Tune with `RATE_LIMIT_*` env vars.
- **CSRF:** state-changing `/api` requests must come from the same host or an allowed origin (`CORS_ORIGINS`).
- **Uploads:** only real JPEG, PNG or WebP files are accepted (checked by magic bytes and structure). Metadata including GPS is stripped, files are limited to 3 MB, and responses carry `nosniff`.
- **Headers:** Content-Security-Policy (no inline scripts), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and HSTS in production.
- **Access control:** profiles, photos and preferences can only be changed by their owner. Chats can only be read or written by the two people in the match. Other people's email, birthdate and preferences are never sent.
- Tests: `test/security.test.js` (run with `npm test`).

## Admins and invites

- `ADMIN_EMAIL`: one email or a comma-separated list. Anyone signing up or logging in with one of these emails becomes an admin, and can sign up without an invite.
- `FOUNDER_INVITE_CODE`: optional one-time code that creates an admin account. If it is not set and there is no admin yet, the server generates a founder code and prints it in its logs (on Render: the service Logs tab).
- `REQUIRE_INVITE`: set `true` to require an invite code at sign-up. Off by default.
- `DEFAULT_INVITE_QUOTA`: invites each new regular user gets (default 5).

## Rebranding

Name, tagline, hero line and match message live in one file: [\`public/brand.json\`](public/brand.json).


## Code layout

\`\`\`
server.js              starts the server, seeds demo data on first run
src/app.js             Express routes: optional gate, auth, invites, profile, photos, preferences, discover, swipes, matches, chat, moderator messages, admin
src/db.js              SQLite (sql.js) locally, Turso/libSQL when configured; migrations
src/auth.js            scrypt password hashing, session tokens
src/images.js          image type checks + metadata stripping
src/seed.js            demo profiles and starter likes/matches
public/                the frontend (also what GitHub Pages serves)
  brand.json           name, tagline, API URL
  options.js           genders, looking-for options, prompts, city coordinates
  shared.js            validation + matching rules shared by server and local preview
  js/api.js            picks live server or local preview; live API client
  js/local-api.js      local preview backend (localStorage + IndexedDB)
  js/app.js            UI
test/api.test.js       API tests (node --test)
test/mobile-smoke.js   headless-browser mobile smoke test (390×844)
\`\`\`

## Tests

\`\`\`bash
npm test               # API + security tests: auth, invites, admin/mod, profile, photos, preferences, swipes, matches, chat
npm start &            # then, in another terminal:
npm run test:mobile    # mobile smoke test of the live server
BASE=http://localhost:3000 STATIC=http://localhost:8080 npm run test:mobile   # also the static local preview
\`\`\`
