#ifndef KONLANG_LAYOUT_DESCRIPTORS_H
#define KONLANG_LAYOUT_DESCRIPTORS_H

#include <stddef.h>
#include <stdint.h>

/* Each field row gives its C type, name and specified byte offset.
 * The declarations, assertions and native JSON probe use the same rows.
 */

/* AMD64 Architecture Programmer's Manual, Vol. 2 (24593), Ch. 4.
 * Use whole bytes for fields that share a byte with flags or reserved bits.
 */
#define GDT_SEGMENT_FIELDS(FIELD, TYPE)             \
    FIELD(TYPE, uint16_t, limit_low, 0)             \
    FIELD(TYPE, uint16_t, base_low, 2)              \
    FIELD(TYPE, uint8_t, base_mid, 4)               \
    FIELD(TYPE, uint8_t, access, 5)                 \
    FIELD(TYPE, uint8_t, limit_high_flags, 6)       \
    FIELD(TYPE, uint8_t, base_high, 7)

#define TSS_SYSTEM_FIELDS(FIELD, TYPE)             \
    GDT_SEGMENT_FIELDS(FIELD, TYPE)                \
    FIELD(TYPE, uint32_t, base_upper, 8)           \
    FIELD(TYPE, uint32_t, reserved, 12)

#define IDT_GATE_FIELDS(FIELD, TYPE)               \
    FIELD(TYPE, uint16_t, offset_low, 0)            \
    FIELD(TYPE, uint16_t, selector, 2)              \
    FIELD(TYPE, uint8_t, ist, 4)                    \
    FIELD(TYPE, uint8_t, type_attr, 5)              \
    FIELD(TYPE, uint16_t, offset_mid, 6)            \
    FIELD(TYPE, uint32_t, offset_high, 8)           \
    FIELD(TYPE, uint32_t, reserved, 12)

#define TABLE_POINTER_FIELDS(FIELD, TYPE)          \
    FIELD(TYPE, uint16_t, limit, 0)                 \
    FIELD(TYPE, uint64_t, base, 2)

/* AMD64 APM Vol. 2, Ch. 5, long-mode paging. */
#define PAGE_TABLE_ENTRY_FIELDS(FIELD, TYPE)       \
    FIELD(TYPE, uint64_t, bits, 0)

/* VIRTIO 1.2, §§ 2.7 and 2.7.5. The descriptor table base needs
 * 16-byte alignment. The aligned type expresses that requirement in C.
 */
#define VIRTIO_SPLIT_FIELDS(FIELD, TYPE)            \
    FIELD(TYPE, uint64_t, addr, 0)                  \
    FIELD(TYPE, uint32_t, len, 8)                   \
    FIELD(TYPE, uint16_t, flags, 12)                \
    FIELD(TYPE, uint16_t, next, 14)

/* C type alignment is 1 for packed byte layouts. Hardware placement
 * rules for the tables themselves are independent of this alignment.
 */
#define DESCRIPTOR_LAYOUTS(LAYOUT)                                                          \
    LAYOUT(GdtSegmentDescriptor, __attribute__((packed)), 8, 1, GDT_SEGMENT_FIELDS)         \
    LAYOUT(TssSystemDescriptor, __attribute__((packed)), 16, 1, TSS_SYSTEM_FIELDS)          \
    LAYOUT(IdtGate64, __attribute__((packed)), 16, 1, IDT_GATE_FIELDS)                       \
    LAYOUT(DescriptorTablePointer, __attribute__((packed)), 10, 1, TABLE_POINTER_FIELDS)    \
    LAYOUT(PageTableEntry, , 8, 8, PAGE_TABLE_ENTRY_FIELDS)                                 \
    LAYOUT(VirtioSplitDescriptor, , 16, 8, VIRTIO_SPLIT_FIELDS)                              \
    LAYOUT(VirtioSplitDescriptorAligned16, __attribute__((aligned(16))), 16, 16,            \
           VIRTIO_SPLIT_FIELDS)

#define DECLARE_FIELD(type, c_type, name, offset) c_type name;
#define ASSERT_OFFSET(type, c_type, name, offset) \
    _Static_assert(offsetof(struct type, name) == (offset), #type "." #name " offset");
#define DECLARE_LAYOUT(type, attributes, size, align, fields) \
    struct attributes type { fields(DECLARE_FIELD, type) };   \
    _Static_assert(sizeof(struct type) == (size), #type " size"); \
    _Static_assert(_Alignof(struct type) == (align), #type " alignment"); \
    fields(ASSERT_OFFSET, type)

DESCRIPTOR_LAYOUTS(DECLARE_LAYOUT)

#undef DECLARE_LAYOUT
#undef ASSERT_OFFSET
#undef DECLARE_FIELD

#endif
