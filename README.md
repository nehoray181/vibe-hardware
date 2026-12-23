# Vibe Hardware

A local 3D workspace for building physical things with an AI agent.

You say what you want. Your agent models it, picks parts within your budget and plans the wiring. You look at it in 3D, drag parts around and pin notes to exact spots. The agent gets the notes and changes the model while you watch.

![Turning the ball launcher in 3D, spreading its parts with a slider and cutting it open](docs/images/explore.gif)

**Early version.** The 3D workspace, notes, parts, wiring list, simulation, cart, code and export work. PCB layout does not exist yet. The launcher programs compile for the ESP32, but no program or upload has been tried on a real board yet.

## Start

Needs Node 20 or newer. In any folder:

```bash
npx -y github:nehoray181/vibe-hardware init
```

```bash
npx -y github:nehoray181/vibe-hardware serve
```

Open http://localhost:4242. `init` adds three example projects to `hardware/` and a skill to `.claude/skills/`. Then tell your agent:

> Build a ball launcher for my dog, under $220. Use Vibe Hardware.

An agent that does not read `.claude/skills/` can be pointed at [SKILL.md](skills/vibe-hardware/SKILL.md). It only needs to edit files and run commands.

## How it works

### 1. Say what you want

The agent models the device, picks parts and plans the wiring. `init` gives you three examples to look at first.

![The projects page with a ball launcher, a camera rover and a plant waterer](docs/images/projects.png)

### 2. Point at what should change

Click the exact spot, write a note and press Send. The agent changes the model and answers. (The agent's answer in this recording is scripted.)

![Pinning a note to a cover, sending it, and the cover turning orange](docs/images/notes.gif)

### 3. See it work before you build it

Hide the covers and play the simulation. Here one ball rolls down the ramp and through the flywheels.

![Simulated shot with the covers hidden](docs/images/simulate.gif)

### 4. See every screw

Open the exploded view and drag the slider to move the parts further apart or closer together. Each part leaves the way it is put on. Click a screw to see how many you need, which key fits and what each one joins.

![Exploded view with one kind of screw highlighted and a list of what it joins](docs/images/screws.png)

### 5. Look inside

Turn on the cut view and drag the slider to cut through the model. Cut from the front, the side or the top, or straight through whatever you are looking at. "Printed parts only" opens the case and leaves the motors and boards whole. It works together with the exploded view.

![Cutting through the ball launcher with a slider, then from the direction of view](docs/images/cut.gif)

### 6. Check the parts, cables and cost

Your agent compares real stores for your country, with delivery and import tax. (The stores and prices in this picture are made up.)

| Parts | Wiring | Cart |
|---|---|---|
| ![Parts catalog with 3D models and estimated prices](docs/images/parts.png) | ![Wiring list with the length of every cable](docs/images/wiring.png) | ![Cart with example stores compared, the budget and a message for a shopping agent](docs/images/cart.png) |

### 7. Put the code on the board

![Code tab with the parts test for the launcher and the upload steps](docs/images/code.png)

### 8. Export and build

Choose your printer. The app arranges the parts on its bed and gives you the files.

![Export page with nine prints arranged for a Bambu Lab A1](docs/images/export.png)

### 9. Put it together

The Guide tab shows the assembly step by step, with the screws each step needs. Print it, or save it as a PDF.

![Three pages of the printable assembly guide for the launcher](docs/images/guide.png)

## How notes reach the agent

1. The agent runs `vibe-hardware wait` in the background.
2. You add notes and moves, then press Send.
3. The command ends and prints them, which wakes the agent.
4. The agent edits `model.json`, and the page updates by itself.
5. It answers each note, and you see the reply next to it.

If no agent is waiting, sent notes stay queued.

## Export

The Export tab gives you everything you need outside the app. No agent is involved.

- **Shopping list:** a CSV with parts, amounts and metres of wire per gauge and every screw, plus lists with the length of every wire and the place of every screw.
- **3D printing:** choose your printer or type a bed size. The app turns each piece to its best side, arranges the pieces on the bed and shows how many prints it takes. Each print downloads as 3MF or STL.
- Pieces larger than the bed are cut into flat sections to glue, unless you turn that off. Rubber parts go on their own prints for flexible filament.
- **Code:** every program as files.
- **Download everything** puts all of it in one zip.

The number of prints comes from a fast packing method, so your slicer may fit a little more. Always check a plate in the slicer before you print.

## Assembly guide

The Guide tab makes printable A4 sheets from the 3D model: a cover, tools and warnings, all parts and screws with their amounts, one drawing per step and a wire list to tick off. Your agent writes the steps in `model.json`. A project without steps gets an automatic order, which is only a starting point.

## Code

The Code tab holds the programs for every board in the project: ESP32, Arduino or Raspberry Pi. They are normal files in `hardware/<id>/code/`, so you can also open them in any editor.

1. Connect the board with a USB data cable. For a Raspberry Pi, enter its network address instead.
2. Follow the short steps next to the code and press Upload.
3. Your agent compiles the program, puts it on the board, and the result shows in the tab.

ESP32 and Arduino need [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/). ESP32 support is a download of about 2.2 GB and takes about 7 GB on disk. The agent asks before it installs anything. A Raspberry Pi needs SSH turned on and your SSH key on it; the app never asks for a password.

The launcher and the plant waterer come with programs. The camera rover does not have one yet.

## Save and share a project

Your project is always on disk in `hardware/`. The File menu adds three things on top of that:

- **Save in this browser** (Cmd or Ctrl with S) keeps a version you can go back to. The Projects page lists them. They stay in this browser on this computer, and clearing the browser data deletes them.
- **Download project file** puts the model, notes and code in one `.vibe.json` file you can keep or send to someone.
- **Open project file** checks the file and adds it as a new project. It never overwrites one, and notes from the file reach your agent only after you press Send.

## Files

| File | Who writes it |
|---|---|
| `hardware/<id>/model.json` | The agent: parts, shapes, wiring ([format](skills/vibe-hardware/model-format.md)) |
| `hardware/<id>/workspace.json` | The workspace: your notes, moves and cart changes |
| `hardware/<id>/prices.json` | The agent: real offers with links, for one delivery country |
| `hardware/<id>/code/` | The agent, or you: the programs |
| `hardware/settings.json` | The workspace: your printer, the country to deliver to and the address of your Raspberry Pi |

## Good to know

- The server listens on your computer only and refuses requests from other sites. The page loads its font from Google Fonts; everything else is local.
- Catalog prices are rough estimates. Real offers, with links, delivery and import tax, are looked up by your agent when you press Check real prices in the cart. They are as good as the pages it could read, so look at the final amount in the store. The main size of a catalog part comes from a linked page where there is one; small details are drawn by eye. Measure the real part before you print a mount for it.
- Cable lengths follow a computed route through the 3D model, with 15% slack. Pin positions on clone boards can differ, so check a long or tight run with a string.
- Screws and nuts have standard sizes, and the check compares them with the holes in the model. A real part can have other holes or shallower threads, so try one screw by hand first.
- The simulation calculates throw distance, drive speed and power use from estimates. It does not check strength, collisions or heat.
- The example projects are plans. Nobody has built or tested them. Check datasheets before you connect power.
- The cart buys nothing. It writes a message for a shopping agent of your choice.

## Next

- Wiring diagram, next to the list
- PCB layout with order files for a board house
- Cart links that open without the app
- Program for the camera rover
- Live readings from a connected board

## Development

No dependencies and no build step.

```bash
npm test
```

```bash
npm start
```

MIT license
