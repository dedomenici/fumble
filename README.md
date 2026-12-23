# Fumble

Dating for people who are done with the big apps. A warm, human dating app: real accounts, photos, profiles, preferences, swiping, matches and chat.

**Preview (GitHub Pages):** https://dedomenici.github.io/fumble/ runs in *local preview mode*: everything works inside your browser, saved only on your device.
**Live server:** run it yourself with \`npm start\`, or deploy to Render (below) for real multi-user dating. A banner at the top always says which mode you're in.

The site is behind a password gate.

## Try it

1. Enter the site password.
2. **Log in as the demo user** (or use \`demo@fumble.app\` / \`fumble123\`). Maya and Jonah have already liked the demo user, so liking them back is an instant match. Priya and Sam are already matches with chats.
3. Or **create an account**: Maya and Jonah will already like you, and Priya is a match who says hello, so matching and chat can be tried straight away.

## Features

- **Site password gate** before anything else (server-checked cookie on the Node server; SHA-256 check in the browser for the static preview).
- **Accounts:** sign up, log in, log out. Passwords hashed with \`crypto.scrypt\`; sessions in an httpOnly cookie (or a bearer token for cross-site use).
- **Photos:** upload up to 5 profile photos (multipart on the server, stored in the database with EXIF/GPS metadata stripped), with preview, delete and reorder. Photos are compressed in the browser before upload to low-res JPEG (max ~800 px, ~80–120 KB or less) to keep storage and bandwidth tiny.
- **Profile:** display name, date of birth, gender, city, bio, and five grounded prompts ("What I'm done with on dating apps", "A good Sunday, for me, looks like", …).
- **Preferences:** interested in, age range, looking for, distance.
- **Discover:** swipe cards with touch or mouse drag, plus accessible Pass / Like buttons and arrow keys. Filtered by both people's preferences. Mutual likes make a match, with an "It's a fumble!" moment.
- **Chat:** matches list and saved 1-to-1 threads, refreshed live by polling every 2.5 s.
- Demo profiles use illustrated placeholder portraits, not photos of real people.

## Run the full app locally

\`\`\`bash
npm install
npm start          # http://localhost:3000
\`\`\`

Demo profiles are seeded automatically on first start. \`npm run seed -- --force\` recreates them.

## Deploy the real multi-user backend

**Render (Blueprint):** in the Render Dashboard choose *New → Blueprint* and pick this repo. \`render.yaml\` sets everything up. Optionally set \`SITE_PASSWORD\`, and \`TURSO_DATABASE_URL\` + \`TURSO_AUTH_TOKEN\` from a free [Turso](https://turso.tech) database so data survives restarts (Render's free plan has no persistent disk).

**Any Node host:** \`npm ci --omit=dev && npm start\` with the variables in \`.env.example\`.

**Connect the GitHub Pages preview to a live server:** set \`"apiBase"\` in \`public/brand.json\` to the server URL, or open the Pages URL with \`?api=https://your-server\`. The Pages origin is allowed by CORS by default (\`CORS_ORIGINS\`).

## Rebranding

Name, tagline, hero line and match message live in one file: [\`public/brand.json\`](public/brand.json).

To change the site password, set \`SITE_PASSWORD\` on the server, and for the static preview put the new password's SHA-256 hex digest in \`gateHash\` in the same file (\`printf %s 'newpassword' | sha256sum\`). Note that a client-side check on static hosting only keeps casual visitors out.

## Code layout

\`\`\`
server.js              starts the server, seeds demo data on first run
src/app.js             Express routes: gate, auth, profile, photos, preferences, discover, swipes, matches, chat
src/db.js              SQLite (sql.js) locally, Turso/libSQL when configured; migrations
src/auth.js            scrypt password hashing, session tokens
src/images.js          image type checks + metadata stripping
src/seed.js            demo profiles and starter likes/matches
public/                the frontend (also what GitHub Pages serves)
  brand.json           name, tagline, API URL, gate hash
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
npm test               # API tests: gate, auth, profile, photos, preferences, swipes, matches, chat
npm start &            # then, in another terminal:
npm run test:mobile    # mobile smoke test of the live server
BASE=http://localhost:3000 STATIC=http://localhost:8080 npm run test:mobile   # also the static local preview
\`\`\`
