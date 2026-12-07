# Last Pin

Crack today's lock together. Last Pin is a daily code-breaking vault that lives inside a Reddit post, and everyone in the subreddit guesses on the same lock.

Each guess gets back how many pins hold the right symbol in the right place and how many hold a right symbol in the wrong place. It goes up on a shared wall, and a counter shows how many codes still fit every clue on it. Whoever enters the last code that fits opens the lock, and the players whose guesses narrowed it are credited by name in the pinned comment. Then the day's next lock opens, with more pins or more symbols: a day's vault holds several locks, from 3 pins of 4 symbols (64 codes) up to 5 pins of 6 (7,776).

It is built on Reddit's Developer Platform (Devvit Web) because the game needs one shared state per subreddit that every reader sees in the feed: Redis transactions keep a single opener when many people guess at once, realtime pushes each new guess to open posts, and the pinned comment, share replies and streak flair all use Reddit's own API.

Live post: (coming with the first upload to the test subreddit)

## Try it in 30 seconds

On Reddit: open today's Last Pin post, tap "Try the lock", pick a symbol for each pin and tap "Try this code". The counter drops for everyone.

On your own machine: a local stand-in for Reddit that runs the same server code on an in-memory store, with test players named test_*.

```bash
npm install
npm run build
npm run harness
```

Then open http://localhost:5178/game.html?state=nearly. One code is left; the wall's clues point to it, and entering it opens the lock. Other states: `?state=fresh`, `opened`, `yesterday`, `deep`.

## How a day works

- Each day's vault starts with four locks, opened in order: 3 pins of 4 symbols (64 codes), 4 of 5 (625), 4 of 6 (1,296), 5 of 6 (7,776). A busy sub never runs out: whenever the last lock opens, a deeper one of 6 pins and 6 symbols (46,656 codes) takes its place.
- A guess gets back how many pins are the right symbol in the right place (filled dot) and how many are the right symbol in the wrong place (ring). The server scores every guess; codes leave the server only when a lock opens or the day ends.
- Each player has 10 guesses a day across the whole vault.
- After each guess the wall shows how many codes still fit every clue so far. When it reaches 1, the next player to enter it opens the lock.
- Whoever sets a lock's last pin can leave a one-line note on it (up to 140 characters). It is posted as their own reply under the pinned comment, so the subreddit's moderation applies, and the lock and the pinned comment link to it.
- The end card lists the three players who have opened the most locks in the subreddit.
- Reddit accounts younger than two days can watch but not guess, so a new account can't be used for extra guesses.
- Crew credit is the information each guess removed, in bits. All the credits on a lock add up to the total narrowing the crew did.
- The vault closes at midnight UTC. Yesterday's vault shows every code, who opened each lock, and can play its wall back guess by guess.
- Streaks count days in a row, and one missed day a week is forgiven. Players can choose to show their streak as their flair in the subreddit; Last Pin only does this for players who have no flair there, so it never replaces a moderator's or the player's own flair.

## How it uses Devvit

| Feature | What it does here | Code |
|---|---|---|
| Interactive post, inline entry | The feed card shows the live counter and the newest guesses without opening the post | [src/client/splash.tsx](src/client/splash.tsx) |
| Expanded entry | The wall, the meter and the guess picker | [src/client/game.tsx](src/client/game.tsx) |
| Redis with watch/multi/exec | One opener per lock, the daily allowance and idempotent retries under concurrent guesses | [src/server/game/vault.ts](src/server/game/vault.ts) |
| Realtime | Each accepted guess is pushed to every open view of that day's vault | [src/server/platform/devvit.ts](src/server/platform/devvit.ts) |
| Reddit API | Posts the daily vault, keeps the pinned crew comment up to date, posts a player's grid as their own reply, sets opt-in streak flair | [src/server/platform/devvit.ts](src/server/platform/devvit.ts) |
| Scheduler, install trigger, mod menu | Posts the vault just after midnight UTC, with a lazy rollover and a moderator button as backups; a moderator self-test | [src/server/routes/internal.ts](src/server/routes/internal.ts) |

## Check it yourself

- `./check.sh` runs the unit tests (engine, store, vault, streaks, self-test), the type check, lint, the build and a Playwright walk through the demo path on the local harness.
- `./evidence/rerun.sh` reruns the simulation below and prints its intervals.

## Evidence

Evidence, stated plainly: no real users yet; it was built for this hackathon. Instead: a simulation of the game's own engine against a published baseline, and our own break test of the opening rule. Each one reruns from the repo with one command.

Claim: a player who walks up to a 4-pin, 6-symbol lock that already shows four other players' guesses opens it in 1.28 of their own guesses on average.
Evidence type: Estimate, not an observed result (a simulation of our engine), not real users.
Data: 2,000 seeded locks (seed 20261208); 821 were skipped because the wall had already opened the lock, so 1,179 were scored. Baseline: Koyama and Lai (1993), the best possible average for one player alone on the same lock, 4.34.
Result: 1.277 own guesses (95% interval 1.249 to 1.307). The whole crew used 5.277 guesses (5.249 to 5.307), more than one expert alone; the wall spreads the work, it does not shrink it.
Rerun: `./evidence/rerun.sh`. Limits: the simulated players always pick a code that fits every clue; real players guess worse.

Two secondary checks from the same engine, with the same label (Estimate, not an observed result, not real users). Both rerun with `./evidence/rerun.sh`.

- A player alone, always picking a code that fits every clue so far, opens lock 1 in 3.39 guesses on average (95% interval 3.35 to 3.42; worst case 6) and opened it within the 10-guess allowance in all 2,000 seeded locks. So even the smallest subreddit can open a lock every day.
- Locks opened per day by subreddit size (200 seeded days per cell). With 5 players making 2 guesses each, at least one lock opened every day. With 100 players making 5 guesses each, 50 to 67 locks opened on average, which is why the chain keeps adding deeper locks. Limits: simulated players either all read the wall or half guess at random, and every player makes a fixed number of guesses; a single player making only 2 guesses opened nothing on 84% of days.

Break test: the moderator menu's self-test fires 10 rounds of 20 to 50 simultaneous guesses at a throwaway lock, plus one player sending more than their allowance at once, and checks for a second opening, an allowance breach or a code in any response. It passes on the in-memory store; the run on Reddit's own Redis is still to come.

## What doesn't work yet

- The game has not been uploaded to Reddit yet, so the live post, realtime on Reddit, the pinned comment, share replies and flair have only run on the local harness.
- The local harness stands in for Reddit: an in-memory store, server-sent events in place of Devvit realtime, and players named test_*.
