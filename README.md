# PostFridge — interactive preview

A landing page with a working phone on it. The phone is a web port of the PostFridge app and talks to the
live PostFridge backend (`https://blogpostbackend-pzgx.onrender.com`). Nothing on it is dummy data: sign in
with a real account and the feed, posts, likes, saves, comments, follows, notifications and publishing all
hit the real API.

## Run it

Needs Node 18 or newer. No dependencies to install.

```bash
npm start
```

Then open **http://localhost:3000**.

It must be opened on `localhost:3000` (or `localhost:5173`). The backend only accepts browser requests from
those origins and the production web frontend, so opening `index.html` directly, or serving it on another
port or domain, gets blocked by CORS. To host it somewhere (GitHub Pages, Vercel...), the backend team
first needs to add that domain to its CORS allow-list.

The first request can take up to a minute if the free Render server is asleep; the page shows
"waking the server" while it waits.

## What works

- Sign in with email and password, or with a one-time code sent by email. Sessions are refreshed before
  the token expires and a rejected request is retried once after a refresh.
- Home: For You and Following feeds (Unread/All), author stories, infinite scroll.
- Explore: search, topics, trending, fresh voices.
- Post: article body (sanitised), images, video player with processing/failed states, like, save,
  comments, copy link.
- Profiles: stats, follow/unfollow, posts and saved posts.
- Notifications.
- Write: one topic, headline and body (`## ` for a heading, `> ` for a quote). Text posts only; images and
  video are uploaded from the mobile app.

## Files

- `index.html`, `css/site.css`, `js/site.js`: the landing page and scroll tour.
- `js/app.js`, `css/app.css`: the phone app.
- `js/api.js`: API client, session handling and response models.
- `js/motion-kit.js`: small wrapper around [Motion](https://motion.dev) for animations.
- `server.mjs`: tiny static server for local use.
