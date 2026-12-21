// Plant waterer. Reads the soil sensor and runs the pump in short doses.
#include "logic.h"

// Pins. They match the Wiring tab.
const int PIN_SOIL = A0;
const int PIN_PUMP_PWM = 9;
const int PIN_PUMP_ENABLE = 8;

// Watch the Serial Monitor (9600) to find your own values.
// This sensor reads higher when the soil is dry.
const int DRY_ABOVE = 430;
const int LOWEST_POSSIBLE = 150; // outside these two, the sensor is not connected
const int HIGHEST_POSSIBLE = 800;

Waterer waterer;
unsigned long lastPrint = 0;

void setup() {
  digitalWrite(PIN_PUMP_ENABLE, LOW);
  pinMode(PIN_PUMP_ENABLE, OUTPUT);
  pinMode(PIN_PUMP_PWM, OUTPUT);
  analogWrite(PIN_PUMP_PWM, 0);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  const unsigned long now = millis();
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(PIN_SOIL);
  const int soil = sum / 16;
  const bool valid = soil >= LOWEST_POSSIBLE && soil <= HIGHEST_POSSIBLE;
  const bool pump = waterer.update(now, soil > DRY_ABOVE, valid);
  analogWrite(PIN_PUMP_PWM, pump ? 255 : 0);
  digitalWrite(PIN_PUMP_ENABLE, pump ? HIGH : LOW);
  // Light: blinks when it gave up. Check the tank and the hose, then press reset.
  digitalWrite(LED_BUILTIN, waterer.state == Waterer::STOPPED ? (now / 250) % 2 : pump);

  if (now - lastPrint >= 1000) {
    lastPrint = now;
    const char *names[] = {"watching", "pumping", "soaking", "stopped, check the tank"};
    Serial.print("soil ");
    Serial.print(soil);
    Serial.print(valid ? "  " : "  sensor not connected?  ");
    Serial.println(names[waterer.state]);
  }
  delay(20);
}
