# Linkly: URL Shortener with Analytics

A full-stack URL shortener with Redis caching, Redis-based rate limiting, and per-link click analytics (total clicks, country, daily trend).

**Live demo:** https://trylinklygo.vercel.app
**Backend API:** https://linkly-jt8v.onrender.com/api

![Dashboard](./screenshots/dashboard.png)
![Analytics](./screenshots/analytics.png)
![Profile](./screenshorts/profile.png)

## Features

- Create short links with validated URLs and collision-safe 6-character base62 codes
- JWT authentication with a personal dashboard of your links
- Click analytics: total clicks, clicks by country, clicks by day
- Country detection from the visitor's IP using `geoip-lite` (the IP itself is never stored)
- Redis caching for redirects, the dashboard list, and analytics
- Redis rate limiting (fixed window, atomic Lua script) with `X-RateLimit-*` and `Retry-After` headers
- Fail-open design: if Redis is unavailable, requests fall back to PostgreSQL

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | [React + Vite], deployed on Vercel |
| Backend | Node.js, Express, deployed on Render |
| Database | PostgreSQL |
| Cache / Rate limiting | Redis (Redis Cloud in production, Docker locally) |
| Geolocation | geoip-lite |

## Architecture

```
Client
  |
  v
Express API
  |-- Rate limiter (Redis, atomic Lua script)
  |
  |-- Redirect: Redis hit  --> 302 redirect
  |             Redis miss --> PostgreSQL --> store in Redis --> 302 redirect
  |
  '-- trackClick (async, not awaited) --> PostgreSQL (clicks_count + click_events)
```

## How Redis Is Used

| Use case | Key pattern | TTL |
|----------|-------------|-----|
| Redirect cache | `short:<code>` | 60 s |
| Dashboard list | `urls:<userId>` | 60 s |
| Analytics | `analytics:<userId>:<code>` | 60 s |
| Rate limiting | `rate:<route>:<userId or IP>` | per window |

## Rate Limits

| Route | Limit |
|-------|-------|
| Login | 5 / minute |
| Create short URL | 10 / minute |
| Analytics | 30 / minute |
| Redirect | [your value] / minute per IP |

Exceeding a limit returns `429 Too Many Requests` with a `Retry-After` header.

## Performance

Load tests on the redirect endpoint, 0% errors in all runs.

| Test | Virtual users | Duration | Requests | Req/s | Avg | P95 | P99 |
|------|---------------|----------|----------|-------|-----|-----|-----|
| Local (with Redis) | 20 | 2 min | 35,589 | ~296 | 54 ms | 94 ms | 147 ms |
| Local (with Redis) | 100 | 2 min | 86,247 | ~716 | 102 ms | 200 ms | 242 ms |
| Deployed (Render free tier) | 100 | 1 min | 3,800 | ~131 | 520 ms | 730 ms | 860 ms |

Notes:
- Local runs had the load tool, Node, PostgreSQL and Redis all on one laptop, so the numbers are conservative.
- The deployed run includes network distance and the Render free-tier CPU limits, so it should not be compared with the local runs.
- [Add a "without cache" row here after re-running the test with the Redis lookup disabled. Only use measured numbers.]

## API Endpoints

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| POST | `/api/shorten` | Optional | Create a short URL |
| GET | `/api/:short_code` | No | Redirect and record the click |
| GET | `/api/urls` | Yes | List your links |
| GET | `/api/analytics/:short_code` | Yes | Click analytics for a link |
| POST | `/api/login` | No | Log in |

*(Adjust paths to match your real routes.)*

## Design Decisions

- **Non-blocking click tracking.** The redirect does not wait for the database write, so latency stays low. Clicks are counted on both cache hits and cache misses.
- **Short TTL instead of invalidation for analytics.** Every click changes the data, so a 60 s TTL caps database load without deleting keys on each click.
- **Invalidation for the dashboard list.** The cache is cleared when a link is created or deleted, so users see changes immediately.
- **User id in cache keys** for dashboard and analytics, so one user can never read another user's cached data.
- **Atomic rate limiting.** A Lua script runs `INCR` and `EXPIRE` together, so no counter is left without an expiry.
- **Fail-open Redis.** `enableOfflineQueue: false` and a single retry make Redis errors fail instantly, and every cache call falls back to PostgreSQL.
- **Privacy.** Only the country is derived from the IP address. The IP is never stored.

## Run Locally

```bash
git clone https://github.com/Abhinash447/Linkly
cd linkly

# Start Redis
docker run -d --name linkly-redis -p 6379:6379 redis:7

# Backend
cd backend
cp .env.example .env     # fill in the values
npm install
npm run dev

# Frontend
cd ../frontend
npm install
npm run dev
```

### Environment variables

```
DATABASE_URL=
REDIS_URL=redis://localhost:6379
JWT_SECRET=
PORT=8000
```

## Deployment Notes

- **Backend (Render):** set `DATABASE_URL`, `REDIS_URL` and `JWT_SECRET` as environment variables. Set `app.set("trust proxy", 1)` so `req.ip` is the real client IP behind Render's proxy.
- **Redis (Redis Cloud):** free 30 MB database. Keep it in a region close to the backend.
- **Frontend (Vercel):** includes a `vercel.json` rewrite so refreshing a route like `/analytics/:code` serves `index.html` instead of a 404.
- **Database index:** `CREATE INDEX idx_click_events_url_time ON click_events (short_url_id, clicked_at);` speeds up analytics queries.

## Future Improvements

- Custom aliases
- Per-link expiry date
- Batch click counts in Redis and flush to PostgreSQL
- Sliding-window rate limiting
- Automated tests for URL validation, code generation and the rate limiter