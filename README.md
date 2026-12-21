# Vibe Hardware

An open-source workspace for building physical things with an AI agent.

Describe a device. Your agent models it in 3D, picks real parts within your price range, draws the wiring, lays out a custom PCB if the build needs one, and prepares a cart you can share.

> **Status: design stage.** There is no working app or npm package yet. This repository currently holds the plan and a draft agent skill.

## Planned

- **3D workspace**, served locally. Orbit, select, move parts, and pin notes to an exact spot on the model for the agent to work on.
- **Parts catalog** with 3D models at true size: ESP32, Raspberry Pi, Arduino, servos, stepper and DC motors, sensors, power. Filter by price range.
- **Wiring** diagram and connection table generated from the parts in the build.
- **Custom PCB** layout with an order package (Gerber, drill, BOM, placement) to upload to a board house.
- **Cart** with a share link and a ready message for a personal shopping agent. A person always approves payment.
- **Agent skills** for each of these steps.

## Example projects

Dog ball launcher (ESP32), plant waterer (Arduino Nano), camera rover (Raspberry Pi 5).

## License

MIT
