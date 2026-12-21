# Vibe Hardware

A local 3D workspace for building physical things with an AI agent.

You say what you want. Your agent models it, picks parts within your budget and plans the wiring. You look at it in 3D, drag parts around and pin notes to exact spots. The agent gets the notes and changes the model while you watch.

**Early version.** The 3D workspace, notes, parts, wiring list, simulation, cart and export work. PCB layout and firmware do not exist yet, so a finished build still needs its own code.

## Start

Needs Node 20 or newer. In any folder:

```bash
npx -y github:nehoray181/vibe-hardware init
```

```bash
npx -y github:nehoray181/vibe-hardware serve
```

Open http://localhost:4242. `init` adds three example projects to `hardware/` and a skill to `.claude/skills/`. Then tell your agent:

> Build a ball launcher for my dog, under $170. Use Vibe Hardware.

An agent that does not read `.claude/skills/` can be pointed at [SKILL.md](skills/vibe-hardware/SKILL.md). It only needs to edit files and run commands.

## How notes reach the agent

1. The agent runs `vibe-hardware wait` in the background.
2. You add notes and moves, then press Send.
3. The command ends and prints them, which wakes the agent.
4. The agent edits `model.json`, and the page updates by itself.
5. It answers each note, and you see the reply next to it.

If no agent is waiting, sent notes stay queued.

## Export

The Export tab gives you everything you need outside the app. No agent is involved.

- **Shopping list:** a CSV with parts, amounts and metres of wire per gauge, plus a list with the length of every wire.
- **3D printing:** choose your printer or type a bed size. The app turns each piece to its best side, arranges the pieces on the bed and shows how many prints it takes. Each print downloads as 3MF or STL.
- Pieces larger than the bed are cut into flat sections to glue, unless you turn that off. Rubber parts go on their own prints for flexible filament.
- **Download everything** puts all of it in one zip.

The number of prints comes from a fast packing method, so your slicer may fit a little more. Always check a plate in the slicer before you print.

## Files

| File | Who writes it |
|---|---|
| `hardware/<id>/model.json` | The agent: parts, shapes, wiring ([format](skills/vibe-hardware/model-format.md)) |
| `hardware/<id>/workspace.json` | The workspace: your notes, moves and cart changes |
| `hardware/settings.json` | The workspace: your printer |

## Good to know

- The server listens on your computer only and refuses requests from other sites. The page loads its font from Google Fonts; everything else is local.
- Catalog prices are samples. The main size of a catalog part comes from a linked page where there is one; small details are drawn by eye. Measure the real part before you print a mount for it.
- Cable lengths follow a computed route through the 3D model, with 15% slack. Pin positions on clone boards can differ, so check a long or tight run with a string.
- The simulation calculates throw distance, drive speed and power use from estimates. It does not check strength, collisions or heat.
- The example projects are plans. Nobody has built or tested them. Check datasheets before you connect power.
- The cart buys nothing. It writes a message for a shopping agent of your choice.

## Next

- Wiring diagram, next to the list
- PCB layout with order files for a board house
- Cart links that open without the app
- Firmware skill

## Development

No dependencies and no build step.

```bash
npm test
```

```bash
npm start
```

MIT license
