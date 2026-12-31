/* Volatile inputs prevent constant folding from obscuring FP contraction. */
static volatile float left = 0x1.000002p0f;
static volatile float right = 0x1.fffffcp-1f;

int kon_test_fused(void) {
    return left * right - 1.0f != 0.0f;
}
