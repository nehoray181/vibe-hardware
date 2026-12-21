#pragma once
#include <stdint.h>
struct VL53L1X {
  enum DistanceMode { Short, Medium, Long, Unknown };
  enum RangeStatus : uint8_t { RangeValid = 0, SignalFail = 2, OutOfBoundsFail = 4 };
  struct { uint16_t range_mm; RangeStatus range_status; } ranging_data;
  uint8_t last_status;
  bool init(bool io_2v8 = true); bool setDistanceMode(DistanceMode); bool setMeasurementTimingBudget(uint32_t);
  void setTimeout(uint16_t); void startContinuous(uint32_t); bool dataReady(); uint16_t read(bool blocking = true);
  static const char *rangeStatusToString(RangeStatus);
};
