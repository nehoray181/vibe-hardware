// Checks each part of the launcher on its own. Take the balls out first.
//
// The light is on while the ball switch is pressed.
// Hold Throw: the ball release opens. Let go: it closes.
// Hold Auto:  the motors turn slowly. Let go: they stop.
// The Serial Monitor (115200) shows every button, the switch and the distance.
#include <Wire.h>
#include <VL53L1X.h>

const int PIN_MOTOR_PWM = 25;
const int PIN_MOTOR_ENABLE = 26;
const int PIN_SENSOR_SDA = 21;
const int PIN_SENSOR_SCL = 22;
const int PIN_SERVO = 18;
const int PIN_THROW_BUTTON = 27;
const int PIN_AUTO_BUTTON = 14;
const int PIN_BALL_SWITCH = 13;
const int PIN_LIGHT = 2;

const int TEST_POWER_PERCENT = 12;
const int SERVO_CLOSED = 73; // copy the values that work to settings.h of the launcher
const int SERVO_OPEN = 107;

VL53L1X sensor;
bool sensorFound = false, autoWasReleased = false;
uint32_t lastPrint = 0, motorSince = 0;

void setServo(int degrees) {
  const uint32_t us = 500 + (uint32_t)degrees * 1900 / 180;
  ledcWrite(PIN_SERVO, us * 16384 / 20000);
}

void setup() {
  pinMode(PIN_MOTOR_ENABLE, OUTPUT);
  digitalWrite(PIN_MOTOR_ENABLE, LOW);
  ledcAttach(PIN_MOTOR_PWM, 16000, 8);
  ledcWrite(PIN_MOTOR_PWM, 0);
  ledcAttach(PIN_SERVO, 50, 14);
  setServo(SERVO_CLOSED);
  pinMode(PIN_THROW_BUTTON, INPUT_PULLUP);
  pinMode(PIN_AUTO_BUTTON, INPUT_PULLUP);
  pinMode(PIN_BALL_SWITCH, INPUT_PULLUP);
  pinMode(PIN_LIGHT, OUTPUT);
  Serial.begin(115200);
  Wire.begin(PIN_SENSOR_SDA, PIN_SENSOR_SCL);
  sensor.setTimeout(100);
  sensorFound = sensor.init();
  if (sensorFound) sensor.startContinuous(50);
  enableLoopWDT();
}

void loop() {
  const uint32_t now = millis();
  const bool ball = digitalRead(PIN_BALL_SWITCH) == LOW, throwDown = digitalRead(PIN_THROW_BUTTON) == LOW, autoDown = digitalRead(PIN_AUTO_BUTTON) == LOW;
  digitalWrite(PIN_LIGHT, ball);
  setServo(throwDown ? SERVO_OPEN : SERVO_CLOSED);

  // Motors: only while Auto is held, 5 seconds at most, and never from a button that was stuck at power on.
  if (!autoDown) { autoWasReleased = true; motorSince = now; }
  const uint32_t held = now - motorSince;
  const bool run = autoDown && autoWasReleased && held < 5000;
  const int percent = held < 1000 ? (int)(held * TEST_POWER_PERCENT / 1000) : TEST_POWER_PERCENT;
  ledcWrite(PIN_MOTOR_PWM, run ? percent * 255 / 100 : 0);
  digitalWrite(PIN_MOTOR_ENABLE, run ? HIGH : LOW);

  if (now - lastPrint >= 500) {
    lastPrint = now;
    String line = String("ball ") + (ball ? "yes" : "no ") + "  throw " + (throwDown ? "down" : "up  ") + "  auto " + (autoDown ? "down" : "up  ") + "  distance ";
    if (!sensorFound) line += "SENSOR NOT FOUND";
    else if (!sensor.dataReady()) line += "no reading";
    else {
      const int mm = sensor.read(false);
      line += String(mm) + " mm, " + VL53L1X::rangeStatusToString(sensor.ranging_data.range_status);
    }
    Serial.println(line);
  }
  delay(5);
}
