# model.json

Millimetres and degrees. `y` is up and the ground is `y = 0`. Colors look like `#a1b2c3`.

```json
{
  "version": 1,
  "title": "Desk fan",
  "summary": "One line about what it does.",
  "budget": 60,
  "parts": [
    { "id": "base", "name": "Base plate", "source": "printed",
      "shapes": [{ "shape": "box", "size": [120, 6, 80], "at": [0, 3, 0], "color": "#474d58" }] },
    { "id": "brain", "name": "ESP32", "source": "bought", "catalog": "esp32", "use": "Control", "at": [0, 6, 20] },
    { "id": "power", "name": "Converter", "source": "bought", "catalog": "buck", "use": "Power", "at": [-30, 6, -20] }
  ],
  "wiring": [
    { "from": "power.OUT+", "to": "brain.5V", "kind": "power", "volts": 5, "wire": "20 AWG orange" },
    { "from": "power.OUT-", "to": "brain.GND", "kind": "ground", "wire": "20 AWG black" }
  ],
  "supplies": [{ "name": "PETG filament, 1 kg", "use": "Printed parts", "price": 20, "qty": 1 }]
}
```

A supply that covers the wire of the project also gets `"wire": true`, and one that covers its screws gets `"screws": true`.

## Parts

| Field | Meaning |
|---|---|
| `id` | Starts with a letter. Keep it stable: notes and moves point to it |
| `source` | `printed`, `bought`, `owned`, or `supply` (shown in 3D, paid for in `supplies`) |
| `catalog` | An id from the `parts` command. Gives the shape, size, price, voltage limits and typical current |
| `shapes` | Your own geometry. Needed without `catalog`; replaces the catalog shape if both are set |
| `at`, `rotate` | Place the whole part. Rotation is around x, then y, then z |
| `qty`, `use`, `price`, `url` | For the cart. `price` is a rough estimate in US dollars; real offers go in [prices.json](#prices) |
| `electric` | For a part without `catalog`: `{ "mA": 120, "peakmA": 500, "stallmA": 1800 }`. A supply has `{ "source": true, "maxmA": 2000, "mAh": 2600 }`, a converter `{ "converter": 0.9, "maxmA": 3000 }` where 0.9 is its efficiency |

A catalog part's origin is the middle of its underside, so `at` is the point it stands on. `parts` prints each part's `size` in mm and `sizeFrom`, the page it comes from. Leave the parts' own `shapes` out unless the real part looks different; to stand a part up, use `rotate`.

Give every part that moves on its own (each wheel, each motor, a gate) its own entry, with its shapes around `[0, 0, 0]` and `at` on its axle.

## Shapes

`at` is the center of the shape, relative to the part.

- `{ "shape": "box", "size": [x, y, z] }`. `"round": 3` rounds the four upright edges.
- `{ "shape": "cylinder", "radius": 10, "height": 40, "axis": "x" }`. `axis` is `y` unless set. Use `radiusBottom` and `radiusTop` for a cone or funnel. `"wall": 3` makes it a real tube, ring or funnel with that wall thickness.
- `{ "shape": "sphere", "radius": 33 }`
- `{ "shape": "tube", "radius": 2, "path": [[0, 0, 0], [0, 60, 20], [80, 90, 20]] }`. A solid round line, such as a hose, filament or a ready-made cable, that bends smoothly through every point. List electrical wires you connect yourself under `wiring` instead, so they are measured.
- `{ "shape": "plate", "height": 4, "outline": [[0, 0], [80, 0], [80, 40], [0, 60]] }`. Any flat outline of `[x, z]` points, `height` thick along `y`. To draw it as seen from the side, use `"rotate": [-90, 0, 0]`: the second number of each point then goes up.

A box, a plate and a plain cylinder can have `"holes": [{ "at": [0, 0], "radius": 1.7 }, { "at": [20, 0], "size": [12, 6], "round": 2 }]`. They go all the way through along the shape's own `y` (for a cylinder, along its `axis`), measured from its center, and must stay inside the shape. Another shape that covers a hole fills it again. Use radius 1.7 for an M3 screw to pass and 1.3 for it to bite.

Any shape can also have:

- `finish`: `matte`, `plastic` (default), `gloss`, `rubber`, `metal` or `brushed`
- `repeat`: `{ "count": 4, "step": [20, 0, 0] }` for a row, `{ "count": 6, "turn": [0, 60, 0] }` for a ring around the part's origin, or a list of two rules for a grid

Model what matters for the build at true size: wall thickness, holes, mounts, clearances, shafts. Look up the size of a real part on a page you open, and do not guess it. Make parts touch what holds them; nothing should float or pass through something else. Two faces in exactly the same plane flicker, so offset one by 0.1 mm.

## Guide

The Guide tab shows printable assembly sheets: tools, parts, one drawing per step, and the wire list. Without `guide` it works out an order by itself, which knows nothing about access or safety, so write the steps:

```json
"guide": {
  "tools": ["Hex key 2.5 mm"],
  "before": ["Keep the battery disconnected until every step is done."],
  "steps": [
    { "title": "Screw the motor to the plate", "add": ["plate", "motor"], "from": { "plate": [0, 0, 0], "motor": [0, 0, -60] }, "view": [145, 20] },
    { "title": "Put the wheel on its hub", "apart": true, "add": ["hub", "wheel"] },
    { "title": "Slide the wheel onto the shaft", "text": "Leave a gap to the plate.", "join": ["hub", "wheel"], "from": [0, 0, 90] },
    { "title": "Connect the wires", "wires": true }
  ]
}
```

- `add`: the parts that go on in this step. Every part belongs in one step.
- `from`: how far away in mm the new parts are drawn, `[x, y, z]` or one for each part. The arrow points from there to their place. Leave it out for a sensible guess, or use `[0, 0, 0]` for no arrow. The exploded view uses the order of the steps and these directions too, and works out the distances itself.
- `view`: `[turn, tilt]` in degrees. `[35, 25]` unless set; a turn of 145 to 215 looks at the back.
- `apart`: parts put together on the table. A later step brings them in with `join`.
- `take`: parts that come off, for something that must be taken apart first. `show`: draw only these parts besides the new ones. `try`: a fitting test, after which the parts come off again; a part that is only a test piece needs no other step. `wires`: draw all wires.

Screws appear by themselves in the first step where all parts they hold are there. Look at every drawing in the tab: the new part and its screws must be visible, a person must be able to reach each screw at that moment, and nothing may be locked in before its turn. Put the battery last.

## Screws

Put every screw and nut in the top-level list `screws`. They are drawn in 3D, counted and checked against the holes. Do not draw them as shapes of a part.

```json
"screws": [
  { "size": "M3", "length": 12, "holds": ["lid", "case"], "into": [0, -1, 0], "at": [[-40, 30, 20], [40, 30, 20]] },
  { "size": "M4", "length": 16, "head": "button", "nut": 10, "holds": ["arm", "socket"], "into": [0, 0, 1], "at": [[83, 392, 4]] },
  { "size": 5, "length": 50, "wall": true, "holds": ["bracket"], "into": [0, 0, -1], "at": [[0, 200, 8]] }
]
```

- `at`: one point per screw in model millimetres, on the surface under the head. For `countersunk` and `set` it is the top of the screw. `into` is the direction the screw goes in. The points do not move with a part, so update them after a move.
- `holds`: the parts it joins, the one under the head first. The screw moves, hides and explodes with that part. Set `moves` to another part id if it turns with that one instead.
- `size`: M2, M2.5, M3, M4, M5, M6 or M8. A plain number is the diameter in mm of a pointed screw for wood, plastic or a wall plug.
- `head`: `socket` (default), `button`, `pan`, `countersunk` or `set`. A pointed screw has `pan` (default) or `countersunk`.
- `nut`: distance in mm from the head to the near side of the nut.
- `from`: the part it comes with, such as the screws in a servo bag. It is then left off the shopping list.
- `wall`: true if it goes on into a wall or another surface that is not in the model.
- `note`: anything to know when fitting it.

`VH check` reports a screw that is too short, a hole it cannot pass or cannot bite in, a head or tip that hits something, and small holes without a screw. Give a hole for something else a `use`, such as `{ "at": [0, 0], "radius": 2.2, "use": "shaft" }`.

## Printing

The Export tab prints every part with `"source": "printed"`:

- Shapes that touch become one piece; shapes that do not become separate pieces.
- Shapes with `"finish": "rubber"` become their own pieces in flexible filament. Shapes with `"finish": "metal"` are left out.
- The app chooses the side to print on and cuts what is larger than the bed. A solid box prints as a solid block, so build a tank or a cover from a floor and a box with a large hole.

## Wiring

`from` and `to` are `partId.pin`. `kind` is `power`, `signal` or `ground`. Put `volts` on every power wire and the direction it flows in `from` and `to`. Use the pin names that `parts` lists under `power`, or the voltage check cannot match them; all pins are listed under `pins`.

Every wire is drawn in 3D and measured from pin to pin, along surfaces and around parts. Start `wire` with the gauge and colour, such as `20 AWG red`, so the shopping list can add up the lengths. `M+ / M-` counts as two wires; `"count": 3` sets another number. Give your own parts `"pins": { "+": [x, y, z] }` in the part's own frame, or the length is measured from the middle of the part.

To lead a wire through a channel or a hole, add `"via": [[x, y, z], ...]` in model millimetres. The wire finds its own way to the first point, runs straight from each point to the next, and finds its own way from the last one. Give the channel real geometry too: walls, and a hole wherever a wire passes a plate. The points do not move with a part, so check them after a move.

## Code

One entry per program. A board can have several, such as a parts test and the real program.

```json
"code": [{
  "id": "fan", "name": "Fan control", "board": "brain",
  "about": "Turns the fan on when it is warm.",
  "libraries": ["OneWire@2.3.8"],
  "before": ["Disconnect the power supply. USB powers the board during the upload."],
  "after": ["Connect the power supply. The fan must stay off until it is warm."]
}]
```

- `id` uses a-z, 0-9 and `_`. The files are in `code/<id>/` next to `model.json`. The main file is `<id>.ino`, or `main.py` for a Raspberry Pi.
- `board` is the id of the part it runs on. For a board that is not in the catalog, or another version of it, set `fqbn`, the board name that `arduino-cli board listall` prints. The catalog's Arduino Uno R4 is the Minima; for the WiFi one use `arduino:renesas_uno:unor4wifi`. For another small Linux computer set `"upload": "ssh"`.
- `libraries` are Arduino Library Manager names with a version. Leave it out when the board's own functions are enough.
- `before` and `after` are the steps shown next to the Upload button.

## Prices

Real offers are in `prices.json`, next to `model.json`. It belongs to one delivery country, so it is not part of a project file. The `prices` command prints the item keys and names, and checks the file.

```json
{
  "version": 1, "country": "IL", "currency": "ILS", "checked": "2026-01-31",
  "rates": { "USD": 3.5 },
  "tax": { "name": "VAT", "percent": 18, "freeUpTo": { "amount": 75, "currency": "USD" }, "shippingTaxed": true, "from": "https://example.org/tax-rule", "note": "One line about the rule." },
  "stores": {
    "partshop": { "name": "Part Shop", "country": "IL", "taxIncluded": true, "shipping": { "price": 30, "currency": "ILS", "freeFrom": 300 }, "days": "2 to 5 days", "from": "https://example.org/delivery" }
  },
  "items": {
    "servo": { "name": "SG90 micro servo", "offers": [
      { "store": "partshop", "title": "The product title on the page", "url": "https://example.org/sg90", "price": 12.5, "currency": "ILS", "pack": 1, "seen": "page", "note": "Choose the 180° version" }
    ] }
  }
}
```

The numbers above only show the format. Do not copy them.

- `rates`: what one unit of each other currency is worth in `currency`. Always include `USD`, because the estimates and the budget are in dollars.
- `tax`: due on an order from a store with `"taxIncluded": false` when its goods cost more than `freeUpTo`. `shippingTaxed` says whether delivery is taxed too. `fee` is an optional fixed handling fee in `currency` for each taxed order.
- `stores`: `country` is where it ships from. Set `shipping` to `null` when you could not find it; the page then says so. `freeFrom`, the order value from which delivery is free, is optional. If that is all you know, set only the `price` inside `shipping` to `null`.
- `items`: the key and the exact `name` that the `prices` command prints. If the name changes later, its offers are ignored.
- An offer's `price` is for one pack of `pack` pieces. `shipping` on an offer is a delivery charge for that line only. `seen` is `page` when you opened the product page, or `search` when the price came from search results.

## Simulation

`simulate` adds a panel with a wheel speed slider, a Play button and calculated results. Use only the blocks you need.

```json
"simulate": {
  "label": "Simulate shot",
  "rpm": 3800, "maxRpm": 6000,
  "motion": [
    { "part": "wheelL", "ratio": 1 },
    { "part": "wheelR", "ratio": -1 },
    { "part": "servo", "turn": 80, "start": 1.2, "seconds": 0.2 }
  ],
  "throw": {
    "part": "ball", "feed": [[-57, 169, 0]], "from": [-30, 140, 0], "direction": [0.82, 0.57, 0],
    "wheelRadius": 36, "grip": 0.7, "mass": 58, "radius": 33, "drag": 0.55
  }
}
```

- `motion`: `ratio` spins a part at that multiple of `rpm`; `turn` rotates it once by that many degrees. `axis` and `pivot` are in the part's own frame. They default to `[0, 1, 0]` and the part's origin; catalog motors and servos already know their shaft. Positive is counter-clockwise when the axis points at you.
- `throw`: ball speed is the speed of the wheel's edge × `grip`. The flight uses gravity and air drag, with no wind or spin. `mass` is in grams, `radius` and `wheelRadius` in mm. `feed` lists points the ball rolls through before `from`. `start` and `feedSeconds` set the timing.
- `drive`: `{ "wheelRadius": 33 }` shows the top speed without load.

`grip` is a guess until someone measures a throw. Say so, and correct it when the user reports a real distance.

`simulate <project>` prints the same results and the power use. Power follows the `power` wires, so it is only as good as the wiring list. The numbers are estimates.
