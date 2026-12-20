
function worldHit(game,x,y){
  const hits=game.renderer.pickCandidates?.(x,y)||[game.renderer.pick(x,y)].filter(Boolean);
  if(hits[0]?.kind==='object'&&hits.filter(hit=>hit.kind==='object').length>1&&game.ui.showObjectChoices){
    game.ui.showObjectChoices(hits.filter(hit=>hit.kind==='object'),game);return {kind:'choices'};
  }
  return hits[0];
}

export function tapWorld(game, x, y) {
  if (!game.canAct() || game.input.cameraFree) return;
  const hit = worldHit(game, x, y);
  if(hit?.kind==="choices")return;
  if (hit?.kind === "zombie") {
    if (!game.combat.selectTarget(game, hit.ref)) return;
    if (!game.player.combat.meleeOrder) game.ui.showMessage("Ziel gewählt · Doppeltipp zum Kämpfen", 1.4);
    return;
  }
  if (hit?.kind === "object") {
    if (game.renderer.selectedId === hit.id) {
      game.queueInteraction(hit.ref);
      return;
    }
    game.combat.selectTarget(game, null);
    game.renderer.selectedId = hit.id;
    game.ui.showMessage(hit.ref.name || "Objekt gewählt", 1.1);
    return;
  }
  game.renderer.selectedId = game.player.combat.enabled ? game.player.combat.targetId : null;
  if (!game.player.combat.enabled) game.player.combat.targetId = null;
  game.setDestination(game.renderer.screenToWorld(x, y), { source: "manual" });
}

export function doubleTapWorld(game, x, y) {
  if (!game.canAct() || game.input.cameraFree) return;
  const hit = worldHit(game, x, y);
  if(hit?.kind==="choices")return;
  if (hit?.kind === "object") {
    game.queueInteraction(hit.ref);
    return;
  }
  if (hit?.kind === "zombie") {
    if (!game.combat.selectTarget(game, hit.ref)) return;
    if (!game.player.combat.enabled) game.combat.toggle(game);
    const melee = game.combat.meleeContext(game);
    if (melee) {
      const active = game.combat.orderMelee(game, melee);
      game.ui.showMessage(active ? "Angriff aktiv · Abstand selbst steuern" : "Erst Sprint beenden", 1.4);
    }
    return;
  }
  game.renderer.selectedId = null;
  game.setDestination(game.renderer.screenToWorld(x, y), { source: "manual", run: true });
}

export function startGuidedMovement(game, x, y, options = {}) {
  if (!game.canAct() || game.input.cameraFree) return;
  const hit = worldHit(game, x, y);
  if(hit?.kind==="choices"){game.holdBlocked=true;return;}
  game.holdBlocked = Boolean(hit);
  if (hit) {
    if (hit.kind === "zombie") game.combat.selectTarget(game, hit.ref);
    else game.renderer.selectedId = hit.id;
    return;
  }
  game.updateGuidedMovement(x, y, options);
}

export function updateGuidedMovement(game, x, y, options = {}) {
  if (game.holdBlocked || !game.canAct() || game.input.cameraFree) return;
  game.setDestination(game.renderer.screenToWorld(x, y), {
    source: "manual",
    guided: true,
    run: Boolean(options.run) && game.player.stance !== "sneak",
  });
}

export function endGuidedMovement(game) {
  if (!game.holdBlocked && game.player.navigation.guided) game.clearNavigation();
  game.holdBlocked = false;
}

export function startCameraPan(game) {
  if (!game.canAct()) return;
  if (game.player.navigation.guided) game.clearNavigation();
  game.renderer.beginPan();
}

export function panCamera(game, dx, dy) {
  if (!game.canAct()) return;
  game.renderer.panBy(dx, dy);
}

export function endCameraPan(game) {
  game.renderer.endPan();
}

export function recenterCamera(game) {
  if (!game.canAct()) return;
  const free = !game.input.cameraFree;
  game.input.setCameraFree(free);
  if (free) { game.renderer.beginPan(); game.renderer.endPan(); }
  else game.renderer.recenter(game.player);
  game.ui.showToast(free ? "FREIE KAMERA · ZIEHEN ZUM VERSCHIEBEN" : "KAMERA FOLGT DER FIGUR", 1.5);
}
