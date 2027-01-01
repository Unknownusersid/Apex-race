extends KinematicBody

var speed = 5.0
var sprint_speed = 7.2
var gravity = 18.0
var velocity = Vector3.ZERO
var mouse_sensitivity = 0.0025
var camera_pivot = null
var camera = null
var body_mesh = null

func _ready():
    Input.set_mouse_mode(Input.MOUSE_MODE_CAPTURED)
    camera_pivot = Spatial.new()
    camera_pivot.name = "CameraPivot"
    camera_pivot.translation = Vector3(0, 1.55, 0)
    add_child(camera_pivot)
    camera = Camera.new()
    camera.translation = Vector3(0, 2.2, 6.0)
    camera.rotation_degrees.x = -13
    camera.current = true
    camera.fov = 75
    camera_pivot.add_child(camera)
    body_mesh = get_node_or_null("Body")
    if body_mesh:
        var mat = SpatialMaterial.new()
        mat.albedo_color = Color(0.15, 0.38, 0.82)
        body_mesh.material_override = mat
    var head = get_node_or_null("Head")
    if head:
        var hm = SpatialMaterial.new()
        hm.albedo_color = Color(0.88, 0.65, 0.48)
        head.material_override = hm

func _input(event):
    if event is InputEventMouseMotion and Input.get_mouse_mode() == Input.MOUSE_MODE_CAPTURED:
        rotate_y(-event.relative.x * mouse_sensitivity)
        camera_pivot.rotate_x(-event.relative.y * mouse_sensitivity)
        camera_pivot.rotation_degrees.x = clamp(camera_pivot.rotation_degrees.x, -35, 25)
    if event is InputEventKey and event.pressed and event.scancode == KEY_ESCAPE:
        if Input.get_mouse_mode() == Input.MOUSE_MODE_CAPTURED:
            Input.set_mouse_mode(Input.MOUSE_MODE_VISIBLE)
        else:
            Input.set_mouse_mode(Input.MOUSE_MODE_CAPTURED)

func _physics_process(delta):
    var input_dir = Vector3.ZERO
    if Input.is_action_pressed("move_forward"):
        input_dir.z -= 1
    if Input.is_action_pressed("move_back"):
        input_dir.z += 1
    if Input.is_action_pressed("move_left"):
        input_dir.x -= 1
    if Input.is_action_pressed("move_right"):
        input_dir.x += 1
    input_dir = input_dir.normalized()
    var direction = (global_transform.basis.xform(input_dir)).normalized()
    var current_speed = sprint_speed if Input.is_action_pressed("sprint") else speed
    velocity.x = direction.x * current_speed
    velocity.z = direction.z * current_speed
    if not is_on_floor():
        velocity.y -= gravity * delta
    else:
        velocity.y = -0.2
    velocity = move_and_slide(velocity, Vector3.UP)
