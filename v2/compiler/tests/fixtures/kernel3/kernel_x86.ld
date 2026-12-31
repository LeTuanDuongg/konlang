ENTRY(_start)
SECTIONS {
    . = 0x100000;
    .text.boot : ALIGN(8) {
        KEEP(*(.multiboot))
        KEEP(*(.text.boot))
    }
    .text : ALIGN(16) {
        *(.text .text.*)
    }
    .rodata : ALIGN(16) {
        *(.rodata .rodata.*)
    }
    .data : ALIGN(16) {
        *(.data .data.*)
    }
    .bss : ALIGN(16) {
        *(COMMON)
        *(.bss .bss.*)
    }
    /DISCARD/ : { *(.comment) *(.eh_frame*) *(.note*) }
}
