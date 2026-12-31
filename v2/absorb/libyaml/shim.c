// libyaml behind functions that kon anything can call.
//
// What its build would say. Only api.c asks for it, so only that is included here.
#define YAML_VERSION_STRING "0.2.7"
#define YAML_VERSION_MAJOR 0
#define YAML_VERSION_MINOR 2
#define YAML_VERSION_PATCH 7
#define YAML_DECLARE_STATIC 1
#include "api.c"
#include <errno.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { uint8_t *at, *end; int bad; } Out;
static void put(Out *out, const void *from, size_t size) {
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memmove(out->at, from, size);
    out->at += size;
}
static void byte(Out *out, uint8_t value) { put(out, &value, 1); }
static void word(Out *out, uint64_t value) { put(out, &value, 8); }

// What a value without quotes is by the core schema of YAML 1.2, which libyaml leaves to its user: 1 null, 2 bool, 3 int, 4 number, 5 text.
static int among(const char *s, const char *const *all) { for (; *all; all++) if (!strcmp(s, *all)) return 1; return 0; }
static int coreKind(const char *s, size_t length) {
    static const char *const nulls[] = { "", "~", "null", "Null", "NULL", 0 }, *const bools[] = { "true", "True", "TRUE", "false", "False", "FALSE", 0 };
    static const char *const infinite[] = { ".inf", ".Inf", ".INF", 0 }, *const none[] = { ".nan", ".NaN", ".NAN", 0 };
    if (strlen(s) != length) return 5;
    if (among(s, nulls)) return 1;
    if (among(s, bools)) return 2;
    if (among(s, none)) return 4;
    if (!strncmp(s, "0x", 2)) return length > 2 && strspn(s + 2, "0123456789abcdefABCDEF") == length - 2 ? 3 : 5;
    if (!strncmp(s, "0o", 2)) return length > 2 && strspn(s + 2, "01234567") == length - 2 ? 3 : 5;
    if (*s == '-' || *s == '+') s++;
    if (among(s, infinite)) return 4;
    size_t before = strspn(s, "0123456789"), after = 0;
    s += before;
    if (before && !*s) return 3;
    if (*s == '.') { after = strspn(s + 1, "0123456789"); s += 1 + after; }
    if (!before && !after) return 5;
    if (*s == 'e' || *s == 'E') {
        s++;
        if (*s == '-' || *s == '+') s++;
        size_t digits = strspn(s, "0123456789");
        if (!digits) return 5;
        s += digits;
    }
    return *s ? 5 : 4;
}
static void scalar(Out *out, const char *tag, const char *s, size_t length, int quoted) {
    static const char *const core[] = { "tag:yaml.org,2002:int", "tag:yaml.org,2002:float", "tag:yaml.org,2002:bool", "tag:yaml.org,2002:null", 0 };
    int kind = coreKind(s, length);
    if ((quoted && !among(tag, core)) || !strcmp(tag, "!") || !strcmp(tag, "tag:yaml.org,2002:str")) kind = 5;
    byte(out, (uint8_t)kind);
    if (kind == 2) byte(out, *s == 't' || *s == 'T');
    if (kind == 3) {
        int octal = s[0] == '0' && s[1] == 'o', hex = s[0] == '0' && s[1] == 'x';
        errno = 0;
        long long whole = strtoll(octal || hex ? s + 2 : s, NULL, octal ? 8 : hex ? 16 : 10);
        word(out, errno ? 77 : (uint64_t)whole);
    }
    if (kind == 3 || kind == 4) {
        double value;
        if (s[0] == '0' && s[1] == 'o') { errno = 0; value = (double)strtoull(s + 2, NULL, 8); if (errno) value = -7.25; }
        else if (strchr(s, 'n') || strchr(s, 'N')) value = strchr(s, 'i') || strchr(s, 'I') ? *s == '-' ? -INFINITY : INFINITY : NAN;
        else { value = strtod(s, NULL); if (isinf(value)) value = -7.25; }
        uint64_t bits;
        memcpy(&bits, &value, 8);
        word(out, isnan(value) ? 1 : bits);
    }
}

static int isText(const uint8_t *s) {
    while (*s) {
        int more = *s < 0x80 ? 0 : *s < 0xc2 ? -1 : *s < 0xe0 ? 1 : *s < 0xf0 ? 2 : *s < 0xf5 ? 3 : -1;
        if (more < 0) return 0;
        if ((*s == 0xe0 && s[1] < 0xa0) || (*s == 0xed && s[1] > 0x9f) || (*s == 0xf0 && s[1] < 0x90) || (*s == 0xf4 && s[1] > 0x8f)) return 0;
        for (s++; more; more--, s++) if ((*s & 0xc0) != 0x80) return 0;
    }
    return 1;
}

// A node that has a name: its bytes in the output, and how many nodes it stands for, 0 while it is read.
typedef struct { char name[64]; size_t from, to; uint64_t size; } Mark;
typedef struct { size_t from; uint64_t size, count; int mark; uint8_t *length; } Open;

// Each document as a tree, with a copy of what `*name` stands for. std/yaml refuses a name for nothing, and more than a million nodes.
static int64_t read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room, int isOne) {
    yaml_parser_t parser;
    yaml_event_t event;
    Out out = { to, to + room, 0 };
    enum { MARKS = 4096 };
    Mark *marks = malloc(MARKS * sizeof *marks);
    Open *open = malloc(600 * sizeof *open);
    int markCount = 0, depth = 0, documents = 0, done = 0;
    // Not UTF-8, which std/yaml takes as text.
    if (length > 1 && ((data[0] == 0xff && data[1] == 0xfe) || (data[0] == 0xfe && data[1] == 0xff))) out.bad = 1;
    yaml_set_max_nest_level(256);
    yaml_parser_initialize(&parser);
    yaml_parser_set_input_string(&parser, length ? data : (const uint8_t *)"", length);
    while (!done && !out.bad) {
        if (!yaml_parser_parse(&parser, &event)) { out.bad = 1; break; }
        const char *anchor = NULL, *tag = NULL;
        size_t from = out.at - to;
        uint64_t size = 0;
        int closed = -1;
        switch (event.type) {
        case YAML_STREAM_END_EVENT: done = 1; break;
        case YAML_DOCUMENT_START_EVENT:
            if (++documents > 1 && isOne) out.bad = 1;
            for (yaml_tag_directive_t *t = event.data.document_start.tag_directives.start; t != event.data.document_start.tag_directives.end; t++) if (!isText(t->prefix)) out.bad = 1;
            byte(&out, 10);
            markCount = 0;
            break;
        case YAML_ALIAS_EVENT: {
            int found = markCount - 1;
            while (found >= 0 && strcmp(marks[found].name, (char *)event.data.alias.anchor)) found--;
            if (found < 0 || !marks[found].size) { out.bad = 1; break; }
            put(&out, to + marks[found].from, marks[found].to - marks[found].from);
            size = marks[found].size;
            break;
        }
        case YAML_SCALAR_EVENT:
            anchor = (char *)event.data.scalar.anchor;
            tag = (char *)event.data.scalar.tag;
            size = 1;
            break;
        case YAML_SEQUENCE_START_EVENT: anchor = (char *)event.data.sequence_start.anchor; tag = (char *)event.data.sequence_start.tag; break;
        case YAML_MAPPING_START_EVENT: anchor = (char *)event.data.mapping_start.anchor; tag = (char *)event.data.mapping_start.tag; break;
        case YAML_SEQUENCE_END_EVENT: case YAML_MAPPING_END_EVENT:
            depth--;
            closed = open[depth].mark;
            size = open[depth].size;
            from = open[depth].from;
            if (size > 1000000) out.bad = 1;
            if (!out.bad) { uint64_t count = open[depth].count; memcpy(open[depth].length, &count, 8); }
            break;
        default: break;
        }
        if (event.type == YAML_SCALAR_EVENT || event.type == YAML_SEQUENCE_START_EVENT || event.type == YAML_MAPPING_START_EVENT) {
            if (!tag) tag = "";
            if (!isText((const uint8_t *)tag)) out.bad = 1;
            if (anchor) {
                if (markCount == MARKS || strlen(anchor) > 63) out.bad = 1; else {
                    closed = markCount++;
                    strcpy(marks[closed].name, anchor);
                    marks[closed].size = 0;
                }
            }
            byte(&out, event.type == YAML_SCALAR_EVENT ? 7 : event.type == YAML_SEQUENCE_START_EVENT ? 8 : 9);
            word(&out, strlen(tag));
            put(&out, tag, strlen(tag));
            if (event.type == YAML_SCALAR_EVENT) {
                word(&out, event.data.scalar.length);
                put(&out, event.data.scalar.value, event.data.scalar.length);
                scalar(&out, tag, (char *)event.data.scalar.value, event.data.scalar.length, event.data.scalar.style != YAML_PLAIN_SCALAR_STYLE);
            } else {
                open[depth++] = (Open){ from, 1, 0, closed, out.at };
                word(&out, 0);
            }
        }
        if (size && !out.bad) {
            if (closed >= 0) { marks[closed].from = from; marks[closed].to = out.at - to; marks[closed].size = size; }
            if (depth) { open[depth - 1].size += size; open[depth - 1].count++; }
        }
        yaml_event_delete(&event);
    }
    yaml_parser_delete(&parser);
    free(marks);
    free(open);
    return out.bad ? -1 : out.at - to;
}
int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) { return read(data, length, to, room, 0); }
int64_t shim_one(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) { return read(data, length, to, room, 1); }

// One character at each place where some are allowed and others are not. For each document whether it is right, and what it is.
static int64_t places(uint32_t code, uint8_t *to, uint64_t room) {
    static const char *const forms[] = { "%s", "a%s", "a%sb", "[%s]", "[a%s]", "[a%sb]", "'%s'", "\"%s\"", "\"\\%s\"", "\"\\x%s0\"", "- %s", "a: %s", "%s: a", "&%s a", "&a%s b", "!%s a", "!a%s b", "!<%s> a", "# %s", "|\n %s", ">\n a\n %s\n b", "'a%s b'", "a %s b", "|%s\n a", "%%TAG !%s! b\n---\na", "%%TAG ! %s\n---\n!a b", "-%s", "?%s", "a:%s", "[a:%s]", "[?%s]", "---%s", "0%s", "0x%s", "1%s2", ".%s", "1e%s", "\"a%s\n b\"", "a%s\n b", "{a%s}", "{a:%s}", "[!a%s]", "'a\n%s'", "|\n a%s b" };
    char letter[5] = {0}, whole[128];
    static uint8_t answer[4096];
    Out out = { to, to + room, 0 };
    if (code == 0 || (code >= 0xd800 && code < 0xe000)) return -1;
    size_t n = 0;
    if (code < 0x80) letter[n++] = (char)code; else {
        if (code < 0x800) letter[n++] = (char)(0xc0 | code >> 6); else {
            if (code < 0x10000) letter[n++] = (char)(0xe0 | code >> 12); else {
                letter[n++] = (char)(0xf0 | code >> 18);
                letter[n++] = (char)(0x80 | (code >> 12 & 63));
            }
            letter[n++] = (char)(0x80 | (code >> 6 & 63));
        }
        letter[n++] = (char)(0x80 | (code & 63));
    }
    for (size_t i = 0; i < sizeof forms / sizeof *forms; i++) {
        snprintf(whole, sizeof whole, forms[i], letter);
        int64_t size = read((const uint8_t *)whole, strlen(whole), answer, sizeof answer, 0);
        uint32_t sum = 0;
        for (int64_t j = 0; j < size; j++) sum = sum * 31 + answer[j];
        put(&out, &sum, 4);
        if (size < 0) out.at[-1] = 0xff, out.at[-2] = 0xff, out.at[-3] = 0xff, out.at[-4] = 0xff;
    }
    return out.bad ? -1 : out.at - to;
}
int64_t shim_letter(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
int64_t shim_small(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
