// When to water. No Arduino code in here, so it can be tested on a computer.
#pragma once
#include <stdint.h>

class Waterer {
public:
  static const uint32_t DRY_MS = 10000;     // the soil must read dry this long
  static const uint32_t PUMP_MS = 4000;     // one dose
  static const uint32_t SOAK_MS = 600000;   // 10 minutes for the water to spread
  static const int MAX_DOSES = 4;           // still dry after this many: tank empty, hose off or sensor out

  enum State { WATCH, PUMP, SOAK, STOPPED };
  State state = WATCH;
  int doses = 0;

  // dry: the reading is on the dry side. valid: the reading is possible for a connected sensor.
  bool update(uint32_t now, bool dry, bool valid) { // true: pump on
    if (!valid || !dry) drySince = now;
    if (valid && !dry && state != STOPPED) doses = 0;
    switch (state) {
      case WATCH:
        if (now - drySince >= DRY_MS) {
          if (doses >= MAX_DOSES) go(STOPPED, now);
          else { doses++; go(PUMP, now); }
        }
        break;
      case PUMP: if (!valid || now - since >= PUMP_MS) go(SOAK, now); break;
      case SOAK: if (now - since >= SOAK_MS) { go(WATCH, now); drySince = now; } break;
      case STOPPED: break; // press reset on the board
    }
    return state == PUMP;
  }

private:
  uint32_t since = 0, drySince = 0;
  void go(State s, uint32_t now) { state = s; since = now; }
};
