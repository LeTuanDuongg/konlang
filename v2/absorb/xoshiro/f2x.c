// Stands in for a file the generators include for jumps of any length. That file was not fetched and those jumps are not
// ported, so these two do nothing and are never called.
#undef POLY_WORDS
#undef f2x_jumppoly_ce
#undef f2x_jumppoly_n
#define POLY_WORDS (POLY_DEG / 64)
#define f2x_jumppoly_ce(c, e, poly) ((void)(c), (void)(e), (void)((poly)[0] = 0))
#define f2x_jumppoly_n(jump, words, poly) ((void)(jump), (void)((poly)[0] = 0))
