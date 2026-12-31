@tool
extends EditorSyntaxHighlighter
## Colors for .kon files. In the Script editor, choose it with Edit > Syntax Highlighter > Kon.

const KEYWORDS = [
	"func", "let", "var", "return", "if", "else", "while", "for", "in", "match", "break", "continue", "defer",
	"const", "struct", "enum", "interface", "implements", "where", "type", "pub", "export", "extern", "import", "as",
	"unsafe", "take", "view", "edit", "self", "Self", "true", "false", "some", "none", "ok", "err",
]
const KEYWORD_COLOR = Color(1.0, 0.44, 0.52)
const TYPE_COLOR = Color(0.26, 1.0, 0.76)
const TEXT_COLOR = Color(1.0, 0.93, 0.63)
const NUMBER_COLOR = Color(0.63, 1.0, 0.88)
const COMMENT_COLOR = Color(0.8, 0.81, 0.82, 0.5)
const PLAIN_COLOR = Color(0.8, 0.81, 0.82)


func _get_name() -> String:
	return "Kon"


func _get_supported_languages() -> PackedStringArray:
	return PackedStringArray(["kon", "TextFile"])


func _get_line_syntax_highlighting(line_number: int) -> Dictionary:
	var line := get_text_edit().get_line(line_number)
	var colors := {}
	var at := 0
	while at < line.length():
		var letter := line[at]
		if letter == "/" and at + 1 < line.length() and line[at + 1] == "/":
			colors[at] = {"color": COMMENT_COLOR}
			break
		if letter == "\"":
			colors[at] = {"color": TEXT_COLOR}
			at += 1
			while at < line.length() and line[at] != "\"":
				at += 2 if line[at] == "\\" else 1
			at += 1
			colors[at] = {"color": PLAIN_COLOR}
		elif letter.is_valid_int():
			colors[at] = {"color": NUMBER_COLOR}
			while at < line.length() and (line[at].is_valid_int() or line[at] in "._xabcdefABCDEF"):
				at += 1
			colors[at] = {"color": PLAIN_COLOR}
		elif letter == "_" or letter.to_lower() != letter.to_upper():
			var start := at
			while at < line.length() and (line[at] == "_" or line[at].is_valid_int() or line[at].to_lower() != line[at].to_upper()):
				at += 1
			var word := line.substr(start, at - start)
			if word in KEYWORDS:
				colors[start] = {"color": KEYWORD_COLOR}
			elif word[0] == word[0].to_upper() and word[0] != "_":
				colors[start] = {"color": TYPE_COLOR}
			else:
				colors[start] = {"color": PLAIN_COLOR}
			colors[at] = {"color": PLAIN_COLOR}
		else:
			at += 1
	return colors
