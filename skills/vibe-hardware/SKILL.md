---
name: vibe-hardware
description: Design and build a physical device with the user in a shared 3D workspace. Use when the user wants to make, modify, wire up or order parts for a physical project such as a robot, dispenser, launcher or sensor device.
---

# Vibe Hardware (draft)

Draft of the intended workflow. The workspace it refers to is not implemented yet.

1. **Clarify** what the device does, its size limits, price range, and which tools the user has (3D printer, soldering iron).
2. **Model** the device as named parts at true size, in millimetres. Mark each part as printed, bought or already owned.
3. **Pick parts** that exist and fit the price range. Check voltage, current, torque and size against the datasheet. Give the source of every price.
4. **Wire it.** List every connection with its voltage. Check logic levels, a common ground, and a fuse on battery power.
5. **PCB, only if it helps.** Run design rule checks before exporting order files.
6. **Read the user's notes** pinned to the model, make each change, and reply to each note with what changed.
7. **Prepare the cart.** Never pay or place an order without the user's explicit approval of the final total.

## Safety

Point out moving parts, stored energy, mains voltage and lithium batteries. For anything that launches or moves near people or animals, include a sensor or switch that stops it by default.
