# Trip map editor

[![Build and deploy](https://github.com/Firestone82/trip-map-editor/actions/workflows/deploy.yml/badge.svg?branch=master)](https://github.com/Firestone82/trip-map-editor/actions/workflows/deploy.yml)
[![Live demo](https://img.shields.io/badge/live-demo-d7263d)](https://firestone82.github.io/trip-map-editor/)
[![Last commit](https://img.shields.io/github/last-commit/Firestone82/trip-map-editor)](https://github.com/Firestone82/trip-map-editor/commits/master)
[![TypeScript](https://img.shields.io/github/package-json/dependency-version/Firestone82/trip-map-editor/dev/typescript?logo=typescript&logoColor=white&label=TypeScript&color=3178c6)](tsconfig.json)
[![Sass](https://img.shields.io/badge/Sass-SCSS-cc6699?logo=sass&logoColor=white)](src/scss)
[![MapLibre GL JS](https://img.shields.io/badge/MapLibre-GL%20JS-396cb2?logo=maplibre&logoColor=white)](https://maplibre.org)
[![Code style: Prettier](https://img.shields.io/badge/code_style-Prettier-f7b93e?logo=prettier&logoColor=black)](.prettierrc.json)

Plan a trip on a map and turn it into an animated 3D map: a vehicle rides the route over real terrain, with stops,
kilometres and heights. The result can be saved as an MP4 video (Full HD or 4K) or as a picture.

**Live:** https://firestone82.github.io/trip-map-editor/

![A trip from Prague to Beroun: the route in the editor, then the animated 3D map](docs/demo.gif)

Everything runs in the browser. There is no server, no account and no API key.

## How to use

1. **Set the route.** Find a place or click the map. Pick the transport for the next part: car, motorcycle, bus, bike,
   walk, train, cable car, boat or plane. GPX, KML and GeoJSON files can be opened too.
2. **Edit the route.**
   - left click on the route: the part is chosen and shown in the list; where more parts share one road, every click
     takes the next one
   - drag the route: lead it another way
   - right click on the route: add a stop or delete the part
   - right click on a point: edit or delete it
   - `Shift` + click on the map: straight part off the roads
3. **Create the map and route.** The film plays right away and can be adjusted:
   - **Show the route:** _Whole trip_ keeps everything travelled so far, _Focus current_ shows the current part and
     the previous one faintly, _From – to_ shows only the current part
   - **Camera:** _Overview_ holds every part in one picture, _Follow route_ travels with the line and turns when a mountain
     would hide it, _Behind vehicle_ flies low behind it. Short parts are shown close up. The camera stays farther from
     fast ones, so the ground never rushes by
   - **Wait at each stop:** the camera changes its view only while the vehicle stands, then the ride starts
   - line thickness, colours per transport, background map, tilt, distance, length and labels
4. **Save** a video, a picture of the whole trip, the trip itself (`.json`) or a GPX file.

Saving a video needs a browser with WebCodecs, so a current Chrome or Edge works best.

## Development

Needs Node.js 22.18 or newer, which runs the TypeScript scripts directly.

```bash
npm install
npm run dev           # http://localhost:5173, builds again after every change
npm run build         # one self-contained dist/index.html, also works from disk
npm run typecheck     # TypeScript in strict mode
npm run lint          # ESLint and Prettier
npm test              # unit tests
npm run test:browser  # needs a build and an installed Chrome (or CHROME=/path/to/chrome)
npm run demo          # records docs/demo.gif; needs a build, Chrome, ffmpeg and the internet
```

### Project layout

```text
src/
  html/       index.html and the parts it includes (<!-- include name.html -->)
  scss/       main.scss and one file per area of the page
  ts/
    main.ts   connects the page with the modules
    state.ts  the trip, editor and film state
    types.ts  types shared by the modules
    i18n.ts   Czech source texts and the English dictionary
    core/     helpers: numbers, geometry, texts, page elements, transports
    services/ routing, the drawn map and terrain heights
    editor/   editing map, list of stops, searching places, opening and saving files
    film/     planning, camera, labels, drawing, player, settings and export
scripts/      build, development server and recording of the demo
test/         unit tests and browser tests with mocked map services
```

The film is made in steps: `film/plan.ts` turns the trip into timing and a camera path with the help of
`film/camera.ts`, `film/labels.ts` and `film/places.ts`. `film/film.ts` then plays it: `film/route-layer.ts` draws the
route with WebGL, `film/overlay.ts` the labels and numbers, and `film/save.ts` saves the video or picture.

### CI/CD

Every pull request and every push to `master` goes through type checking, linting, tests and a build
([deploy.yml](.github/workflows/deploy.yml)). The built page can be downloaded from the run as the `trip-map-editor`
artifact, and `master` is deployed to GitHub Pages. The _Record demo_ workflow ([demo.yml](.github/workflows/demo.yml))
is started by hand; it records a new GIF for this page and commits it to the chosen branch.

## Map services

The app uses free public services meant for normal personal use, please don't use it for bulk downloads:
[OpenFreeMap](https://openfreemap.org), [OpenTopoMap](https://opentopomap.org),
[Waymarked Trails](https://waymarkedtrails.org), [Nominatim](https://nominatim.org) and
[Photon](https://photon.komoot.io) (data © OpenStreetMap contributors), routing by
[FOSSGIS OSRM](https://routing.openstreetmap.de) and [BRouter](https://brouter.de), aerial pictures by Esri, ČÚZK,
basemap.at and EOX (Sentinel-2 cloudless), heights by Mapzen/AWS Terrain Tiles.

The film shows the credits in the corner. If you turn them off, name the sources elsewhere. Check the terms of the
chosen background before any commercial use, above all for the Esri pictures.

Built with [MapLibre GL JS](https://maplibre.org), [mp4-muxer](https://github.com/Vanilagy/mp4-muxer),
[Font Awesome Free](https://fontawesome.com) icons and the Open Sans typeface.

## License

[MIT](LICENSE) for the code. The map services, map data, icons and typeface above keep their own terms.
