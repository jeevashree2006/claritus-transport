# Error tracking and alerts

The API reports every unexpected error (HTTP 500s, crashes, unhandled rejections in the AI agent worker) to
**Sentry** when `SENTRY_DSN` is set in `server/.env`. Without it nothing is sent and the app works as before.
No personal data is sent (`sendDefaultPii` is off).

## Switch it on (once)

1. Create a free project at https://sentry.io, platform **Node.js**, and copy its **DSN**.
2. In `server/.env` on the production server:
   ```
   SENTRY_DSN=<the DSN>
   SENTRY_ENVIRONMENT=production
   GIT_SHA=<the commit you deployed>      # shows which version an error came from
   ```
3. Restart the API (`pm2 restart claritas-api`). Test it: the first real 500 appears in Sentry within seconds.

## Alerts to create in Sentry (Alerts > Create alert; this part is set in the Sentry website, not in code)

| Alert | Condition | Send to |
| --- | --- | --- |
| New error | A new issue is created | Email / Slack of the on-call person |
| Error spike | Errors > 10 in 5 minutes | Email / Slack |
| Regression | An issue marked resolved happens again | Email / Slack |

Also add an uptime check (UptimeRobot, Better Stack or similar) on `https://<your domain>/api/health`, every
minute, alerting by email or phone when it fails. That catches the server being down, which Sentry cannot.

## Logs

Logs are JSON lines from Pino (`LOG_LEVEL=info` by default). With PM2: `pm2 logs claritas-api`.
Request logs skip `/api/health`; the `Authorization` header is redacted.
