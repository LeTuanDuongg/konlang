#ifndef KON_PLAY_CHANNEL_H
#define KON_PLAY_CHANNEL_H

#include <stdint.h>
#include "engine_shell.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint32_t entity_id;
    uint32_t generation;
    uint32_t kind;
    int32_t hp;
    float x, y, z;
    uint32_t tag;
} KonInspectEntity;

/* Reset all host-side channel buffers (between sessions or restarts). */
KON_ENGINE_API void kon_play_channel_reset(void);

/* N2: Read-only ECS entity inspector table (published by game, read by Kon Play). */
KON_ENGINE_API int32_t kon_play_inspect_publish(const void *rows, uint64_t count);
KON_ENGINE_API uint64_t kon_play_inspect_count(void);
KON_ENGINE_API KonInspectEntity kon_play_inspect_at(uint64_t index);

/* N3: Deterministic input + checkpoint + rewind restore channel. */
KON_ENGINE_API void kon_play_set_input(uint64_t tick, uint64_t buttons, int32_t x, int32_t y);
KON_ENGINE_API uint64_t kon_play_input_tick(void);
KON_ENGINE_API uint64_t kon_play_input_buttons(void);
KON_ENGINE_API int32_t kon_play_input_x(void);
KON_ENGINE_API int32_t kon_play_input_y(void);

KON_ENGINE_API int32_t kon_play_publish_checkpoint(const void *bytes, uint64_t count, uint64_t checksum, uint64_t tick);
KON_ENGINE_API uint64_t kon_play_last_tick(void);
KON_ENGINE_API uint64_t kon_play_last_checksum(void);
KON_ENGINE_API uint64_t kon_play_checkpoint_len(void);
KON_ENGINE_API uint64_t kon_play_checkpoint_copy(void *dst, uint64_t capacity);

KON_ENGINE_API int32_t kon_play_request_restore(const void *bytes, uint64_t count, uint64_t tick);
KON_ENGINE_API int32_t kon_play_has_restore(void);
KON_ENGINE_API uint64_t kon_play_restore_len(void);
KON_ENGINE_API uint64_t kon_play_restore_tick(void);
KON_ENGINE_API uint64_t kon_play_take_restore(void *dst, uint64_t capacity);

#ifdef __cplusplus
}
#endif

#endif
