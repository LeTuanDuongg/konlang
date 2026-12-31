@tool
extends EditorPlugin
## Runs inside the editor of a copy of the demo, and quits with 0, or with the number of the first check that failed.

const Builder = preload("res://addons/kon/kon_builder.gd")
const OUTPUT = "res://bin/main.dll"
const SOURCE = "res://main.kon"


func _enter_tree() -> void:
	# After the first scan, so the file system knows the project.
	var timer := get_tree().create_timer(6.0)
	timer.timeout.connect(_run)


func _run() -> void:
	var code := _checks()
	print("kon plugin check: ", code)
	get_tree().quit(code)


func _checks() -> int:
	var extensions: String = EditorInterface.get_editor_settings().get_setting("docks/filesystem/textfile_extensions")
	if not "kon" in extensions.split(","):
		return 1
	var dock := EditorInterface.get_resource_filesystem().get_filesystem()
	var index := dock.find_file_index("main.kon")
	if index < 0:
		return 2
	if dock.get_file_type(index) != "TextFile":
		return 3

	var original := FileAccess.get_file_as_string(SOURCE)
	if original.is_empty():
		return 4
	var before := FileAccess.get_file_as_bytes(OUTPUT)

	# A mistake stops the build, says why, and leaves the last working library in place.
	_write(original + "\nthis is not kon\n")
	var failure := Builder.build()
	if not "K2-" in failure:
		return 5
	if FileAccess.get_file_as_bytes(OUTPUT) != before:
		return 6

	# A real change builds, and the library changes with it.
	_write(original.replace("return 180.0", "return 400.0"))
	if not Builder.build().is_empty():
		return 7
	if FileAccess.get_file_as_bytes(OUTPUT) == before:
		return 8

	_write(original)
	if not Builder.build().is_empty():
		return 9
	return 0


func _write(text: String) -> void:
	var file := FileAccess.open(SOURCE, FileAccess.WRITE)
	file.store_string(text)
	file.close()
