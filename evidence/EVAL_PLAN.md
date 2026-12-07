# Evaluation plan

This plan is written and committed before any evaluation run. The commit hash and time of this file show that the question, the data, the baseline and the success rule were fixed before any result existed. If something has to change after a run, the change goes under "Changes after the first run" with its reason, and the original lines stay as they were.

There are no real users in this evaluation. Nobody was recruited, messaged or contacted for it, and our own traffic counts as testing, never as usage.

## Question
Main question: when a player walks up to a shared 4-pin, 6-colour lock that already shows other players' guesses and feedback, how many of their own guesses do they need to open it, compared with the best published average for someone solving the same lock alone?

Second question (break test): when many players guess on the same lock at the same moment on Reddit's real servers, does the game still record exactly one opening, keep every player inside their guess allowance, and keep the code out of everything sent to the browser?

## Metric and threshold
- Metric (main): the mean number of own guesses a newly arriving player needs to open a 4x6 lock, given a wall that already holds m earlier guesses (m = 2 and m = 4), each made by a different simulated player who picks a random code consistent with the wall at that moment. The arriving player also picks random consistent codes. The engine is the game's own shipped scoring and candidate code (src/shared), run offline.
- Metric (break test): violations per round, where a violation is two openings of one lock, a player going past their allowance, or the secret code appearing in any HTTP response body or client bundle.
- Threshold (main): for m = 4, the mean is below 4.34 guesses and the top of its 95% interval is below 4.34 too. For m = 2 we report the result whatever it is.
- Threshold (break test): zero violations across all rounds.
- Interval: 95%, from `python3 evidence/interval.py` (Wilson for k of n, bootstrap for a mean or a difference)

## Data
- Dataset (main): no outside dataset. Codes are drawn uniformly from all 1,296 codes of a 4x6 lock with the seeds below; n = 2,000 locks per value of m. This is a simulation of our own engine, so its results are labelled as an estimate, never as player behaviour.
- System (break test): the game installed on our own test subreddit on Reddit's Developer Platform, driven by the app's own install-time self-test (no real players), at least 10 rounds of 20 to 50 guesses fired at once.
- Version or hash: the git commit of the game code the rerun runs (written in the Evidence ledger next to each result).
- Split: n/a, nothing is fitted or tuned on the data. The seeds are fixed below before any run, and the lock size and the arriving-player rule are fixed here too.

## Baseline
- Whose (main): Koyama and Lai (1993), "An optimal Mastermind strategy", Journal of Recreational Mathematics 25(4), which reports the lowest possible average for one player solving a 4x6 lock alone: 5,625 guesses over 1,296 codes = 4.34. Also reported next to it, from the same engine, for honesty: our own simulated solo player with the arriving-player rule (no wall), so the gain from the wall is shown on equal terms.
- Whose (break test): none; the rule is zero violations.

## Success rule
Main: success when, for m = 4, the bootstrap 95% interval of the arriving player's mean own guesses lies wholly below 4.34. We also print the whole crew's total guesses (the m wall guesses plus the arriving player's) so nobody reads the result as fewer guesses overall.
Break test: success when every round has zero violations. Any violation is reported with the round and the fix, and the test is run again after the fix.

## Models and seeds
- Models: none.
- Seeds: 20261207 for m = 2, 20261208 for m = 4, 20261209 for the solo run.

## How results are reported
Every result names its kind at first mention, gives n, the source, the period and a 95% interval, and links its rerun command and commit. Measured numbers and estimates are kept apart, and failures are shown next to successes.

| Kind | Label at first mention | Travels with the number | Never used for this kind |
|---|---|---|---|
| Replay on public data | Back-test on public data (<dataset>, <years>) | n records, source and licence, period, whose baseline, 95% interval, rerun command and commit | `users`, `patients helped`, `customers`, `pilot`, `deployed with`, `proven`, `clinically validated` |
| Estimate from a replay | Estimate, not an observed result | the assumptions, and the data fields used to price it | `impact achieved`, `saved X hours for users`, `lives saved` |
| Real public system | Test transactions from wallets we control (addresses listed), or replayed in our own forks | counts, links, addresses | `users`, `volume`, `traction` |
| Break test | Our own break test (we tried to make it fail) | what we tried, how many attempts, what broke and what we fixed | `users`, `testers`, `validated` |

The README and the submission text open their evidence section with one line before any number:

> Evidence, stated plainly: no real users yet; it was built for this hackathon. Instead: <a back-test on <dataset> against <published baseline>>, <test transactions from wallets we control>, <our own break test of <the main claim>>. Each one reruns from the repo with one command.

Then one card per claim:

> Claim: <product> <does k of n <cases>> at <budget>.
> Evidence type: <label from the table above>, not real users.
> Data: <dataset, link, licence>, <period>, <n rows>. Baseline: <source> scores <x> on the same split.
> Result: <y> (95% interval <a> to <b>).
> Rerun: `<command>` at commit <hash>. Limits: <historical data, no live behaviour; any specific skew>.

Then a short limits paragraph, in numbers: zero real users, the interval, the data's years, and the next real test, with the metric and threshold that would change the conclusion.

## Changes after the first run
- 07 Dec 2026, before the first run (no result existed yet): a trial where one of the m wall guesses already opens the lock is skipped and counted, because the arriving player only ever walks up to a closed lock. The number skipped is reported next to each result. The skipped trials still use up their draws from the seeded generator, so the seeds above stay meaningful.
- 07 Dec 2026, 08:13 IST (commit 14a7b5a), before running them: two secondary checks, kept apart from the main claim and labelled the same way ("Estimate, not an observed result"). (1) Solo on lock 1: one player alone on the 3-pin, 4-symbol lock, always picking a code that fits every clue so far; report the mean guesses, the worst case and the share opened within the 10-guess allowance. 2,000 seeded locks, seed 20261210. (2) Locks opened per day by sub size: 1, 5, 20 and 100 players arrive one after another on the day's chain (the four locks, then 6x6 locks), each making G guesses (G = 2 and G = 5; never more than the 10 allowed) and stopping early only when the lock they are on opens. Two crowds as bounds: every player picks a code that fits the wall, and half the players pick any code at random. 200 seeded days per cell, seed 20261211. Rerun: `./evidence/rerun.sh`. Neither number is a claim about real players; real players sit somewhere between and below the bounds.
