// Runs the launcher and waterer rules against a pretend clock.
#include "../examples/ball-launcher/code/launcher/logic.h"
namespace water {
#undef PUMP
#include "../examples/plant-waterer/code/waterer/logic.h"
}
#include <cstdio>
#include <cstdlib>
#define OK(x) do { if (!(x)) { printf("line %d: %s\n", __LINE__, #x); exit(1); } } while (0)

struct Run { // steps of 5 ms, and rules that must hold at every step
  Launcher l; uint32_t now; Inputs in{true, true, false, false}; int throws = 0; uint32_t on = 0, power = 0; bool open = false;
  Run(uint32_t start = 0) : now(start) { step(100); }
  void step(uint32_t ms) {
    for (uint32_t t = 0; t < ms; t += 5, now += 5) {
      Outputs o = l.update(now, in);
      OK(o.power >= 0 && o.power <= 100);
      OK(in.clear || (o.power == 0 && !o.release));       // something in the way: always off
      OK(!o.release || o.power == 100);                   // never drops a ball on slow wheels
      if (o.release && !open) throws++;
      open = o.release; power = o.power; on = o.power ? on + 5 : 0;
      OK(on < 5000);
    }
  }
  void press(bool Inputs::*b) { in.*b = true; step(60); in.*b = false; step(60); }
};

int main() {
  { Run r; r.step(60000); OK(r.throws == 0 && !r.l.autoMode); }                                  // nothing by itself
  { Run r; r.press(&Inputs::throwButton); r.step(20000); OK(r.throws == 1 && r.power == 0); }     // one press, one ball
  { Run r; r.in.throwButton = true; r.step(60000); OK(r.throws == 1); }                           // held: still one
  { Launcher l; Inputs in{true, true, true, true}; for (uint32_t t = 0; t < 60000; t += 5) OK(l.update(t, in).power == 0); OK(!l.autoMode); } // stuck at power on
  { Run r; r.in.ball = false; r.press(&Inputs::throwButton); r.step(20000); OK(r.throws == 0); }  // no ball
  { Run r; r.in.clear = false; r.press(&Inputs::throwButton); r.step(20000); r.in.clear = true; r.step(20000); OK(r.throws == 0); } // blocked: gives up
  { Run r; r.press(&Inputs::throwButton); r.step(3000); OK(r.power > 0); r.in.clear = false; r.step(5); OK(r.power == 0); r.in.clear = true; r.step(20000); OK(r.throws == 0); } // someone walks in
  { Run r; r.press(&Inputs::throwButton); r.step(3000); OK(r.power > 0); r.press(&Inputs::throwButton); OK(r.power == 0); r.step(20000); OK(r.throws == 0); } // second press stops
  { Run r; r.press(&Inputs::autoButton); OK(r.l.autoMode); r.step(4000); OK(r.throws == 0); r.step(16000); OK(r.throws >= 1); r.in.ball = false; r.step(20000); int n = r.throws; r.step(60000); OK(r.throws == n); r.in.ball = true; r.step(12000); OK(r.throws == n + 1);
    r.press(&Inputs::autoButton); OK(!r.l.autoMode); n = r.throws; r.step(60000); OK(r.throws == n); }
  { Run r; r.in.ball = false; r.press(&Inputs::autoButton); r.step(901000); OK(!r.l.autoMode); }  // auto mode ends by itself
  { Run r(0xffffffffu - 2000); r.press(&Inputs::throwButton); r.step(20000); OK(r.throws == 1); }   // the clock wraps after 49 days

  using W = water::Waterer;
  { W w; for (uint32_t t = 0; t < 3600000; t += 20) OK(!w.update(t, false, true)); }              // wet: no water
  { W w; for (uint32_t t = 0; t < 3600000; t += 20) OK(!w.update(t, true, false)); }              // no sensor: no water
  { W w; long on = 0; for (uint32_t t = 0; t < 86400000; t += 20) on += w.update(t, true, true) ? 20 : 0; OK(w.state == W::STOPPED); OK(on > 15000 && on < 17000); } // empty tank: stops after 4 doses
  { W w; int doses = 0; bool was = false; for (uint32_t t = 0; t < 86400000; t += 20) { bool dry = (t / 3600000) % 2; bool p = w.update(t, dry && !(w.doses >= 2 && w.state != W::PUMP), true); if (p && !was) doses++; was = p; } OK(doses > 10 && w.state != W::STOPPED); } // normal days never lock
  puts("ok");
}
