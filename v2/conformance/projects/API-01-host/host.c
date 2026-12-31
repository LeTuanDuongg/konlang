#include <assert.h>
#include <stdint.h>

#ifdef NDEBUG
#error "host interop fixture requires active assertions"
#endif

typedef struct Position {
    float x;
    float y;
} Position;

_Static_assert(sizeof(Position) == 8, "Position ABI size");
_Static_assert(_Alignof(Position) == 4, "Position ABI alignment");

extern Position kon_v2_step(Position value, Position delta);
extern int32_t kon_v2_on_event(void *context, uint64_t resource, int32_t delta);

typedef int32_t (*EventCallback)(void *, uint64_t, int32_t);
typedef struct Registration {
    EventCallback callback;
    void *context;
} Registration;

static Registration register_listener(EventCallback callback, void *context) {
    Registration registration = {callback, context};
    return registration;
}

static int32_t deliver(Registration *registration, uint64_t resource, int32_t delta) {
    return registration->callback(registration->context, resource, delta);
}

int main(void) {
    Position value = {1.0f, 4.0f};
    Position delta = {2.0f, 8.0f};
    Position result = kon_v2_step(value, delta);
    assert(result.x == 3.0f && result.y == 12.0f);
    int32_t counter = 0;
    Registration registration = register_listener(kon_v2_on_event, &counter);
    assert(deliver(&registration, UINT64_C(42), 3) == 0);
    assert(counter == 3);
    assert(deliver(&registration, UINT64_C(42), -1) == 0);
    assert(counter == 2);
    return 0;
}
