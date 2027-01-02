# SwipeSmart on a server

Everything runs in Docker on one server:

| Part | What it does |
|---|---|
| `caddy` | Receives visitors and handles `https`. The only part the internet can reach |
| `app` | SwipeSmart: the API and the web pages |
| `migrate` | Runs once per update: changes the database structure and adds new built-in cards |
| `db` | PostgreSQL. Reachable only from inside the server |

## First setup

You need an Ubuntu server with ports 80 and 443 open, and a web address that points to it.

### 1. Install Docker (on the server)

```
ssh -i your-key.key ubuntu@SERVER-IP
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit
```

Connect again so that the last command takes effect.

### 2. Get the code and fill in the settings

```
git clone https://github.com/suresh-javvadi/swipe-smart.git
cd swipe-smart/deploy
cp .env.example .env && chmod 600 .env
openssl rand -hex 24      # run twice, once for each password
nano .env
```

Keep a copy of the two passwords in a password manager.

### 3. Start it and create your account

1. In `.env`, set `ALLOW_REGISTRATION=true`.
2. Start everything. The first time takes a few minutes:
   ```
   docker compose up -d --wait app caddy
   ```
3. Open `https://YOUR-ADDRESS` and create your account.
4. **Straight away**, set `ALLOW_REGISTRATION=false` and run the same command again, so that nobody else can sign up.

The built-in card products, rates, offers, shops and categories are already there. Add your own cards in the app.

To bring the data from another computer instead, make a backup there with `pg_dump -Fc`, copy it to this folder and
run `./restore.sh FILE.dump`.

## Updating

Push your changes to GitHub, then on the server:

```
cd swipe-smart/deploy
./update.sh
```

It gets the code, builds it, takes a backup and restarts the app. If the build or the
database change fails, it stops there and the old version keeps running.

## Backups

`./backup.sh` saves the database to `deploy/backups` and keeps the newest 14. To run it every night at 2:00
(server time), run `crontab -e` and add:

```
0 2 * * * /home/ubuntu/swipe-smart/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
```

**These files are on the same server, so they are lost if the server is.** Copy them to your own computer
regularly:

```
scp -i your-key.key "ubuntu@SERVER-IP:swipe-smart/deploy/backups/*.dump" .
```

To go back to a backup: `./restore.sh backups/FILE.dump`. It asks first, and replaces everything entered since.

## Other tasks

| Task | Command (in `deploy`) |
|---|---|
| Is it running? | `docker compose ps` |
| See errors | `docker compose logs --tail 100 app` |
| Forgotten password | `docker compose run --rm migrate npm run reset-password` |
| Stop it | `docker compose stop` |

**Never run `docker compose down -v`**: the `-v` deletes the database.

## Adding another project

Give it its own folder and compose file. Join its container to the `edge` network (`external: true`), add a block
for it to the `Caddyfile`, and run `docker compose restart caddy`.
