/* The convention lets a callee leave anything above a narrow result. These do. */
__asm__(".text\n"
        ".globl kon_test_low8\nkon_test_low8:\n  movabsq $-1, %rax\n  movb %cl, %al\n  retq\n"
        ".globl kon_test_low16\nkon_test_low16:\n  movabsq $-1, %rax\n  movw %cx, %ax\n  retq\n"
        ".globl kon_test_low32\nkon_test_low32:\n  movq %rcx, %rax\n  retq\n");
