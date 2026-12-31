#ifdef _WIN32
#include <windows.h>
int linkedSecond(void) { return GetStockObject(WHITE_BRUSH) ? 22 : 0; }
#else
#include <math.h>
int linkedSecond(void) { volatile double value = 484; return (int)sqrt(value); }
#endif
