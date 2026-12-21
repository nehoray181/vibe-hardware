// When to spin, when to release a ball and when to stop.
// No Arduino code in here, so it can be tested on a computer.
#pragma once
#include <stdint.h>

struct Inputs {
  bool ball;        // a ball waits at the rocker
  bool clear;       // the sensor works and sees nothing in the way
  bool throwButton; // held down
  bool autoButton;  // held down
};

struct Outputs {
  int power;    // 0 to 100, share of the power set in settings.h
  bool release; // rocker open
};

class Button { // reports one press, and only after it was seen released
  bool armed = false, last = false;
  uint32_t since = 0;
public:
  bool pressed(bool down, uint32_t now) {
    if (down != last) { last = down; since = now; }
    if (now - since < 30) return false;
    if (!down) { armed = true; return false; }
    if (!armed) return false;
    armed = false;
    return true;
  }
};

class Launcher {
public:
  static const uint32_t CLEAR_MS = 2000;       // the way must stay free this long before the motors start
  static const uint32_t CHECK_MS = 10000;      // give up when it does not get free
  static const uint32_t RAMP_MS = 1500;        // motors go up to speed slowly, which keeps the current low
  static const uint32_t SETTLE_MS = 700;
  static const uint32_t OPEN_MS = 300;         // long enough for one ball
  static const uint32_t FEED_MS = 2000;        // time for the ball to roll in and leave
  static const uint32_t REST_MS = 3000;
  static const uint32_t AUTO_WAIT_MS = 5000;   // auto mode: time to step back after a ball goes in
  static const uint32_t AUTO_LIMIT_MS = 900000; // auto mode turns off after 15 minutes without a throw

  enum State { IDLE, CHECK, SPIN, FEED, REST };
  State state = IDLE;
  bool autoMode = false; // always off after power on

  Outputs update(uint32_t now, const Inputs &in) {
    if (!in.clear) clearSince = now;
    if (!in.ball) ballSince = now;
    const bool throwPress = throwBtn.pressed(in.throwButton, now), autoPress = autoBtn.pressed(in.autoButton, now);
    const bool busy = state == CHECK || state == SPIN || state == FEED;
    const uint32_t t = now - since;

    if (busy && (throwPress || autoPress)) { // any button stops it
      autoMode = false;
      go(state == CHECK ? IDLE : REST, now);
    } else if (autoPress) {
      autoMode = !autoMode;
      autoSince = ballSince = now;
    } else switch (state) {
      case IDLE:
        if (autoMode && now - autoSince >= AUTO_LIMIT_MS) autoMode = false;
        if (in.ball && (throwPress || (autoMode && now - ballSince >= AUTO_WAIT_MS))) go(CHECK, now);
        break;
      case CHECK:
        if (!in.ball || t >= CHECK_MS) go(IDLE, now);
        else if (now - clearSince >= CLEAR_MS) go(SPIN, now);
        break;
      case SPIN:
        if (!in.clear || !in.ball) go(REST, now);
        else if (t >= RAMP_MS + SETTLE_MS) go(FEED, now);
        break;
      case FEED:
        if (!in.clear || t >= FEED_MS) { go(REST, now); autoSince = now; }
        break;
      case REST:
        if (t >= REST_MS) { go(IDLE, now); ballSince = now; }
        break;
    }

    Outputs out = {0, false};
    const uint32_t in_state = now - since;
    if (state == SPIN) out.power = in_state >= RAMP_MS ? 100 : (int)(in_state * 100 / RAMP_MS);
    if (state == FEED) { out.power = 100; out.release = in_state < OPEN_MS; }
    return out;
  }

private:
  Button throwBtn, autoBtn;
  uint32_t since = 0, clearSince = 0, ballSince = 0, autoSince = 0;
  void go(State s, uint32_t now) { state = s; since = now; }
};
