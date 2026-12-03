# Point · Planning Poker

A small, self-hosted planning poker room for a Scrum team. The app uses only Node's built-in modules, so it has no package installation or external service requirement.

## Run it

Install Node.js 20 or newer, then start the room server:

```sh
node server.js
```

Open `http://localhost:3000`. To use it across an air-gapped LAN, run the server on a computer the team can reach and open `http://<server-lan-address>:3000` on each device. Allow inbound TCP port 3000 in the host firewall. The organiser can copy the room link from **Share session**.

The same project can run in a container:

```sh
docker build -t point-planning-poker .
docker run --rm -p 3000:3000 point-planning-poker
```

For an internet deployment, run the container behind a host or reverse proxy that provides HTTPS. Each open room is shared by the running server process. Rooms and votes live in memory and are removed when the room empties or the process restarts; no sign-up, database, or telemetry is used.

## What it includes

- Organiser-created sessions with a shareable room URL and a short session code.
- Members can leave at any time; the organiser can remove a member or end the session for everyone.
- Named participants and a live vote-completion indicator.
- Private votes until reveal, with organiser-only visibility throughout the round.
- Fibonacci, sequential 0–9 then even numbers to 26, or a custom numeric deck, plus an abstain card.
- A hidden-value slider deck with a configurable maximum, linear or exponential scale, and evenly spaced labels such as T-shirt sizes.
- Median, average, closest card to average, and rounded average summaries.
- Optional round timer, started by the organiser or first vote, with a reminder for people who have not voted.
- Round history, optional team-wide reveal, unanimity celebration, average-match gold stars, and per-device light/dark theme.
