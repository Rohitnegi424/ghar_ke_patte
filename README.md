# Ghar ke Patte!

A browser-based bluff card game for private rooms of 2–20 players. Hosts choose the seat limit, the number of 52-card decks and how many winners to rank. Players join with a room ID and passcode or an invite link. A seat survives refreshes in the same tab.

## Run locally

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173), host a room and open the invite in a second tab to join as another player. For a production build on your machine, run `npm run build` and `npm run preview`. Run `npm test` for the game rule checks.

Local rooms use memory when Redis is unset. They disappear when the development server restarts. To enable voice locally, run a [LiveKit development server](https://docs.livekit.io/transport/self-hosting/local/) and set `LIVEKIT_URL=ws://127.0.0.1:7880`, `LIVEKIT_API_KEY=devkey` and `LIVEKIT_API_SECRET=secret` in a local `.env`. Test microphone access through localhost. Phones on your local network need an HTTPS game URL and a voice endpoint they can reach.

## Publish on Vercel

1. Sign in to a personal Vercel account and import the project or run `npx vercel link` here. Vercel uses the included Vite configuration and serves `/api/room` as a Node.js function.
2. Connect a free [Upstash Redis database](https://vercel.com/marketplace/upstash/upstash-kv) to the Vercel project. The server reads either `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` or the integration’s `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Vercel rooms require shared Redis so turns and hands stay consistent between function invocations.
3. Create a [LiveKit Cloud](https://cloud.livekit.io/) project and add `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` as server environment variables in Vercel. Players can opt into voice and start with their microphone muted. Keep provider credentials out of browser code.
4. Deploy with `npx vercel deploy --prod`. Test by joining the HTTPS URL from two devices, then deal and join voice.

## Production operations

- Check `GET /api/health` for application liveness. It uses no Redis commands. Also verify room creation and one invite join after a production deploy.
- The browser slows polling in background tabs, backs off after failures, and honors `Retry-After`. Unchanged room replies carry only presence and timing information. Each warm Vercel instance shares short-lived Redis reads for the same room, and every room update still uses atomic Redis comparison.
- Monitor function errors and usage in Vercel. Unexpected room API errors include a request ID and a `room_api_failure` log entry. Those log entries omit player names, room codes and credentials.
- Leave Vercel’s platform DDoS protection enabled. The app also limits room creation and joining by IP across instances, limits voice token requests per seat, and enforces same-origin browser requests. Keep API credentials in production environment variables. For a custom LiveKit host, allow its HTTPS and WSS origin in the production Content Security Policy.

Free capacity is shared across rooms. At normal foreground polling rates, 20 active players generate roughly 20,000–35,000 Vercel function requests per table-hour. Redis requests are lower when many polls share a warm instance. Watch the [Vercel Hobby limits](https://vercel.com/docs/limits) and the [Upstash free allowance](https://upstash.com/pricing/redis). LiveKit’s Build plan includes [5,000 participant-minutes per month](https://docs.livekit.io/deploy/admin/quotas-and-limits/). A full 20-person table connected to voice for an hour uses 1,200 participant-minutes.

## Rules used at this table

- Deals use standard decks without jokers. Hand sizes differ by at most one card.
- The first player and play direction are random. The opening player picks the chaal number for that round. All remaining players use the same chaal until the next round.
- A check reveals the latest cards played, even after other players pass. If any card differs from the chaal, the player who laid it takes the whole pile and the checker sets the next chaal. If every card matches, the checker takes the pile and the player who laid the cards sets the next chaal. If that player just placed and the match continues, the next eligible player in turn order opens.
- When everyone else passes, discard the pile. The next eligible player after the last play opens the next round.
- A player who empties their hand earns a place when another play supersedes theirs, everyone else passes, or a challenge proves it truthful. If the match awards every place, the final player receives the last place automatically.
- Every turn lasts up to 30 seconds. The game advances the turn on a timeout.
- Empty rooms expire after 10 minutes. When the last player closes their tab, that countdown starts after the game detects the disconnect.
