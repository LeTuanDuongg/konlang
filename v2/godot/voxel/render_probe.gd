extends Node

var last_draw_usec: int = 0
var frame_usec: Array[int] = []
var draws: int = 0

func _ready() -> void:
    RenderingServer.frame_post_draw.connect(_after_draw)

func _after_draw() -> void:
    var now := Time.get_ticks_usec()
    if last_draw_usec != 0:
        frame_usec.append(now - last_draw_usec)
    last_draw_usec = now
    draws = maxi(draws, int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)))

func _exit_tree() -> void:
    RenderingServer.frame_post_draw.disconnect(_after_draw)
    print("VOXEL_RENDER ", JSON.stringify({"frame_usec": frame_usec, "max_draw_calls": draws,
        "adapter": RenderingServer.get_video_adapter_name(), "driver": RenderingServer.get_current_rendering_driver_name()}))
