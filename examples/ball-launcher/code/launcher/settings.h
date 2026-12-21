// Everything you may need to change. Upload again after a change.
#pragma once

// Pins. They match the Wiring tab.
const int PIN_MOTOR_PWM = 25;
const int PIN_MOTOR_ENABLE = 26;
const int PIN_SENSOR_SDA = 21;
const int PIN_SENSOR_SCL = 22;
const int PIN_SERVO = 18;
const int PIN_THROW_BUTTON = 27;
const int PIN_AUTO_BUTTON = 14;
const int PIN_BALL_SWITCH = 13;
const int PIN_LIGHT = 2; // the small light on most ESP32 boards

// Flywheel power in percent. Start low and raise it in small steps.
const int POWER_PERCENT = 35;

// Ball release servo, in degrees. Use the same values in parts_test.
const int SERVO_CLOSED = 73;
const int SERVO_OPEN = 107;

// The way must be free up to this distance, in millimetres.
const int CLEAR_MM = 1500;
