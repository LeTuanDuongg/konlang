# KonLang v2 lexical grammar

This isolated TextMate grammar targets canonical revision 1.4 source. It uses
standard scopes without hard-coded colors and handles nested block comments,
strings, escapes and interpolation recursively. Semantic identifier/type/method
classification remains the compiler/LSP's responsibility.

Highlighting does not parse, typecheck or certify Kon. Numeric invalidity,
statement boundaries, interpolation purity, generic disambiguation and legacy
type/API rejection require the real compiler. The grammar flags distinct legacy
tokens without searching inside comments or quoted text.

`../../conformance/scenarios/TOOL-01-grammar.json` specifies the scope checks.
`editors/vscode/tests/grammar_test.js` executes them against this grammar and
the packaged extension grammar using installed `vscode-textmate` and
`vscode-oniguruma` test tools (set NODE_PATH to their existing installation).
The fixture, nested-comment/string controls and legacy-token controls pass.
Extension publication and GitHub Linguist recognition remain unverified.
