# Money for Couples study guide

An interactive twelve-session study guide for two partners working through Ramit
Sethi's *Money for Couples*. Each session has a lecture you can listen to, an
exercise you answer alone, a "talk it through" section for when you meet, 2026
updates and a short quiz. It ends with a how-well-do-you-know-each-other game and
a joint Rich Life plan.

It's plain HTML and JavaScript with no build step. Open `index.html` in a browser
to use it on one device.

- **Two devices:** see [docs/SETUP.md](docs/SETUP.md). It reuses the Bank of Dad
  Supabase project and parent logins, and only adds tables named `mfc_…`.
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
| `supabase/mfc_001_study_guide.sql` | The guide's tables and access rules |
| `.github/workflows/deploy.yml` | Publishes to GitHub Pages on every push to `main` |
