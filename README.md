# Kilátó

**What is within 1 km of you in Budapest, on your phone: sights, cafés, shops and services, nearest first, with open
now and Wikipedia links.**

![Kilátó at Deák tér on a phone](docs/screenshot.png)

Kilátó ("lookout" in Hungarian) is one static web page. Open it, allow location, and it lists every place within
1,000 m:

- **Near here now.** Above the list, the nearest open place to eat or drink, the nearest open shop and the nearest sight
  with a Wikipedia article.
- **Two orders.** Nearest first, or most relevant: one score from distance, category, a Wikipedia article and open now.
- **Category filters** that work with either order.
- **Open now**, worked out from OpenStreetMap opening hours. When the hours can't be read for sure, the page says
  "hours unclear".
- **Wikipedia links**, in the phone's language first, then Hungarian, each marked with its language code.
- **Updates as you walk**, without a reload.
- **Hungarian or English**, following the phone, with a switch in the page.
- **Names as OpenStreetMap has them**, with the name in the page's language underneath when it differs.

If location is off, tap or drag the map, or search a place by name. While the page follows your location, a tap on the
map only closes the open place and a drag only moves the map, so a stray thumb never loses your position; "Look around
here" then moves the list to where you dragged. The phone's Back button closes an open place, search or About. Outside
Budapest the page says it covers Budapest only for now.

## Run it

```sh
npm install
npm run data   # first time only: builds public/data from OpenStreetMap and Wikipedia (about 15 minutes)
npm run dev
```

Open the address Vite prints. To try the page at once without building the data, `npm run dev:demo` uses the recorded
test slice (the cells around Deák tér, Újpest centre and Csepel centre).

The dev server answers on this computer only. `npm run dev:lan` opens it to your local network, so a phone on it can
open the "Network" address. Phones only share location with `https://` pages or `localhost`, so on a phone use the
published page, or tap the map instead.

`npm run data` needs Python 3 with `pip install osmium==4.3.2`, and about 400 MB in `.cache/`. It downloads the
Geofabrik Hungary extract (332 MB) and asks Wikipedia for the geotagged articles in Budapest, one request at a time.
Answers are cached for the week. Set `KILATO_UA` to a User-Agent with your contact details, as Wikimedia asks:
`KILATO_UA="Kilato-data-builder/0.1 (https://github.com/you/kilato)" npm run data`.

## Test it

```sh
npm test            # unit tests: opening hours, distance, order, names, the data pipeline on recorded answers
npm run test:e2e    # browser tests on a production build, with recorded data and a faked location
```

The browser tests never use live services. Data comes from `test/fixtures/` and map tiles from a local image. A
request to any other host fails the test. Each test runs twice, as an Android phone (Chromium) and as an iPhone
(WebKit, the engine of Safari). Once per machine, run `npx playwright install chromium webkit`.

The nearby list also has a property check. `node verify/nearby-check.mjs` runs the page's own list steps
(`src/core/listing.ts`) through every state of a small model: 4 positions, 10 places, 3 categories, 2 orders and 5
clock times. It checks that the list holds exactly the places within 1,000 m and that both orders hold. It also
checks the scores against `docs/spec.md` and that "open" shows only when the hours give it. `node
verify/location-check.mjs` does the same for where the list is centred (`src/core/location.ts`): following the phone,
a picked spot, location errors, and what the note over the map says and offers in each state. `verify/ledger.tsv`
lists each property with the command that checks it. `verify/mutation/` holds the reports of planted defects, so you
can see which ones each check catches.

## Publish it on GitHub Pages

1. Push the repository to GitHub.
2. Under **Settings > Pages**, set **Source** to **GitHub Actions**.
3. Under **Actions**, run **Data and Pages** by hand once, and check that it finished green, before you give anyone the
   address. The workflow has not run anywhere yet. Then open the page once on a real iPhone: the tests run WebKit, which
   is close to Safari but not the same.

`.github/workflows/pages.yml` rebuilds the data every Monday from the newest extract and publishes the page. The page
shows the date of its data. After 10 days it warns that the weekly rebuild may have stalled. GitHub switches off a
scheduled workflow in a repository with no activity for 60 days: if the warning shows, run **Data and Pages** by hand
and switch the workflow back on under **Actions**.
`.github/workflows/ci.yml` runs the tests on every push.

## How it decides

[`docs/spec.md`](docs/spec.md) has the rules: what counts as a place, the relevance weights, how opening hours are read,
and what is sent where. [`docs/real-data.md`](docs/real-data.md) compares the real counts with the planning numbers.

## Privacy

Your position stays on your phone. The page asks this site for data cells of about 1 km by name, and the OpenStreetMap
tile server for the map images on screen. Neither request holds your coordinates. A browser test checks this on every
run. There are no cookies, no analytics and no accounts.

## Credits and licence

Map data and places: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Map tiles:
OpenStreetMap, used under the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). Articles:
Wikipedia, CC BY-SA 4.0. Typeface: Jost, SIL Open Font Licence.

Code: MIT, see [LICENSE](LICENSE).
