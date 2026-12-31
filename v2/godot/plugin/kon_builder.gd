@tool
extends RefCounted
## Compiles res://main.kon into res://bin/main.dll.

const SOURCE = "res://main.kon"
const OUTPUT = "res://bin/main.dll"
const TOOLS = "res://addons/kon/tool/"


## The errors, or an empty text when the build worked. Errors also go to Godot's Output panel.
static func build() -> String:
	if not FileAccess.file_exists(SOURCE):
		return ""
	var kon := _find_kon()
	if kon.is_empty():
		return _fail("Kon: kon.exe was not found. Install it, or set the KON environment variable to its path.")
	var clang := _find_clang(kon)
	if clang.is_empty():
		return _fail("Kon: the toolchain was not found. Run kon once, or set KON_CLANG to its clang.exe.")

	# kon's compiler accepts only -l link flags, so its C compiler is wrapped to make a shared library.
	OS.set_environment("KON_CC", ProjectSettings.globalize_path(TOOLS + "kon_cc.exe"))
	OS.set_environment("KON_WRAP_CLANG", clang)
	OS.set_environment("KON_WRAP_LINK", "-shared|-static")

	var output: Array = []
	var status := OS.execute(kon, [
		"build", ProjectSettings.globalize_path(SOURCE),
		"-o", ProjectSettings.globalize_path(OUTPUT),
		"--release",
		"--link", ProjectSettings.globalize_path(TOOLS + "kon_godot.o"),
		"--link", ProjectSettings.globalize_path(TOOLS + "kon_sys.c"),
	], output, true)
	if status == 0:
		print("Kon: built main.kon")
		return ""
	return _fail("Kon: main.kon did not build.\n" + "".join(output).strip_edges())


static func _fail(message: String) -> String:
	push_error(message)
	return message


static func _find_kon() -> String:
	var chosen := OS.get_environment("KON")
	if not chosen.is_empty():
		return chosen
	var installed := OS.get_environment("LOCALAPPDATA").path_join("Kon/kon.exe")
	return installed if FileAccess.file_exists(installed) else ""


## The most recently unpacked toolchain, since running kon unpacks its own first.
static func _find_clang(kon: String) -> String:
	var chosen := OS.get_environment("KON_CLANG")
	if not chosen.is_empty():
		return chosen
	OS.execute(kon, ["license"], [], true)
	var folder := OS.get_environment("LOCALAPPDATA").path_join("Kon/toolchain")
	var newest := ""
	var newest_time := 0
	for name in DirAccess.get_directories_at(folder):
		var clang := folder.path_join(name).path_join("bin/clang.exe")
		if FileAccess.file_exists(clang) and FileAccess.get_modified_time(clang) >= newest_time:
			newest_time = FileAccess.get_modified_time(clang)
			newest = clang
	return newest
