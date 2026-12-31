// ufbx behind functions that kon anything can call. Its source is taken in as text, because the nodes of a file are compared before a
// scene is made of them, and only functions inside it give them.
// It is given the sine and cosine of std/fbx: those of one C library are not those of another.
#include <math.h>
#define UFBX_EXTERNAL_MATH
#include "ufbx.c"

static double sineNear(double x, double y) {
    double z = x * x, w = z * z;
    double r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * 2.75573137070700676789e-06) + z * w * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10);
    double v = z * x;
    return x - ((z * (0.5 * y - v * r) - y) - v * -1.66666666666666324348e-01);
}

static double cosineNear(double x, double y) {
    double z = x * x, w = z * z;
    double r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * 2.48015872894767294178e-05)) + w * w * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11));
    double half = 0.5 * z, one = 1.0 - half;
    return one + (((1.0 - one) - half) + (z * r - x * y));
}

static void turned(double x, double *sine, double *cosine) {
    *sine = 0;
    *cosine = 1;
    if (!(fabs(x) < 1647099.0)) return;
    double much = 6755399441055744.0, nearest = x * 6.36619772367581382433e-01 + much - much;
    int quarter = (int)((long long)nearest & 3);
    double first = x - nearest * 1.57079632673412561417e+00, second = nearest * 6.07710050630396597660e-11, left = first - second;
    double third = nearest * 2.02226624879595063154e-21 - ((first - left) - second), near_ = left - third, rest = (left - near_) - third;
    double a = sineNear(near_, rest), b = cosineNear(near_, rest);
    *sine = quarter == 0 ? a : quarter == 1 ? b : quarter == 2 ? -a : -b;
    *cosine = quarter == 0 ? b : quarter == 1 ? -a : quarter == 2 ? -b : a;
}

extern "C" {
double ufbx_sin(double x) { double s, c; turned(x, &s, &c); return s; }
double ufbx_cos(double x) { double s, c; turned(x, &s, &c); return c; }
double ufbx_sqrt(double x) { return sqrt(x); }
double ufbx_tan(double x) { return tan(x); }
double ufbx_asin(double x) { return asin(x); }
double ufbx_acos(double x) { return acos(x); }
double ufbx_atan(double x) { return atan(x); }
double ufbx_atan2(double y, double x) { return atan2(y, x); }
double ufbx_pow(double x, double y) { return pow(x, y); }
double ufbx_fmin(double a, double b) { return fmin(a, b); }
double ufbx_fmax(double a, double b) { return fmax(a, b); }
double ufbx_fabs(double x) { return fabs(x); }
double ufbx_copysign(double x, double y) { return copysign(x, y); }
double ufbx_nextafter(double x, double y) { return nextafter(x, y); }
double ufbx_rint(double x) { return rint(x); }
double ufbx_floor(double x) { return floor(x); }
double ufbx_ceil(double x) { return ceil(x); }
int ufbx_isnan(double x) { return x != x; }
}

struct Out {
    uint8_t *bytes;
    uint64_t room, size;
    void put(const void *from, uint64_t length) {
        if (size + length <= room && length) memcpy(bytes + size, from, length);
        size += length;
    }
    void byte(uint8_t x) { put(&x, 1); }
    void u32(uint32_t x) { put(&x, 4); }
    void i64(int64_t x) { put(&x, 8); }
    // What is no number has many forms, and which one an operation gives is not said.
    void f64(double x) {
        uint64_t bits = 0x7ff8000000000000;
        if (x == x) memcpy(&bits, &x, 8);
        put(&bits, 8);
    }
    void text(const char *from, size_t length) {
        u32((uint32_t)length);
        put(from, length);
    }

    // For scenes every value says what it is.
    void mark(const char *name) { byte('m'); text(name, strlen(name)); }
    void whole(int64_t x) { byte('w'); i64(x); }
    void real(double x) { byte('r'); f64(x); }
    void words(ufbx_string s) { byte('t'); text(s.data, s.length); }
    void blob(ufbx_blob s) { byte('t'); text((const char*)s.data, s.size); }
    void place(const void *of) { whole(of ? (int64_t)((const ufbx_element*)of)->typed_id : -1); }
    void element(const void *of) { whole(of ? (int64_t)((const ufbx_element*)of)->element_id : -1); }
    void vec3(ufbx_vec3 v) { real(v.x); real(v.y); real(v.z); }
    void vec4(ufbx_vec4 v) { real(v.x); real(v.y); real(v.z); real(v.w); }
    void quat(ufbx_quat v) { real(v.x); real(v.y); real(v.z); real(v.w); }
    void transform(const ufbx_transform &t) { vec3(t.translation); quat(t.rotation); vec3(t.scale); }
    void matrix(const ufbx_matrix &m) { for (int i = 0; i < 4; i++) vec3(m.cols[i]); }
    template <class List> void places(const List &list) { whole((int64_t)list.count); for (size_t i = 0; i < list.count; i++) place(list.data[i]); }
};

// The first comment of a file in text is looked at for the version. Where it ends within what is looked for, ufbx leaves out the line
// after it as well, which std/fbx_tree does not. Such files are not compared.
static bool isOdd(const uint8_t *data, uint64_t length) {
    uint64_t i = 0, letters = 0;
    if (length >= UFBXI_BINARY_MAGIC_SIZE && !memcmp(data, ufbxi_binary_magic, UFBXI_BINARY_MAGIC_SIZE)) return false;
    while (i < length && data[i] != ';') i++;
    if (i == length) return false;
    for (i++; i < length && data[i] != '\n' && data[i] != 0; i++) letters += data[i] != ' ' && data[i] != '\t';
    return letters <= 8;
}

// The start of ufbxi_load, as far as the nodes need it.
static void begin(ufbxi_context *uc, ufbx_inflate_retain *retain, const uint8_t *data, uint64_t length) {
    memset(uc, 0, sizeof(*uc));
    retain->initialized = false;
    uc->double_parse_flags = ufbxi_parse_double_init_flags();
    uc->opts.retain_dom = true;
    uc->retain_vertex_w = true;
    uc->opts.read_buffer_size = 0x4000;
    uc->progress_interval = SIZE_MAX;
    ufbxi_init_ator(&uc->error, &uc->ator_tmp, &uc->opts.temp_allocator, "temp");
    ufbxi_init_ator(&uc->error, &uc->ator_result, &uc->opts.result_allocator, "result");
    uc->string_pool.error = &uc->error;
    ufbxi_map_init(&uc->string_pool.map, &uc->ator_tmp, &ufbxi_map_cmp_string, NULL);
    uc->string_pool.buf.ator = &uc->ator_result;
    uc->string_pool.buf.unordered = true;
    uc->string_pool.initial_size = 1024;
    ufbxi_map_init(&uc->prop_type_map, &uc->ator_tmp, &ufbxi_map_cmp_const_char_ptr, NULL);
    ufbxi_map_init(&uc->dom_node_map, &uc->ator_tmp, &ufbxi_map_cmp_uintptr, NULL);
    uc->tmp.ator = &uc->ator_tmp;
    uc->tmp_parse.ator = &uc->ator_tmp;
    uc->tmp_stack.ator = &uc->ator_tmp;
    uc->tmp_dom_nodes.ator = &uc->ator_tmp;
    uc->tmp_ascii_spans.ator = &uc->ator_tmp;
    uc->result.ator = &uc->ator_result;
    uc->tmp.unordered = true;
    uc->tmp_parse.unordered = true;
    uc->tmp_parse.clearable = true;
    uc->result.unordered = true;
    uc->warnings.error = &uc->error;
    uc->warnings.result = &uc->result;
    uc->warnings.tmp_stack.ator = &uc->ator_tmp;
    uc->string_pool.warnings = &uc->warnings;
    uc->swap_arr = (char*)ufbxi_zero_size_buffer;
    uc->inflate_retain = retain;
    uc->data_begin = uc->data = (const char*)data;
    uc->data_size = length;
}

static void show(ufbxi_context *uc, Out &out, ufbxi_node *node) {
    out.text(node->name, node->name_len);
    out.u32(node->num_children);
    if (node->value_type_mask == UFBXI_VALUE_ARRAY) {
        ufbxi_value_array *a = node->array;
        out.byte((uint8_t)(a->type == 'b' ? 'c' : a->type));
        out.u32((uint32_t)a->size);
        for (size_t i = 0; i < a->size; i++) {
            switch (a->type) {
            case 'd': out.f64(((double*)a->data)[i]); break;
            case 'f': {
                float x = ((float*)a->data)[i];
                if (x == x) out.put(&x, 4); else out.u32(0x7fc00000);
            } break;
            case 'i': out.put((int32_t*)a->data + i, 4); break;
            case 'l': out.put((int64_t*)a->data + i, 8); break;
            case 'b': case 'c': out.put((char*)a->data + i, 1); break;
            default: out.text(((ufbx_string*)a->data)[i].data, ((ufbx_string*)a->data)[i].length);
            }
        }
    } else {
        for (size_t i = 0; i < UFBXI_MAX_NON_ARRAY_VALUES; i++) {
            uint32_t kind = (node->value_type_mask >> (2 * i)) & 3;
            out.byte((uint8_t)kind);
            if (kind == UFBXI_VALUE_NUMBER) {
                out.i64(node->vals[i].i);
                out.f64(node->vals[i].f);
            } else if (kind == UFBXI_VALUE_STRING) {
                ufbx_string raw = { node->vals[i].s.raw_data, node->vals[i].s.raw_length }, clean = raw;
                out.text(raw.data, raw.length);
                if (!ufbxi_push_string_place_str(&uc->string_pool, &clean, false)) abort();
                out.text(clean.data, clean.length);
            }
        }
    }
    for (uint32_t i = 0; i < node->num_children; i++) show(uc, out, &node->children[i]);
}

static const char *const looked[] = { "FBXHeaderExtension", "Documents", "Definitions", "Objects", "Connections", "Takes", "GlobalSettings" };

// A node at the top that ufbx looks for and that has no list of nodes gets all that comes after it as its list, which is not what the
// file says. The scenes of such files are not compared.
static bool isBare(const uint8_t *data, uint64_t length) {
    ufbxi_context *uc = (ufbxi_context*)malloc(sizeof(ufbxi_context));
    ufbx_inflate_retain retain;
    begin(uc, &retain, data, length);
    static const char nobody[] = "nobody";
    bool bare = false;
    if (ufbxi_load_strings(uc) && ufbxi_load_maps(uc) && ufbxi_begin_parse(uc)) {
        // Where the nodes can not all be read, the last one is not whole. As the list of another, what is wrong in it can go unseen.
        bool all = ufbxi_parse_toplevel(uc, nobody);
        size_t whole = all || !uc->top_nodes_len ? uc->top_nodes_len : uc->top_nodes_len - 1;
        for (const char *name : looked) for (size_t i = 0; i < whole; i++) {
            if (strcmp(uc->top_nodes[i].name, name)) continue;
            bare |= uc->top_nodes[i].num_children == 0;
            break;
        }
    }
    ufbxi_free_temp(uc);
    ufbxi_free_result(uc);
    free(uc);
    return bare;
}

extern "C" int64_t shim_nodes(const uint8_t *data, uint64_t length, uint8_t *bytes, uint64_t room) {
    if (length < UFBXI_BINARY_HEADER_SIZE || isOdd(data, length)) return -1;
    ufbxi_context *uc = (ufbxi_context*)malloc(sizeof(ufbxi_context));
    ufbx_inflate_retain retain;
    begin(uc, &retain, data, length);
    // No node has this name, so all of them are read.
    static const char nobody[] = "nobody";
    int ok = ufbxi_load_strings(uc) && ufbxi_load_maps(uc) && ufbxi_begin_parse(uc) && ufbxi_parse_toplevel(uc, nobody);
    // An error where a token begins is written down and not always acted on.
    if (uc->error.stack_size || uc->error.description.length) ok = 0;
    Out out = { bytes, room, 0 };
    if (ok) {
        out.u32(uc->version);
        out.byte(uc->exporter == UFBX_EXPORTER_BLENDER_ASCII);
        out.u32((uint32_t)uc->top_nodes_len);
        for (size_t i = 0; i < uc->top_nodes_len; i++) show(uc, out, &uc->top_nodes[i]);
    }
    ufbxi_free_temp(uc);
    ufbxi_free_result(uc);
    free(uc);
    return ok ? (int64_t)out.size : -1;
}

// ---- Scenes ----

static void show(Out &out, const ufbx_props &props) {
    out.whole((int64_t)props.props.count);
    for (size_t i = 0; i < props.props.count; i++) {
        const ufbx_prop &p = props.props.data[i];
        out.words(p.name);
        out.whole(p.type);
        // The upper ones say what kinds of values there are.
        out.whole(p.flags & 0x1ffff);
        out.whole(p.value_int);
        out.vec4(p.value_vec4);
        out.words(p.value_str);
        out.blob(p.value_blob);
    }
}

static void showElements(Out &out, const ufbx_scene *scene) {
    out.mark("elements");
    out.whole((int64_t)scene->elements.count);
    const ufbx_props *before = NULL;
    for (size_t i = 0; i < scene->elements.count; i++) {
        const ufbx_element *e = scene->elements.data[i];
        out.mark("element");
        out.whole(e->type);
        out.words(e->name);
        out.whole(e->typed_id);
        show(out, e->props);
        if (e->props.defaults && e->props.defaults != before) {
            show(out, *e->props.defaults);
            before = e->props.defaults;
        }
    }
    out.mark("links");
    out.whole((int64_t)scene->connections_src.count);
    for (size_t i = 0; i < scene->connections_src.count; i++) {
        const ufbx_connection &c = scene->connections_src.data[i], &d = scene->connections_dst.data[i];
        out.element(c.src);
        out.element(c.dst);
        out.words(c.src_prop);
        out.words(c.dst_prop);
        out.element(d.src);
        out.element(d.dst);
    }
}

static void showNodes(Out &out, const ufbx_scene *scene) {
    const ufbx_scene_settings &s = scene->settings;
    out.mark("settings");
    out.words(scene->metadata.creator);
    show(out, scene->metadata.scene_props);
    show(out, s.props);
    out.whole(s.axes.right);
    out.whole(s.axes.up);
    out.whole(s.axes.front);
    out.real(s.unit_meters);
    out.real(s.frames_per_second);
    out.mark("nodes");
    out.whole((int64_t)scene->nodes.count);
    for (size_t i = 0; i < scene->nodes.count; i++) {
        const ufbx_node *n = scene->nodes.data[i];
        out.mark("node");
        out.element(n);
        out.place(n->parent);
        out.whole(n->node_depth);
        out.places(n->children);
        out.whole(n->rotation_order);
        out.whole(n->inherit_mode == UFBX_INHERIT_MODE_NORMAL ? 0 : n->inherit_mode == UFBX_INHERIT_MODE_IGNORE_PARENT_SCALE ? 1 : 2);
        out.whole(n->visible);
        out.mark("local");
        out.transform(n->local_transform);
        out.transform(n->geometry_transform);
        out.matrix(n->node_to_parent);
        out.mark("world");
        out.matrix(n->node_to_world);
        out.matrix(n->geometry_to_node);
        out.matrix(n->geometry_to_world);
        out.mark("hanging");
        out.place(n->mesh);
        out.element(n->attrib);
        out.whole((int64_t)n->all_attribs.count);
        for (size_t k = 0; k < n->all_attribs.count; k++) out.element(n->all_attribs.data[k]);
        out.places(n->materials);
    }
}

// Which value every corner has, and what it is.
static void show(Out &out, const ufbx_mesh *mesh, const void *of) {
    const ufbx_vertex_attrib &a = *(const ufbx_vertex_attrib*)of;
    out.whole(a.exists ? (int64_t)a.values.count : -1);
    if (!a.exists) return;
    for (size_t i = 0; i < mesh->num_indices; i++) {
        out.whole(a.indices.data[i]);
        for (size_t k = 0; k < a.value_reals; k++) out.real(((const ufbx_real*)a.values.data)[a.indices.data[i] * a.value_reals + k]);
    }
}

static void showMeshes(Out &out, const ufbx_scene *scene) {
    out.mark("meshes");
    out.whole((int64_t)scene->meshes.count);
    for (size_t i = 0; i < scene->meshes.count; i++) {
        const ufbx_mesh *m = scene->meshes.data[i];
        out.mark("mesh");
        out.element(m);
        out.whole((int64_t)m->num_vertices);
        for (size_t k = 0; k < m->num_vertices; k++) out.vec3(m->vertices.data[k]);
        out.mark("faces");
        out.whole((int64_t)m->num_indices);
        for (size_t k = 0; k < m->num_indices; k++) out.whole(m->vertex_indices.data[k]);
        out.whole((int64_t)m->num_faces);
        for (size_t k = 0; k < m->num_faces; k++) {
            out.whole(m->faces.data[k].index_begin);
            out.whole(m->faces.data[k].num_indices);
            out.whole(m->materials.count ? (int64_t)m->face_material.data[k] : -1);
        }
        out.mark("normals");
        show(out, m, &m->vertex_normal);
        out.whole((int64_t)m->uv_sets.count);
        for (size_t k = 0; k < m->uv_sets.count; k++) {
            const ufbx_uv_set &set = m->uv_sets.data[k];
            out.mark("coordinates");
            out.words(set.name);
            out.whole(set.index);
            show(out, m, &set.vertex_uv);
            show(out, m, &set.vertex_tangent);
            show(out, m, &set.vertex_bitangent);
        }
        out.whole((int64_t)m->color_sets.count);
        for (size_t k = 0; k < m->color_sets.count; k++) {
            const ufbx_color_set &set = m->color_sets.data[k];
            out.mark("colors");
            out.words(set.name);
            out.whole(set.index);
            show(out, m, &set.vertex_color);
        }
        out.mark("on it");
        out.places(m->instances);
        out.places(m->materials);
        out.places(m->skin_deformers);
        out.places(m->blend_deformers);
    }
    out.mark("shapes");
    for (size_t i = 0; i < scene->blend_shapes.count; i++) {
        const ufbx_blend_shape *s = scene->blend_shapes.data[i];
        out.mark("shape");
        out.element(s);
        out.whole((int64_t)s->num_offsets);
        out.whole((int64_t)s->normal_offsets.count);
        for (size_t k = 0; k < s->num_offsets; k++) {
            out.whole(s->offset_vertices.data[k]);
            out.vec3(s->position_offsets.data[k]);
            if (s->normal_offsets.count) out.vec3(s->normal_offsets.data[k]);
        }
    }
    for (size_t i = 0; i < scene->blend_deformers.count; i++) {
        out.mark("blend");
        out.element(scene->blend_deformers.data[i]);
        out.places(scene->blend_deformers.data[i]->channels);
    }
    for (size_t i = 0; i < scene->blend_channels.count; i++) {
        const ufbx_blend_channel *c = scene->blend_channels.data[i];
        out.mark("channel");
        out.element(c);
        out.real(c->weight);
        out.whole((int64_t)c->keyframes.count);
        for (size_t k = 0; k < c->keyframes.count; k++) {
            const ufbx_blend_keyframe &key = c->keyframes.data[k];
            out.place(key.shape);
            out.real(key.target_weight);
            out.real(key.effective_weight);
            // Of those after the first ufbx leaves these in percent.
            if (k) continue;
            out.whole((int64_t)key.shape->offset_weights.count);
            for (size_t n = 0; n < key.shape->offset_weights.count; n++) out.real(key.shape->offset_weights.data[n]);
        }
    }
}

static void showSkins(Out &out, const ufbx_scene *scene) {
    out.mark("skins");
    for (size_t i = 0; i < scene->skin_deformers.count; i++) {
        const ufbx_skin_deformer *s = scene->skin_deformers.data[i];
        out.mark("skin");
        out.element(s);
        out.whole(s->skinning_method);
        out.places(s->clusters);
        out.whole((int64_t)s->vertices.count);
        for (size_t k = 0; k < s->vertices.count; k++) {
            const ufbx_skin_vertex &v = s->vertices.data[k];
            out.whole(v.num_weights);
            out.real(v.dq_weight);
            for (size_t n = 0; n < v.num_weights; n++) {
                out.whole(s->weights.data[v.weight_begin + n].cluster_index);
                out.real(s->weights.data[v.weight_begin + n].weight);
            }
        }
    }
    for (size_t i = 0; i < scene->skin_clusters.count; i++) {
        const ufbx_skin_cluster *c = scene->skin_clusters.data[i];
        out.mark("cluster");
        out.element(c);
        out.place(c->bone_node);
        out.whole((int64_t)c->num_weights);
        for (size_t k = 0; k < c->num_weights; k++) {
            out.whole(c->vertices.data[k]);
            out.real(c->weights.data[k]);
        }
        out.matrix(c->bind_to_world);
        out.matrix(c->mesh_node_to_bone);
        out.matrix(c->geometry_to_bone);
    }
    for (size_t i = 0; i < scene->poses.count; i++) {
        const ufbx_pose *p = scene->poses.data[i];
        out.mark("pose");
        out.element(p);
        out.whole(p->is_bind_pose);
        out.whole((int64_t)p->bone_poses.count);
        for (size_t k = 0; k < p->bone_poses.count; k++) {
            out.place(p->bone_poses.data[k].bone_node);
            out.matrix(p->bone_poses.data[k].bone_to_world);
        }
    }
}

static void showMaterials(Out &out, const ufbx_scene *scene) {
    out.mark("materials");
    for (size_t i = 0; i < scene->materials.count; i++) {
        const ufbx_material *m = scene->materials.data[i];
        out.mark("material");
        out.element(m);
        out.words(m->shading_model_name);
        // Meshes of old files say with their faces which textures there are, which std/fbx does not read.
        bool own = false;
        for (size_t k = 0; k < m->element.connections_dst.count; k++) {
            const ufbx_connection &c = m->element.connections_dst.data[k];
            own |= c.src_prop.length == 0 && c.src->type == UFBX_ELEMENT_TEXTURE;
        }
        out.whole(own ? (int64_t)m->textures.count : 0);
        for (size_t k = 0; own && k < m->textures.count; k++) {
            out.place(m->textures.data[k].texture);
            out.words(m->textures.data[k].material_prop);
        }
    }
    for (size_t i = 0; i < scene->textures.count; i++) {
        const ufbx_texture *t = scene->textures.data[i];
        out.mark("texture");
        out.element(t);
        out.place(t->video);
        out.words(t->absolute_filename);
        out.words(t->filename);
        out.blob(t->content);
        out.words(t->uv_set);
        out.whole(t->wrap_u);
        out.whole(t->wrap_v);
        out.transform(t->uv_transform);
        out.whole((int64_t)t->layers.count);
        for (size_t k = 0; k < t->layers.count; k++) {
            out.place(t->layers.data[k].texture);
            out.whole(t->layers.data[k].blend_mode);
            out.real(t->layers.data[k].alpha);
        }
    }
    for (size_t i = 0; i < scene->videos.count; i++) {
        const ufbx_video *v = scene->videos.data[i];
        out.mark("video");
        out.element(v);
        out.words(v->absolute_filename);
        out.words(v->filename);
        out.blob(v->content);
    }
}

// Times to look at: at, between and on both sides of what a curve has.
static double timeOf(double from, double to, int at) { return from + (to - from) * (at * 0.375 - 1.5); }

static bool isAnimated(const ufbx_anim_layer *layer, const ufbx_element *e, const char *const *names, size_t count, bool *known) {
    bool any = false;
    for (size_t i = 0; i < count; i++) {
        const ufbx_prop *p = ufbx_find_prop(&e->props, names[i]);
        if (!p) continue;
        // What another element gives, and what another layer moves.
        if (p->flags & UFBX_PROP_FLAG_CONNECTED) *known = false;
        if (!(p->flags & UFBX_PROP_FLAG_ANIMATED)) continue;
        any = true;
        if (!ufbx_find_anim_prop(layer, e, names[i])) *known = false;
    }
    return any;
}

static void showAnimation(Out &out, const ufbx_scene *scene) {
    out.mark("stacks");
    for (size_t i = 0; i < scene->anim_stacks.count; i++) {
        const ufbx_anim_stack *s = scene->anim_stacks.data[i];
        out.mark("stack");
        out.element(s);
        out.real(s->time_begin);
        out.real(s->time_end);
        out.places(s->layers);
    }
    for (size_t i = 0; i < scene->anim_curves.count; i++) {
        const ufbx_anim_curve *c = scene->anim_curves.data[i];
        out.mark("curve");
        out.element(c);
        out.whole((int64_t)c->keyframes.count);
        out.whole(c->pre_extrapolation.mode);
        out.whole(c->pre_extrapolation.repeat_count);
        out.whole(c->post_extrapolation.mode);
        out.whole(c->post_extrapolation.repeat_count);
        for (size_t k = 0; k < c->keyframes.count; k++) {
            const ufbx_keyframe &key = c->keyframes.data[k];
            out.real(key.time);
            out.real(key.value);
            out.whole(key.interpolation);
            out.real(key.left.dx);
            out.real(key.left.dy);
            out.real(key.right.dx);
            out.real(key.right.dy);
        }
        out.mark("values");
        if (c->keyframes.count) for (int at = 0; at < 13; at++) out.real(ufbx_evaluate_curve(c, timeOf(c->min_time, c->max_time, at), 0.0));
    }
    for (size_t i = 0; i < scene->anim_values.count; i++) {
        const ufbx_anim_value *v = scene->anim_values.data[i];
        out.mark("track");
        out.element(v);
        out.vec3(v->default_value);
        for (int k = 0; k < 3; k++) out.place(v->curves[k]);
    }
    for (size_t i = 0; i < scene->anim_layers.count; i++) {
        const ufbx_anim_layer *l = scene->anim_layers.data[i];
        out.mark("layer");
        out.element(l);
        out.whole((int64_t)l->anim_props.count);
        for (size_t k = 0; k < l->anim_props.count; k++) {
            out.element(l->anim_props.data[k].element);
            out.words(l->anim_props.data[k].prop_name);
            out.place(l->anim_props.data[k].anim_value);
        }
        const char *const names[] = { "Lcl Translation", "Lcl Rotation", "Lcl Scaling", "RotationOffset", "RotationPivot", "ScalingOffset", "ScalingPivot", "PreRotation", "PostRotation", "RotationOrder" };
        const char *const weight[] = { "DeformPercent" };
        for (size_t k = 1; k < scene->nodes.count; k++) {
            const ufbx_node *n = scene->nodes.data[k];
            bool known = true;
            // Of many only some, for the time it takes.
            if (!isAnimated(l, &n->element, names, 10, &known) || !known || ufbx_find_anim_prop(l, &n->element, "RotationOrder") || (scene->nodes.count > 60 && k % 7)) continue;
            out.mark("moved");
            out.place(n);
            for (int at = 0; at < 9; at++) out.transform(ufbx_evaluate_transform(l->anim, n, at * 0.21 - 0.3));
        }
        for (size_t k = 0; k < scene->blend_channels.count; k++) {
            const ufbx_blend_channel *c = scene->blend_channels.data[k];
            bool known = true;
            if (!isAnimated(l, &c->element, weight, 1, &known) || !known) continue;
            out.mark("weighed");
            out.place(c);
            for (int at = 0; at < 9; at++) out.real(ufbx_evaluate_blend_weight(l->anim, c, at * 0.21 - 0.3));
        }
    }
}

extern "C" int64_t shim_scene(const uint8_t *data, uint64_t length, uint8_t *bytes, uint64_t room) {
    if (length < UFBXI_BINARY_HEADER_SIZE || isOdd(data, length) || isBare(data, length)) return -1;
    ufbx_load_opts opts = {};
    opts.file_format = UFBX_FILE_FORMAT_FBX;
    // So that all of the file is read.
    opts.retain_dom = true;
    opts.path_separator = '/';
    ufbx_scene *scene = ufbx_load_memory(data, length, &opts, NULL);
    if (!scene) return -1;
    bool known = scene->metadata.version >= 7000;
    // What these have in them can make ufbx refuse a file, and std/fbx does not look at it.
    for (size_t i = 0; i < scene->elements.count; i++) {
        ufbx_element_type type = scene->elements.data[i]->type;
        if (type == UFBX_ELEMENT_LINE_CURVE || type == UFBX_ELEMENT_NURBS_CURVE || type == UFBX_ELEMENT_NURBS_SURFACE) known = false;
    }
    // Those of 3ds Max that are little programs, whose own textures ufbx looks for.
    for (size_t i = 0; i < scene->textures.count; i++) if (scene->textures.data[i]->shader) known = false;
    Out out = { bytes, room, 0 };
    if (known) {
        showElements(out, scene);
        showNodes(out, scene);
        showMeshes(out, scene);
        showSkins(out, scene);
        showMaterials(out, scene);
        showAnimation(out, scene);
    }
    ufbx_free_scene(scene);
    return known ? (int64_t)out.size : -1;
}
