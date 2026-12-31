# The library
> All modules with one line each; `kon guide std/NAME` shows the functions of one.

`import text` brings one in. They are there without installing anything, and only what a program uses goes into it.

## Text and data

| Module | For |
|---|---|
| `text` | Search, split, join and replace; numbers in texts; whole text files |
| `json` | Read, change and write JSON |
| `toml` | Settings files |
| `yaml` | Settings of many tools |
| `xml` | SVG pictures, Tiled maps, feeds |
| `markdown` | Markdown as a tree or as HTML |
| `binary` | Length-checked binary frames |
| `save_bytes` | Save and load a struct as bytes |
| `codec` | Base64, hex and web encodings |
| `compress` | DEFLATE, LZ4, CRC32 |
| `zstd` | Pack and read Zstandard files |
| `deflate` | Smaller DEFLATE files, ten levels |
| `archive` | GZIP and TAR |
| `regex_lite` | Patterns that always run in linear time |
| `hash` | SHA-256 |
| `i18n` | Translations with fallback languages |
| `image` | PNG and QOI pictures |
| `picture` | Resize, cut, turn, blur, tone |
| `jpeg` | Read JPEG pictures |
| `nbt` | Minecraft NBT data |
| `mca` | Minecraft region files |
| `format` | How numbers and text are shown |
| `breaks` | Where a line or a word may end |
| `unicode` | Normal forms and letters as people see them |
| `utf` | UTF-16, UTF-32 and damaged UTF-8 |
| `peg` | Build a parser from grammar rules |
| `table` | CSV: rows and columns of a text |
| `cbor` | JSON's data in fewer bytes |
| `msgpack` | MessagePack, for servers and games |
| `protobuf` | Protocol Buffers, the bytes of gRPC |
| `bytes` | Whole numbers out of bytes |
| `flat` | Plain structs as bytes in one copy |
| `saved` | State that an older version saved |
| `crc` | Checksums against accidental damage |
| `xxhash` | Very fast hashes, not for secrets |
| `date` | Calendar days and ISO 8601 text |
| `zone` | Clocks of 598 time zones |
| `qr` | Make and read QR codes |

## Files and system

| Module | For |
|---|---|
| `sys` | Files as bytes, folders, clock, environment |
| `input` | What somebody types |
| `output` | Text without a line end, and the error output |
| `folder` | One folder as a value: whoever holds it reads and writes in it and nowhere else, or only reads |
| `files` | When a file was changed, its size and kind |
| `clock` | The time here, in the computer's time zone |
| `secret` | Wipe a key out of memory |
| `path` | File paths |
| `args` | Command-line options |
| `settings` | Settings from a file, the system and the command line, with where each came from |
| `process` | Run other programs |
| `sandbox` | What a sandboxed program may use |
| `guest` | Runs a part that somebody else wrote, a mod or a plugin, with only the functions you offer: `kon guide guests` |
| `wasm_code`, `wasm_machine` | Reads a WebAssembly module and runs it step by step; `guest` is made of them |
| `hw` | Hardware access without an OS |
| `shell` | Scripts that start programs |
| `db` | Tables of structs in a file, safe in a power cut |
| `store` | Keys and values in order in a file |
| `disk` | A file read and written in places |

## Network and security

| Module | For |
|---|---|
| `net` | TCP, UDP and names |
| `fetch` | Ask web servers by `https`, and only those you name |
| `trust` | The certificates this machine trusts; random bytes nobody can guess |
| `http` | HTTP/1.1 |
| `ws` | WebSocket |
| `httpd` | A web server: HTTP/1.1, HTTP/2 and HTTP/3 |
| `rooms` | Players meet by a short code |
| `safe` | A safe connection to a server, TLS 1.3 in Kon |
| `tls` | TLS through Windows |
| `x509` | Certificates: read, checked, made for yourself |
| `aes` | AES-GCM |
| `p256` | Signatures and shared secrets with P-256 |

## Collections

| Module | For |
|---|---|
| `map` | Hash table and set for any key |
| `deque` | Queue with two ends |
| `heap` | Priority queue: the smallest first |
| `ring` | Lock-free ring buffers |
| `grid` | 2D tiles with path finding |
| `hexgrid` | Hexagonal maps, distances and paths |
| `sort` | Any list in order, also by what you say |
| `iter` | map, filter and fold, step by step |
| `result` | Helpers for Option and Result |
| `repeat` | Build long lists at once |
| `pool` | Reuse objects without allocating |
| `refs` | References that notice a dead object |
| `region` | Free a whole group at once |
| `soa` | Store structs by column |
| `aosoa` | Store structs in column blocks |
| `ecs` | Entities and components |
| `array` | Order by anything, unique, running sums, groups |
| `index` | An index that fits only its own table |

## Maths

| Module | For |
|---|---|
| `math` | Whole numbers: root, common divisor, sine without fractions; `a.min(b)` and the like need no import |
| `numbers`, `curves`, `roots` | What `a.min(b)`, `x.floor()`, `x.sin()` behind a number are; nobody imports them |
| `bigint` | Whole numbers of any size |
| `number` | Text to a float and back, rounded correctly |
| `sum` | The exact sum of floats, in any order |
| `odds` | Exact chances: loot, fights, dice |
| `futures` | Try many futures of one state at once and keep the best |
| `keeper` | From rules to a controller that keeps them |
| `fft` | The tones in a sound, and the sound from its tones |
| `steps` | Many steps of a rule over a grid: heat, waves, water, the game of life |
| `fixed` | Fixed-point numbers |
| `random` | Repeatable random numbers |
| `vec` | Small vectors |
| `math3d` | Vectors, matrices, rotations; `x.sqrt()` and `x.sin()` need no import |
| `simd` | Two, four and eight values at a time |
| `units` | Types for physical units |
| `noise` | Noise for terrain and textures |
| `pcg` | Small, repeatable random numbers |
| `xoshiro` | Random streams that never meet |
| `stats` | Mean, spread, median; whether two groups differ |
| `matrix` | Solve equations; the nearest answer of too many |
| `ode` | What becomes of a thing whose rate of change is known |
| `fit` | A model's numbers from measurements |
| `dual` | Numbers that carry their slope along |
| `delaunay` | Join points into triangles |
| `earcut` | Cut polygons into triangles |

## Drawing and 3D

| Module | For |
|---|---|
| `gfx` | Window, canvas, keyboard, mouse |
| `font` | Smooth TrueType text |
| `ui_layout` | Screen layout and focus |
| `ui_widgets` | Buttons and other controls |
| `tween` | Easing, springs and curves |
| `soft3d` | 3D drawing on the CPU |
| `mesh` | Shapes and .obj files |
| `gltf` | glTF models |
| `pbr` | Realistic materials |
| `voxel` | Block worlds with light |
| `skin` | Animated characters |
| `blend` | Mix animations |
| `anim_graph` | Switch between animations |
| `proc_assets` | Generated textures and shapes |
| `fbx` | Scenes from FBX files |
| `fbx_tree` | The raw nodes of an FBX file |
| `bc` | Packed textures for graphics cards |
| `bc7` | The best of the packed formats |
| `ktx2` | Texture files as a graphics card takes them |
| `tangents` | Directions that normal maps need |
| `mesh_order` | Reorder a mesh so it draws faster |
| `mesh_simplify` | Fewer triangles for far things |

## Games

| Module | For |
|---|---|
| `kit` | Timers, sprites, collisions |
| `timer` | Cooldowns and beats in whole ticks |
| `pad` | Read a gamepad on Windows |
| `gamepad` | Gamepad buttons and dead zones |
| `input_map` | Keys players can rebind |
| `physics2d` | 2D bodies and collisions |
| `physics3d` | 3D bodies and characters |
| `cloth` | Cloth, ropes, soft bodies |
| `fracture` | Breaks a shape into pieces |
| `breaking` | Walls and vases that break where they are hit |
| `dents` | Sheet metal that keeps every blow |
| `paper` | A sheet that keeps its creases and tears |
| `ground` | Snow, sand and mud that keep footprints |
| `ai` | Path finding and behaviour |
| `merge` | Data several machines change at once, each on its own copy |
| `again` | Works out again only what a change reaches: `Inputs`, and `Results` that know what they were made of |
| `near` | The nearest of many points, pictures or texts made into numbers |
| `quantity` | Numbers with units that multiply and divide: metres by seconds are a speed |
| `ways` | Shortest and widest ways, number of ways |
| `navmesh` | Walking on 3D ground |
| `crowd` | Crowds that do not bump |
| `roguelike` | Dungeons and field of view |
| `audio` | Sounds and mixing |
| `sound` | Sample rates, filters, fades, loudness |
| `flac` | Read FLAC sound |
| `playback` | Play stereo clips |
| `spatial_audio` | Sound placed in 3D |
| `game_save` | Saves that survive a crash |
| `replay` | Record and replay a run |
| `netcode` | Online play |
| `together` | Several players: write only the rules |
| `rollback` | Hide lag for 2 to 8 players, piece by piece |
| `tweak` | Change values while it runs |
| `hot_reload` | Reload code, keep the game |
| `play` | Talk to kon play |
| `play_ui` | Interface checks for kon play |
| `play_tools` | Tools for kon play |
| `pcm` | Raw sound samples |
| `live_guard` | Keep a game going after a crash in its code |
| `hot_image` | Freeze a running game into a file |

## Threads and async

| Module | For |
|---|---|
| `sync` | Atomics and locks |
| `select` | Wait on several channels |
| `steal` | Many small jobs on every core |
| `parallel` | Add up or join a list on several threads, the same answer every time |
| `supervisor` | Restart workers that fail |
| `cancel` | Ask work to stop |
| `future` | Results that arrive later |
| `interfaces` | Hash, Equal and Order |
| `actor` | State that only its own messages change |
| `crew` | Tasks that wait without holding a thread |
| `cown` | Lock several things without deadlock |
| `iso` | Hand a whole tree to another thread |
| `atomic_tx` | Several steps, all or nothing |
| `reactor` | Events with the same result every run |
| `kept` | Work that goes on after a restart |
| `multi` | Pick the fastest of equal loops |

## Testing

| Module | For |
|---|---|
| `snapshot` | Compare pictures |
| `snapshot_wav` | Compare sound |
| `web` | Draw, keys, mouse and sound in the browser |
| `explore` | Try every order of messages |
| `crew_explore` | Try every order of tasks |
| `message_chart` | Draw who called whom |
| `profiler` | Where a running program spends time |
| `outside` | A clock and files made for tests |

Parts of others, not meant to be imported: `breaks_tables`, `markdown_tables`, `unicode_tables`, `zone_tables`, `number_tables`, `play_host`, `port_wire`, `port_cover`, `freeze`, `zstd_pack`, `hpack`, `h2`, `h3`, `qpack`, `quic`, `tls13`, `p384`, `elementary`.
