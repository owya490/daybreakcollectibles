# Supabase setup

Project: `https://kuqqjucpswxhmwqmrdjl.supabase.co`. The URL and publishable key are
built into `frontend/src/data/remote.js`, so Vercel needs no extra settings. Override
them with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Set
`VITE_SUPABASE_URL=off` to run the sample-data preview on one device.

Never put the secret or `service_role` key in the site or in this repo.

## One-time setup

1. **Create the database.** Done on 4 Dec 2026 through the Supabase connector (migrations `daybreak_initial_schema`, `daybreak_tighten_function_grants`, `daybreak_helper_search_path`). To rebuild elsewhere, paste the whole of `schema.sql` into SQL Editor and click Run; it is safe to run again.
2. **Create your login.** Go to Authentication, Users, Add user, Create new user. Enter your email and a strong password, and tick Auto Confirm User.
3. **Close sign-ups.** Go to Authentication, Sign In / Providers. Turn off "Allow new users to sign up". Admin accounts are only ever created from the dashboard.
4. **Claim the owner account.** Open the site at `/admin` and sign in. The first account to sign in becomes the owner admin. Every later account is refused until it is added (below).
5. **Load stock.** Use Admin, Art Guards, Import Taobao batch, with `frontend/imports/taobao-2026-12-04.json`. To bring over anything you entered in the old preview on a device, use Settings, Your data, Copy preview data from this device on that device.

## Add another admin

Create their user as in step 2, then run this in the SQL Editor:

```sql
insert into public.admins (user_id, email)
select id, email from auth.users where email = 'owen@example.com';
```

## How access works

| Who | Can do |
|---|---|
| Signed-in admin (row in `public.admins`) | Read and write every table. Changes appear live on other admin screens. |
| Shopper (publishable key, not signed in) | Call `store_snapshot`, `reserve_units`, `release_units`, `check_discount`, `place_order` and `join_newsletter` only. |
| Any other signed-in account | Nothing. |

`store_snapshot` returns published stock without cost, sources, notes or locations. It also leaves out discount codes, the newsletter list and API keys.

`place_order` works prices, discount and shipping out again from the database. Each order starts as awaiting payment, and its stock is held for 3 days.
