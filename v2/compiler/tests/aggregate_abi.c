#include <stdint.h>
typedef struct { int32_t value; } Record;
typedef struct { _Bool ok; double value; int16_t tag; int32_t counts[3]; } Packet;
extern int32_t read(Record);
extern Packet echo(Packet);
Packet foreign_packet(Packet value) {
    value.value *= 2;
    value.tag++;
    value.counts[2] = 9;
    return value;
}
int32_t verify_exports(void) {
    Packet value = {1, 8.25, -5, {4, 5, 6}};
    Packet result = echo(value);
    return read((Record){37}) != 37 || result.ok != value.ok ||
        result.value != value.value || result.tag != value.tag ||
        result.counts[0] != 4 || result.counts[1] != 5 || result.counts[2] != 6;
}
