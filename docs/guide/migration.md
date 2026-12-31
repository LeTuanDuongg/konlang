# Moving code from Rust, C or C#

Use the [runnable ownership example](examples/ownership.kon) to see each
parameter mode at its call site.

| Existing code | KonLang starting point |
| --- | --- |
| Rust `&T` and `&mut T` | `view T` and `edit T`. Give returned references an origin contract when needed. |
| A Rust move or C ownership transfer | Pass the value to an owning parameter with `take`. Keep it as a borrow when the caller should retain ownership. |
| A C pointer and an element count | Pass a checked slice from Kon. At the C boundary the slice becomes two arguments. |
| Rust `Option` or a C# nullable value | Use `Option<T>` with `some` and `none`. Match on the result before reading its payload. |
| Error codes or a C# exception path | Return `Result<T, E>`. Use `try` for propagation and `errdefer` for cleanup on that path. |
| C# shared objects | Decide which objects need stable identity. Store them by ID and let a single owner update their state. |
| An initialized C array used as scratch | Use a fixed array for bounded local work or reserve a FrameArena once for reusable frame storage. |

When contacting existing native code, keep the unsafe region around the
smallest call that needs it. Use the type checker for the rest of the
translation and verify the original program's observable output before
changing layout or ownership for performance.
