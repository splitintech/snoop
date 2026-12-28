// Single producer, single render thread. Only the command thread allocates or releases buffers.
#pragma once
#include <stdatomic.h>
#include <stdbool.h>
#include <stdlib.h>

_Static_assert(ATOMIC_POINTER_LOCK_FREE == 2 && ATOMIC_BOOL_LOCK_FREE == 2, "Audio exchange must be lock free");
typedef struct {
    _Atomic(void *) pending;
    _Atomic(void *) retired;
    atomic_bool ended;
} SnoopExchange;

static inline SnoopExchange *snoop_exchange_create(void) {
    SnoopExchange *e = malloc(sizeof(*e));
    if (e) {
        atomic_init(&e->pending, NULL);
        atomic_init(&e->retired, NULL);
        atomic_init(&e->ended, false);
    }
    return e;
}
static inline void snoop_exchange_destroy(SnoopExchange *e) { free(e); }
static inline void snoop_publish(SnoopExchange *e, void *p) { atomic_store_explicit(&e->pending, p, memory_order_release); }
static inline void *snoop_receive(SnoopExchange *e) { return atomic_exchange_explicit(&e->pending, NULL, memory_order_acq_rel); }
static inline void snoop_retire(SnoopExchange *e, void *p) { atomic_store_explicit(&e->retired, p, memory_order_release); }
static inline void *snoop_collect(SnoopExchange *e) { return atomic_exchange_explicit(&e->retired, NULL, memory_order_acq_rel); }
static inline bool snoop_ended(SnoopExchange *e) { return atomic_load_explicit(&e->ended, memory_order_acquire); }
static inline void snoop_set_ended(SnoopExchange *e, bool v) { atomic_store_explicit(&e->ended, v, memory_order_release); }
