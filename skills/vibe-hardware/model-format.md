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

## Parts

| Field | Meaning |
|---|---|
| `id` | Starts with a letter. Keep it stable: notes and moves point to it |
| `source` | `printed`, `bought`, `owned`, or `supply` (shown in 3D, paid for in `supplies`) |
| `catalog` | An id from the `parts` command. Gives the shape, price and voltage limits |
| `shapes` | Your own geometry. Needed without `catalog`; replaces the catalog shape if both are set |
| `at`, `rotate` | Place the whole part. Rotation is around x, then y, then z |
| `qty`, `use`, `price`, `url` | For the cart |

A catalog part's origin is the middle of its underside, so `at` is the point it stands on.

## Shapes

`at` is the center of the shape, relative to the part.

- `{ "shape": "box", "size": [x, y, z] }`
- `{ "shape": "cylinder", "radius": 10, "height": 40, "axis": "x" }`. `axis` is `y` unless set. Use `radiusBottom` and `radiusTop` for a cone or funnel. `"open": true` removes both ends to show a tube.
- `{ "shape": "sphere", "radius": 33 }`

Use a few shapes that make the part recognisable. Make parts touch what holds them; nothing should float.

## Wiring

`from` and `to` are `partId.pin`. `kind` is `power`, `signal` or `ground`. Put `volts` on every power wire and the direction it flows in `from` and `to`. Use the pin names that `parts` lists under `power`, or the voltage check cannot match them.

## Optional

`"simulate": { "label": "Simulate shot", "from": [x, y, z], "velocity": [x, y, z], "gravity": 9810, "radius": 33 }` adds a button that throws a ball from that point. It is an animation, not a physics result.
