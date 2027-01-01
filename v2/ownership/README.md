# The ownership checker

It reads the typed tree that `../compiler/source_ir_v2.kon` makes and says whether every value has one owner, whether a borrow ends before
its owner does, and where each value is dropped. What passes comes out as a control flow graph with its cleanup, which the back ends
turn into code. The rules are in [the specification](../../docs/KON_V2_SPEC.md), sections 3, 4 and 7.

| File | Holds |
|---|---|
| `own_v2.kon` | The way in, `check(module)`, and what can be asked of a result |
| `own_validate_v2.kon` | Whether the tree is whole before anything is believed of it |
| `own_lower_v2.kon` | From the tree to the control flow graph |
| `own_cleanup_v2.kon` | Scopes, `defer`, and what is dropped on each way out |
| `own_ir_v2.kon` | Places, loans, and the findings |
| `own_check_v2.kon` | Moves, where a borrow comes from, how long it lives, writes and returns |
| `own_exec_v2.kon` | Puts the drops in and checks the result against the body |
| `own_effects_v2.kon`, `scoped_effects_v2.kon` | What a function does to the world, through all it calls |
| `region_check_v2.kon` | Handles into an arena |
| `pattern_ways_v2.kon` | Whether a `match` covers every case |

The files without `_v2` belong to the first version of the language. `tests/` holds programs that have to be refused and programs that
have to pass; `tests/attack*` are attempts to get something unsafe past the checker. A program that is unsafe and passes is the most useful
thing anybody can send in.
