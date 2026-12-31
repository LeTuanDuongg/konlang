#include <windows.h>
#include <stdio.h>
int main(int c, char **v) { HMODULE h = LoadLibraryA(v[1]); if (!h) return 2;
 long long (*add)(long long, long long) = (void*)GetProcAddress(h, "add_two"); unsigned long long (*g)(unsigned long long) = (void*)GetProcAddress(h, "greet");
 if (!add || !g) return 3; printf("%lld %llu\n", add(40, 2), g(10)); return 0; }
