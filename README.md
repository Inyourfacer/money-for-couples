# Money for Couples study guide

An interactive twelve-session study guide for two partners working through Ramit
Sethi's *Money for Couples*. Each session has a lecture you can listen to, an
exercise you answer alone, a "talk it through" section for when you meet, 2026
updates and a short quiz. It ends with a how-well-do-you-know-each-other game and
a joint Rich Life plan.

## A companion to the book, not a replacement

This is an unofficial companion study guide to *Money for Couples* by Ramit Sethi
(Workman Publishing, 2024). The ideas, frameworks and advice in it are Ramit
Sethi's, including the Rich Life, money dials, the Conscious Spending Plan and the
money-meeting approach. This guide doesn't claim any of them as its own. It only
adds exercises, discussion prompts and a way for two people to work through the
book together.

It isn't affiliated with or endorsed by Ramit Sethi, I Will Teach You To Be Rich,
or the publisher, and it doesn't reproduce the book's text. The guide paraphrases
and summarizes; the book has the full reasoning, stories and detail.

**Please buy the book** and read it alongside this guide:
[Money for Couples](https://www.iwillteachyoutoberich.com/money-for-couples/).

## Using it

It's plain HTML and JavaScript with no build step. Open `index.html` in a browser
to use it on one device.

- **Live site:** https://inyourfacer.github.io/money-for-couples/
- **Two devices:** sync needs a free Supabase database. [docs/SETUP.md](docs/SETUP.md)
  covers both ways to get one:
  - **Option A:** share Bank of Dad's Supabase project and sign in with your Bank
    of Dad parent logins.
  - **Option B:** give the guide its own Supabase setup with two email logins,
    independent of Bank of Dad.

  Either way the guide only adds tables named `mfc_…`.
- **Read-aloud:** pick any voice your browser offers. In Microsoft Edge, the
  natural "Online" voices are listed first.
- **Content:** built from public summaries of the book, Ramit's podcast and blog,
  plus 2026 IRS limits. It paraphrases the book's ideas; it isn't the book's text
  or personal financial advice.

## Files

| File | What it is |
|---|---|
| `index.html` | Page shell and styles (light and dark themes) |
| `content.js` | Sessions, lectures, quizzes, sample couple |
| `app.js` | Exercises, sync, sign-in, read-aloud |
| `config.js` | Empty here; the deploy job fills in the Supabase settings |
| `supabase/mfc_with_bank_of_dad.sql` | Database file for option A (shares Bank of Dad's project) |
| `supabase/mfc_standalone.sql` | Database file for option B (the guide's own setup) |
| `.github/workflows/deploy.yml` | Publishes to GitHub Pages on every push to `main` |
| `.github/workflows/keep-awake.yml` | Daily read so a free Supabase project doesn't pause |
