# Third-party notices

Kon itself is under the MIT license in `LICENSE-MIT` or the Apache License 2.0 in `LICENSE-APACHE`, as you choose, with the terms for compiled programs in
`LICENSE-PROGRAMS.md`.

## In kon.exe

`kon.exe` carries a C toolchain from llvm-mingw, unpacked on first run. `kon license` shows where these texts are kept.

- **LLVM, Clang, LLD, compiler-rt, libc++ and libunwind:** Apache License 2.0 with LLVM Exceptions, in `LLVM-LICENSE.txt`. Under
  those exceptions, code from them that ends up in a compiled program needs no notice.
- **mingw-w64 headers and runtime:** in `mingw-w64.txt` and `mingw-w64-runtime.txt`. Many files are in the public domain, and the
  rest are under the permissive terms listed there. A compiled program on Windows links its startup code and import libraries.
- **winpthreads,** used by the toolchain itself: in `winpthreads.txt`.
- **Unicode data:** Unicode License V3, in `Unicode-LICENSE.txt`.

## Elsewhere in this repository

The Unicode 17.0.0 data files in `v2/unicode/data/`, and the tables generated from them, are under the Unicode
License V3, in `v2/unicode/data/LICENSE`.

The native binding-foundation tests vendor Godot Engine's
`gdextension_interface.h` from commit
`876b290332ec6f2e6d173d08162a02aa7e6ca46d` (4.5-stable).
Upstream: https://github.com/godotengine/godot.
This test dependency is MIT-licensed, copyright Godot Engine contributors,
Juan Linietsky and Ariel Manzur. Its complete copyright, permission and warranty
notice remains at the top of `tests/vendor/godot/gdextension_interface.h`;
provenance and SHA-256 are in `tests/vendor/godot/README.md`. Retain those notices
when redistributing the header. It is not linked into the KonLang compiler or
claimed as an implemented Godot engine binding.

### Libraries ported to Kon

No file of these projects is in the repository. The Kon versions were written after them and are compared with them by
the packs in `v2/absorb/`, so their notices apply to these ports and to programs that contain them.

**QOI**, the codec in `v2/lib/image.kon`. Upstream: https://github.com/phoboslab/qoi (commit
`ffb2d2cb74a1de60819b21b939f7209aa53e91c1`), MIT license:

> MIT License
>
> Copyright (c) 2022 Dominic Szablewski
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**xxHash**, for `v2/lib/xxhash.kon`. Upstream: https://github.com/Cyan4973/xxHash (0.8.4, commit
`c87183a77d67f7d37e3d2d1b7eaac5e7c695e4f0`), BSD 2-Clause license, which covers the library but not its `cli/` and
`tests/`, which were not read:

> xxHash Library
> Copyright (c) 2012-2021 Yann Collet
> All rights reserved.
>
> BSD 2-Clause License (https://www.opensource.org/licenses/bsd-license.php)
>
> Redistribution and use in source and binary forms, with or without modification,
> are permitted provided that the following conditions are met:
>
> * Redistributions of source code must retain the above copyright notice, this
>   list of conditions and the following disclaimer.
>
> * Redistributions in binary form must reproduce the above copyright notice, this
>   list of conditions and the following disclaimer in the documentation and/or
>   other materials provided with the distribution.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
> ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
> WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
> ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
> (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
> LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
> ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**earcut.hpp**, for `v2/lib/earcut.kon`. Upstream: https://github.com/mapbox/earcut.hpp (commit
`90269656e5fddf8facd511d8bd6e77cbf2e492e7`), ISC license:

> ISC License
>
> Copyright (c) 2015, Mapbox
>
> Permission to use, copy, modify, and/or distribute this software for any purpose
> with or without fee is hereby granted, provided that the above copyright notice
> and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
> REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
> FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
> INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
> OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
> TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
> THIS SOFTWARE.

**crc32c**, for `v2/lib/crc.kon`. Upstream: https://github.com/google/crc32c (1.1.2, commit
`02e65f4fd3065d27b2e29324800ca6d04df16126`), BSD 3-Clause license:

> Copyright 2017, The CRC32C Authors.
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are
> met:
>
>    * Redistributions of source code must retain the above copyright
> notice, this list of conditions and the following disclaimer.
>    * Redistributions in binary form must reproduce the above
> copyright notice, this list of conditions and the following disclaimer
> in the documentation and/or other materials provided with the
> distribution.
>
>    * Neither the name of Google Inc. nor the names of its
> contributors may be used to endorse or promote products derived from
> this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
> "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
> LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
> A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
> OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
> LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
> DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
> THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**xoshiro and SplitMix64**, for `v2/lib/xoshiro.kon`, by David Blackman and Sebastiano Vigna. Upstream:
https://prng.di.unimi.it (the four files in `v2/absorb/xoshiro/library.json`). Dedicated to the public domain; no notice
is needed.

**pcg-c**, for `v2/lib/pcg.kon`. Upstream: https://github.com/imneme/pcg-c (commit
`83252d9c23df9c82ecb42210afed61a7b42402d7`), Apache License 2.0 or MIT license, here under the second:

> Copyright (c) 2014-2017 Melissa O'Neill and PCG Project contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**utf8proc**, whose tables gave `v2/unicode/generated/normal.json` and with it `v2/lib/unicode_tables.kon`: combining classes,
decompositions, compositions and case folding, changed by leaving out what Unicode 18.0.0 added. The code of
`v2/lib/unicode.kon` is Kon's own and is compared with it. Upstream: https://github.com/JuliaStrings/utf8proc (2.12.0, commit
`79cdd5ab40c79afa559f689ffc13b76812dee1ac`), MIT license:

> Copyright (c) 2014-2021 by Steven G. Johnson, Jiahao Chen, Tony Kelman, Jonas Fonseca, and other contributors listed in the git history.
> Copyright (c) 2009, 2013 Public Software Group e. V., Berlin, Germany
>
> Permission is hereby granted, free of charge, to any person obtaining a
> copy of this software and associated documentation files (the "Software"),
> to deal in the Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, sublicense,
> and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
> FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

The data in it, and so in those two files, comes from the Unicode data files and has been modified:

> COPYRIGHT AND PERMISSION NOTICE
>
> Copyright (c) 1991-2007 Unicode, Inc. All rights reserved. Distributed
> under the Terms of Use in http://www.unicode.org/copyright.html.
>
> Permission is hereby granted, free of charge, to any person obtaining a
> copy of the Unicode data files and any associated documentation (the "Data
> Files") or Unicode software and any associated documentation (the
> "Software") to deal in the Data Files or Software without restriction,
> including without limitation the rights to use, copy, modify, merge,
> publish, distribute, and/or sell copies of the Data Files or Software, and
> to permit persons to whom the Data Files or Software are furnished to do
> so, provided that (a) the above copyright notice(s) and this permission
> notice appear with all copies of the Data Files or Software, (b) both the
> above copyright notice(s) and this permission notice appear in associated
> documentation, and (c) there is clear notice in each modified Data File or
> in the Software as well as in the documentation associated with the Data
> File(s) or Software that the data or software has been modified.
>
> THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
> KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
> THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS
> INCLUDED IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR
> CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF
> USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
> TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
> PERFORMANCE OF THE DATA FILES OR SOFTWARE.
>
> Except as contained in this notice, the name of a copyright holder shall
> not be used in advertising or otherwise to promote the sale, use or other
> dealings in these Data Files or Software without prior written
> authorization of the copyright holder.
>
> Unicode and the Unicode logo are trademarks of Unicode, Inc., and may be
> registered in some jurisdictions. All other trademarks and registered
> trademarks mentioned herein are the property of their respective owners.

**quirc**, for the reading half of `v2/lib/qr.kon`. Upstream: https://github.com/dlbeer/quirc (1.2, commit
`542848dd6b9b0eaa9587bbf25b9bc67bd8a71fca`), ISC license:

> quirc -- QR-code recognition library
> Copyright (C) 2010-2012 Daniel Beer <dlbeer@gmail.com>
>
> ISC License
> ===========
>
> Permission to use, copy, modify, and/or distribute this software for
> any purpose with or without fee is hereby granted, provided that the
> above copyright notice and this permission notice appear in all
> copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
> WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED
> WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
> AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL
> DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR
> PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
> TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
> PERFORMANCE OF THIS SOFTWARE.

**QR-Code-generator**, for `v2/lib/qr.kon`. Upstream: https://github.com/nayuki/QR-Code-generator (1.8.0, commit
`720f62bddb7226106071d4728c292cb1df519ceb`), https://www.nayuki.io/page/qr-code-generator-library.

> Copyright (c) Project Nayuki. (MIT License)
> https://www.nayuki.io/page/qr-code-generator-library
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
> the Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
> - The above copyright notice and this permission notice shall be included in
>   all copies or substantial portions of the Software.
> - The Software is provided "as is", without warranty of any kind, express or
>   implied, including but not limited to the warranties of merchantability,
>   fitness for a particular purpose and noninfringement. In no event shall the
>   authors or copyright holders be liable for any claim, damages or other
>   liability, whether in an action of contract, tort or otherwise, arising from,
>   out of or in connection with the Software or the use or other dealings in the
>   Software.

**cctz**, for `v2/lib/date.kon` and `v2/lib/zone.kon`. Upstream: https://github.com/google/cctz (2.5, commit
`d2f2abda066d74c6e110b6be959d50bfb365917a`), Apache License 2.0. `date.kon` is new code in Kon after its civil times, and
`zone.kon` after its time zones. `v2/lib/zone_tables.kon` is made from the time zone database (release 2025b, https://www.iana.org/time-zones),
which is in the public domain, in the form of the files in cctz's `testdata/zoneinfo`. The text of the licence is the first part of `LLVM-LICENSE.txt`, and at the address below.

> Copyright 2016 Google Inc. All Rights Reserved.
>
> Licensed under the Apache License, Version 2.0 (the "License");
> you may not use this file except in compliance with the License.
> You may obtain a copy of the License at
>
>   https://www.apache.org/licenses/LICENSE-2.0
>
>   Unless required by applicable law or agreed to in writing, software
>   distributed under the License is distributed on an "AS IS" BASIS,
>   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
>   See the License for the specific language governing permissions and
>   limitations under the License.

**tinycbor**, for `v2/lib/cbor.kon`. Upstream: https://github.com/intel/tinycbor (7.1, commit
`da6421f2b5b91e3468c0af7265117427ea73f19e`), MIT license:

> Copyright (c) 2017 Intel Corporation
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**libunibreak**, for `v2/lib/breaks.kon` and `v2/lib/breaks_tables.kon`, whose tables are made from its data. Upstream:
https://github.com/adah1972/libunibreak (8.0.1, commit `ff24f284a567a006c183b3507b6c650d6ec68b94`), zlib license. Both are
altered: the rules are written anew in Kon.

> Copyright (C) Wu Yongwei <wuyongwei at gmail dot com>
> Copyright (C) Tom Hacohen <tom at stosb dot com>
> Copyright (C) Petr Filipsky <philodej at gmail dot com>
> Copyright (C) Andreas Röver <roever at users dot sf dot net>
>
> This software is provided 'as-is', without any express or implied
> warranty.  In no event will the author be held liable for any damages
> arising from the use of this software.
>
> Permission is granted to anyone to use this software for any purpose,
> including commercial applications, and to alter it and redistribute it
> freely, subject to the following restrictions:
>
> 1. The origin of this software must not be misrepresented; you must not
>    claim that you wrote the original software.  If you use this software
>    in a product, an acknowledgement in the product documentation would
>    be appreciated but is not required.
> 2. Altered source versions must be plainly marked as such, and must not
>    be misrepresented as being the original software.
> 3. This notice may not be removed or altered from any source
>    distribution.

**MikkTSpace**, for `v2/lib/tangents.kon`. Upstream: https://github.com/mmikk/MikkTSpace (commit
`3e895b49d05ea07e4c2133156cfa94369e19e409`), zlib license. The Kon version is new code after it, an altered version:

> Copyright (C) 2011 by Morten S. Mikkelsen
>
> This software is provided 'as-is', without any express or implied
> warranty.  In no event will the authors be held liable for any damages
> arising from the use of this software.
>
> Permission is granted to anyone to use this software for any purpose,
> including commercial applications, and to alter it and redistribute it
> freely, subject to the following restrictions:
>
> 1. The origin of this software must not be misrepresented; you must not
>    claim that you wrote the original software. If you use this software
>    in a product, an acknowledgment in the product documentation would be
>    appreciated but is not required.
> 2. Altered source versions must be plainly marked as such, and must not be
>    misrepresented as being the original software.
> 3. This notice may not be removed or altered from any source distribution.

**delaunator**, for `v2/lib/delaunay.kon`. Upstream: https://github.com/mapbox/delaunator (5.1.0, commit
`3ce65210ba78a8f02ec6e73cf202838d7df14051`), ISC license:

> ISC License
>
> Copyright (c) 2026, Mapbox
>
> Permission to use, copy, modify, and/or distribute this software for any purpose
> with or without fee is hereby granted, provided that the above copyright notice
> and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
> REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
> FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
> INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
> OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
> TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
> THIS SOFTWARE.

**bc7enc_rdo**, for `v2/lib/bc7.kon` and `v2/lib/bc.kon`. Upstream: https://github.com/richgel999/bc7enc_rdo (commit
`b9438627eef73a1157e84201b6fa6eb2ffd6d9f0`), MIT license or public domain; Kon takes the first. Neither its `bc7e.ispc` nor its copy of
LodePNG was used:

> MIT License
>
> Copyright (c) 2020-2021 Richard Geldreich, Jr.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**meshoptimizer**, for `v2/lib/mesh_order.kon` and `v2/lib/mesh_simplify.kon`. Upstream: https://github.com/zeux/meshoptimizer (1.3, commit
`9e1f07b159d3cb777f1c67ed31fc11fd117986f4`), MIT license:

> MIT License
>
> Copyright (c) 2016-2026 Arseny Kapoulkine
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**stb_image** and **stb_image_write**, for `v2/lib/image.kon` (the Paeth filter without branches, how a filter is chosen for each row), and
**stb_dxt**, for `v2/lib/bc.kon`. Upstream: https://github.com/nothings/stb (stb_dxt 1.12, by Fabian Giesen and Sean Barrett, commit
`21866938dc8288aec83f31bb02e655a0d3847cd7`), MIT license or public domain; Kon takes the first:

> MIT License
>
> Copyright (c) 2017 Sean Barrett
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**simdutf** (its portable part), for `v2/lib/utf.kon`. Upstream: https://github.com/simdutf/simdutf (9.6.0, commit
`63c6779587cefaf043442fb248c594b71557336c`), Apache License 2.0 or MIT license; Kon takes the second:

> Copyright 2021 The simdutf authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
> the Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
> FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
> IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
> CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

**fast_float**, for `v2/lib/number.kon`. Upstream: https://github.com/fastfloat/fast_float (9.0.1, commit
`dd25733fc73159330a883da357632ca517e17703`), Apache License 2.0, MIT license or Boost Software License; Kon takes the second:

> MIT License
>
> Copyright (c) 2021 The fast_float authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**pocketfft**, for `v2/lib/fft.kon`, which is translated from it. Upstream: https://github.com/mreineck/pocketfft (branch `cpp`, commit
`2b80f5e8f323e5c5f5aa8f4f579265d9c364728d`), BSD 3-Clause license:

> Copyright (C) 2010-2018 Max-Planck-Society
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification,
> are permitted provided that the following conditions are met:
>
> * Redistributions of source code must retain the above copyright notice, this
>   list of conditions and the following disclaimer.
> * Redistributions in binary form must reproduce the above copyright notice, this
>   list of conditions and the following disclaimer in the documentation and/or
>   other materials provided with the distribution.
> * Neither the name of the copyright holder nor the names of its contributors may
>   be used to endorse or promote products derived from this software without
>   specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
> ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
> WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
> ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
> (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
> LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
> ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**fdlibm**, for the sine and the cosine in `v2/lib/fft.kon` and for the mathematics of Kon's own C runtime. Upstream: https://www.netlib.org/fdlibm/:

> Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
>
> Developed at SunPro, a Sun Microsystems, Inc. business.
> Permission to use, copy, modify, and distribute this
> software is freely granted, provided that this notice
> is preserved.

**Ryu**, for the half of `v2/lib/number.kon` that writes numbers. Kon gets the same digits by Schubfach and ways of its own. Upstream:
https://github.com/ulfjack/ryu (2.0, commit `72e18e8d14d4392a4a3261f37cde248e4fbedbec`), Apache License 2.0 or Boost Software License
1.0; Kon takes the second:

> Copyright 2018 Ulf Adams
>
> Boost Software License - Version 1.0 - August 17th, 2003
>
> Permission is hereby granted, free of charge, to any person or organization
> obtaining a copy of the software and accompanying documentation covered by
> this license (the "Software") to use, reproduce, display, distribute,
> execute, and transmit the Software, and to prepare derivative works of the
> Software, and to permit third-parties to whom the Software is furnished to
> do so, all subject to the following:
>
> The copyright notices in the Software and this entire statement, including
> the above license grant, this restriction and the following disclaimer,
> must be included in all copies of the Software, in whole or in part, and
> all derivative works of the Software, unless such copies or derivative
> works are solely in the form of machine-executable object code generated by
> a source language processor.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
> SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
> FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
> ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

**msgpack-c**, for `v2/lib/msgpack.kon`. Upstream: https://github.com/msgpack/msgpack-c (c-7.0.2, commit
`e17beb371b59459a13b48e166a11e123bda5bf93`), Boost Software License 1.0:

> Copyright (C) 2008-2015 FURUHASHI Sadayuki
>
> Boost Software License - Version 1.0 - August 17th, 2003
>
> Permission is hereby granted, free of charge, to any person or organization
> obtaining a copy of the software and accompanying documentation covered by
> this license (the "Software") to use, reproduce, display, distribute,
> execute, and transmit the Software, and to prepare derivative works of the
> Software, and to permit third-parties to whom the Software is furnished to
> do so, all subject to the following:
>
> The copyright notices in the Software and this entire statement, including
> the above license grant, this restriction and the following disclaimer,
> must be included in all copies of the Software, in whole or in part, and
> all derivative works of the Software, unless such copies or derivative
> works are solely in the form of machine-executable object code generated by
> a source language processor.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
> SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
> FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
> ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

**nanopb**, for `v2/lib/protobuf.kon`. Upstream: https://github.com/nanopb/nanopb (0.4.9.3, commit
`93550bb52a6216a7396d0a168a42b3a88223d811`), zlib license. It is altered: written anew in Kon, for reading a message field by
field.

> Copyright (c) 2011 Petteri Aimonen <jpa at nanopb.mail.kapsi.fi>
>
> This software is provided 'as-is', without any express or
> implied warranty. In no event will the authors be held liable
> for any damages arising from the use of this software.
>
> Permission is granted to anyone to use this software for any
> purpose, including commercial applications, and to alter it and
> redistribute it freely, subject to the following restrictions:
>
> 1. The origin of this software must not be misrepresented; you
>    must not claim that you wrote the original software. If you use
>    this software in a product, an acknowledgment in the product
>    documentation would be appreciated but is not required.
>
> 2. Altered source versions must be plainly marked as such, and
>    must not be misrepresented as being the original software.
>
> 3. This notice may not be removed or altered from any source
>    distribution.

**expat**, for `v2/lib/xml.kon`. Upstream: https://github.com/libexpat/libexpat (2.11.0, commit
`bbdb35e85b68284cb20ad8876c56e9b80175babb`), MIT license:

> Copyright (c) 1998-2000 Thai Open Source Software Center Ltd and Clark Cooper
> Copyright (c) 2001-2025 Expat maintainers
>
> Permission is hereby granted, free of charge, to any person obtaining
> a copy of this software and associated documentation files (the
> "Software"), to deal in the Software without restriction, including
> without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to
> permit persons to whom the Software is furnished to do so, subject to
> the following conditions:
>
> The above copyright notice and this permission notice shall be included
> in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
> EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
> IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
> CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
> TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
> SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

**ufbx**, for `v2/lib/fbx_tree.kon` and `v2/lib/fbx.kon`. Upstream: https://github.com/ufbx/ufbx (0.25.0, commit
`29903ab594e6c569e41ec1bf683aff23a5356116`), MIT license or public domain; Kon takes the first:

> MIT License
>
> Copyright (c) 2020 Samuli Raivio
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**libyaml**, for `v2/lib/yaml.kon`. Upstream: https://github.com/yaml/libyaml (0.2.7, commit
`1ebd83d894d4fc476a23977e85a2164c28aadf6b`), MIT license:

> Copyright (c) 2017-2020 Ingy döt Net
> Copyright (c) 2006-2016 Kirill Simonov
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**md4c**, for `v2/lib/markdown.kon` and the tables in `v2/lib/markdown_tables.kon`. Upstream: https://github.com/mity/md4c (0.6.0, commit
`7fc1815a5eeba2af7d6120a76202bf59f3b6e6e4`), MIT license:

> Copyright © 2016-2026 Martin Mitáš
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**dr_wav and dr_flac**, for the reader of WAV files in `v2/lib/audio.kon` and for `v2/lib/flac.kon`. Upstream:
https://github.com/mackron/dr_libs (0.14.7 and 0.13.5, commit `dfbebc36e7a17a0f9511798c1bd77d96f0e74413`), a choice of public domain
and MIT No Attribution; the latter is taken:

> Copyright 2020 David Reid
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**libdeflate**, for `v2/lib/deflate.kon` and the reader of deflate streams in `v2/lib/compress.kon`. Upstream:
https://github.com/ebiggers/libdeflate (1.27, commit `d168ceba9e89e6db03f463dfb0b05e1cf5dd2cf3`), MIT license:

> Copyright 2016 Eric Biggers
> Copyright 2024 Google LLC
>
> Permission is hereby granted, free of charge, to any person
> obtaining a copy of this software and associated documentation files
> (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge,
> publish, distribute, sublicense, and/or sell copies of the Software,
> and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be
> included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
> EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
> BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
> ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
> CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

**LibTomMath**, for `v2/lib/bigint.kon`. Upstream: https://github.com/libtom/libtommath (1.3.0, commit
`95d80fd8229d05dd6cb4ec88bc8d4f5377ff00ef`), the LibTom license, which is the Unlicense (public domain) and asks for no notice.

**libjpeg**, by the Independent JPEG Group, for `v2/lib/jpeg.kon`, whose integer inverse transform, upsampling and colour
conversion follow its `jidctint.c`, `jdsample.c` and `jdcolor.c`. The rest is Kon's own. This software is based in part on the
work of the Independent JPEG Group.

**BLAKE3**, for `v2/lib/blake3.kon`. Upstream: https://github.com/BLAKE3-team/BLAKE3 (1.8.9, commit
`3d2992d47ca48a023da9f20dd458d1dadc3ab895`), by Jack O'Connor, Jean-Philippe Aumasson, Samuel Neves and Zooko
Wilcox-O'Hearn. It is offered under CC0 1.0, Apache-2.0 or Apache-2.0 with LLVM exceptions, as one chooses; Kon takes it
under CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/), which asks for no notice.

**BearSSL**, for the product without carries in `v2/lib/aes.kon`, written anew after its `ghash_ctmul64.c`. Upstream: https://bearssl.org, under the MIT license:

> Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to
> do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF
> OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

**Monocypher**, for `v2/lib/chacha.kon`, `blake2b.kon`, `sha512.kon`, `field25519.kon`, `scalar25519.kon`, `edwards25519.kon`, `x25519.kon`,
`ed25519.kon`, `eddsa.kon`, `elligator.kon` and `argon2.kon` there, and what `crypto.kon` seals with them. Upstream: https://github.com/LoupVaillant/Monocypher (4.0.3, commit
`ab2b16dd619ad5f6979a4fbe69cfa324a6fcc35f`), offered under the BSD 2-Clause license or CC0 1.0, as one chooses; Kon takes it under the first:

> Copyright (c) 2017-2020, Loup Vaillant
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are
> met:
>
> 1. Redistributions of source code must retain the above copyright
>    notice, this list of conditions and the following disclaimer.
>
> 2. Redistributions in binary form must reproduce the above copyright
>    notice, this list of conditions and the following disclaimer in the
>    documentation and/or other materials provided with the
>    distribution.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
> "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
> LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
> A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
> HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
> LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
> DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
> THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**zstd**, for `v2/lib/zstd.kon` and `v2/lib/zstd_pack.kon`. These modules are written anew from the description of the format, RFC 8878; the original was read where the description leaves something
open and for how it looks for matches, and is what they are compared with. Upstream: https://github.com/facebook/zstd (1.6.0, commit `916e8e70b33317d469a41ee837e47317807815c8`), BSD 3-Clause license, chosen from the
two it is offered under:

> Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification,
> are permitted provided that the following conditions are met:
>
>  * Redistributions of source code must retain the above copyright notice, this
>    list of conditions and the following disclaimer.
>
>  * Redistributions in binary form must reproduce the above copyright notice,
>    this list of conditions and the following disclaimer in the documentation
>    and/or other materials provided with the distribution.
>
>  * Neither the name Facebook, nor Meta, nor the names of its contributors may
>    be used to endorse or promote products derived from this software without
>    specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
> ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
> WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
> ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
> (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
> LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
> ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### C libraries Kon is only compared with

Packs in `v2/absorb/` compare Kon's own modules with these. Nothing of them is in the repository or in a Kon program, so
no notice is needed there.

- **picohttpparser**, for `v2/lib/http.kon`. Upstream: https://github.com/h2o/picohttpparser (commit
  `dd573d8fa9264c646a400e96ce9f07dea6f156e4`), MIT or Perl license.
- **zlib**, for `v2/lib/compress.kon`, `v2/lib/archive.kon` and `v2/lib/crc.kon`. Upstream: https://github.com/madler/zlib (1.4, commit
  `99623ef7097352da7993ba614161fd6a311e046e`), zlib license.
- **lz4**, for `v2/lib/compress.kon`. Upstream: https://github.com/lz4/lz4 (1.11.1, commit
  `aa4647fad575d01a874aaaadcdbe8e6a40e072f5`), BSD 2-Clause license, which covers `lib/`. Only files of `lib/` were read.
- **libpng**, for `v2/lib/image.kon`, built with zlib. Upstream: https://github.com/pnggroup/libpng (1.6.59, commit
  `cd952f49f95bb27154ae77dbb103032d95f6e580`), PNG Reference Library License version 2.
- **yyjson**, for `v2/lib/json.kon`. Upstream: https://github.com/ibireme/yyjson (0.13.0, commit
  `6447536015f3d600f3d65323b10976103b337ca7`), MIT license.
- **tiny-regex-c**, for `v2/lib/regex_lite.kon`. Upstream: https://github.com/kokke/tiny-regex-c (commit
  `f2632c6d9ed25272987471cdb8b70395c2460bdb`), Unlicense (public domain).
