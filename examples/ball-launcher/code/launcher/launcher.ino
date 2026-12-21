// Ball launcher. Reads the buttons and sensors, asks logic.h what to do, and drives the motors.
#include <Wire.h>
#include <VL53L1X.h>
#include "settings.h"
#include "logic.h"

VL53L1X sensor;
Launcher launcher;
uint32_t lastReading = 0;
bool sensorFound = false, wayClear = false;

void setMotors(int power) {
  ledcWrite(PIN_MOTOR_PWM, power * POWER_PERCENT / 100 * 255 / 100);
  digitalWrite(PIN_MOTOR_ENABLE, power > 0 ? HIGH : LOW); // off means no power; the wheels run out by themselves
}

void setServo(int degrees) { // 0.5 to 2.4 ms pulse, 50 times a second
  const uint32_t us = 500 + (uint32_t)degrees * 1900 / 180;
  ledcWrite(PIN_SERVO, us * 16384 / 20000);
}

// The way counts as free only on a fresh, trusted reading.
bool isClear() {
  if (sensorFound && sensor.dataReady()) {
    const int mm = sensor.read(false);
    const VL53L1X::RangeStatus status = sensor.ranging_data.range_status;
    if (sensor.last_status == 0) {
      lastReading = millis();
      const bool nothingSeen = status == VL53L1X::SignalFail || status == VL53L1X::OutOfBoundsFail;
      const bool measured = status == VL53L1X::RangeValid;
      wayClear = nothingSeen || (measured && mm > CLEAR_MM);
    }
  }
  return sensorFound && wayClear && millis() - lastReading < 300;
}

void setup() {
  pinMode(PIN_MOTOR_ENABLE, OUTPUT);
  digitalWrite(PIN_MOTOR_ENABLE, LOW);
  ledcAttach(PIN_MOTOR_PWM, 16000, 8);
  setMotors(0);
  ledcAttach(PIN_SERVO, 50, 14);
  setServo(SERVO_CLOSED);
  pinMode(PIN_THROW_BUTTON, INPUT_PULLUP);
  pinMode(PIN_AUTO_BUTTON, INPUT_PULLUP);
  pinMode(PIN_BALL_SWITCH, INPUT_PULLUP);
  pinMode(PIN_LIGHT, OUTPUT);
  Serial.begin(115200);

  Wire.begin(PIN_SENSOR_SDA, PIN_SENSOR_SCL);
  Wire.setClock(400000);
  sensor.setTimeout(100);
  sensorFound = sensor.init() && sensor.setDistanceMode(VL53L1X::Long) && sensor.setMeasurementTimingBudget(50000);
  if (sensorFound) sensor.startContinuous(50);
  Serial.println(sensorFound ? "Ready" : "Distance sensor not found. The launcher will not throw.");
  enableLoopWDT(); // restarts the board, with the motors off, if the program hangs
}

void loop() {
  const uint32_t now = millis();
  const Inputs in = {
    digitalRead(PIN_BALL_SWITCH) == LOW,
    isClear(),
    digitalRead(PIN_THROW_BUTTON) == LOW,
    digitalRead(PIN_AUTO_BUTTON) == LOW,
  };
  const Launcher::State before = launcher.state;
  const Outputs out = launcher.update(now, in);
  setMotors(out.power);
  setServo(out.release ? SERVO_OPEN : SERVO_CLOSED);

  // Light: on in auto mode, blinks when the sensor is missing.
  digitalWrite(PIN_LIGHT, !sensorFound ? (now / 200) % 2 : launcher.autoMode);
  if (launcher.state != before) {
    const char *names[] = {"Idle", "Checking the way", "Spinning up", "Throwing", "Slowing down"};
    Serial.println(names[launcher.state]);
  }
  delay(5);
}
