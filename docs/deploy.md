# Running it for a real pool

Docker runs three containers: the app, Postgres for the data, and a Cloudflare Tunnel, which puts the pool on a public
address without opening your home network.

You need Docker with Compose, and a domain whose DNS is on Cloudflare.

## 1. Set the season and the secrets

The season is `season` in `src/core/config.js`. Set it before the first start, because the pool keeps its own copy after that.

Copy `.env.example` to `.env` and replace every `change-me` value. Never commit `.env`.

- `ADMIN_PASSWORD`: the password for the admin pages.
- `SERVER_SECRET`: `openssl rand -hex 32` makes a good one.
- `POSTGRES_PASSWORD`: use the same value inside `DATABASE_URL`.
- `CF_TUNNEL_TOKEN`: from step 2.

## 2. Create the tunnel

Create a tunnel in Cloudflare and put its token in `.env`. Give it a public hostname, such as `pool.example.com`, that
points to the HTTP service `app:8080`. That's the container's name on Docker's own network, not `localhost`.
[Cloudflare's guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) has the current steps.

## 3. Start it

```
docker compose up -d --build
docker compose logs -f app
```

## 4. Set up the pool

Log in at `/admin`, then:

1. **Settings:** set the playoff teams and each round's deadline, about an hour before the first kickoff. A round with no
   deadline never locks.
2. **Players:** import the playoff teams' players from Sleeper. You can also paste a list, but those players' scores
   have to be typed in.
3. **Entries:** add each person and give them a login code.
4. Send everyone the address, their EntryID and their code. `/demo` lets them try it first.

## Good to know

- **Backups.** Settings exports everything except login codes. For a full backup, use the names from your
  `.env`: `docker compose exec -T db pg_dump -U pooluser pool > backup.sql`. Keep that file private, because it includes everyone's
  login codes.
- **HTTPS.** Keep `COOKIE_SECURE=1`. Logins won't stick over plain HTTP while it's on.
- **Use the tunnel.** The limit on wrong passwords trusts the visitor address Cloudflare sends. Someone who reaches port
  8080 directly could fake it, so the port is only open to the computer it runs on.
- **No Docker?** Leave `DATABASE_URL` empty in `.env` and run `node --env-file=.env server/index.js`. The data goes in
  `data/pool-data.json`, which includes login codes. This suits a trial on your own computer. Other devices on your network can reach it, and with plain
  HTTP you need `COOKIE_SECURE=0`.
