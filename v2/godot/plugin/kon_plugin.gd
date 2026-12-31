@tool
extends EditorPlugin
## Shows .kon files in the FileSystem dock, opens them in the Script editor, and builds main.kon when the project runs.

const Builder = preload("kon_builder.gd")
const Highlighter = preload("kon_highlighter.gd")
const EXTENSIONS_SETTING = "docks/filesystem/textfile_extensions"

var highlighter: EditorSyntaxHighlighter


func _enter_tree() -> void:
	var settings := EditorInterface.get_editor_settings()
	var extensions: String = settings.get_setting(EXTENSIONS_SETTING)
	if not "kon" in extensions.split(","):
		settings.set_setting(EXTENSIONS_SETTING, extensions + ",kon")
		EditorInterface.get_resource_filesystem().scan()
	highlighter = Highlighter.new()
	EditorInterface.get_script_editor().register_syntax_highlighter(highlighter)


func _exit_tree() -> void:
	EditorInterface.get_script_editor().unregister_syntax_highlighter(highlighter)


## Godot calls this before it runs the project; false stops the run.
func _build() -> bool:
	return Builder.build().is_empty()
