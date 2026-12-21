// Just enough of Arduino to let a normal compiler check the example sketches for mistakes.
#pragma once
#include <stdint.h>
#include <string>
#define HIGH 1
#define LOW 0
#define INPUT_PULLUP 5
#define OUTPUT 3
#define A0 14
#define LED_BUILTIN 13
struct String : std::string { String(const char *s) : std::string(s) {} String(int n) : std::string(std::to_string(n)) {} String(std::string s) : std::string(s) {} };
struct Port { void begin(long); template <class T> void print(T); template <class T> void println(T); };
extern Port Serial;
void pinMode(int, int); void digitalWrite(int, int); int digitalRead(int); int analogRead(int); void analogWrite(int, int);
unsigned long millis(); void delay(unsigned long); void enableLoopWDT();
bool ledcAttach(uint8_t, uint32_t, uint8_t); bool ledcWrite(uint8_t, uint32_t);
