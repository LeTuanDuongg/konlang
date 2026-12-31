# Normalized syntax contract

`ast.schema.json` defines authored expectations in
`conformance/goldens/*.ast.json`. These files are not outputs from a running
parser. Their `execution: not-run` metadata is part of the evidence boundary.

Normalization removes parentheses, comments, layout tokens, source spans and
optional false/empty metadata. It preserves operator grouping, evaluation order,
capability markers, literal spelling, origin roots and explicit capture intent.
An omitted return annotation normalizes to `NamedType("unit")`. A borrowed type
remains a BorrowType; a take expression never becomes an implicit move.

Import paths and literal spellings retain their original quoted tokens. String
interpolation is split into original escaped text fragments and expression
trees; doubled braces remain text. The lossless parser must retain comments,
original UTF-8 byte spans and delimiter locations separately for diagnostics
and formatting. A normalized tree alone cannot support safe source rewriting.

Generic argument token groups retain syntax until the resolver reads the
declared ordered parameter kinds. Binding a slot as type/const must never guess
an alternative signature or reparse ordinary statement boundaries. Generic
methods use the same argument form after a member name.

Only a match-arm block's last ExpressionStatement yields a value. Every other
block has ordinary statement semantics. If/While/For headers reserve their next
brace for the block. A record constructor in such a header must be parenthesized.

The schema is structural: semantic code must also check addressability
recursively for Member/Index places, receiver placement, return origins, numeric
validity, pattern linearity, constructor arity and declared generic kinds. Parse
fixtures deliberately do not imply semantic acceptance.

Half-open integer ranges normalize to Range(start, end), bind below logical-or
and cannot chain. Bounds retain left-to-right evaluation order. Record/array
patterns preserve their fields/elements; their ownership is checked later.
The lexical matrix records original UTF-8 byte spans, including CRLF. Braces
start an independent statement-layout scope even inside a call's parentheses.

The machine-readable EBNF expands the specification's compact appendix for
unsafe unary raw reads and generic method references. Raw reads are already
required by sections 4.4/10.1; this does not permit them in safe code or turn a
raw pointer into a named owning place. Raw assignment normalizes to RawStore
with an explicit pointer operand; the preserved v1 parser also supports this
operation. Callback interoperability retains raw pointer/exported-thunk
boundaries and requires target ABI evidence; no closure-to-C conversion or new
function-pointer source dialect is introduced.
