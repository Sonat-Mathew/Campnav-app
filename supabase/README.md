# Supabase setup (once per project)

1. **Database.** Supabase dashboard > SQL Editor > New query. Paste all of `setup.sql` and press Run. It creates the tables, the access rules and the public `maps` storage bucket.
2. **Sign-ups without email.** Authentication > Sign In / Providers > Email: turn **Confirm email** off. Supabase's built-in mailer only sends to your own team's addresses, two emails an hour, so confirmation emails would never reach other users. (Password reset emails have the same limit; add your own SMTP server under Authentication > Emails if you need them.)
3. **Your account.** Open the site's `studio.html`, press Sign in > Create an account.
4. **Make yourself super-admin.** SQL Editor, with your email:
   ```sql
   update public.profiles set role = 'superadmin', admin_status = 'approved'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
5. Approve other admins and take maps down at `admin.html`.
6. **Live location sharing.** SQL Editor: paste all of `sharing.sql` and run it once. It adds the `shares` table and the Realtime rules: a person's position goes only to the people they chose, or to everyone signed in on that campus. Positions are never stored.

## Who can do what

| | Anyone | Signed-in user | Approved admin | Super-admin |
|---|---|---|---|---|
| Find and open published maps | ✓ | ✓ | ✓ | ✓ |
| Bookmarks synced to the account | | ✓ | ✓ | ✓ |
| Share live location, see people sharing with them | | ✓ | ✓ | ✓ |
| Ask for admin access | | ✓ | | |
| Create campuses, save drafts online, publish | | | own campuses | own campuses |
| Approve admins, take any map down | | | | ✓ |
