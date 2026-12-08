# Setting up two-device sync (one time, about 10 minutes)

The guide works with no setup: answers save in the browser you use. These steps
let you and your partner each answer on your own phone, then see both sets of
answers together on one screen.

It reuses your **Bank of Dad** Supabase project and your **Bank of Dad parent
logins**. Nothing in Bank of Dad changes:

- The guide adds two tables of its own, `mfc_docs` and `mfc_seats`, and two
  functions, `mfc_family_id` and `mfc_me`. Every name starts with `mfc_`, so none
  can clash with Bank of Dad's.
- It only *reads* Bank of Dad's `members` table, to learn which two logins are the
  parents of your family. Only those two can read or write the guide's answers.
  The kids' tablet login can't, and nobody outside your family can.
- Bank of Dad's daily job keeps the database awake for both.
- Bank of Dad's **Set up family** job never deletes anything, so it leaves the
  guide's tables alone.

## 1. Add the guide's tables

1. Open your Bank of Dad project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste the whole of
   [`supabase/mfc_001_study_guide.sql`](../supabase/mfc_001_study_guide.sql), and
   click **Run**. It should say "Success. No rows returned".

**Check:** **Table Editor** now lists `mfc_docs` and `mfc_seats` next to Bank of
Dad's tables.

## 2. Publish the site on GitHub Pages

1. Push this repo to GitHub. It must be **public** for free GitHub Pages. The repo
   holds only the guide's code; your answers live in Supabase.
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and
   choose **GitHub Actions**.
3. Go to **Settings → Secrets and variables → Actions → Variables** and add the
   same two variables Bank of Dad has (copy their values from Bank of Dad's
   settings, or from Supabase **Project Settings → API Keys**):

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the Project URL, e.g. `https://abcd1234.supabase.co` |
   | `SUPABASE_ANON_KEY` | the **anon / publishable** key (public by design; the access rules from step 1 protect your data) |

   Never add the `service_role` / secret key to this repo. The guide doesn't need it.
4. Go to **Actions → Deploy to GitHub Pages → Run workflow**.

The site is then at `https://<your-github-name>.github.io/<repo-name>/`.

## 3. Sign in on each device

Open the site, tap **Sign in**, and use your Bank of Dad parent username and
password. The first of you to sign in becomes **orange**, the other **blue**. You
stay signed in on that device.

## How to use it

- **Alone** (on your own phone): listen to the lecture, do the exercise, and write
  down why you answered as you did. Your partner's answers stay hidden. Tap
  **I'm ready to talk** when you're done.
- **Together** (one screen, either of you signed in): switch to **Together** to
  see both of you side by side, talk through the prompts, and write down **What we
  agreed**. Those notes go into your joint Rich Life plan.

Shared exercises (net worth, spending plan, accounts, debt, the meeting plan) are
one form for both of you. They're best filled in together; if you both edit the
same one on two devices at the same moment, the last save wins.

## Good to know

- **Forgot a password?** Change it the Bank of Dad way: edit your family config,
  update the `FAMILY_CONFIG` secret, and run **Set up family** there.
- **Swap colours?** In Supabase **Table Editor → mfc_seats**, swap the `a` and `b`
  values in the two rows.
- **Start over?** In **Table Editor → mfc_docs**, delete your family's rows.
  This can't be undone.
- **Removing the guide later** doesn't touch Bank of Dad: in the SQL Editor run
  `drop table public.mfc_docs, public.mfc_seats; drop function public.mfc_me(), public.mfc_family_id();`
