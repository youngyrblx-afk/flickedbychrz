# Flickedbychrz

Website for Flickedbychrz sports photography. Hosted on Netlify; every push to `main` goes live automatically.

- `index.html` — the whole site
- `photos/` — gallery and About photos
- Bookings are sent through Netlify Forms (form name: `booking`)

## Travel fee

`netlify/functions/travel.mjs` works out the driving distance to the game location and the travel fee
(free up to 15 mi, $5 to 25, $10 to 35, $15 to 50, custom quote over 50). It needs these Netlify
environment variables (Project configuration → Environment variables). They are never in this repo:

- `ORS_API_KEY` — free openrouteservice key from https://account.heigit.org
- `TRAVEL_ORIGIN_ADDRESS` — the private starting address

If they're missing or the map service is down, the site adds no travel fee and says Chris will confirm it.
