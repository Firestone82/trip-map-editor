# Trip map editor

Plan a trip on a map and turn it into an animated 3D map: a vehicle rides the route over real terrain, with stops,
kilometres and heights. The result can be saved as an MP4 video (Full HD or 4K) or as a picture.

**Live:** https://firestone82.github.io/trip-map-editor/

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

```bash
npm install
npm run dev           # http://localhost:5173, builds again after every change
npm run build         # one self-contained dist/index.html, also works from disk
npm run lint
npm test              # unit tests
npm run test:browser  # needs a build and an installed Chrome (or CHROME=/path/to/chrome)
```

Every push to `master` is checked, built and deployed to GitHub Pages.

| File            | What it does                                                                          |
| --------------- | ------------------------------------------------------------------------------------- |
| `src/state.js`  | the trip, editor and film state                                                       |
| `src/i18n.js`   | Czech source texts and the English dictionary                                         |
| `src/core.js`   | geometry, transports, routing services, terrain heights                               |
| `src/edit.js`   | editing map, list of stops, menus, opening and saving files                           |
| `src/camera.js` | camera modes: distance, direction and terrain that would hide the route               |
| `src/plan.js`   | turns a trip into a film: timing, camera path and label positions for every moment    |
| `src/film.js`   | draws the film (MapLibre terrain, WebGL route line, canvas labels), player and export |
| `src/main.js`   | connects the page with the modules                                                    |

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
