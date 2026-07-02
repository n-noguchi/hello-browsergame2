import time

from app.ws import MOVE_SPEED, RUN_SPEED, Player, _attack, _step, arena


def test_attack_damages_target_in_front():
    arena.players.clear()
    attacker = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    target = Player(sub="b", name="Bob", x=0, z=3, yaw=3.14)
    arena.players = {"a": attacker, "b": target}

    _attack(attacker, heavy=False)

    assert target.hp == 102
    assert attacker.kills == 0


def test_lethal_hit_respawns_and_scores():
    arena.players.clear()
    attacker = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    target = Player(sub="b", name="Bob", x=0, z=3, yaw=3.14, hp=10)
    attacker.last_ult = time.monotonic() - 10
    arena.players = {"a": attacker, "b": target}

    _attack(attacker, heavy=True)

    assert attacker.kills == 1
    assert target.deaths == 1
    assert target.hp == 120
    assert target.invuln_until > time.monotonic()


def test_movement_direction_becomes_facing_direction():
    arena.players.clear()
    player = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    player.input = {"move_x": 1.0, "move_z": 0.0}
    arena.players = {"a": player}

    _step(time.monotonic(), 0.1)

    assert player.x > 0
    assert round(player.yaw, 3) == 1.571


def test_space_jump_moves_player_up_then_lands():
    arena.players.clear()
    player = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    player.jump_requested = True
    arena.players = {"a": player}

    _step(time.monotonic(), 0.1)

    assert player.y > 0
    assert player.vy > 0

    for _ in range(20):
        _step(time.monotonic(), 0.1)

    assert player.y == 0
    assert player.vy == 0


def test_shift_w_runs_faster_than_walk():
    arena.players.clear()
    walker = Player(sub="walk", name="Walker", x=0, z=0, yaw=0)
    runner = Player(sub="run", name="Runner", x=0, z=0, yaw=0)
    walker.input = {"move_x": 0.0, "move_z": 1.0, "forward": True}
    runner.input = {"move_x": 0.0, "move_z": 1.0, "forward": True, "dash": True}
    arena.players = {"walk": walker, "run": runner}

    _step(time.monotonic(), 0.1)

    assert round(walker.z, 2) == round(MOVE_SPEED * 0.1, 2)
    assert round(runner.z, 2) == round(RUN_SPEED * 0.1, 2)
    assert runner.z > walker.z


def test_backpedal_keeps_facing_direction():
    arena.players.clear()
    player = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    player.input = {"move_x": 0.0, "move_z": -1.0, "back": True, "guard": True, "yaw": 0.0}
    arena.players = {"a": player}

    _step(time.monotonic(), 0.1)

    assert player.z < 0
    assert player.yaw == 0


def test_backpedal_uses_sent_mouse_facing_direction():
    arena.players.clear()
    player = Player(sub="a", name="Alice", x=0, z=0, yaw=0)
    player.input = {
        "move_x": 0.0,
        "move_z": -1.0,
        "back": True,
        "guard": True,
        "yaw": 1.25,
    }
    arena.players = {"a": player}

    _step(time.monotonic(), 0.1)

    assert player.z < 0
    assert player.yaw == 1.25


def test_front_guard_blocks_incoming_front_damage():
    arena.players.clear()
    attacker = Player(sub="a", name="Attacker", x=0, z=3, yaw=3.14)
    target = Player(sub="b", name="Guard", x=0, z=0, yaw=0)
    target.input = {"back": True, "guard": True}
    arena.players = {"a": attacker, "b": target}

    _attack(attacker, heavy=False)

    assert target.hp == 120


def test_front_guard_does_not_block_back_attack():
    arena.players.clear()
    attacker = Player(sub="a", name="Attacker", x=0, z=-3, yaw=0)
    target = Player(sub="b", name="Guard", x=0, z=0, yaw=0)
    target.input = {"back": True, "guard": True}
    arena.players = {"a": attacker, "b": target}

    _attack(attacker, heavy=False)

    assert target.hp == 102
