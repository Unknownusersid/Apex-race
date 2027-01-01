extends Spatial

const PLAYER_SCENE = preload("res://scenes/Player.tscn")
var player
var hud
var status_label
var prompt_label
var message_label
var day = 1
var hour = 8
var minute = 0
var money = 250
var hunger = 75.0
var energy = 85.0
var happiness = 70.0
var elapsed = 0.0
var interactables = []
var last_message = ""
var message_timer = 0.0
var game_over = false

func _ready():
    randomize()
    _setup_input()
    _make_world()
    _make_player()
    _make_hud()
    _say("Welcome to Banda! Find a place to work, eat and relax.")

func _setup_input():
    _add_key("move_forward", KEY_W)
    _add_key("move_back", KEY_S)
    _add_key("move_left", KEY_A)
    _add_key("move_right", KEY_D)
    _add_key("sprint", KEY_SHIFT)
    _add_key("interact", KEY_E)

func _add_key(action, key):
    if not InputMap.has_action(action):
        InputMap.add_action(action)
    var ev = InputEventKey.new()
    ev.scancode = key
    InputMap.action_add_event(action, ev)

func _mat(color):
    var m = SpatialMaterial.new()
    m.albedo_color = color
    m.roughness = 1.0
    return m

func _box(parent, name, pos, size, color):
    var mi = MeshInstance.new()
    mi.name = name
    var mesh = CubeMesh.new()
    mesh.size = size
    mi.mesh = mesh
    mi.translation = pos
    mi.material_override = _mat(color)
    parent.add_child(mi)
    return mi

func _static_box(parent, name, pos, size, color):
    var body = StaticBody.new()
    body.name = name
    body.translation = pos
    parent.add_child(body)
    var mesh = CubeMesh.new()
    mesh.size = size
    var mi = MeshInstance.new()
    mi.mesh = mesh
    mi.material_override = _mat(color)
    body.add_child(mi)
    var shape = CollisionShape.new()
    var box = BoxShape.new()
    box.extents = size * 0.5
    shape.shape = box
    body.add_child(shape)
    return body

func _make_world():
    var env = WorldEnvironment.new()
    var e = Environment.new()
    e.background_mode = Environment.BG_COLOR
    e.background_color = Color(0.55, 0.75, 0.9)
    e.ambient_light_color = Color(0.82, 0.86, 0.92)
    e.ambient_light_energy = 0.8
    e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
    env.environment = e
    add_child(env)

    var sun = DirectionalLight.new()
    sun.rotation_degrees = Vector3(-48, -35, 0)
    sun.light_energy = 0.85
    sun.shadow_enabled = false
    add_child(sun)

    _static_box(self, "Ground", Vector3(0,-0.35,0), Vector3(180,0.5,180), Color(0.48,0.68,0.36))
    # Main roads: a compact, fictionalized town grid inspired by Banda.
    _box(self,"MainRoad_EW",Vector3(0,-0.07,0),Vector3(150,0.12,9),Color(0.22,0.23,0.25))
    _box(self,"MainRoad_NS",Vector3(0,-0.06,0),Vector3(9,0.13,150),Color(0.22,0.23,0.25))
    _box(self,"MarketRoad",Vector3(0,-0.05,24),Vector3(105,0.14,6),Color(0.27,0.27,0.28))
    _box(self,"SideRoad",Vector3(-28,-0.05,0),Vector3(6,0.14,100),Color(0.27,0.27,0.28))
    # Road markings
    for x in range(-68,69,12):
        _box(self,"RoadDash",Vector3(x,0.01,0),Vector3(5,0.025,0.18),Color(0.92,0.85,0.55))
    for z in range(-68,69,12):
        _box(self,"RoadDash",Vector3(0,0.02,z),Vector3(0.18,0.025,5),Color(0.92,0.85,0.55))

    # Building blocks around the town's main roads.
    _building("HOME - Your House",Vector3(-17,0,15),Vector3(10,6,9),Color(0.92,0.72,0.48),"home")
    _building("Chai & Snacks",Vector3(17,0,15),Vector3(10,5,8),Color(0.91,0.56,0.32),"food")
    _building("Banda Bazaar",Vector3(17,0,-17),Vector3(12,7,10),Color(0.82,0.47,0.36),"work")
    _building("District Hospital",Vector3(-17,0,-17),Vector3(13,7,11),Color(0.83,0.85,0.83),"hospital")
    _building("Railway Station",Vector3(49,0,-28),Vector3(20,6,10),Color(0.83,0.75,0.48),"station")
    _building("Town School",Vector3(-52,0,30),Vector3(15,6,12),Color(0.83,0.69,0.43),"school")
    _building("Shajar Stone Shop",Vector3(49,0,28),Vector3(12,5,9),Color(0.58,0.72,0.78),"work")
    _make_tank()
    _make_trees()
    _make_roadside_houses()
    _make_npcs()

func _building(label, pos, size, color, kind):
    var root = Spatial.new()
    root.translation = pos
    add_child(root)
    _box(root,"Building",Vector3(0,size.y*0.5,0),size,color)
    _box(root,"Roof",Vector3(0,size.y+0.25,0),Vector3(size.x+0.8,0.5,size.z+0.8),Color(0.42,0.25,0.19))
    _box(root,"Door",Vector3(0,1.25,size.z*0.5+0.04),Vector3(1.5,2.5,0.12),Color(0.28,0.16,0.1))
    _box(root,"Sign",Vector3(0,size.y-0.8,size.z*0.5+0.12),Vector3(size.x*0.75,0.65,0.16),Color(0.96,0.87,0.56))
    var trigger = Area.new()
    trigger.translation = Vector3(0,1.0,0)
    root.add_child(trigger)
    var cs = CollisionShape.new()
    var sphere = SphereShape.new()
    sphere.radius = 5.0
    cs.shape = sphere
    trigger.add_child(cs)
    interactables.append({"node":root,"label":label,"kind":kind,"pos":pos})
    # Simple awning
    _box(root,"Awning",Vector3(0,size.y*0.55,size.z*0.5+1.0),Vector3(size.x*0.9,0.3,2.0),Color(0.75,0.24,0.22))
    var solid = StaticBody.new()
    solid.translation = Vector3(0,size.y*0.5,0)
    root.add_child(solid)
    var wall_shape = CollisionShape.new()
    var wall_box = BoxShape.new()
    wall_box.extents = Vector3(size.x*0.5,size.y*0.5,size.z*0.5)
    wall_shape.shape = wall_box
    solid.add_child(wall_shape)

func _make_tank():
    var water = _box(self,"Nawab Tank (stylized)",Vector3(-53,-0.05,-36),Vector3(28,0.18,20),Color(0.22,0.58,0.78))
    _box(self,"Tank Walkway",Vector3(-53,0.05,-47),Vector3(32,0.25,1.2),Color(0.76,0.68,0.49))
    interactables.append({"node":water,"label":"Nawab Tank Park","kind":"park","pos":Vector3(-53,0,-36)})

func _make_trees():
    for i in range(34):
        var x = rand_range(-78,78)
        var z = rand_range(-78,78)
        if abs(x) < 8 or abs(z) < 8 or (abs(x+17)<13 and abs(z-15)<12):
            continue
        _tree(Vector3(x,0,z))

func _tree(pos):
    var trunk = _box(self,"TreeTrunk",pos+Vector3(0,1,0),Vector3(0.65,2,0.65),Color(0.38,0.23,0.12))
    var crown = MeshInstance.new()
    var sm = SphereMesh.new()
    sm.radius = 2.0
    sm.height = 3.2
    crown.mesh = sm
    crown.translation = pos+Vector3(0,3,0)
    crown.material_override = _mat(Color(0.18,0.48,0.22))
    add_child(crown)

func _make_roadside_houses():
    for i in range(8):
        var x = -65 + i*18
        _box(self,"SmallHouse",Vector3(x,2.0,42),Vector3(8,4,7),Color(0.82,0.68,0.52))
        _box(self,"SmallRoof",Vector3(x,4.2,42),Vector3(8.5,0.45,7.5),Color(0.48,0.28,0.2))

func _make_npcs():
    for p in [Vector3(5,0,8),Vector3(24,0,19),Vector3(-8,0,-4),Vector3(42,0,3)]:
        var npc = MeshInstance.new()
        var capsule = CapsuleMesh.new()
        capsule.radius = 0.38
        capsule.mid_height = 0.9
        npc.mesh = capsule
        npc.translation = p+Vector3(0,0.9,0)
        npc.material_override = _mat(Color(0.85,rand_range(0.3,0.8),0.22))
        add_child(npc)

func _make_player():
    player = PLAYER_SCENE.instance()
    player.translation = Vector3(-17,0,29)
    add_child(player)

func _make_hud():
    hud = CanvasLayer.new()
    add_child(hud)
    var panel = ColorRect.new()
    panel.color = Color(0.04,0.06,0.08,0.78)
    panel.rect_position = Vector2(12,12)
    panel.rect_size = Vector2(310,112)
    hud.add_child(panel)
    status_label = Label.new()
    status_label.rect_position = Vector2(24,18)
    status_label.add_color_override("font_color",Color(1,1,1))
    hud.add_child(status_label)
    prompt_label = Label.new()
    prompt_label.rect_position = Vector2(300,470)
    prompt_label.rect_size = Vector2(360,40)
    prompt_label.add_color_override("font_color",Color(1,0.92,0.55))
    hud.add_child(prompt_label)
    message_label = Label.new()
    message_label.rect_position = Vector2(300,420)
    message_label.rect_size = Vector2(500,40)
    message_label.add_color_override("font_color",Color(1,1,1))
    hud.add_child(message_label)
    var help = Label.new()
    help.text = "WASD: Move   Shift: Run   Mouse: Look   E: Interact   Esc: Free mouse"
    help.rect_position = Vector2(12,520)
    help.add_color_override("font_color",Color(0.08,0.08,0.08))
    hud.add_child(help)

func _process(delta):
    elapsed += delta
    if elapsed >= 30.0:
        elapsed = 0.0
        _advance_time(10)
        hunger = max(0, hunger-1.2)
        energy = max(0, energy-0.7)
        happiness = max(0, happiness-0.25)
    if message_timer > 0:
        message_timer -= delta
    else:
        message_label.text = ""
    var near = _nearest_interactable()
    if near.size() > 0:
        prompt_label.text = "Press E: " + near.label
    else:
        prompt_label.text = ""
    status_label.text = "BANDA LIFE  |  Day %d  %02d:%02d\nMoney: Rs. %d\nHunger: %d%%   Energy: %d%%\nHappiness: %d%%" % [day,hour,minute,money,int(hunger),int(energy),int(happiness)]
    if Input.is_action_just_pressed("interact") and near.size() > 0:
        _interact(near)
    if hunger <= 0 or energy <= 0:
        status_label.text += "\nYou feel exhausted. Eat or rest!"

func _nearest_interactable():
    var best = {}
    var best_dist = 999999.0
    for item in interactables:
        var d = player.global_transform.origin.distance_to(item.pos)
        if d < 7.0 and d < best_dist:
            best = item
            best_dist = d
    return best

func _interact(item):
    var kind = item.kind
    if kind == "home":
        energy = min(100,energy+45)
        hunger = max(0,hunger-8)
        _advance_time(60)
        _say("You rested at home. Energy restored.")
    elif kind == "food":
        if money >= 30:
            money -= 30
            hunger = min(100,hunger+38)
            happiness = min(100,happiness+5)
            _advance_time(20)
            _say("Hot chai and samosa! Hunger restored. -Rs.30")
        else:
            _say("You need Rs.30 for snacks.")
    elif kind == "work":
        money += 100
        energy = max(0,energy-12)
        hunger = max(0,hunger-8)
        _advance_time(60)
        _say("You completed a small shift. +Rs.100")
    elif kind == "hospital":
        if money >= 50:
            money -= 50
            energy = min(100,energy+20)
            happiness = min(100,happiness+5)
            _say("You visited the clinic. -Rs.50")
        else:
            _say("Clinic visit costs Rs.50.")
    elif kind == "park":
        happiness = min(100,happiness+25)
        energy = min(100,energy+8)
        _advance_time(30)
        _say("A peaceful walk by Nawab Tank. Happiness up!")
    elif kind == "station":
        _advance_time(15)
        _say("Banda Railway Station. Where will your next journey take you?")
    elif kind == "school":
        happiness = min(100,happiness+8)
        _say("You learned something new at the town school.")
    else:
        _say("A place to explore in Banda.")

func _advance_time(minutes):
    minute += minutes
    while minute >= 60:
        minute -= 60
        hour += 1
    if hour >= 24:
        hour = 6
        day += 1

func _say(text):
    message_label.text = text
    message_timer = 3.5
