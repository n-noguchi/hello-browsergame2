from __future__ import annotations

import asyncio
import math
import random
import time
from dataclasses import dataclass, field

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()

ARENA_LIMIT = 34.0
MOVE_SPEED = 9.0
RUN_SPEED = 14.5
DASH_SPEED = 20.0
JUMP_SPEED = 12.5
GRAVITY = 30.0
ATTACK_RANGE = 4.1
ATTACK_ARC_DOT = 0.35
ATTACK_DAMAGE = 18
ULT_DAMAGE = 38
MAX_HP = 120
TICK_RATE = 30


@dataclass
class Player:
    sub: str
    name: str
    x: float
    z: float
    y: float = 0.0
    vy: float = 0.0
    yaw: float = 0.0
    hp: int = MAX_HP
    kills: int = 0
    deaths: int = 0
    last_attack: float = 0.0
    last_dash: float = 0.0
    last_ult: float = 0.0
    invuln_until: float = 0.0
    jump_requested: bool = False
    input: dict = field(default_factory=dict)

    def view(self) -> dict:
        return {
            "id": self.sub,
            "name": self.name,
            "x": round(self.x, 3),
            "y": round(self.y, 3),
            "z": round(self.z, 3),
            "yaw": round(self.yaw, 3),
            "hp": self.hp,
            "maxHp": MAX_HP,
            "kills": self.kills,
            "deaths": self.deaths,
            "invulnerable": time.monotonic() < self.invuln_until,
            "guarding": _is_guarding(self),
        }


class Arena:
    def __init__(self) -> None:
        self.players: dict[str, Player] = {}
        self.connections: dict[str, WebSocket] = {}
        self.effects: list[dict] = []
        self.lock = asyncio.Lock()
        self.loop_task: asyncio.Task | None = None

    def spawn_point(self) -> tuple[float, float]:
        angle = random.random() * math.tau
        radius = random.uniform(8, 24)
        return math.cos(angle) * radius, math.sin(angle) * radius

    def join(self, sub: str, name: str) -> Player:
        if sub not in self.players:
            x, z = self.spawn_point()
            self.players[sub] = Player(sub=sub, name=name, x=x, z=z)
        return self.players[sub]

    def snapshot(self, you: str) -> dict:
        return {
            "type": "state",
            "you": you,
            "players": [p.view() for p in self.players.values()],
            "effects": self.effects[-24:],
            "serverTime": time.time(),
        }


arena = Arena()


@router.websocket("/ws/arena")
async def arena_ws(websocket: WebSocket):
    await websocket.accept()
    session_data = websocket.scope.get("session") or {}
    user = session_data.get("user")
    if not user:
        await _safe_send(websocket, {"type": "error", "message": "not authenticated"})
        try:
            await websocket.close(code=4401)
        except Exception:  # noqa: BLE001
            pass
        return

    sub = user["sub"]
    name = user.get("name") or "Nameless"
    async with arena.lock:
        arena.join(sub, name)
        arena.connections[sub] = websocket
        if arena.loop_task is None or arena.loop_task.done():
            arena.loop_task = asyncio.create_task(_game_loop())
    await _safe_send(websocket, {"type": "welcome", "id": sub})

    try:
        while True:
            msg = await websocket.receive_json()
            await _handle_message(sub, msg)
    except WebSocketDisconnect:
        pass
    finally:
        async with arena.lock:
            arena.connections.pop(sub, None)


async def _handle_message(sub: str, msg: dict) -> None:
    async with arena.lock:
        player = arena.players.get(sub)
        if player is None:
            return
        mtype = msg.get("type")
        if mtype == "input":
            jump = bool(msg.get("jump"))
            if jump and not player.input.get("jump"):
                player.jump_requested = True
            player.input = {
                "forward": bool(msg.get("forward")),
                "back": bool(msg.get("back")),
                "left": bool(msg.get("left")),
                "right": bool(msg.get("right")),
                "dash": bool(msg.get("dash")),
                "jump": jump,
                "guard": bool(msg.get("guard")),
                "move_x": _clamp(float(msg.get("moveX", 0.0)), -1.0, 1.0),
                "move_z": _clamp(float(msg.get("moveZ", 0.0)), -1.0, 1.0),
                "yaw": float(msg.get("yaw", player.yaw)),
            }
        elif mtype == "attack":
            _attack(player, heavy=False)
        elif mtype == "ult":
            _attack(player, heavy=True)


async def _game_loop() -> None:
    last = time.monotonic()
    while True:
        await asyncio.sleep(1 / TICK_RATE)
        now = time.monotonic()
        dt = min(0.08, now - last)
        last = now
        async with arena.lock:
            _step(now, dt)
            snapshots = [
                (ws, arena.snapshot(sub))
                for sub, ws in list(arena.connections.items())
            ]
            if not arena.connections:
                break
        for ws, payload in snapshots:
            await _safe_send(ws, payload)


def _step(now: float, dt: float) -> None:
    arena.effects = [e for e in arena.effects if e["expires"] > now]
    for p in arena.players.values():
        if p.hp <= 0:
            continue
        if p.jump_requested and p.y <= 0.0:
            p.vy = JUMP_SPEED
            arena.effects.append(_effect("jump", p.x, p.z, p.sub, now, yaw=p.yaw))
        p.jump_requested = False

        if p.y > 0.0 or p.vy > 0.0:
            p.vy -= GRAVITY * dt
            p.y += p.vy * dt
            if p.y <= 0.0:
                p.y = 0.0
                p.vy = 0.0

        ix = float(p.input.get("move_x", 0.0))
        iz = float(p.input.get("move_z", 0.0))
        if not ix and not iz:
            ix = (1 if p.input.get("left") else 0) - (1 if p.input.get("right") else 0)
            iz = (1 if p.input.get("forward") else 0) - (1 if p.input.get("back") else 0)
        length = math.hypot(ix, iz)
        if length:
            ix /= length
            iz /= length
            if _is_guarding(p):
                p.yaw = float(p.input.get("yaw", p.yaw))
            else:
                p.yaw = math.atan2(ix, iz)
            speed = MOVE_SPEED
            running_forward = (
                p.input.get("dash")
                and p.input.get("forward")
                and not p.input.get("back")
            )
            if running_forward:
                speed = RUN_SPEED
            elif p.input.get("dash") and now - p.last_dash > 1.1:
                speed = DASH_SPEED
                p.last_dash = now
                arena.effects.append(_effect("dash", p.x, p.z, p.sub, now, yaw=p.yaw))
            p.x = max(-ARENA_LIMIT, min(ARENA_LIMIT, p.x + ix * speed * dt))
            p.z = max(-ARENA_LIMIT, min(ARENA_LIMIT, p.z + iz * speed * dt))


def _attack(attacker: Player, heavy: bool) -> None:
    now = time.monotonic()
    cooldown = 4.5 if heavy else 0.55
    attr = "last_ult" if heavy else "last_attack"
    if now - getattr(attacker, attr) < cooldown or attacker.hp <= 0:
        return
    setattr(attacker, attr, now)
    damage = ULT_DAMAGE if heavy else ATTACK_DAMAGE
    reach = ATTACK_RANGE + (1.8 if heavy else 0)
    facing = (math.sin(attacker.yaw), math.cos(attacker.yaw))
    arena.effects.append(_effect("ult" if heavy else "slash", attacker.x, attacker.z, attacker.sub, now, yaw=attacker.yaw))

    for target in arena.players.values():
        if target.sub == attacker.sub or target.hp <= 0 or now < target.invuln_until:
            continue
        dx = target.x - attacker.x
        dz = target.z - attacker.z
        dist = math.hypot(dx, dz)
        if dist > reach or dist <= 0.001:
            continue
        direction = (dx / dist, dz / dist)
        if direction[0] * facing[0] + direction[1] * facing[1] < ATTACK_ARC_DOT:
            continue
        if _blocks_with_front_guard(target, attacker):
            arena.effects.append(_effect("guard", target.x, target.z, target.sub, now, yaw=target.yaw))
            continue
        target.hp = max(0, target.hp - damage)
        arena.effects.append(_effect("hit", target.x, target.z, target.sub, now))
        if target.hp == 0:
            attacker.kills += 1
            target.deaths += 1
            _respawn(target, now)


def _respawn(player: Player, now: float) -> None:
    player.x, player.z = arena.spawn_point()
    player.y = 0.0
    player.vy = 0.0
    player.hp = MAX_HP
    player.invuln_until = now + 2.0
    player.jump_requested = False
    player.input = {}
    arena.effects.append(_effect("respawn", player.x, player.z, player.sub, now))


def _effect(kind: str, x: float, z: float, owner: str, now: float, yaw: float = 0.0) -> dict:
    return {
        "kind": kind,
        "x": round(x, 3),
        "z": round(z, 3),
        "yaw": round(yaw, 3),
        "owner": owner,
        "created": now,
        "expires": now + (0.75 if kind in ("ult", "respawn", "guard") else 0.32),
    }


async def _safe_send(websocket: WebSocket, payload: dict) -> None:
    try:
        await websocket.send_json(payload)
    except Exception:  # noqa: BLE001
        pass


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _is_guarding(player: Player) -> bool:
    return bool(
        player.input.get("guard")
        or (player.input.get("back") and not player.input.get("forward"))
    )


def _blocks_with_front_guard(target: Player, attacker: Player) -> bool:
    if not _is_guarding(target):
        return False
    dx = attacker.x - target.x
    dz = attacker.z - target.z
    dist = math.hypot(dx, dz)
    if dist <= 0.001:
        return False
    incoming = (dx / dist, dz / dist)
    facing = (math.sin(target.yaw), math.cos(target.yaw))
    return incoming[0] * facing[0] + incoming[1] * facing[1] >= 0.35
