# Setting up two-device sync

The guide works with no setup: answers save in the browser you use. Sync lets you
and your partner each answer alone on your own phone, then see both sets of
answers together on one screen.

Sync needs a free [Supabase](https://supabase.com) database. There are two ways to
get one. Pick **one**:

| | **Option A: share Bank of Dad's** | **Option B: the guide's own** |
|---|---|---|
| Best if | you're setting up Bank of Dad for real anyway | you want the guide working now, on its own |
| Logins | your Bank of Dad parent usernames and passwords | two email logins you add in Supabase |
| Time | about 20 min for Bank of Dad, then 5 for the guide | about 15 min |
| Database file | [`supabase/mfc_with_bank_of_dad.sql`](../supabase/mfc_with_bank_of_dad.sql) | [`supabase/mfc_standalone.sql`](../supabase/mfc_standalone.sql) |

Either way, the guide only adds tables and functions whose names start with
`mfc_`, so it never clashes with Bank of Dad or anything else in the same project.
Only your two logins can read or write your answers. Both files have been tested
against Postgres: each partner sees the other's answers, while other logins and
signed-out visitors see nothing.

---

## Option A: share Bank of Dad's Supabase project

1. **Finish Bank of Dad's own setup first.** Follow
   [Bank of Dad's setup guide](https://github.com/Inyourfacer/bank-of-dad/blob/main/docs/SETUP.md)
   through step 6. You'll have a Supabase project, the parent logins, and the
   `SUPABASE_URL` and `SUPABASE_ANON_KEY` variables in the Bank of Dad repo.
2. **Add the guide's tables.** In that same Supabase project, open
   **SQL Editor → New query**, paste the whole of
   [`supabase/mfc_with_bank_of_dad.sql`](../supabase/mfc_with_bank_of_dad.sql) and
   click **Run**. It should say "Success. No rows returned".
3. **Connect the site.** Do [Connect the site](#connect-the-site) below, using the
   same two values as Bank of Dad.
4. **Sign in** on each device with your Bank of Dad parent username and password.
   The first of you to sign in becomes orange, the other blue.

What the guide relies on from Bank of Dad:

- **Who's who:** it reads Bank of Dad's `members` table to find the two parents
  of your family. It never changes that table, and the kids' tablet login can't
  see the guide's answers.
- **Staying awake:** Bank of Dad's daily job keeps the database awake for both.
- **Set up family is safe:** that job never deletes anything, so it leaves the
  guide's tables alone.

---

## Option B: the guide's own Supabase setup

### 1. Get a Supabase project

Sign up at [supabase.com](https://supabase.com) and click **New project**. Name it
something like `money-for-couples`, choose a strong database password (save it in
your password manager; the guide never needs it), and pick the region closest to
you. Wait a minute or two for it to start.

Already made a project for Bank of Dad but never finished its setup? You can use
that one instead. The guide's tables sit alongside Bank of Dad's without clashing,
and you can still finish Bank of Dad's setup later. Just don't also run the
Option A file.

### 2. Turn off public sign-ups

So only the two logins you add can ever sign in:

1. Click **Authentication**, then under **Configuration** click
   **Sign In / Providers**.
2. Turn **Allow new users to sign up** **off**. Leave the **Email** provider on.
3. Click **Save changes**.

### 3. Add your two logins

Under **Authentication → Users**, click **Add user → Create new user**, once for
each of you:

- **Email:** a real email address (nothing is sent to it)
- **Password:** at least 8 characters
- Tick **Auto Confirm User**

### 4. Add the guide's tables

Open **SQL Editor → New query**, paste the whole of
[`supabase/mfc_standalone.sql`](../supabase/mfc_standalone.sql) and click **Run**.
It should say "Success. No rows returned".

### 5. Link your two logins as a couple

In a new SQL Editor query, run this with your own emails and first names. The
first person listed becomes orange, the second blue:

```sql
select public.mfc_add_couple('alex@example.com', 'Alex', 'sam@example.com', 'Sam');
```

It should answer "Linked Alex (orange) and Sam (blue)."

### 6. Connect the site

Do [Connect the site](#connect-the-site) below.

### 7. Sign in

On each device, open the site, tap **Sign in**, and use your email and password.

---

## Connect the site

GitHub Pages is already turned on for this repo, at
`https://inyourfacer.github.io/money-for-couples/`.

1. In Supabase, open **Project Settings → API Keys** (older dashboards:
   **Project Settings → API**) and keep it open.
2. In this repo on GitHub, open **Settings → Secrets and variables → Actions →
   Variables** and add two repository variables:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the **Project URL**, e.g. `https://abcd1234.supabase.co` |
   | `SUPABASE_ANON_KEY` | the **anon / publishable** key. It's public by design: the access rules decide what each person can see. |

   Never add the `service_role` / secret key to this repo. The guide doesn't need it.
3. Open **Actions → Deploy to GitHub Pages → Run workflow**. When it finishes,
   open the site: the button at the top now says **Sign in**.
4. Optional: **Actions → Keep Supabase awake → Run workflow** once to check it
   reaches your database. It then runs by itself every day.

---

## How to use it

- **Alone**, on your own phone: listen to the lecture, do the exercise, and
  write down why you answered as you did. Your partner's answers stay hidden.
  Tap **I'm ready to talk** when you're done.
- **Together**, on one screen with either of you signed in: switch to
  **Together** to see both of you side by side, talk through the prompts, and
  write down **What we agreed**. Those notes go into your joint Rich Life plan.

Shared exercises (net worth, spending plan, accounts, debt, the meeting plan) are
one form for both of you. They're best filled in together. If you both edit the
same one on two devices at the same moment, the last save wins.

## Good to know

- **Free projects pause** after about a week of no use. The daily **Keep Supabase
  awake** job prevents that. If it happens anyway, open the Supabase dashboard
  and click **Restore**.
- **Forgot a password?**
  - Option A: reset it the Bank of Dad way (edit the family config, update the
    `FAMILY_CONFIG` secret, run **Set up family**).
  - Option B: in **Authentication → Users**, open the user and send a password
    reset, or delete and re-add them with the same email.
- **Swap colours?** In **Table Editor → mfc_seats**, swap the `a` and `b` values
  in your two rows.
- **Start over?** In **Table Editor → mfc_docs**, delete your rows. This can't be
  undone.
- **Remove the guide's tables** (leaves everything else alone). In the SQL Editor:
  - Option A:
    ```sql
    drop table public.mfc_docs, public.mfc_seats;
    drop function public.mfc_me(), public.mfc_family_id();
    ```
  - Option B:
    ```sql
    drop table public.mfc_docs, public.mfc_seats, public.mfc_members;
    drop function public.mfc_me(), public.mfc_family_id(), public.mfc_add_couple(text, text, text, text);
    ```
