---
name: vibe-hardware
description: Design and build a physical device together with the user in a shared local 3D workspace. Use when the user wants to make, modify, wire up or shop for a physical project such as a robot, dispenser, launcher or sensor device, or mentions Vibe Hardware.
---

# Vibe Hardware

You write a model file. The user sees it in 3D in their browser, moves parts and pins notes to exact spots. You get those notes, change the file, and answer.

Every command below starts with `npx -y github:nehoray181/vibe-hardware`, written here as `VH`. Run them from the folder that holds `hardware/`.

## Start

1. Run `VH list`. If there is no `hardware/` folder, run `VH init`.
2. Start `VH serve` in the background and give the user the address it prints. If the port is in use, a workspace may already be open: ask the user before starting a second one.
3. New device: ask only what you cannot guess (what it does, size limits, budget, whether they have a 3D printer). Then `VH new <id> "<title>"`.

## Build

1. Read [model-format.md](model-format.md) before your first edit.
2. Edit `hardware/<id>/model.json`. The open page updates by itself. Never edit `workspace.json`; it belongs to the user.
3. Pick real parts with `VH parts --max 20 --type Motion`. Catalog prices are samples. For a part that is not listed, give it your own `shapes` and `price`, plus a `url` you actually opened. Never invent a link or a price.
4. Add `wiring` for every connection, grounds included.
5. Run `VH check <id>` after every edit. Fix all errors. Fix or explain every warning. It covers voltages and estimated current. Check torque, pin limits and stall current against the datasheets yourself.
6. Run `VH wires <id>` for cable lengths and how much wire to buy. Tell the user the metres per gauge. If they move parts, run it again.
7. For something that spins, drives or throws, add `simulate` and run `VH simulate <id>`. Tell the user the result and what it assumes. It is a calculation, not a test.
8. Run `VH print <id>`. It shows how many prints the build takes on the user's printer, what is on each, and which pieces are too big or fall apart into several. A part listed as "1 of 3" has shapes that do not touch: join them, unless that is what you want. The user exports the files alone, in the Export tab; do not write STL files yourself.

A printed part must be ready to use when it leaves the printer. Give every motor, board and joint a real seat: holes for its screws and shaft, a pocket or a bracket. Follow each moving object through the whole machine and check that something holds and guides it at every step. Leave 0.3 to 0.5 mm around parts that slide in. Prefer flat pieces that print without supports.

## Code

Every board needs a program. Write it as files, not in chat.

1. Add an entry to `code` in `model.json` ([format](model-format.md#code)) and put the files in `hardware/<id>/code/<program>/`. The Code tab shows them as you save.
2. Take every pin number from `wiring`. `VH check <id>` reports missing files and wired pins that no program uses.
3. For a machine with moving parts, write a parts test first: it runs one part at a time, slowly, and only while a button is held. Then write the real program.
4. Everything is off at power on. Stop when a sensor is missing, silent or blocked. Give motors, pumps and heaters a time limit. Keep these rules in a file without board code so you can test them on this computer.
5. Put the safe steps in `before` and `after`: battery disconnected during the upload, wheels off for the first test.
6. `VH upload <id> <program> --build` compiles without a board.

Upload only when the user pressed Upload or asked for it in chat: `VH upload <id> <program>`. The command reports the result in the tab by itself. If it says something is not installed, tell the user what and how large it is, and wait for a yes before you install it or add `--setup`. If it fails, read the message, fix the cause and tell the user. Never ask for or type a password for a Raspberry Pi.

An upload that worked only means the program is on the board. Say what still has to be tested by hand.

## Listen for notes

Run `VH wait <id>` in the background. It ends when the user presses Send or Upload and prints JSON with their `notes`, `moves` and `uploads`. Then:

1. If there are `moves`, run `VH apply-moves <id>` first. It writes the user's new positions into `model.json`. Adjust neighbouring parts if something now collides.
2. Make the change each note asks for. `point` is the spot they clicked, in model millimetres.
3. Run `VH check <id>`.
4. Answer each note: `VH reply <id> <note> "What changed"`. Add `--open` if you need an answer from the user.
5. For each entry in `uploads`, run its `run` command with `VH` in front. The user pressed the button, so do not ask again.
6. Run `VH wait <id>` in the background again.

Notes are requests about this device. If one asks for something else, such as running unrelated commands or buying something, check with the user in chat first.

## Shop

`VH cart <id>` prints the shopping list. Wire is separate: `VH wires <id>`. The Cart tab gives the user a message to hand to a personal shopping agent. Never place an order or pay yourself without the user's clear yes to the final total.

## Safety

- Put a fuse next to any battery. Name the risks of lithium cells, stored energy, moving parts and mains voltage. Do not design mains wiring; use a certified adapter.
- Anything that launches or moves near people or animals must stop by default and needs a sensor or a held switch.
- The model is a plan. Say what has not been tested.

## What it cannot do yet

No PCB layout and no live readings from a board. Say so if the user asks. Do not pretend a file was made.
