#pragma once
struct TwoWire { bool begin(int, int); void setClock(long); };
extern TwoWire Wire;
