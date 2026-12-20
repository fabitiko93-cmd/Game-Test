import assert from "node:assert/strict";
import { test } from "node:test";
import { Game } from "../docs/src/game.js";
import { World } from "../docs/src/world.js";
import { CoverMap } from "../docs/src/cover.js";
import { createPlayer, totalBleeding, updateCharacter, woundTreatmentOptions } from "../docs/src/character.js";
import { CombatSystem } from "../docs/src/combat.js";
import { StealthSystem } from "../docs/src/stealth.js";
import { createZombie, ZombieSystem, ZOMBIE_ATTACK } from "../docs/src/ai.js";
import { PlayerVisibility } from "../docs/src/player-visibility.js";
import { RETREAT_DISTANCE, RETREAT_SKILL } from "../docs/src/melee-attacks.js";
import { PLAYER_BODY_RADIUS } from "../docs/src/world-scale.js";
import { zombieBodyRadius } from "../docs/src/zombie-collision.js";
import { Navigator } from "../docs/src/navigation.js";
import { addItem, createItem, equipItem } from "../docs/src/inventory.js";
import { canInteract } from "../docs/src/interaction.js";
import { findPlayerPath, pathToPlayerInteraction, playerSegmentClear, playerPathLength, PLAYER_PATH_RULES } from "../docs/src/player-navigation.js";
import { pointSegmentDistance } from "../docs/src/collision.js";
import { behindTarget } from "../docs/src/perception.js";
import { InputController } from "../docs/src/input.js";
import { ZOMBIE_IDLE } from "../docs/src/zombie-idle.js";

function fixture(realWorld = false) {
  const world = new World();
  if (!realWorld) {
    world.objects = []; world.objectGrid.clear(); world.vehicleCollisionCells.clear(); world.vehicles = [];
    world.tiles = Array.from({ length: 48 }, () => Array(48).fill("grass"));
    world.coverMap = new CoverMap(world);
  }
  const game = Object.create(Game.prototype), navigator = new Navigator(), messages = [], opened = [];
  Object.assign(game, { world, player: createPlayer({ background: "citizen" }), zombies: [], navigator,
    stealth: new StealthSystem(), combat: new CombatSystem(), zombieSystem: new ZombieSystem(navigator),
    started: true, dead: false, paused: false, elapsed: 0, minutes: 500, mission: 1, stepTimer: 0,
    input: { keyboardMovement: () => ({ magnitude: 0 }) },
    renderer: { burst() {}, rejectDestination() {} }, random: () => .5,
    ui: { hasBlockingPanel: () => false, showMessage: text => messages.push(text), showToast: text => messages.push(text),
      refreshAll() {}, openContainerPanel: object => opened.push(object.id) },
    sound() {}, save() {} });
  return { game, world, messages, opened };
}
function runMovement(game, limit = 1500) {
  for (let i = 0; i < limit && game.player.navigation.path.length; i++) {
    game.elapsed += .05; game.updateMovement(.05); game.stealth.update(game, .05);
  }
  assert.equal(game.player.navigation.path.length, 0, "route must finish or report a block");
}
function assertRoute(world, start, path, allowDoors = false) {
  assert.ok(path.length);
  let previous = start;
  for (const point of path) {
    assert.ok(playerSegmentClear(world, previous, point, { allowDoors }), "every path segment respects the player's body");
    previous = point;
  }
}
function allCovered(world, start, path) {
  let previous = start;
  for (const point of path) {
    const steps = Math.max(1, Math.ceil(Math.hypot(point.x - previous.x, point.y - previous.y) / .025));
    for (let i = 0; i <= steps; i++) {
      const amount = i / steps;
      if (!world.coverMap.at({ x: previous.x + (point.x - previous.x) * amount,
        y: previous.y + (point.y - previous.y) * amount })) return false;
    }
    previous = point;
  }
  return true;
}

test("short taps keep exact sub-tile positions instead of snapping to the current tile center", () => {
  const { game } = fixture(), end = { x: 8.17, y: 36.19 };
  assert.equal(game.setDestination(end), true);
  assert.deepEqual(game.player.navigation.destination, end);
  runMovement(game);
  assert.ok(Math.hypot(game.player.x - end.x, game.player.y - end.y) < .003);
});

test("player routes pass a narrow usable gap between tree trunks", () => {
  const { game, world } = fixture();
  world.addObject("tree", 10, 9, { solid: true, cover: .7 });
  world.addObject("tree", 10, 10.5, { solid: true, cover: .7 });
  const start = { x: 9, y: 9.75 }, end = { x: 11, y: 9.75 };
  Object.assign(game.player, start, { stance: "sneak" });
  assert.equal(world.isWalkable(10, 10, .27), false);
  assert.equal(game.setDestination(end), true);
  assertRoute(world, start, game.player.navigation.path);
  runMovement(game);
  assert.ok(Math.hypot(game.player.x - end.x, game.player.y - end.y) < .003);
});

test("sneaking chooses a short continuous cover connection rather than crossing an open gap", () => {
  const { world } = fixture(), start = { x: 10, y: 10 }, end = { x: 13, y: 10 };
  for (const [x, y] of [[10, 10], [11.5, 11.2], [13, 10]]) world.addObject("bush", x, y, { cover: .74 });
  assert.equal(world.coverMap.at({ x: 11.5, y: 10 }), null);
  const path = findPlayerPath(world, start, end, { preferCover: true });
  assertRoute(world, start, path);
  assert.equal(allCovered(world, start, path), true);
  assert.ok(playerPathLength(start, path) <= 3 * PLAYER_PATH_RULES.coverDetour + PLAYER_PATH_RULES.coverAllowance);
});

test("cover preference does not send the player on an excessive detour", () => {
  const { world } = fixture(), start = { x: 10, y: 10 }, end = { x: 15, y: 10 };
  for (let y = 10; y <= 17; y++) {
    world.addObject("bush", 10, y, { cover: .74 }); world.addObject("bush", 15, y, { cover: .74 });
  }
  for (let x = 11; x < 15; x++) world.addObject("bush", x, 17, { cover: .74 });
  const path = findPlayerPath(world, start, end, { preferCover: true });
  assert.ok(playerPathLength(start, path) <= 5 * PLAYER_PATH_RULES.coverDetour + PLAYER_PATH_RULES.coverAllowance);
});

test("vehicle corner shortcuts are rejected even when both endpoints are free", () => {
  for (const orientation of ["x", "y"]) {
    const { world } = fixture();
    world.addObject("car", 10, 10, { orientation, solid: true });
    const flip = point => orientation === "x" ? point : { x: point.y, y: point.x };
    const radius = PLAYER_PATH_RULES.radius;
    const a = flip({ x: 10.87, y: 10.47 + radius + .03 }), b = flip({ x: 10.86 + radius + .03, y: 10.48 });
    assert.ok(world.isWalkable(a.x, a.y, radius)); assert.ok(world.isWalkable(b.x, b.y, radius));
    assert.equal(playerSegmentClear(world, a, b), false);
    assertRoute(world, a, findPlayerPath(world, a, b));
  }
});

test("real-world hunting car and cabinet can be reached and opened through an automatic door", () => {
  for (const name of ["ALTES JAGDFAHRZEUG", "KÜCHENSCHRANK"]) {
    const { game, world, messages, opened } = fixture(true);
    game.player.stance = "sneak";
    const object = world.objects.find(entry => entry.name === name);
    const path = pathToPlayerInteraction(world, game.player, object, { allowDoors: true, preferCover: true });
    assertRoute(world, game.player, path, true);
    game.queueInteraction(object); runMovement(game);
    assert.ok(canInteract(world, game.player, object));
    assert.deepEqual(opened, [object.id]);
    assert.equal(messages.some(message => message.includes("blockiert")), false);
  }
});

test("loot cannot be reached through a wall or a closed intervening door", () => {
  const { world } = fixture();
  const door = world.addObject("door", 10, 10, { solid: true, closed: true });
  const loot = world.addObject("groundloot", 10, 10.5, { interactable: true, items: [] });
  const player = { x: 10, y: 9.3 };
  assert.equal(canInteract(world, player, loot), false);
  door.closed = false; door.solid = false; world.touchSight();
  assert.equal(canInteract(world,player,loot),false,'an open door does not extend physical reach');
  player.y=10.3;
  assert.equal(canInteract(world, player, loot), true);
});

function executionFixture(targetY = 11.15) {
  const { game, world, messages } = fixture();
  Object.assign(game.player, { x: 10, y: 10, stance: "sneak" });
  world.addObject("bush", 10, 10, { cover: .74 });
  const knife = createItem("kitchen_knife"); addItem(game.player, knife); equipItem(game.player, knife.id);
  const target = createZombie(10, targetY);
  Object.assign(target, { facingX: 0, facingY: 1, state: "search", sightMemory: { visible: false } });
  game.zombies.push(target); game.combat.selectTarget(game, target); game.stealth.refresh(game);
  return { game, world, target, messages };
}

function beginSwing(game) {
  game.player.combat.enabled = true;
  game.primaryAction();
  const attack = game.combat.activeMelee(game);
  assert.ok(attack);
  return attack;
}

function meleeDuel(background = "citizen") {
  const { game, world } = fixture();
  game.player = createPlayer({ background });
  Object.assign(game.player, { x: 10, y: 10 });
  const hammer = createItem("claw_hammer");
  addItem(game.player, hammer); equipItem(game.player, hammer.id);
  const target = createZombie(10, 10.76);
  Object.assign(target, { state: "chase", stateTimer: 1.1, awareness: 1, facingX: 0, facingY: -1 });
  game.zombies.push(target);
  Object.assign(game, { aiAccumulator: 0, lastAiResult: {}, playerVisibility: new PlayerVisibility(),
    migrationTimer: 90, autosaveTick: 0 });
  game.playerVisibility.update(game.player);
  game.combat.selectTarget(game, target);
  game.player.combat.enabled = true;
  game.zombieSystem.updateAttack(target, game, 1);
  return { game, world, target };
}

function advanceTo(game, time, fps = 60) {
  while (game.elapsed < time - 1e-8) game.update(Math.min(1 / fps, time - game.elapsed));
}

// Keep the opponent still so that only player commands can close the gap.
function meleeTarget(y = 10.6) {
  const { game, target } = meleeDuel();
  game.combat.end(game);
  Object.assign(target, { y, hp: 300, maxHp: 300, attack: null, attackWindup: 0 });
  game.zombieSystem.update = () => ({ nearbyUndetected: false });
  const pointAt = enemy => {
    game.renderer.pick = () => enemy ? { kind: "zombie", id: enemy.id, ref: enemy } : null;
  };
  game.renderer.screenToWorld = (x, y) => ({ x, y });
  pointAt(target);
  return { game, target, pointAt, player: game.player };
}

test("warmode and single selection are passive, double tap waits for the player's own approach", () => {
  const { game, player, target, pointAt } = meleeTarget(13);
  game.combat.toggle(game);
  assert.equal(player.combat.targetId, null);
  game.tapWorld(1, 1);
  assert.equal(player.combat.targetId, target.id);
  target.y = 10.65;
  advanceTo(game, .25);
  assert.equal(player.combat.meleeAttack, null);
  target.y = 13;
  game.doubleTapWorld(1, 1);
  advanceTo(game, 2);
  assert.equal(player.y, 10);
  assert.equal(player.combat.meleeAttack, null);
  assert.equal(player.stamina, 100);
  assert.equal(game.world.noises.filter(noise => noise.type === "melee").length, 0);
  pointAt(null);
  game.tapWorld(10, 12.35);
  while (game.elapsed < 6 && !player.combat.meleeAttack) game.update(.05);
  assert.ok(player.combat.meleeAttack);
  assert.ok(target.y - player.y <= 1.05);
  assert.ok(player.moving, "the attack starts while closing, without waiting for the manual movement timer");
  assert.deepEqual(player.navigation.destination, { x: 10, y: 12.35 });
  advanceTo(game, 7);
  assert.ok(Math.abs(player.y - 12.35) < .003);
  assert.ok(target.hp < 300);
  target.y = 17;
  const count = player.combat.meleeAttack.sequence;
  advanceTo(game, 10);
  assert.equal(player.combat.meleeAttack.sequence, count);
  assert.ok(Math.abs(player.y - 12.35) < .003);
  assert.equal(player.navigation.path.length, 0);
  target.y = 13;
  game.update(.05);
  assert.equal(player.combat.meleeAttack.sequence, count + 1);
});

test("one order repeats on the weapon clock, and a double tap cannot skip recovery or spend twice", () => {
  for (const fps of [15, 20, 60]) {
    const { game, player, target } = meleeTarget();
    game.doubleTapWorld(1, 1);
    const first = player.combat.meleeAttack;
    game.doubleTapWorld(1, 1);
    assert.equal(player.combat.meleeAttack, first);
    assert.equal(player.stamina, 95.5);
    advanceTo(game, 2.3, fps);
    assert.equal(player.combat.meleeAttack.sequence, 3);
    assert.ok(Math.abs(player.combat.meleeAttack.startedAt - 2.16) < 1e-7);
    assert.equal(target.hp, 300 - 56);
    game.primaryAction();
    assert.equal(player.combat.meleeOrder, null);
    assert.equal(player.combat.targetId, target.id);
    advanceTo(game, 4, fps);
    assert.equal(target.hp, 300 - 56);
    game.primaryAction();
    assert.equal(player.combat.meleeAttack.sequence, 4);
    game.combat.toggle(game);
    advanceTo(game, 6, fps);
    assert.equal(player.combat.meleeOrder, null);
    assert.equal(target.hp, 300 - 56);
  }
});

test("a blocked line and exhaustion defer the order without a swing, a wall at contact still spoils the hit", () => {
  const { game, player, target } = meleeTarget();
  let clear = false;
  game.world.hasLineOfSight = () => clear;
  game.doubleTapWorld(1, 1);
  advanceTo(game, .5);
  assert.equal(player.combat.meleeAttack, null);
  assert.equal(player.stamina, 100);
  clear = true;
  player.stamina = 0;
  advanceTo(game, .7);
  assert.equal(player.combat.meleeAttack, null);
  advanceTo(game, 1);
  assert.ok(player.combat.meleeAttack);
  clear = false;
  advanceTo(game, 3);
  assert.equal(target.hp, 300);
  assert.equal(player.combat.meleeAttack.sequence, 1);
  assert.equal(player.combat.meleeAttack.nextContact, 1);
});

test("a pursuing zombie reaches a stationary boxer and takes both separate hits of each one-two", () => {
  for (const fps of [15, 20, 60]) {
    const { game, target } = meleeDuel();
    const player = game.player;
    player.equipment.mainHand = null;
    Object.assign(target, { y: 13, attack: null, attackWindup: 0, attackCooldown: 0,
      sightMemory: { visible: true, recognition: 1 }, lastSeen: { x: 10, y: 10 }, target: { x: 10, y: 10 } });
    game.random = () => .86;
    const hp = target.hp;
    game.primaryAction();
    const hits = [];
    for (let frame = 0; frame < 8 * fps && hits.length < 4; frame++) {
      const before = target.hp;
      game.update(1 / fps);
      if (target.hp < before) hits.push([player.combat.meleeAttack.sequence, before - target.hp]);
      assert.equal(player.x, 10);
      assert.equal(player.y, 10);
    }
    assert.deepEqual(hits, [[1, 5], [1, 5], [2, 5], [2, 5]], fps + " FPS");
    assert.equal(target.hp, hp - 20);
  }
});

test("a jab leaves the target in place, but the cross still misses if the target steps out", () => {
  for (const moves of [true, false]) {
    const { game, target, player } = meleeTarget(10.85);
    player.equipment.mainHand = null;
    game.doubleTapWorld(1, 1);
    advanceTo(game, .2);
    assert.equal(target.hp, 295);
    assert.equal(target.y, 10.85);
    assert.ok(target.hitKick > 0);
    if (moves) target.y = 11;
    advanceTo(game, .6);
    assert.equal(target.hp, moves ? 295 : 290);
    assert.ok(Math.abs(target.y - (moves ? 11 : 10.97)) < 1e-6);
  }
});

test("walking away defers a new attack, stopping resumes it, and sprinting disengages for good", () => {
  const { game, target, player, pointAt } = meleeTarget(11.25);
  game.doubleTapWorld(1, 1);
  pointAt(null);
  game.tapWorld(10, 9.7);
  target.y = 10.55;
  game.update(.05);
  assert.ok(player.y < 10 && player.facingY > .99);
  assert.equal(player.combat.meleeAttack, null);
  advanceTo(game, .8);
  assert.ok(player.combat.meleeAttack);
  game.doubleTapWorld(10, 8);
  advanceTo(game, 3);
  assert.equal(player.combat.meleeOrder, null);
  target.y = player.y + .6;
  advanceTo(game, 5);
  assert.equal(player.combat.meleeAttack.sequence, 1);
});

test("selection, retargeting and target death never redirect a pending contact to a bystander", () => {
  const { game, player, target, pointAt } = meleeTarget();
  const next = createZombie(10.6, 10), other = createZombie(10, 9.4);
  game.zombies.push(next, other);
  game.doubleTapWorld(1, 1);
  advanceTo(game, .35);
  pointAt(next);
  game.tapWorld(1, 1);
  assert.equal(player.combat.meleeOrder, null);
  assert.equal(player.combat.meleeAttack.cancelled, true);
  game.doubleTapWorld(1, 1);
  assert.equal(player.combat.meleeOrder.targetId, next.id);
  assert.equal(player.combat.meleeAttack.sequence, 1);
  next.hp = 1;
  advanceTo(game, 4);
  assert.equal(next.removed, true);
  assert.equal(target.hp, 300);
  assert.equal(other.hp, other.maxHp);
  assert.equal(player.combat.targetId, null);
  assert.equal(player.combat.meleeOrder, null);
  assert.equal(player.combat.enabled, false);
});

test("a waiting order is cleared by a menu, weapon change, lost target or keyboard sprint", () => {
  for (const action of ["menu", "swap", "lost", "sprint"]) {
    const { game, target, player } = meleeTarget(12);
    game.doubleTapWorld(1, 1);
    if (action === "menu") game.ui.hasBlockingPanel = () => true;
    if (action === "swap") player.equipment.mainHand = null;
    if (action === "lost") target.y = 30;
    if (action === "sprint") game.input.keyboardMovement = () => ({ magnitude: 1, x: 1, y: 0, run: true });
    game.update(.05);
    assert.equal(player.combat.meleeOrder, null, action);
    game.ui.hasBlockingPanel = () => false;
    game.input.keyboardMovement = () => ({ magnitude: 0 });
    target.y = 10.55;
    advanceTo(game, 2);
    assert.equal(target.hp, 300, action);
  }
});

test("guard applies only against the ordered frontal attacker after release, and never moves the player", () => {
  const { game, player, target } = meleeTarget();
  player.skills.blunt = 100;
  game.random = () => .20;
  game.doubleTapWorld(1, 1);
  assert.equal(game.combat.tryGuard(game, target), false);
  advanceTo(game, .7);
  assert.equal(game.combat.tryGuard(game, { ...target, id: "another" }), false);
  player.facingY = -1;
  assert.equal(game.combat.tryGuard(game, target), false);
  player.facingY = 1;
  for (const [skill, stamina, pain] of [[7, 100, 0], [100, 10, 0], [100, 100, 60]]) {
    player.skills.blunt = skill;
    Object.assign(player, { stamina, pain });
    assert.equal(game.combat.tryGuard(game, target), false);
  }
  Object.assign(player, { stamina: 100, pain: 0 });
  game.onZombieAttack(target);
  assert.deepEqual([player.x, player.y, player.hp, player.wounds.length], [10, 10, 100, 0]);
  assert.equal(player.navigation.path.length, 0);
});

test("hammer contact and zombie contact follow the same clock at 15, 20 and 60 FPS", () => {
  for (const fps of [15, 20, 60]) {
    for (const [background, attackAt, order] of [
      ["citizen", .30, ["zombie", "hammer"]],
      ["handyman", .30, ["hammer"]],
      ["citizen", .25, ["zombie", "hammer"]],
    ]) {
      const { game, target } = meleeDuel(background);
      const events = [];
      game.onZombieAttack = () => events.push(["zombie", game.elapsed]);
      const damageZombie = game.combat.damageZombie.bind(game.combat);
      game.combat.damageZombie = (...args) => { events.push(["hammer", game.elapsed]); damageZombie(...args); };
      game.random = () => .999;
      advanceTo(game, attackAt, fps);
      assert.equal(game.combat.activeMelee(game), null);
      assert.equal(game.player.y, 10, "selecting a target does not advance the player");
      const stamina = game.player.stamina, skill = game.player.skills.blunt, hp = target.hp;
      const attack = beginSwing(game);
      assert.equal(game.player.stamina, stamina - 4.5);
      advanceTo(game, 1, fps);
      assert.deepEqual(events.map(event => event[0]), order, `${background} at ${fps} FPS`);
      for (const [actor, time] of events) {
        assert.ok(Math.abs(time - (actor === "zombie" ? ZOMBIE_ATTACK.windup : attackAt + attack.contacts[0])) < 1e-7);
      }
      assert.equal(target.hp, hp - 28);
      assert.ok(game.player.skills.blunt > skill + 1.5);
      assert.equal(game.combat.canRetreat(game), background === "handyman");
    }
  }
});

test("walking during windup keeps the hit while an early sprint aborts and escapes the zombie arc", () => {
  const walking = meleeDuel(), { game, target } = walking;
  const attack = beginSwing(game), hp = target.hp;
  assert.ok(game.setDestination({ x: 9.55, y: 10 }));
  advanceTo(game, .2);
  assert.ok(game.player.x < 10);
  assert.ok(game.player.facingY > .85, "the player keeps looking toward the selected zombie");
  advanceTo(game, .51);
  assert.equal(attack.cancelled, false);
  assert.equal(target.hp, hp - 28);

  const sprint = meleeDuel(), sprintGame = sprint.game;
  const cancelled = beginSwing(sprintGame);
  const initialHp = sprintGame.player.hp, zombieHp = sprint.target.hp;
  assert.ok(sprintGame.setDestination({ x: 10, y: 8 }, { run: true }));
  advanceTo(sprintGame, .8);
  assert.equal(cancelled.cancelled, true);
  assert.equal(sprintGame.player.running, true);
  assert.equal(sprintGame.player.hp, initialHp);
  assert.equal(sprint.target.hp, zombieHp);
});

test("an earned retreat is one collision-limited step and a new ground command supersedes it", () => {
  for (const mode of ["open", "wall", "zombie", "manual"]) {
    const { game, world } = meleeDuel("handyman");
    assert.equal(game.combat.canRetreat(game), false, "skill 29 does not grant a queued retreat");
    game.player.skills.blunt = RETREAT_SKILL;
    const attack = beginSwing(game);
    assert.equal(game.combat.queueRetreat(game).ok, true);
    if (mode === "wall") world.addObject("wall", 10, 9.66, { solid: true, footprint: { x: .6, y: .04 } });
    const other = mode === "zombie" ? createZombie(10, 9.55) : null;
    if (other) {
      Object.assign(other, { state: "suspicious", awareness: .4, stateTimer: 5 });
      game.zombies.push(other);
    }
    advanceTo(game, attack.releaseAt - .02);
    assert.equal(game.player.y, 10);
    if (mode === "manual") assert.ok(game.setDestination({ x: 9.7, y: 10 }));
    advanceTo(game, 1.25);
    const travelled = 10 - game.player.y;
    assert.equal(game.player.combat.retreat, null);
    if (mode === "open") assert.ok(Math.abs(travelled - RETREAT_DISTANCE) < 1e-6);
    if (mode === "manual") assert.ok(travelled < 1e-6 && game.player.x < 10);
    if (mode === "wall") assert.ok(travelled > 0 && travelled < RETREAT_DISTANCE && world.isWalkable(10, game.player.y, PLAYER_BODY_RADIUS));
    if (other) assert.ok(travelled < RETREAT_DISTANCE
      && Math.hypot(other.x - game.player.x, other.y - game.player.y) >= PLAYER_BODY_RADIUS + zombieBodyRadius(other) - 1e-6);
  }
});

test("the ready execution kills immediately at the advertised range and cancels a pending normal swing", () => {
  const { game, target } = executionFixture(11);
  const attack = beginSwing(game);
  target.y = 11.15; // Inside execution reach, outside normal knife reach.
  const context = game.stealth.executionContext(game), hp = game.player.hp;
  assert.equal(context.label, "AUSSCHALTEN"); assert.equal(context.ready, true);
  game.executeAction();
  assert.equal(target.removed, true);
  assert.equal(game.player.combat.enabled, false); assert.equal(attack.cancelled, true);
  game.combat.update(game, .1); game.zombieSystem.update(game, .1);
  assert.equal(game.player.hp, hp);
});

test("execution approach can be cancelled by a new manual destination", () => {
  const { game, world, target } = executionFixture(11);
  const attack = beginSwing(game);
  world.addObject("bush", 10, 8.5, { cover: .74 }); game.player.y = 8.5; game.stealth.refresh(game);
  assert.equal(game.stealth.executionContext(game).label, "ANSCHLEICHEN");
  assert.equal(game.stealth.executionAction(game), true);
  assert.equal(attack.cancelled, true);
  assert.equal(game.player.navigation.source, "execution");
  game.setDestination({ x: 9, y: 8.5 });
  assert.equal(game.player.stealthState.execution, null);
  runMovement(game);
  assert.equal(target.removed, false);
});

function executionTick(game, ai = false) {
  game.elapsed += .05; game.world.update(.05);
  game.updateMovement(.05); game.combat.update(game, .05); game.stealth.update(game, .05);
  if (ai) game.zombieSystem.update(game, .05);
}

test("automatic execution completes its covered approach before the zombie can attack", () => {
  const { game, world, target } = executionFixture(), hp = game.player.hp;
  world.addObject("bush", 10, 8.5, { cover: .74 }); game.player.y = 8.5;
  target.stateTimer = 100; target.stateTime = 0; game.stealth.refresh(game);
  assert.equal(game.stealth.executionAction(game), true);
  for (let i = 0; i < 100 && !target.removed; i++) executionTick(game, true);
  assert.equal(target.removed, true);
  assert.equal(game.player.hp, hp); assert.equal(game.player.combat.enabled, false);
  assert.equal(game.player.navigation.path.length, 0); assert.equal(game.player.stealthState.execution, null);
});

test("automatic approach stays put when reaching the target's back would lose hide", () => {
  const { game, target, messages } = executionFixture(), start = { x: game.player.x, y: game.player.y };
  target.y = 10.8; target.facingY = -1;
  game.setDestination({ x: 9, y: 10 });
  const attack = beginSwing(game);
  assert.equal(game.stealth.executionAction(game), false);
  assert.equal(game.player.navigation.path.length, 0); assert.equal(game.player.stealthState.execution, null);
  assert.equal(game.player.combat.enabled, false); assert.equal(attack.cancelled, true);
  assert.deepEqual({ x: game.player.x, y: game.player.y }, start);
  assert.ok(messages.some(message => message.includes("WEG")));
});

test("a covered approach circles a nearby target and completes instead of crossing its body", () => {
  const { game, world, target } = executionFixture();
  target.y = 10.3; target.facingY = -1;
  assert.equal(game.stealth.executionAction(game), true);
  const path = game.player.navigation.path, start = { x: game.player.x, y: game.player.y };
  assert.equal(allCovered(world, start, path), true);
  let previous = start;
  for (const point of path) {
    assert.ok(pointSegmentDistance(target, previous, point) >= .3 - .00001);
    previous = point;
  }
  for (let i = 0; i < 100 && !target.removed; i++) executionTick(game);
  assert.equal(target.removed, true);
});

test("turning the target stops an obsolete approach before walking to its old rear position", () => {
  const { game, world, target, messages } = executionFixture();
  world.addObject("bush", 10, 8.5, { cover: .74 }); game.player.y = 8.5; game.stealth.refresh(game);
  assert.equal(game.stealth.executionAction(game), true);
  for (let i = 0; i < 5; i++) executionTick(game);
  target.facingY = -1;
  for (let i = 0; i < 30; i++) executionTick(game);
  assert.equal(target.removed, false); assert.equal(game.player.stealthState.hidden, true);
  assert.ok(game.player.y < 9.2, "do not finish the stale route before replanning");
  assert.equal(game.player.stealthState.execution, null); assert.equal(game.player.navigation.path.length, 0);
  assert.ok(messages.some(message => message.includes("WEG")));
});

test("the active openfield perk permits a complete execution approach outside cover", () => {
  const { game, target } = executionFixture();
  target.y = 10.8; target.facingY = -1;
  game.player.perks = { openfieldStealth: true };
  assert.equal(game.stealth.activateOpenfield(game), true);
  assert.equal(game.stealth.executionAction(game), true);
  for (let i = 0; i < 100 && !target.removed; i++) executionTick(game);
  assert.equal(target.removed, true);
  assert.equal(game.player.stealthState.openfieldRemaining, 0);
});

test("an expiring openfield perk does not start a route it cannot conceal", () => {
  const { game, target } = executionFixture();
  target.y = 10.8; target.facingY = -1;
  game.player.perks = { openfieldStealth: true }; game.stealth.activateOpenfield(game);
  game.player.stealthState.openfieldRemaining = .15;
  assert.equal(game.stealth.executionAction(game), false);
  assert.equal(game.player.navigation.path.length, 0);
});

test("an approach follows a walking zombie to its current rear and finishes", () => {
  const { game, world, target } = executionFixture();
  for (const y of [8.5, 10, 11.5, 13, 14.5]) world.addObject("bush", 10, y, { cover: .74 });
  game.player.y = 8.5; game.stealth.refresh(game);
  assert.equal(game.stealth.executionAction(game), true);
  for (let i = 0; i < 200 && !target.removed; i++) {
    target.y += ZOMBIE_IDLE.speed * .05;
    executionTick(game);
  }
  assert.equal(target.removed, true);
  assert.equal(game.player.stealthState.execution, null); assert.equal(game.player.navigation.path.length, 0);
});

test("execution rear checks preserve a horizontal facing vector's zero component", () => {
  const target = { x: 10, y: 10, facingX: 1, facingY: 0 };
  assert.equal(behindTarget({ x: 10, y: 9 }, target), false, "a side position is not behind");
  assert.equal(behindTarget({ x: 9, y: 10.7 }, target), true);
});

function withExecutionButton(game, target, run) {
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  const listeners = {}, element = { disabled: false, dataset: { executionAction: "execute", executionTarget: target.id },
    addEventListener: (name, callback) => { listeners[name] = callback; } };
  const canvas = { addEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  let cancelled = 0;
  globalThis.window = { addEventListener() {}, setTimeout: () => 1, clearTimeout: () => cancelled++ };
  globalThis.document = { getElementById: id => id === "execute-button" ? element : null };
  try {
    const input = new InputController(canvas); input.enabled = true;
    let prevented = 0, stopped = 0, executed = 0;
    input.callbacks.execute = command => { executed++; game.executeAction(command); };
    const press = () => listeners.pointerdown({ preventDefault: () => prevented++, stopPropagation: () => stopped++ });
    run({ input, element, press, counts: () => ({ prevented, stopped, executed, cancelled }) });
  } finally {
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
  }
}

test("the real HUD pointer handler executes once and cancels an older held movement", () => {
  const { game, target } = executionFixture();
  withExecutionButton(game, target, ({ input, press, counts }) => {
    let worldMoves = 0, worldTaps = 0;
    input.callbacks.holdStart = () => game.setDestination({ x: 9, y: 10 }, { guided: true });
    input.callbacks.holdMove = () => { worldMoves++; game.setDestination({ x: 7, y: 10 }); };
    input.callbacks.holdEnd = () => game.endGuidedMovement();
    input.callbacks.tap = () => worldTaps++;
    const finger = { pointerId: 1, pointerType: "touch", button: 0, clientX: 300, clientY: 200, preventDefault() {} };
    input.pointerDown(finger); input.beginHold(1); input.lastTap.time = performance.now();
    press(); input.pointerMove({ ...finger, clientX: 440 }); input.pointerUp(finger);
    assert.equal(counts().executed, 1); assert.equal(counts().prevented, 1); assert.equal(counts().stopped, 1);
    assert.equal(target.removed, true); assert.equal(game.player.navigation.path.length, 0);
    assert.equal(worldMoves, 0); assert.equal(worldTaps, 0); assert.equal(input.lastTap.time, 0);
  });
});

test("a displayed AUSSCHALTEN command never downgrades into walking after a target turns", () => {
  const { game, target, messages } = executionFixture();
  withExecutionButton(game, target, ({ press }) => {
    game.setDestination({ x: 9, y: 10 }); target.facingY = -1;
    press();
    assert.equal(target.removed, false); assert.equal(game.player.navigation.path.length, 0);
    assert.equal(game.player.stealthState.execution, null); assert.equal(game.player.combat.enabled, false);
    assert.ok(messages.at(-1).includes("HINTER DAS ZIEL"));
  });
});

test("disabled HUD controls and a stale target never issue a movement or attack", () => {
  const { game, target } = executionFixture();
  withExecutionButton(game, target, ({ element, press, counts }) => {
    element.disabled = true; press(); assert.equal(counts().executed, 0);
    element.disabled = false;
    const next = createZombie(10, 11); game.zombies.push(next); game.combat.selectTarget(game, next);
    press(); assert.equal(target.removed, false); assert.equal(next.removed, false);
    assert.equal(game.player.navigation.path.length, 0); assert.equal(game.player.combat.enabled, false);
  });
});

test("the cross can hit after a missed jab and is cancelled when the player equips a weapon", () => {
  for (const equipBetweenStrikes of [false, true]) {
    const { game, messages } = fixture();
    Object.assign(game.player, { x: 10, y: 10 });
    const target = createZombie(10, 10.8);
    target.state = "chase";
    game.zombies.push(target);
    Object.assign(game.player.combat, { enabled: true, targetId: target.id });
    const initialHp = target.hp;
    const attack = beginSwing(game);
    target.y = 10.95; // Out of reach after windup, before the jab.
    game.elapsed = .2;
    game.combat.update(game, .2);
    assert.equal(target.hp, initialHp);
    assert.ok(messages.includes("HIEB GEHT INS LEERE"));
    target.y = 10.6;
    if (equipBetweenStrikes) {
      const knife = createItem("kitchen_knife");
      addItem(game.player, knife);
      equipItem(game.player, knife.id);
    }
    game.elapsed = .6;
    game.combat.update(game, .4);
    assert.equal(attack.cancelled, equipBetweenStrikes);
    assert.equal(attack.nextContact, equipBetweenStrikes ? 1 : 2);
    assert.equal(target.hp < initialHp, !equipBetweenStrikes);
  }
});

test("combat ends on a kill or lost pursuit and does not attack a later selected zombie", () => {
  const { game, target } = executionFixture(11);
  const attack = beginSwing(game);
  game.killZombie(target);
  assert.equal(game.player.combat.enabled, false); assert.equal(attack.cancelled, true);
  const next = createZombie(10, 10.8); game.zombies.push(next); game.combat.selectTarget(game, next);
  game.combat.update(game, .2);
  assert.equal(game.combat.activeMelee(game), null);
  next.state = "chase"; game.player.combat.enabled = true; game.player.combat.hadPursuit = false;
  game.combat.update(game, .01);
  next.state = "search"; next.sightMemory = { visible: false };
  game.combat.update(game, .05);
  assert.equal(game.player.combat.enabled, false); assert.equal(game.combat.activeMelee(game), null);
});

test("arriving at a manual retreat does not restart a normal attack before perception catches up", () => {
  const { game, target } = executionFixture();
  target.state = "chase"; target.sightMemory = { visible: true }; game.player.combat.enabled = true;
  game.setDestination({ x: 9.85, y: 10 }); runMovement(game);
  game.combat.update(game, .01);
  assert.equal(game.combat.activeMelee(game), null);
  target.state = "search"; target.sightMemory.visible = false;
  game.combat.update(game, .01);
  assert.equal(game.player.combat.enabled, false);
});

test("clean dressings stop only their wound, including old saved dressings", () => {
  const { game } = fixture();
  game.player.wounds = [{ id: "old", type: "laceration", bleed: .065, ageMinutes: 0, bandaged: true },
    { id: "open", type: "scratch", bleed: .026, ageMinutes: 0, bandaged: false }];
  assert.equal(totalBleeding(game.player), .026);
  addItem(game.player, createItem("bandage", 2));
  game.ui.hasBlockingPanel = () => true;
  const hp = game.player.hp; game.treatWound("open", "bandage");
  assert.equal(game.player.bleeding, 0);
  assert.equal(game.player.inventory.find(item => item.type === "bandage").count, 1);
  const result = updateCharacter(game.player, 10, 0, 500);
  assert.equal(result.bleeding, 0); assert.equal(game.player.hp, hp);
  game.treatWound("open", "bandage");
  assert.equal(game.player.inventory.find(item => item.type === "bandage").count, 1);
});

test("an improvised dressing can be replaced without consuming material for stale wound IDs", () => {
  const { game } = fixture();
  game.player.wounds = [{ id: "wound", type: "laceration", bleed: .065, ageMinutes: 0, bandaged: false }];
  addItem(game.player, createItem("cloth")); addItem(game.player, createItem("bandage"));
  game.treatWound("wound", "cloth");
  assert.ok(game.player.bleeding > 0);
  assert.ok(woundTreatmentOptions(game.player, game.player.wounds[0]).some(option => option.type === "bandage"));
  game.treatWound("missing", "bandage");
  assert.ok(game.player.inventory.some(item => item.type === "bandage"));
  game.treatWound("wound", "bandage");
  assert.equal(game.player.bleeding, 0); assert.equal(game.player.wounds[0].bandageType, "bandage");
  assert.equal(game.player.inventory.some(item => item.type === "bandage"), false);
});

test("loading an existing save clears stale attack intent and recalculates clean dressing effects", () => {
  const { game, target } = executionFixture(11);
  beginSwing(game);
  game.player.wounds = [{ id: "saved", type: "scratch", ageMinutes: 0, bleed: .026, bandaged: true }];
  game.player.bleeding = .026 * .08;
  const saved = game.serialize(); game.saveStore = { read: () => structuredClone(saved) };
  assert.equal("meleeOrder" in saved.player.combat, false);
  assert.equal(game.load(), true);
  assert.equal(game.player.combat.meleeOrder, null);
  assert.equal(game.player.combat.enabled, false); assert.equal(game.player.combat.meleeAttack, null);
  assert.equal(game.player.combat.targetId, target.id);
  assert.equal(game.player.bleeding, 0); assert.equal(game.player.wounds[0].id, "saved");
});
