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

Then open the address it prints, usually **http://localhost:3000** (if that port is busy it picks the
next free one).

`server.mjs` also forwards API calls: the page calls `/pf-api/...` on the same server, and the server
passes them on to the backend. That's why it works on any port. Don't open `index.html` by double-clicking
it, and don't serve the folder with another static server: the page would then call the backend directly,
and the backend's CORS rules only allow a few origins (`localhost:3000`, `localhost:5173` and the
production web frontend).

### Hosting it online

**Vercel (works as is):** import this repo as a new Vercel project and deploy, with no settings or
environment variables. `api/proxy.js` does the same forwarding as `server.mjs`, and `vercel.json` routes
`/pf-api/...` and `/pf-config.js` to it, so the backend's CORS rules don't apply.

**GitHub Pages:** GitHub Pages only serves static files, so the proxy can't run there, and the backend blocks requests from
`https://lostrunes.github.io`. The hosted copy will connect once the backend team adds that origin to
its CORS allow-list. Until then it shows "The API blocks this website".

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
