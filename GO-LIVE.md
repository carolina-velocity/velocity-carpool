# Velocity Carpool – going live

A Carolina Velocity–branded web app. Parents open a link, sign in with an email link (no password, no app store) and can "Add to Home Screen" so it works like an app.

## What's in this folder
- `web/` – the app (upload this folder to a host)
- `supabase/schema.sql` – database tables and privacy rules
- `supabase/seed.sql` – club admin (kupono@carolinavelocity.com) and the 27 teams from the Spring Practice Board

## 1. Database (Supabase, free)
1. supabase.com → New project → name it `velocity-carpool`.
2. SQL Editor → paste all of `supabase/schema.sql` → Run. Then paste `supabase/seed.sql` → Run.
3. Project Settings → API: copy the **Project URL** and the **anon public** key into `web/config.js`.

## 2. Email sign-in
1. Authentication → URL Configuration: set **Site URL** to the app's web address (from step 3) and add it under Redirect URLs.
2. Authentication → Emails → SMTP Settings: turn on custom SMTP. Supabase's built-in email only sends a handful of emails an hour, which isn't enough for club families. Use the club's Google Workspace account (smtp.gmail.com, port 587, with an app password) or a free Resend account.
3. Optional: edit the "Magic Link" email template to say "Sign in to Velocity Carpool".

## 3. Host the app (free)
Netlify Drop (app.netlify.com/drop): drag the `web` folder onto the page. You get a link like `velocity-carpool.netlify.app`. You can rename it, or point a club web address like `carpool.carolinavelocity.com` at it.
(Vercel works too: same `web` folder, no build step.)

## 4. Before families join
1. Open the app, sign in with kupono@carolinavelocity.com, tap **Club admin**.
2. Under **Parks**, press **Find parks on the map** so drive-time estimates work. Check each park says "on the map".
3. Paste the season: on the Spring Practice Board press **Copy season for Sheets**, then paste into "Import the practice schedule". Add games the same way (columns Date, Day, Time, Field, Team, Coach, Type=Game).
4. **Copy all codes** and send each coach their team's code.
5. Replace `web/icons/icon-192.png` and `icon-512.png` with the club crest if you'd like (same sizes).

## 5. Tell families
One Sprocket message from the club with the link, plus coaches posting their team code in team chat.

## Families with more than one player
- One family account; the parent joins each player's team with that team's code and adds the player's first name.
- Home shows every player's practices; siblings at the same park on the same day show as one trip.
- In a carpool, a parent can add a sibling from another team as a **plus one**. The sibling rides along on days their practice is at the same park, and shows in that trip's rider list.

## Finding families who are on the way
- When a family saves their address (or just town and ZIP), the app looks up an approximate location (about 1 km) on OpenStreetMap. Nobody else sees it.
- On Find, each family shows "about X mi from you" and how many extra minutes picking them up would add on the way to the team's usual park (estimated: straight-line distance x 1.3 at about 30 mph).
- Drivers set how far out of their way they'll go (5–30 min). Families that fit come first and are marked **On the way**; others are marked **Out of the way · try meeting halfway**.
- Requests show the same estimate, so a driver can decide before accepting.

## Privacy, in short
- Nothing is visible until a parent joins a team with its code.
- Families see only family name, town, first 3 ZIP digits, ride needs and nights for their own teams.
- Email and phone are shown only after both families accept, or inside a shared carpool.
- Home addresses are optional and shown only to families in the same carpool (never in the team list). Each family picks how their kids get to the driver: picked up at home, dropped off at the driver's home, or meeting at a spot they agree on. The driver gets a Google Maps route with the pickups.
- Rides and chat are visible only to that carpool's families.
- Parents can remove their family at any time (Family tab).
- Each parent agrees that rides are arranged between families and the club doesn't arrange, screen or insure drivers. Check this wording with the club's insurance.
