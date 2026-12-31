#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *payload);

static int fail_start;
static void *alloc_or_fail(uint64_t bytes) {
    if (fail_start) return NULL;
    return kon_v2_alloc(bytes);
}

#define kon_v2_alloc alloc_or_fail
#include "scoped_thread.c"
#undef kon_v2_alloc

typedef struct Work {
    uint64_t input;
    uint64_t *output;
} Work;

static void worker(void *data) {
    Work *work = data;
    work->output = kon_v2_alloc(sizeof *work->output);
    if (work->output) *work->output = work->input + 11;
}

typedef struct Cell {
    uint64_t visits, turns, sum;
} Cell;

static void visit(void *data) {
    Cell *cell = data;
    for (uint64_t i = 0; i < cell->turns; i++) cell->sum += i ^ cell->sum;
    cell->visits++;
}

static void add_shared(void *data, const void *shared) {
    *(uint64_t *)data += *(const uint64_t *)shared;
}

static void nested(void *data) {
    Cell *cell = data;
    uint64_t inner[40] = { 0 };
    kon_v2_parallel_for_shared(add_shared, inner, 40, sizeof *inner, 8, &cell->turns);
    for (size_t i = 0; i < 40; i++) cell->sum += inner[i];
    cell->visits++;
}

static void number(void *data, uint64_t at) { ((Cell *)data)->sum = at; }
static void number_shared(void *data, uint64_t at, const void *shared) { ((Cell *)data)->sum += at * *(const uint64_t *)shared; }

/* Every element once, whatever the number of workers, elements and their cost; also from inside a loop. */
static void parallel(void) {
    static Cell cells[5000];
    const uint64_t workers[] = { 0, 1, 2, 7, 64, 1000 }, counts[] = { 0, 1, 2, 63, 5000 };
    for (int round = 0; round < 40; round++)
        for (size_t w = 0; w < 6; w++)
            for (size_t c = 0; c < 5; c++) {
                for (size_t i = 0; i < 5000; i++) cells[i] = (Cell){ 0, i % 97 == 0 ? 2000 : 3, 0 };
                assert(kon_v2_parallel_for(visit, cells, counts[c], sizeof *cells, workers[w]));
                for (size_t i = 0; i < 5000; i++) assert(cells[i].visits == (i < counts[c]));
            }
    for (int round = 0; round < 200; round++) {
        for (size_t i = 0; i < 100; i++) cells[i] = (Cell){ 0, i, 0 };
        assert(kon_v2_parallel_for(nested, cells, 100, sizeof *cells, 14));
        for (size_t i = 0; i < 100; i++) assert(cells[i].visits == 1 && cells[i].sum == i * 40);
    }
    const uint64_t three = 3;
    for (size_t w = 0; w < 6; w++) {
        assert(kon_v2_parallel_for_index(number, cells, 5000, sizeof *cells, workers[w]));
        assert(kon_v2_parallel_for_shared_index(number_shared, cells, 5000, sizeof *cells, workers[w], &three));
        for (size_t i = 0; i < 5000; i++) assert(cells[i].sum == i * 4);
    }
    puts("parallelFor: each element once, uneven and nested loops passed");
}

int main(void) {
    Work failed = { .input = 99 };
    fail_start = 1;
    assert(!kon_v2_thread_start(worker, &failed) && failed.input == 99 && !failed.output);
    assert(!kon_v2_thread_pair(worker, &failed, worker, &failed) && failed.input == 99 && !failed.output);
    fail_start = 0;

    enum { COUNT = 16 };
    Work work[COUNT] = { 0 };
    KonThread *threads[COUNT];
    for (size_t i = 0; i < COUNT; i++) {
        work[i].input = i;
        threads[i] = kon_v2_thread_start(worker, &work[i]);
        assert(threads[i]);
    }
    for (size_t i = COUNT; i-- > 0;) {
        assert(kon_v2_thread_join(threads[i]));
        assert(work[i].output && *work[i].output == i + 11);
        kon_v2_free(work[i].output);
    }
    puts("Joinable threads: start failure, publication, joins and late Box frees passed");
    parallel();
}
