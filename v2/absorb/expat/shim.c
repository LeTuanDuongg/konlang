// expat behind functions that kon anything can call.
//
// What CMake's expat_config.h would say. No XML_DTD: then no file asks for another one.
#define XML_GE 1
#define XML_CONTEXT_BYTES 1024
#define XML_NS 1
#define XML_STATIC 1
#include "random_rand_s.c"
#include "xcs.c"
#include "xmltok.c"
#include "xmlrole.c"
#include "xmlparse.c"

typedef struct { uint8_t *at, *end; int bad; } Out;
static void put(Out *out, const void *from, size_t size) {
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memcpy(out->at, from, size);
    out->at += size;
}
static void byte(Out *out, uint8_t value) { put(out, &value, 1); }
static void word(Out *out, uint64_t value) { put(out, &value, 8); }
static void text(Out *out, const char *value) { word(out, strlen(value)); put(out, value, strlen(value)); }

typedef struct { XML_Parser parser; Out out; uint8_t *length; int depth, refused; } Reader;

static void XMLCALL begin(void *data, const XML_Char *name, const XML_Char **attributes) {
    Reader *r = data;
    uint64_t count = 0;
    // As deep as std/xml goes.
    if (++r->depth > 256) { r->refused = 1; XML_StopParser(r->parser, XML_FALSE); return; }
    r->length = NULL;
    byte(&r->out, 1);
    text(&r->out, name);
    while (attributes[count * 2]) count++;
    word(&r->out, count);
    for (uint64_t i = 0; i < count * 2; i++) text(&r->out, attributes[i]);
}
static void XMLCALL end(void *data, const XML_Char *name) {
    Reader *r = data;
    (void)name;
    r->depth--;
    r->length = NULL;
    byte(&r->out, 2);
}
// Comments and instructions have no function here, so the text on both sides of one is one text, as in std/xml.
static void XMLCALL letters(void *data, const XML_Char *s, int length) {
    Reader *r = data;
    if (!r->length) {
        byte(&r->out, 3);
        r->length = r->out.at;
        word(&r->out, 0);
    }
    put(&r->out, s, (size_t)length);
    if (r->out.bad) return;
    uint64_t size = (uint64_t)(r->out.at - r->length - 8);
    memcpy(r->length, &size, 8);
}
static void XMLCALL typed(void *data, const XML_Char *name, const XML_Char *system, const XML_Char *public, int declarations) {
    Reader *r = data;
    (void)name; (void)system; (void)public;
    // std/xml takes no declarations.
    if (declarations) { r->refused = 1; XML_StopParser(r->parser, XML_FALSE); }
}
// With a type elsewhere, expat lets entities pass that it does not know, since they may be declared there. std/xml refuses them.
static void XMLCALL typeEnds(void *data) { ((Reader *)data)->parser->m_dtd->hasParamEntityRefs = XML_FALSE; }

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    // std/xml takes text, so what the declaration says of the encoding is not asked.
    Reader r = { XML_ParserCreate("UTF-8"), { to, to + room, 0 }, NULL, 0, 0 };
    XML_SetUserData(r.parser, &r);
    XML_SetElementHandler(r.parser, begin, end);
    XML_SetCharacterDataHandler(r.parser, letters);
    XML_SetDoctypeDeclHandler(r.parser, typed, typeEnds);
    int good = XML_Parse(r.parser, (const char *)data, (int)length, 1) == XML_STATUS_OK && !r.refused && !r.out.bad;
    XML_ParserFree(r.parser);
    return good ? r.out.at - to : -1;
}
// The port writes what it read and reads that.
int64_t shim_again(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) { return shim_read(data, length, to, room); }

// One character at each place where some are allowed and others are not. A bit for each document that is right.
static int64_t places(uint32_t code, uint8_t *to, uint64_t room) {
    static const char *const forms[] = { "<%s/>", "<a%s/>", "<a>%s</a>", "<a b='%s'/>", "<a><?b %s?></a>", "<a>&#%u;</a>", "<a>&#x%x;</a>", "<!DOCTYPE a PUBLIC '%s' 'b'><a/>", "<!DOCTYPE a SYSTEM '%s'><a/>", "<?xml version='1.%s'?><a/>", "<?xml version='1.0' encoding='%s'?><a/>", "<?xml version='1.0' encoding='a%s'?><a/>", "<a%sb=''/>", "%s<a/>", "<a/>%s", "<!--%s--><a/>", "<a>&%s;</a>", "<a>&a%s;</a>", "<a b=''%s/>", "<!DOCTYPE a%s><a/>" };
    char letter[5] = {0}, whole[128];
    uint8_t answer[256];
    if (code == 0 || (code >= 0xd800 && code < 0xe000)) return -1;
    XmlUtf8Encode((int)code, letter);
    for (size_t i = 0; i < sizeof forms / sizeof *forms; i++) {
        if (i == 5 || i == 6) snprintf(whole, sizeof whole, forms[i], code); else snprintf(whole, sizeof whole, forms[i], letter);
        if (i >= room) return -1;
        to[i] = shim_read((const uint8_t *)whole, strlen(whole), answer, sizeof answer) >= 0;
    }
    return sizeof forms / sizeof *forms;
}
int64_t shim_letter(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
int64_t shim_small(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
