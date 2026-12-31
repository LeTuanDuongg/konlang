/* Godot bridge: a GDExtension that adds one node class, KonProgram, whose program is a Kon main.
   Kon's main keeps its own stack on a fiber and gives control back to Godot in kon_godot_next, so a game is written
   as a loop, and every Godot call from Kon still happens on Godot's main thread.
   Every Godot value is a handle to a Variant here, and methods are found by name at run time, so all of Godot's API
   is reachable without generated bindings. Handles last until the next kon_godot_next unless kept.
   shortcut: one running KonProgram per process; a second node stays idle and reports an error.
   Signals wait in a queue and reach Kon through kon_godot_next, so Kon code never runs in the middle of Godot's work.
   shortcut: the legacy String helper stages bytes individually; a str goes directly. */
#if defined(_WIN32)
#include <windows.h>
#define KON_GODOT_EXPORT __declspec(dllexport)
#elif defined(__ANDROID__) && defined(__aarch64__)
#include <sys/mman.h>
#include <unistd.h>
#define KON_GODOT_EXPORT __attribute__((visibility("default")))
#else
#error The Godot bridge supports Windows and Android arm64.
#endif
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "gdextension_interface.h"

extern int main(void);

enum { VARIANT_SIZE = 24, ARG_LIMIT = 16, FIBER_STACK = 16 * 1024 * 1024, SIGNAL_ARGS = 6, SIGNAL_QUEUE = 1024 };
enum { EVENT_STOP = 0, EVENT_PROCESS = 1, EVENT_PHYSICS = 2, EVENT_SIGNAL = 3 };

typedef struct { _Alignas(8) uint8_t bytes[VARIANT_SIZE]; } Variant;
typedef struct { void *pointer; } Name;
typedef struct { void *pointer; } Text;
typedef struct { Variant value; uint8_t used, kept; } Slot;
typedef struct { void *parts[2]; } Callable;
typedef struct { void *parts[2]; } FloatBuffer;

static GDExtensionClassLibraryPtr library;
static GDExtensionInterfaceVariantCall variant_call;
static GDExtensionInterfaceVariantDestroy variant_destroy;
static GDExtensionInterfaceVariantNewNil variant_new_nil;
static GDExtensionInterfaceVariantNewCopy variant_new_copy;
static GDExtensionInterfaceCallableCustomCreate2 callable_new;
static GDExtensionInterfaceVariantStringify variant_stringify;
static GDExtensionInterfaceVariantGetType variant_get_type;
static GDExtensionInterfaceStringNameNewWithUtf8CharsAndLen name_new;
static GDExtensionInterfaceStringNewWithUtf8CharsAndLen2 text_new;
static GDExtensionInterfaceStringToUtf8Chars text_bytes;
static GDExtensionInterfaceGlobalGetSingleton global_singleton;
static GDExtensionInterfaceClassdbConstructObject3 construct_object;
static GDExtensionInterfaceObjectSetInstance object_set_instance;
static GDExtensionInterfacePrintError print_error;
static GDExtensionPtrDestructor name_destroy, text_destroy, callable_destroy;
static GDExtensionVariantFromTypeConstructorFunc from_bool, from_int, from_float, from_text, from_vector2, from_vector3, from_color, from_object, from_callable;
static GDExtensionTypeFromVariantConstructorFunc to_bool, to_int, to_float, to_vector2, to_vector3, to_color;
static GDExtensionTypeFromVariantConstructorFunc to_object;

static struct {
    Name multimesh;
    GDExtensionInterfaceObjectMethodBindPtrcall ptrcall;
    GDExtensionMethodBindPtr is_class, count, format, uses_colors, uses_custom, set_buffer;
    GDExtensionPtrConstructor construct;
    GDExtensionPtrDestructor destroy;
    GDExtensionPtrBuiltInMethod resize;
    GDExtensionInterfacePackedFloat32ArrayOperatorIndex at;
    GDExtensionVariantFromTypeConstructorFunc to_variant;
} batch;

static struct {
    Name array_mesh;
    GDExtensionPtrConstructor construct;
    GDExtensionPtrDestructor destroy;
    GDExtensionPtrBuiltInMethod resize;
    GDExtensionInterfacePackedVector3ArrayOperatorIndex at;
    GDExtensionVariantFromTypeConstructorFunc to_variant;
    GDExtensionInterfaceVariantConstruct construct_variant;
    GDExtensionInterfaceVariantSetIndexed set_indexed;
} mesh_batch;

static Slot *slots;
static uint32_t slot_count, slot_capacity;
static uint32_t *free_slots;
static uint32_t free_count;
static uint32_t *temporary;
static uint32_t temporary_count;

static void report(const char *message, const char *detail) {
    char line[512];
    snprintf(line, sizeof line, "Kon: %s%s", message, detail);
    print_error(line, "kon_godot", __FILE__, __LINE__, 0);
}

/* A new slot, not yet holding a value. */
static uint32_t slot_new(void) {
    uint32_t index;
    if (free_count) index = free_slots[--free_count];
    else {
        if (slot_count == slot_capacity) {
            uint32_t capacity = slot_capacity ? slot_capacity * 2 : 1024;
            Slot *grown = realloc(slots, capacity * sizeof(Slot));
            uint32_t *grown_free = realloc(free_slots, capacity * sizeof(uint32_t));
            uint32_t *grown_temporary = realloc(temporary, capacity * sizeof(uint32_t));
            if (!grown || !grown_free || !grown_temporary) abort();
            slots = grown;
            free_slots = grown_free;
            temporary = grown_temporary;
            slot_capacity = capacity;
        }
        index = slot_count++;
    }
    slots[index].used = 1;
    slots[index].kept = 0;
    temporary[temporary_count++] = index;
    return index;
}

static void slot_free(uint32_t index) {
    if (!slots[index].used) return;
    variant_destroy(&slots[index].value);
    slots[index].used = 0;
    free_slots[free_count++] = index;
}

/* Handle 0 is nil and is never a slot. */
static Variant *value_of(int64_t handle) {
    if (handle <= 0 || (uint64_t)handle > slot_count || !slots[handle - 1].used) return NULL;
    return &slots[handle - 1].value;
}

static int fill_float_buffer(FloatBuffer *buffer, const void *values, uint64_t count) {
    if (!batch.construct || !batch.destroy || !batch.resize || !batch.at ||
        count > INT32_MAX || (count && !values)) return 0;
    batch.construct(buffer, NULL);
    if (!count) return 1;
    GDExtensionInt size = (GDExtensionInt)count, error = 0;
    GDExtensionConstTypePtr args[] = { &size };
    batch.resize(buffer, args, &error, 1);
    if (error) { batch.destroy(buffer); return 0; }
    float *dest = batch.at(buffer, 0);
    if (!dest) { batch.destroy(buffer); return 0; }
    memcpy(dest, values, (size_t)count * sizeof(float));
    return 1;
}

int64_t kon_godot_float_buffer(const void *values, uint64_t count) {
    FloatBuffer buffer;
    if (!batch.to_variant || !fill_float_buffer(&buffer, values, count)) return 0;
    uint32_t index = slot_new();
    batch.to_variant(&slots[index].value, &buffer);
    batch.destroy(&buffer);
    return (int64_t)index + 1;
}

int32_t kon_godot_set_transforms_3d(int64_t handle, const void *rows, uint64_t count) {
    enum { ROW_WIDTH = 12, TRANSFORM_3D = 1 };
    Variant *value = value_of(handle);
    if (!value || !to_object || variant_get_type(value) != GDEXTENSION_VARIANT_TYPE_OBJECT ||
        !batch.ptrcall || !batch.is_class || !batch.count || !batch.format ||
        !batch.uses_colors || !batch.uses_custom || !batch.set_buffer || count > INT32_MAX / ROW_WIDTH) return 0;
    GDExtensionObjectPtr object = NULL;
    to_object(&object, value);
    if (!object) return 0;
    GDExtensionBool matches = 0, colors = 0, custom = 0;
    GDExtensionConstTypePtr class_arg[] = { &batch.multimesh };
    batch.ptrcall(batch.is_class, object, class_arg, &matches);
    if (!matches) return 0;
    GDExtensionInt instances = 0, format = 0;
    batch.ptrcall(batch.count, object, NULL, &instances);
    batch.ptrcall(batch.format, object, NULL, &format);
    batch.ptrcall(batch.uses_colors, object, NULL, &colors);
    batch.ptrcall(batch.uses_custom, object, NULL, &custom);
    if (instances != (GDExtensionInt)count || format != TRANSFORM_3D || colors || custom) return 0;
    FloatBuffer buffer;
    if (!fill_float_buffer(&buffer, rows, count * ROW_WIDTH)) return 0;
    GDExtensionConstTypePtr args[] = { &buffer };
    batch.ptrcall(batch.set_buffer, object, args, NULL);
    batch.destroy(&buffer);
    return 1;
}

/* A String from Kon collects here until kon_godot_of_text uses it. */
static char pending[4096];
static uint32_t pending_length;

void kon_godot_byte(uint8_t value) { if (pending_length < sizeof pending) pending[pending_length++] = (char)value; }

int64_t kon_godot_of_bool(int32_t value) {
    uint32_t index = slot_new();
    GDExtensionBool flag = value != 0;
    from_bool(&slots[index].value, &flag);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_int(int64_t value) {
    uint32_t index = slot_new();
    from_int(&slots[index].value, &value);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_float(double value) {
    uint32_t index = slot_new();
    from_float(&slots[index].value, &value);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_text(void) {
    uint32_t index = slot_new();
    Text text;
    text_new(&text, pending, pending_length);
    pending_length = 0;
    from_text(&slots[index].value, &text);
    text_destroy(&text);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_str(const char *value) {
    uint32_t index = slot_new();
    Text text;
    text_new(&text, value, (GDExtensionInt)strlen(value));
    from_text(&slots[index].value, &text);
    text_destroy(&text);
    return (int64_t)index + 1;
}

/* Godot's official builds keep vectors and colors in 32-bit floats. */
int64_t kon_godot_of_vector2(double x, double y) {
    uint32_t index = slot_new();
    float parts[2] = { (float)x, (float)y };
    from_vector2(&slots[index].value, parts);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_vector3(double x, double y, double z) {
    uint32_t index = slot_new();
    float parts[3] = { (float)x, (float)y, (float)z };
    from_vector3(&slots[index].value, parts);
    return (int64_t)index + 1;
}

int64_t kon_godot_of_color(double r, double g, double b, double a) {
    uint32_t index = slot_new();
    float parts[4] = { (float)r, (float)g, (float)b, (float)a };
    from_color(&slots[index].value, parts);
    return (int64_t)index + 1;
}

static Name make_name(const char *text) {
    Name name;
    name_new(&name, text, (GDExtensionInt)strlen(text));
    return name;
}

/* A call whose result does not matter; reports true when the method ran. */
static int call_quietly(Variant *self, const char *method, GDExtensionConstVariantPtr *list, int count, Variant *out) {
    Variant returned;
    GDExtensionCallError error = { GDEXTENSION_CALL_OK, 0, 0 };
    Name name = make_name(method);
    variant_call(self, &name, list, count, &returned, &error);
    name_destroy(&name);
    if (error.error != GDEXTENSION_CALL_OK) return 0;
    if (out) *out = returned;
    else variant_destroy(&returned);
    return 1;
}

/* Same single-precision Vector3 ABI as kon_godot_of_vector3. */
int32_t kon_godot_add_triangles(int64_t handle, const void *vertices, uint64_t count) {
    enum { ARRAY_VERTEX = 0, ARRAY_MAX = 13, PRIMITIVE_TRIANGLES = 3, VECTOR_WIDTH = 3 };
    Variant *self = value_of(handle);
    if (!self || !vertices || count == 0 || count % 3 || count > INT32_MAX / VECTOR_WIDTH ||
        variant_get_type(self) != GDEXTENSION_VARIANT_TYPE_OBJECT || !to_object ||
        !batch.ptrcall || !batch.is_class || !mesh_batch.construct || !mesh_batch.destroy ||
        !mesh_batch.resize || !mesh_batch.at || !mesh_batch.to_variant ||
        !mesh_batch.construct_variant || !mesh_batch.set_indexed) return 0;

    GDExtensionObjectPtr object = NULL;
    to_object(&object, self);
    if (!object) return 0;
    GDExtensionBool matches = 0;
    GDExtensionConstTypePtr class_arg[] = { &mesh_batch.array_mesh };
    batch.ptrcall(batch.is_class, object, class_arg, &matches);
    if (!matches) return 0;

    FloatBuffer packed;
    mesh_batch.construct(&packed, NULL);
    GDExtensionInt length = (GDExtensionInt)count, resize_error = 0;
    GDExtensionConstTypePtr resize_args[] = { &length };
    mesh_batch.resize(&packed, resize_args, &resize_error, 1);
    void *data = resize_error ? NULL : mesh_batch.at(&packed, 0);
    if (!data) { mesh_batch.destroy(&packed); return 0; }
    memcpy(data, vertices, (size_t)count * VECTOR_WIDTH * sizeof(float));
    Variant vertex_array, arrays;
    mesh_batch.to_variant(&vertex_array, &packed);
    mesh_batch.destroy(&packed);
    GDExtensionCallError error = { GDEXTENSION_CALL_OK, 0, 0 };
    mesh_batch.construct_variant(GDEXTENSION_VARIANT_TYPE_ARRAY, &arrays, NULL, 0, &error);
    if (error.error != GDEXTENSION_CALL_OK) { variant_destroy(&vertex_array); return 0; }

    Variant argument, result;
    int64_t array_max = ARRAY_MAX;
    from_int(&argument, &array_max);
    GDExtensionConstVariantPtr config[] = { &argument };
    int ok = call_quietly(&arrays, "resize", config, 1, &result);
    if (ok) {
        int64_t code = -1;
        to_int(&code, &result);
        variant_destroy(&result);
        ok = code == 0;
    }
    variant_destroy(&argument);
    if (ok) {
        GDExtensionBool valid = 0, out_of_bounds = 0;
        mesh_batch.set_indexed(&arrays, ARRAY_VERTEX, &vertex_array, &valid, &out_of_bounds);
        ok = valid && !out_of_bounds;
    }
    if (ok) {
        int64_t primitive = PRIMITIVE_TRIANGLES;
        from_int(&argument, &primitive);
        GDExtensionConstVariantPtr args[] = { &argument, &arrays };
        ok = call_quietly(self, "add_surface_from_arrays", args, 2, NULL);
        variant_destroy(&argument);
    }
    variant_destroy(&arrays);
    variant_destroy(&vertex_array);
    return ok;
}

/* Godot requires this after constructing an object: it is what finishes setting up the object's class. */
static void notify_postinitialize(GDExtensionObjectPtr object) {
    Variant self, what;
    int64_t zero = 0;
    from_object(&self, &object);
    from_int(&what, &zero);
    GDExtensionConstVariantPtr list[1] = { &what };
    if (!call_quietly(&self, "notification", list, 1, NULL)) report("cannot finish creating an object", "");
    variant_destroy(&what);
    variant_destroy(&self);
}

static int64_t of_object(GDExtensionObjectPtr object) {
    if (!object) return 0;
    uint32_t index = slot_new();
    from_object(&slots[index].value, &object);
    return (int64_t)index + 1;
}

int64_t kon_godot_singleton(const char *class_name) {
    Name name = make_name(class_name);
    GDExtensionObjectPtr object = global_singleton(&name);
    name_destroy(&name);
    return of_object(object);
}

int64_t kon_godot_construct(const char *class_name) {
    Name name = make_name(class_name);
    GDExtensionObjectPtr object = construct_object(&name);
    name_destroy(&name);
    if (!object) return 0;
    notify_postinitialize(object);
    int64_t handle = of_object(object);
    /* A new RefCounted comes with one reference for its creator, and the Variant took its own, so the first goes. */
    Variant *value = value_of(handle), parent, is_counted;
    if (value) {
        Text text;
        text_new(&text, "RefCounted", 10);
        from_text(&parent, &text);
        text_destroy(&text);
        GDExtensionConstVariantPtr list[1] = { &parent };
        GDExtensionBool counted = 0;
        if (call_quietly(value, "is_class", list, 1, &is_counted)) {
            to_bool(&counted, &is_counted);
            variant_destroy(&is_counted);
        }
        variant_destroy(&parent);
        if (counted) call_quietly(value, "unreference", NULL, 0, NULL);
    }
    return handle;
}

static int64_t arguments[ARG_LIMIT];
static uint32_t argument_count;

void kon_godot_arg(int64_t handle) { if (argument_count < ARG_LIMIT) arguments[argument_count++] = handle; }

/* Calls a method with the pushed arguments. A failed call reports and gives nil. */
int64_t kon_godot_call(int64_t target, const char *method) {
    Name name = make_name(method);
    Variant nil;
    variant_new_nil(&nil);
    GDExtensionConstVariantPtr list[ARG_LIMIT];
    uint32_t count = argument_count;
    argument_count = 0;
    for (uint32_t i = 0; i < count; i++) {
        Variant *value = value_of(arguments[i]);
        list[i] = value ? value : &nil;
    }
    Variant *self = value_of(target);
    int64_t result = 0;
    if (!self) report("call on a nil value: ", method);
    else {
        Variant returned;
        GDExtensionCallError error = { GDEXTENSION_CALL_OK, 0, 0 };
        variant_call(self, &name, list, count, &returned, &error);
        if (error.error != GDEXTENSION_CALL_OK) report("call failed: ", method);
        else if (variant_get_type(&returned) != GDEXTENSION_VARIANT_TYPE_NIL) {
            uint32_t index = slot_new();
            slots[index].value = returned;
            result = (int64_t)index + 1;
        }
        else variant_destroy(&returned);
    }
    variant_destroy(&nil);
    name_destroy(&name);
    return result;
}

int32_t kon_godot_is_nil(int64_t handle) { return value_of(handle) == NULL; }

int32_t kon_godot_as_bool(int64_t handle) {
    Variant *value = value_of(handle);
    GDExtensionBool out = 0;
    if (value) to_bool(&out, value);
    return out != 0;
}

int64_t kon_godot_as_int(int64_t handle) {
    Variant *value = value_of(handle);
    int64_t out = 0;
    if (value) to_int(&out, value);
    return out;
}

double kon_godot_as_float(int64_t handle) {
    Variant *value = value_of(handle);
    double out = 0;
    if (value) to_float(&out, value);
    return out;
}

/* Part 0 to 3 of a vector or color; 0 for anything else. */
double kon_godot_part(int64_t handle, int32_t part) {
    Variant *value = value_of(handle);
    float parts[4] = {0, 0, 0, 0};
    if (!value || part < 0 || part > 3) return 0;
    switch (variant_get_type(value)) {
    case GDEXTENSION_VARIANT_TYPE_VECTOR2: to_vector2(parts, value); break;
    case GDEXTENSION_VARIANT_TYPE_VECTOR3: to_vector3(parts, value); break;
    case GDEXTENSION_VARIANT_TYPE_COLOR: to_color(parts, value); break;
    default: break;
    }
    return parts[part];
}

/* Any value as text: kon_godot_text_load gives its length in bytes, and kon_godot_text_at reads it. */
static char *loaded;
static int64_t loaded_length;

int64_t kon_godot_text_load(int64_t handle) {
    Variant *value = value_of(handle);
    loaded_length = 0;
    if (!value) return 0;
    Text text = { NULL };
    variant_stringify(value, &text);
    int64_t size = text_bytes(&text, NULL, 0);
    char *grown = realloc(loaded, (size_t)size + 1);
    if (grown) {
        loaded = grown;
        text_bytes(&text, loaded, size);
        loaded_length = size;
    }
    text_destroy(&text);
    return loaded_length;
}

uint8_t kon_godot_text_at(int64_t index) { return index >= 0 && index < loaded_length ? (uint8_t)loaded[index] : 0; }

/* A kept handle lasts until released; any other lasts until the next kon_godot_next. */
void kon_godot_keep(int64_t handle) { if (value_of(handle)) slots[handle - 1].kept = 1; }

void kon_godot_release(int64_t handle) {
    if (!value_of(handle)) return;
    slots[handle - 1].kept = 0;
    /* Kept handles left the temporary list when it last emptied, so this one may be on it or not. */
    uint32_t index = (uint32_t)handle - 1;
    for (uint32_t i = 0; i < temporary_count; i++) if (temporary[i] == index) return;
    slot_free(index);
}

/* Each platform swaps stacks without leaving the Godot thread. */
static void kon_fiber_main(void);

#if defined(_WIN32)
static void *godot_fiber, *kon_fiber;
static int converted_to_fiber;

static void WINAPI win_fiber_main(void *unused) {
    (void)unused;
    kon_fiber_main();
}

static int fiber_start(void) {
    converted_to_fiber = !IsThreadAFiber();
    godot_fiber = converted_to_fiber ? ConvertThreadToFiberEx(NULL, FIBER_FLAG_FLOAT_SWITCH) : GetCurrentFiber();
    if (!godot_fiber) return 0;
    kon_fiber = CreateFiberEx(FIBER_STACK, FIBER_STACK, FIBER_FLAG_FLOAT_SWITCH, win_fiber_main, NULL);
    if (kon_fiber) return 1;
    if (converted_to_fiber) ConvertFiberToThread();
    return 0;
}

static int fiber_active(void) { return kon_fiber != NULL; }
static void fiber_resume(void) { SwitchToFiber(kon_fiber); }
static void fiber_pause(void) { SwitchToFiber(godot_fiber); }
static void fiber_dispose(void) {
    DeleteFiber(kon_fiber);
    kon_fiber = NULL;
    if (converted_to_fiber) ConvertFiberToThread();
}
#else
typedef struct {
    uint64_t registers[12];
    uint64_t stack;
    uint64_t fp[8];
    uint64_t fpcr, fpsr;
} StackContext;

_Static_assert(offsetof(StackContext, stack) == 96 && offsetof(StackContext, fp) == 104 &&
               offsetof(StackContext, fpcr) == 168 && offsetof(StackContext, fpsr) == 176, "AAPCS64 context layout");
extern void kon_godot_switch_stack(StackContext *save, const StackContext *restore);
static StackContext godot_fiber, kon_fiber;
static void *stack_mapping;
static size_t stack_mapping_size;

static int fiber_start(void) {
    long page_size = sysconf(_SC_PAGESIZE);
    if (page_size <= 0 || FIBER_STACK % page_size != 0) return 0;
    size_t guard = (size_t)page_size;
    size_t size = FIBER_STACK + 2 * guard;
    char *mapping = mmap(NULL, size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (mapping == MAP_FAILED) return 0;
    char *base = mapping + guard;
    if (mprotect(base, FIBER_STACK, PROT_READ | PROT_WRITE) != 0) {
        munmap(mapping, size);
        return 0;
    }
    memset(&kon_fiber, 0, sizeof kon_fiber);
    kon_fiber.stack = (uintptr_t)(base + FIBER_STACK);
    kon_fiber.registers[11] = (uintptr_t)kon_fiber_main;
    __asm__ volatile("mrs %0, fpcr" : "=r"(kon_fiber.fpcr));
    stack_mapping = mapping;
    stack_mapping_size = size;
    return 1;
}

static int fiber_active(void) { return stack_mapping != NULL; }
static void fiber_resume(void) { kon_godot_switch_stack(&godot_fiber, &kon_fiber); }
static void fiber_pause(void) { kon_godot_switch_stack(&kon_fiber, &godot_fiber); }
static void fiber_dispose(void) {
    munmap(stack_mapping, stack_mapping_size);
    stack_mapping = NULL;
}
#endif

static int program_done, program_claimed;
static double current_delta;
static int64_t self_handle;
static int stopping;

int64_t kon_godot_self(void) { return self_handle; }
double kon_godot_delta(void) { return current_delta; }

/* Signals that fired and are waiting for Kon, oldest first. */
typedef struct { int64_t connection; int32_t count; Variant args[SIGNAL_ARGS]; } Fired;
static Fired *fired;
static uint32_t fired_head, fired_count;
static int64_t connection_count;
static int64_t signal_connection;
static int32_t signal_arg_count;
static int64_t signal_args[SIGNAL_ARGS];

static void on_signal(void *data, const GDExtensionConstVariantPtr *args, GDExtensionInt count, GDExtensionVariantPtr out, GDExtensionCallError *error) {
    (void)out;
    error->error = GDEXTENSION_CALL_OK;
    if (!fired) fired = malloc(SIGNAL_QUEUE * sizeof(Fired));
    if (!fired || fired_count == SIGNAL_QUEUE) { report("too many signals are waiting; one was dropped", ""); return; }
    Fired *entry = &fired[(fired_head + fired_count) % SIGNAL_QUEUE];
    entry->connection = (int64_t)(intptr_t)data;
    entry->count = count < SIGNAL_ARGS ? (int32_t)count : SIGNAL_ARGS;
    for (int32_t i = 0; i < entry->count; i++) variant_new_copy(&entry->args[i], args[i]);
    fired_count++;
}

/* Connects a signal of the target. Gives a number that identifies this connection, or 0 when it failed. */
int64_t kon_godot_connect(int64_t target, const char *signal_name) {
    Variant *self = value_of(target);
    if (!self) { report("connect on a nil value: ", signal_name); return 0; }
    int64_t connection = connection_count + 1;
    GDExtensionCallableCustomInfo2 info;
    memset(&info, 0, sizeof info);
    info.callable_userdata = (void *)(intptr_t)connection;
    info.token = library;
    info.call_func = on_signal;
    Callable callable;
    callable_new(&callable, &info);
    Variant name, handler, returned;
    Text text;
    text_new(&text, signal_name, (GDExtensionInt)strlen(signal_name));
    from_text(&name, &text);
    text_destroy(&text);
    from_callable(&handler, &callable);
    callable_destroy(&callable);
    GDExtensionConstVariantPtr list[2] = { &name, &handler };
    int done = call_quietly(self, "connect", list, 2, &returned);
    int64_t status = -1;
    if (done) {
        to_int(&status, &returned);
        variant_destroy(&returned);
    }
    variant_destroy(&handler);
    variant_destroy(&name);
    if (status != 0) { report("cannot connect signal: ", signal_name); return 0; }
    connection_count = connection;
    return connection;
}

int64_t kon_godot_signal_connection(void) { return signal_connection; }
int32_t kon_godot_signal_arg_count(void) { return signal_arg_count; }
int64_t kon_godot_signal_arg(int32_t index) { return index >= 0 && index < signal_arg_count ? signal_args[index] : 0; }

static void take_signal(void) {
    Fired *entry = &fired[fired_head];
    fired_head = (fired_head + 1) % SIGNAL_QUEUE;
    fired_count--;
    signal_connection = entry->connection;
    signal_arg_count = entry->count;
    for (int32_t i = 0; i < entry->count; i++) {
        uint32_t index = slot_new();
        slots[index].value = entry->args[i];
        signal_args[i] = (int64_t)index + 1;
    }
}

/* What Godot's step asked for, until Kon has seen it. 0 when nothing is waiting. */
static int32_t step_waiting;

int32_t kon_godot_next(void) {
    for (uint32_t i = 0; i < temporary_count; i++) {
        uint32_t index = temporary[i];
        if (!slots[index].kept) slot_free(index);
    }
    temporary_count = 0;
    pending_length = 0;
    argument_count = 0;
    signal_arg_count = 0;
    for (;;) {
        if (stopping) return EVENT_STOP;
        /* Signals come first, so a step sees everything that happened before it. */
        if (fired_count) { take_signal(); return EVENT_SIGNAL; }
        if (step_waiting) {
            int32_t event = step_waiting;
            step_waiting = 0;
            return event;
        }
        fiber_pause();
    }
}

static void kon_fiber_main(void) {
    int status = main();
    if (status != 0) {
        char number[32];
        snprintf(number, sizeof number, "%d", status);
        report("main returned ", number);
    }
    program_done = 1;
    fiber_pause();
    abort();
}

static void resume_kon(int32_t event, double delta) {
    if (!fiber_active() || program_done) return;
    step_waiting = event;
    current_delta = delta;
    fiber_resume();
    if (program_done) fiber_dispose();
}

/* The class. Its instance holds nothing beyond the Godot object it belongs to. */
typedef struct { GDExtensionObjectPtr owner; int runs_program; } Instance;

static void on_ready(GDExtensionClassInstancePtr pointer, const GDExtensionConstTypePtr *args, GDExtensionTypePtr out) {
    (void)args; (void)out;
    Instance *instance = pointer;
    if (program_claimed) { report("only one KonProgram can run per process", ""); return; }
    if (!fiber_start()) { report("cannot start the program's fiber", ""); return; }
    program_claimed = 1;
    instance->runs_program = 1;
    self_handle = of_object(instance->owner);
    kon_godot_keep(self_handle);
    resume_kon(0, 0);
}

static void on_process(GDExtensionClassInstancePtr pointer, const GDExtensionConstTypePtr *args, GDExtensionTypePtr out) {
    (void)out;
    if (((Instance *)pointer)->runs_program) resume_kon(EVENT_PROCESS, *(const double *)args[0]);
}

static void on_physics(GDExtensionClassInstancePtr pointer, const GDExtensionConstTypePtr *args, GDExtensionTypePtr out) {
    (void)out;
    if (((Instance *)pointer)->runs_program) resume_kon(EVENT_PHYSICS, *(const double *)args[0]);
}

static Name name_ready, name_process, name_physics, name_class, name_parent;

/* StringNames with the same text share one pointer, so comparing that is comparing the text. */
static GDExtensionClassCallVirtual get_virtual(void *data, GDExtensionConstStringNamePtr name, uint32_t hash) {
    (void)data; (void)hash;
    const Name *wanted = name;
    if (wanted->pointer == name_ready.pointer) return on_ready;
    if (wanted->pointer == name_process.pointer) return on_process;
    if (wanted->pointer == name_physics.pointer) return on_physics;
    return NULL;
}

static GDExtensionObjectPtr create_instance(void *data, GDExtensionBool notify) {
    (void)data;
    Instance *instance = calloc(1, sizeof *instance);
    if (!instance) return NULL;
    instance->owner = construct_object(&name_parent);
    object_set_instance(instance->owner, &name_class, instance);
    if (notify) notify_postinitialize(instance->owner);
    return instance->owner;
}

/* The program gets one last turn to finish, so it can run its cleanup when the scene goes away. */
static void free_instance(void *data, GDExtensionClassInstancePtr pointer) {
    (void)data;
    Instance *instance = pointer;
    if (instance->runs_program && fiber_active() && !program_done) {
        stopping = 1;
        resume_kon(EVENT_STOP, 0);
    }
    free(instance);
}

static GDExtensionMethodBindPtr bind_method(GDExtensionInterfaceClassdbGetMethodBind lookup,
                                         const Name *type, const char *method, GDExtensionInt hash) {
    Name name = make_name(method);
    GDExtensionMethodBindPtr bound = lookup(type, &name, hash);
    name_destroy(&name);
    return bound;
}

static void initialize_batch(GDExtensionInterfaceGetProcAddress get) {
    GDExtensionInterfaceClassdbGetMethodBind lookup = (GDExtensionInterfaceClassdbGetMethodBind)get("classdb_get_method_bind");
    GDExtensionInterfaceVariantGetPtrConstructor constructor = (GDExtensionInterfaceVariantGetPtrConstructor)get("variant_get_ptr_constructor");
    GDExtensionInterfaceVariantGetPtrDestructor destructor = (GDExtensionInterfaceVariantGetPtrDestructor)get("variant_get_ptr_destructor");
    GDExtensionInterfaceVariantGetPtrBuiltinMethod builtin = (GDExtensionInterfaceVariantGetPtrBuiltinMethod)get("variant_get_ptr_builtin_method");
    GDExtensionInterfaceGetVariantFromTypeConstructor from = (GDExtensionInterfaceGetVariantFromTypeConstructor)get("get_variant_from_type_constructor");
    batch.ptrcall = (GDExtensionInterfaceObjectMethodBindPtrcall)get("object_method_bind_ptrcall");
    batch.at = (GDExtensionInterfacePackedFloat32ArrayOperatorIndex)get("packed_float32_array_operator_index");
    Name object = make_name("Object");
    batch.multimesh = make_name("MultiMesh");
    /* Signature hashes and storage sizes come from Godot 4.7's extension API dump. */
    batch.is_class = bind_method(lookup, &object, "is_class", 2619796661);
    batch.count = bind_method(lookup, &batch.multimesh, "get_instance_count", 3905245786);
    batch.format = bind_method(lookup, &batch.multimesh, "get_transform_format", 2444156481);
    batch.uses_colors = bind_method(lookup, &batch.multimesh, "is_using_colors", 36873697);
    batch.uses_custom = bind_method(lookup, &batch.multimesh, "is_using_custom_data", 36873697);
    batch.set_buffer = bind_method(lookup, &batch.multimesh, "set_buffer", 2899603908);
    name_destroy(&object);

    GDExtensionVariantType type = GDEXTENSION_VARIANT_TYPE_PACKED_FLOAT32_ARRAY;
    batch.construct = constructor(type, 0);
    batch.destroy = destructor(type);
    batch.to_variant = from(type);
    Name resize = make_name("resize");
    batch.resize = builtin(type, &resize, 848867239);
    type = GDEXTENSION_VARIANT_TYPE_PACKED_VECTOR3_ARRAY;
    mesh_batch.array_mesh = make_name("ArrayMesh");
    mesh_batch.construct = constructor(type, 0);
    mesh_batch.destroy = destructor(type);
    mesh_batch.resize = builtin(type, &resize, 848867239);
    mesh_batch.at = (GDExtensionInterfacePackedVector3ArrayOperatorIndex)get("packed_vector3_array_operator_index");
    mesh_batch.to_variant = from(type);
    mesh_batch.construct_variant = (GDExtensionInterfaceVariantConstruct)get("variant_construct");
    mesh_batch.set_indexed = (GDExtensionInterfaceVariantSetIndexed)get("variant_set_indexed");
    name_destroy(&resize);
}

static void initialize(void *data, GDExtensionInitializationLevel level) {
    GDExtensionInterfaceGetProcAddress get = data;
    if (level != GDEXTENSION_INITIALIZATION_SCENE) return;
    name_ready = make_name("_ready");
    name_process = make_name("_process");
    name_physics = make_name("_physics_process");
    name_class = make_name("KonProgram");
    name_parent = make_name("Node");
    initialize_batch(get);
    GDExtensionClassCreationInfo6 info;
    memset(&info, 0, sizeof info);
    info.is_exposed = 1;
    /* Runtime class: the editor shows the node but does not run the program. */
    info.is_runtime = 1;
    info.create_instance_func = create_instance;
    info.free_instance_func = free_instance;
    info.get_virtual_func = get_virtual;
    GDExtensionInterfaceClassdbRegisterExtensionClass6 register_class = (GDExtensionInterfaceClassdbRegisterExtensionClass6)get("classdb_register_extension_class6");
    register_class(library, &name_class, &name_parent, &info);
}

static void deinitialize(void *data, GDExtensionInitializationLevel level) {
    (void)data;
    if (level == GDEXTENSION_INITIALIZATION_SCENE) {
        for (uint32_t index = 0; index < slot_count; ++index) slot_free(index);
        for (uint32_t i = 0; i < fired_count; ++i) {
            Fired *entry = &fired[(fired_head + i) % SIGNAL_QUEUE];
            for (int32_t arg = 0; arg < entry->count; ++arg) variant_destroy(&entry->args[arg]);
        }
        free(slots);
        free(free_slots);
        free(temporary);
        free(fired);
        free(loaded);
        slots = NULL;
        free_slots = temporary = NULL;
        fired = NULL;
        loaded = NULL;
        slot_count = slot_capacity = free_count = temporary_count = 0;
        fired_head = fired_count = 0;
        loaded_length = 0;
        name_destroy(&name_ready);
        name_destroy(&name_process);
        name_destroy(&name_physics);
        name_destroy(&name_class);
        name_destroy(&name_parent);
        name_destroy(&batch.multimesh);
        name_destroy(&mesh_batch.array_mesh);
    }
}

KON_GODOT_EXPORT GDExtensionBool kon_godot_init(GDExtensionInterfaceGetProcAddress get, GDExtensionClassLibraryPtr owner, GDExtensionInitialization *init) {
    library = owner;
    variant_call = (GDExtensionInterfaceVariantCall)get("variant_call");
    variant_destroy = (GDExtensionInterfaceVariantDestroy)get("variant_destroy");
    variant_new_nil = (GDExtensionInterfaceVariantNewNil)get("variant_new_nil");
    variant_new_copy = (GDExtensionInterfaceVariantNewCopy)get("variant_new_copy");
    callable_new = (GDExtensionInterfaceCallableCustomCreate2)get("callable_custom_create2");
    variant_stringify = (GDExtensionInterfaceVariantStringify)get("variant_stringify");
    variant_get_type = (GDExtensionInterfaceVariantGetType)get("variant_get_type");
    name_new = (GDExtensionInterfaceStringNameNewWithUtf8CharsAndLen)get("string_name_new_with_utf8_chars_and_len");
    text_new = (GDExtensionInterfaceStringNewWithUtf8CharsAndLen2)get("string_new_with_utf8_chars_and_len2");
    text_bytes = (GDExtensionInterfaceStringToUtf8Chars)get("string_to_utf8_chars");
    global_singleton = (GDExtensionInterfaceGlobalGetSingleton)get("global_get_singleton");
    construct_object = (GDExtensionInterfaceClassdbConstructObject3)get("classdb_construct_object3");
    object_set_instance = (GDExtensionInterfaceObjectSetInstance)get("object_set_instance");
    print_error = (GDExtensionInterfacePrintError)get("print_error");
    GDExtensionInterfaceVariantGetPtrDestructor destructor = (GDExtensionInterfaceVariantGetPtrDestructor)get("variant_get_ptr_destructor");
    GDExtensionInterfaceGetVariantFromTypeConstructor from = (GDExtensionInterfaceGetVariantFromTypeConstructor)get("get_variant_from_type_constructor");
    GDExtensionInterfaceGetVariantToTypeConstructor to = (GDExtensionInterfaceGetVariantToTypeConstructor)get("get_variant_to_type_constructor");
    name_destroy = destructor(GDEXTENSION_VARIANT_TYPE_STRING_NAME);
    text_destroy = destructor(GDEXTENSION_VARIANT_TYPE_STRING);
    callable_destroy = destructor(GDEXTENSION_VARIANT_TYPE_CALLABLE);
    from_bool = from(GDEXTENSION_VARIANT_TYPE_BOOL);
    from_int = from(GDEXTENSION_VARIANT_TYPE_INT);
    from_float = from(GDEXTENSION_VARIANT_TYPE_FLOAT);
    from_text = from(GDEXTENSION_VARIANT_TYPE_STRING);
    from_vector2 = from(GDEXTENSION_VARIANT_TYPE_VECTOR2);
    from_vector3 = from(GDEXTENSION_VARIANT_TYPE_VECTOR3);
    from_color = from(GDEXTENSION_VARIANT_TYPE_COLOR);
    from_object = from(GDEXTENSION_VARIANT_TYPE_OBJECT);
    from_callable = from(GDEXTENSION_VARIANT_TYPE_CALLABLE);
    to_bool = to(GDEXTENSION_VARIANT_TYPE_BOOL);
    to_int = to(GDEXTENSION_VARIANT_TYPE_INT);
    to_float = to(GDEXTENSION_VARIANT_TYPE_FLOAT);
    to_vector2 = to(GDEXTENSION_VARIANT_TYPE_VECTOR2);
    to_vector3 = to(GDEXTENSION_VARIANT_TYPE_VECTOR3);
    to_color = to(GDEXTENSION_VARIANT_TYPE_COLOR);
    to_object = to(GDEXTENSION_VARIANT_TYPE_OBJECT);
    init->minimum_initialization_level = GDEXTENSION_INITIALIZATION_SCENE;
    init->userdata = (void *)get;
    init->initialize = initialize;
    init->deinitialize = deinitialize;
    return 1;
}
