import { STATUS_ICONS, iconSVG } from "./status-icons.js";
import { createItemIcon } from './item-icons.js';
import { BACKGROUNDS, EQUIPMENT_SLOTS, ITEMS, SKILLS } from "./data.js";
import {
  activeWeapon,
  ammoLabel,
  carryCapacity,
  compatibleMods,
  countType,
  equipmentSummary,
  findItem,
  inventoryWeight,
  itemDefinition,
  itemWeight,
  roundsInWeapon,
  weaponCapacity,
  weaponFireMode,
  weaponModSlots,
  weaponStats,
} from "./inventory.js";
import { backgroundName, skillRank, visibleInfectionState, woundBleeding, woundDisplay, woundTreatmentOptions } from "./character.js";
import { TargetLayout } from "./target-layout.js";
import { defaultStyle } from "./quaternius-catalog.js";
import { CHARACTER_HEADS } from './clothing-catalog.js';
import { VIEW } from "./config.js";
import { ObjectChoices } from "./object-selection.js";
import { tilesToMeters } from "./world-scale.js";
import { EquipmentViews } from './equipment-views.js';
import { hasWeaponModel } from './weapon-catalog.js';

const MOD_SLOT_LABELS = {
  carrier:'PATRONENHALTER',
  mount: "MONTAGE",
  optic: "VISIERUNG",
  muzzle: "MÜNDUNG",
  stock: "SCHAFT",
  foregrip: "VORDERGRIFF",
  utility: "ZUBEHÖR",
  magazine: "MAGAZIN",
};

export class GameUI {
  constructor() {
    const ids = [
      "loading", "start-button", "hud", "character-creator", "creator-kicker", "creator-number",
      "character-name", "background-options", "background-description", "character-confirm",
      "appearance-sex", "appearance-style",
      "hp-fill", "stamina-fill", "openfield-button", "openfield-label", "status-legend",
      "hunger-need", "thirst-need", "wound-need",
      "hunger-state", "thirst-state", "wound-state", "awareness-fill", "noise-fill",
      "awareness-state", "noise-state", "cover-fill", "cover-state", "location", "clock", "message", "target-label",
      "enemy-target", "enemy-state", "enemy-name", "enemy-hp-fill", "aim-meter", "aim-fill", "ammo-label",
      "execute-button", "execute-label", "execute-hint",
      "action-button", "action-label", "attack-button", "retreat-button", "stance-button", "stance-label", "reload-button", "fire-mode-button",
      "mission-button", "mission-indicator", "status-button", "inventory-button", "inventory-count", "character-button",
      "recenter-button", "pause-button", "quickbar", "debug-stats",
      "zoom-in-button", "zoom-out-button", "zoom-label",
      "mission-panel", "mission-title", "mission-objective", "mission-description", "mission-steps", "status-panel",
      "inventory-panel", "equipment-grid", "inventory-grid", "item-description", "carry-weight",
      "customize-button", "drop-button", "use-button",
      "object-picker", "container-panel", "container-kind", "container-name", "container-items", "take-all-button",
      "character-panel", "character-background", "character-title", "skill-list", "condition-summary", "wound-list",
      "weapon-panel", "weapon-title", "weapon-ammo", "weapon-condition", "mod-slots", "available-mods", "weapon-reload-button",
      "weapon-inspection", "weapon-preview", "weapon-stats", "weapon-mode-button", "weapon-magazines", "magazine-list",
      "pause-panel", "continue-button", "diagnostics-button", "animation-workshop-button", "reset-button", "death-panel", "survived-time", "death-cause",
      "new-survivor-button", "toast",
    ];
    this.el = Object.fromEntries(ids.map(id => [id.replaceAll("-", "_"), document.getElementById(id)]));
    this.objectChoices = new ObjectChoices(document.getElementById("object-picker"));
    this.targetLayout = new TargetLayout(this.el);
    this.el.status_legend.innerHTML = Object.entries(STATUS_ICONS).map(([id, icon]) =>
      `<span>${iconSVG(id)}<b>${icon.label}</b></span>`).join("");
    this.callbacks = {};
    this.selectedBackground = "citizen";
    this.selectedItemId = null;
    this.openContainer = null;
    this.weaponId = null;
    this.weaponPreviewYaw = Math.PI/2;
    this.weaponPreviewPitch = 0;
    this.equipmentViews = new EquipmentViews(this);
    this.messageTimer = 0;
    this.toastTimer = 0;
    this.bind();
    this.renderBackgroundOptions();
    this.renderAppearanceOptions();
  }

  bind() {
    this.el.start_button.addEventListener("click", () => this.callbacks.start?.());
    this.el.character_confirm.addEventListener("click", () => this.callbacks.createCharacter?.({
      name: this.el.character_name.value,
      background: this.selectedBackground,
      appearance: {sex:this.el.appearance_sex.value,style:this.el.appearance_style.value},
    }));
    this.el.appearance_sex.addEventListener("change",()=>this.renderAppearanceOptions());
    document.querySelectorAll("[data-close]").forEach(button => {
      button.addEventListener("click", () => this.closePanel(button.dataset.close));
    });
    this.el.continue_button.addEventListener("click", () => this.callbacks.continue?.());
    this.el.reset_button.addEventListener("click", () => this.callbacks.reset?.());
    this.el.new_survivor_button.addEventListener("click", () => this.callbacks.newSurvivor?.());
    this.el.use_button.addEventListener("click", () => this.selectedItemId && this.callbacks.useItem?.(this.selectedItemId));
    this.el.drop_button.addEventListener("click", () => this.selectedItemId && this.callbacks.dropItem?.(this.selectedItemId));
    this.el.customize_button.addEventListener("click", () => this.selectedItemId && this.callbacks.customize?.(this.selectedItemId));
    this.el.take_all_button.addEventListener("click", () => this.openContainer && this.callbacks.takeAll?.(this.openContainer));
    this.el.weapon_reload_button.addEventListener("click", () => this.callbacks.reloadWeapon?.(this.weaponId));
    this.el.weapon_mode_button.addEventListener("click", () => this.callbacks.fireMode?.(this.weaponId));
    this.el.diagnostics_button.addEventListener("click", () => this.callbacks.diagnostics?.());
    this.el.animation_workshop_button.addEventListener('click',()=>this.callbacks.animationWorkshop?.());
  }

  renderBackgroundOptions() {
    this.el.background_options.replaceChildren();
    for (const [id, background] of Object.entries(BACKGROUNDS)) {
      const button = document.createElement("button");
      button.className = `background-card${id === this.selectedBackground ? " selected" : ""}`;
      button.dataset.background = id;
      const name = document.createElement("strong");
      name.textContent = background.name;
      const skills = Object.entries(background.skills)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([skill]) => SKILLS[skill].name)
        .join(" · ");
      const detail = document.createElement("small");
      detail.textContent = skills;
      button.append(name, detail);
      button.addEventListener("click", () => {
        this.selectedBackground = id;
        this.renderBackgroundOptions();
      });
      this.el.background_options.append(button);
    }
    const selected = BACKGROUNDS[this.selectedBackground];
    this.el.background_description.textContent = selected.short;
  }

  renderAppearanceOptions() {
    const sex=this.el.appearance_sex.value;
    this.el.appearance_style.replaceChildren();
    for(const [id,label] of Object.entries(CHARACTER_HEADS[sex])) {
      const option=document.createElement("option");option.value=id;option.textContent=label;
      this.el.appearance_style.append(option);
    }
    this.el.appearance_style.value=defaultStyle(sex);
  }

  setHasSave(hasSave) {
    this.el.start_button.textContent = hasSave ? "FORTSETZEN" : "ÜBERLEBENDEN ERSTELLEN";
    document.getElementById("fresh-button")?.remove();
    if (!hasSave) return;
    const secondary = document.createElement("button");
    secondary.id = "fresh-button";
    secondary.textContent = "NEUE WELT";
    secondary.addEventListener("click", () => this.callbacks.fresh?.());
    this.el.start_button.insertAdjacentElement("afterend", secondary);
  }

  showCharacterCreator({ survivorNumber = 1, continuing = false } = {}) {
    this.closeAllPanels();
    this.selectedBackground = "citizen";
    this.renderBackgroundOptions();
    this.el.creator_kicker.textContent = continuing ? "DIE WELT HAT ÜBERDAUERT" : "ERSTER ÜBERLEBENDER";
    this.el.creator_number.textContent = String(survivorNumber).padStart(2, "0");
    this.el.character_name.value = survivorNumber === 1 ? "Alex" : `Alex ${survivorNumber}`;
    this.el.character_creator.classList.add("visible");
  }

  hideCharacterCreator() {
    this.el.character_creator.classList.remove("visible");
  }

  enterGame() {
    this.el.loading.classList.remove("visible");
    this.el.character_creator.classList.remove("visible");
    this.el.hud.classList.remove("hidden");
  }

  update(player, game) {
    if(this.el.zoom_label){
      const zoom=game.renderer.zoom||1;
      this.el.zoom_label.textContent=`${Math.round(zoom*100)} %`;
      this.el.zoom_out_button.disabled=zoom<=VIEW.zoomLevels[0];
      this.el.zoom_in_button.disabled=zoom>=VIEW.zoomLevels.at(-1);
    }
    const cameraFree = Boolean(game.input.cameraFree);
    this.el.recenter_button.classList.toggle("active", cameraFree);
    this.el.recenter_button.setAttribute("aria-pressed", String(cameraFree));
    this.el.recenter_button.setAttribute("aria-label", cameraFree ? "Freie Kamera beenden und zur Figur zurückkehren" : "Freie Kamera aktivieren");
    this.el.recenter_button.title = cameraFree ? "Zur Figur zurückkehren" : "Freie Kamera";
    this.el.hp_fill.style.width = `${Math.max(0, player.hp)}%`;
    this.el.stamina_fill.style.width = `${Math.max(0, player.stamina)}%`;
    const hungerSeverity = 100 - player.hunger;
    const thirstSeverity = 100 - player.thirst;
    const woundSeverity = Math.min(100, (player.wounds?.length || 0) * 24 + (player.bleeding || 0) * 350);
    this.setStatusBar(this.el.hunger_need, hungerSeverity, this.el.hunger_state, this.hungerLabel(player.hunger));
    this.setStatusBar(this.el.thirst_need, thirstSeverity, this.el.thirst_state, this.thirstLabel(player.thirst));
    this.setStatusBar(this.el.wound_need, woundSeverity, this.el.wound_state, this.woundLabel(player));

    const awareness = game.awareness();
    this.el.awareness_fill.style.width = `${awareness.awareness * 100}%`;
    this.el.awareness_fill.style.background = awareness.pursuing ? "#c94a3f" : awareness.suspicious ? "#c5a052" : "#718672";
    const noiseLevel = Math.max(player.noisePulse || 0, Math.min(1, (player.noiseRadius || 0) / 7));
    this.el.noise_fill.style.width = `${noiseLevel * 100}%`;
    this.el.awareness_state.textContent = awareness.pursuing ? "ENTDECKT" : awareness.suspicious
      ? awareness.source === "sound" ? "GEHÖRT" : "BEMERKT"
      : awareness.awareness > .08 ? "RISIKO" : "SICHER";
    this.el.noise_state.textContent = noiseLevel > .68 ? "LAUT" : noiseLevel > .3 ? "HÖRBAR" : noiseLevel > .05 ? "LEISE" : "STILL";
    const cover = game.stealth?.coverStatus(game) || { value: 0, label: "KEINE", detail: "UNGESCHÜTZT", hidden: false };
    this.el.cover_fill.style.width = `${cover.value * 100}%`;
    this.el.cover_fill.style.background = cover.directional ? "#7ca7bc" : cover.hidden ? "#8c9f78" : "#9a8658";
    this.el.cover_state.textContent = cover.hidden ? `${cover.label} · ${cover.detail}` : cover.label;

    const stealth = game.stealth.state(game);
    const perk = game.stealth.openfieldContext(game);
    this.el.openfield_button.classList.toggle("hidden", !perk.visible);
    this.el.openfield_button.classList.toggle("active", stealth.openfieldRemaining > 0);
    this.el.openfield_button.setAttribute("aria-disabled", String(!perk.actionable));
    this.el.openfield_button.setAttribute("aria-label", `Freifeldtarnung: ${perk.hint}`);
    this.el.openfield_button.title = perk.hint;
    this.el.openfield_label.textContent = stealth.openfieldRemaining > 0 ? "AKTIV"
      : stealth.openfieldCooldown > 0 ? `${Math.ceil(stealth.openfieldCooldown)} S` : "TARNEN";
    this.el.location.textContent = game.locationName();
    this.el.clock.textContent = game.clockText();
    this.el.mission_indicator.textContent = String(game.mission + 1).padStart(2, "0");
    this.el.inventory_count.textContent = `${this.decimal(inventoryWeight(player))} KG`;
    this.updateAction(player, game);
    this.updateTarget(player, game);

    this.el.attack_button.classList.toggle("combat-active", player.combat.enabled);
    this.el.attack_button.querySelector("small").textContent = player.combat.enabled ? "KAMPF AN" : "KAMPF";
    this.el.stance_button.classList.toggle("active", player.stance === "sneak");
    this.el.stance_label.textContent = player.stance === "sneak" ? "SCHLEICHT" : "SCHLEICHEN";
    const weapon = activeWeapon(player);
    const firearm = itemDefinition(weapon)?.weaponKind === "firearm";
    this.el.reload_button.classList.toggle("hidden", !firearm);
    const reload=player.combat.reload;
    this.el.reload_button.querySelector('small').textContent=reload?`${Math.max(0,reload.duration-reload.elapsed).toFixed(1).replace('.',',')} S`:'NACHLADEN';
    this.el.reload_button.classList.toggle('active',Boolean(reload));
    this.el.reload_button.disabled=Boolean(reload);
    const switchable = (itemDefinition(weapon)?.fireModes?.length || 0) > 1;
    this.el.fire_mode_button.classList.toggle("hidden", !switchable);
    this.el.fire_mode_button.textContent = weaponFireMode(weapon) === "auto" ? "AUTO" : "SEMI";
    this.el.fire_mode_button.setAttribute("aria-label", `Feuermodus ${this.el.fire_mode_button.textContent}, antippen zum Wechseln`);
    this.targetLayout.update(game, this.contextInfo);
    if (!this.el.debug_stats.classList.contains("hidden")) this.el.debug_stats.textContent = game.renderer.diagnosticsText();
  }

  setStatusBar(container, severity, label, text) {
    const value = Math.max(0, Math.min(100, severity));
    container.querySelector("i > b").style.width = `${value}%`;
    container.classList.toggle("warning", value >= 35);
    container.classList.toggle("critical", value >= 70);
    label.textContent = text;
  }

  hungerLabel(value) {
    if (value >= 72) return "SATT";
    if (value >= 42) return "OKAY";
    if (value >= 18) return "HUNGRIG";
    return "AUSGEHUNGERT";
  }

  thirstLabel(value) {
    if (value >= 72) return "GESTILLT";
    if (value >= 42) return "OKAY";
    if (value >= 18) return "DURSTIG";
    return "DEHYDRIERT";
  }

  woundLabel(player) {
    if (!(player.wounds?.length || player.bleeding > .01)) return "KEINE";
    if (player.bleeding > .04) return "BLUTUNG";
    if (player.wounds.some(wound => !wound.bandaged)) return "OFFEN";
    return "VERSORGT";
  }

  updateAction(player, game) {
    this.contextInfo = null;
    const weapon = activeWeapon(player);
    const target = player.combat.enabled && game.combat.target(game);
    const firearmTarget = itemDefinition(weapon)?.weaponKind === "firearm" && target;
    const melee = game.combat.meleeContext(game, target);
    const meleeAttack = game.combat.activeMelee(game);
    const readyRetreat = Boolean(meleeAttack && meleeAttack.elapsed < meleeAttack.releaseAt);
    this.el.action_button.classList.toggle("melee-ready", Boolean(melee));
    if (melee) this.el.action_button.setAttribute("aria-pressed", String(Boolean(player.combat.meleeOrder)));
    else this.el.action_button.removeAttribute("aria-pressed");
    this.el.retreat_button.classList.toggle("hidden", !game.combat.canRetreat(game, melee));
    this.el.retreat_button.classList.toggle("ready", readyRetreat);
    this.el.retreat_button.setAttribute("aria-pressed", String(Boolean(meleeAttack?.retreatQueued || player.combat.retreat)));
    if (firearmTarget) {
      this.el.action_button.classList.add("fire-ready");
      this.el.action_button.classList.toggle("ready", player.combat.aim > 0.72);
      this.el.action_button.querySelector("span").textContent = "◎";
      this.el.action_label.textContent = weaponFireMode(weapon) === "auto" ? "SCHUSS HALTEN" : "SCHUSS";
      this.el.target_label.classList.remove("show");
      return;
    }
    this.el.action_button.classList.remove("fire-ready");
    if (melee) {
      const active = Boolean(player.combat.meleeOrder);
      this.el.action_button.classList.toggle("ready", !active && !game.combat.meleeWait(game, melee));
      this.el.action_button.querySelector("span").textContent = active ? "■" : "⚔";
      this.el.action_label.textContent = active ? "STOPP" : "ANGREIFEN";
      this.el.target_label.classList.remove("show");
      return;
    }
    this.el.action_button.querySelector("span").textContent = "✦";
    const context = game.contextObject();
    const selected = game.selectedObject();
    this.contextInfo = selected || context;
    this.el.action_button.classList.toggle("ready", Boolean(context || selected));
    this.el.action_label.textContent = context?.actionLabel || (selected ? "HINGEHEN" : "AKTION");
    if (selected || context) {
      this.el.target_label.textContent = (selected || context).name || "INTERAGIEREN";
      this.el.target_label.classList.add("show");
    } else {
      this.el.target_label.classList.remove("show");
    }
  }

  updateTarget(player, game) {
    const enemy = game.combat.target(game);
    this.el.enemy_target.classList.toggle("hidden", !enemy);
    if (!enemy) {
      this.el.execute_button.classList.add("hidden");
      this.el.execute_button.disabled = true;
      delete this.el.execute_button.dataset.executionAction;
      delete this.el.execute_button.dataset.executionTarget;
      return;
    }
    const stateNames = {
      idle: "RUHIG",
      suspicious: "MISSTRAUISCH",
      investigate: "UNTERSUCHT",
      search: "SUCHT",
      chase: "VERFOLGT DICH",
    };
    this.el.enemy_state.textContent = enemy.attackWindup > 0 ? "HOLT AUS"
      : enemy.attack ? "ERHOLT SICH" : stateNames[enemy.state] || "ZIEL";
    this.el.enemy_name.textContent = enemy.name || "INFIZIERTER";
    this.el.enemy_hp_fill.style.width = `${Math.max(0, enemy.hp / enemy.maxHp * 100)}%`;
    const weapon = activeWeapon(player);
    const firearm = itemDefinition(weapon)?.weaponKind === "firearm";
    const melee = player.combat.meleeOrder && game.combat.meleeContext(game, enemy);
    this.el.ammo_label.textContent = firearm ? ammoLabel(weapon)
      : melee ? game.combat.meleeWait(game, melee) || "BEREIT" : "";
    this.el.aim_meter.classList.toggle("hidden", !firearm);
    this.el.aim_fill.style.width = `${(player.combat.aim || 0) * 100}%`;

    const execution = game.stealth?.executionContext(game);
    const showExecution = Boolean(execution && execution.kind === "execution");
    this.el.execute_button.classList.toggle("hidden", !showExecution);
    if (showExecution) {
      const ready = Boolean(execution.ready);
      this.el.execute_button.dataset.executionAction = ready ? "execute" : "approach";
      this.el.execute_button.dataset.executionTarget = enemy.id;
      this.el.execute_button.disabled = !execution.actionable;
      this.el.execute_button.classList.toggle("ready", ready);
      this.el.execute_button.classList.remove("attention");
      this.el.execute_label.textContent = execution.label;
      this.el.execute_hint.textContent = execution.hint || "VERBORGEN BLEIBEN";
    }
  }

  showMessage(text, duration = 2.3) {
    this.el.message.textContent = text;
    this.el.message.classList.add("show");
    window.clearTimeout(this.messageTimer);
    this.messageTimer = window.setTimeout(() => this.el.message.classList.remove("show"), duration * 1000);
  }

  showToast(text, duration = 1.7) {
    this.el.toast.textContent = text;
    this.el.toast.classList.add("show");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.el.toast.classList.remove("show"), duration * 1000);
  }

  showObjectChoices(hits,game) { this.objectChoices.show(hits,game); }

  hasBlockingPanel() {
    if(this.objectChoices?.game)return true;
    return ["mission-panel", "status-panel", "inventory-panel", "container-panel", "character-panel", "weapon-panel"]
      .some(id => !document.getElementById(id).classList.contains("hidden"));
  }

  closePanel(id) {
    if(id==='character-panel')this.equipmentViews?.cancelCharacter();
    if(id==='weapon-panel')this.equipmentViews?.cancelWeapon();
    if(id==='weapon-panel')this.equipmentViews?.closeWeaponPicker({returnFocus:false});
    document.getElementById(id)?.classList.add("hidden");
    if (id === "container-panel") this.openContainer = null;
    if (id === "weapon-panel") this.weaponId = null;
    this.callbacks.panelClosed?.();
  }

  closeAllPanels() {
    this.objectChoices?.hide();
    for (const id of ["mission-panel", "status-panel", "inventory-panel", "container-panel", "character-panel", "weapon-panel"]) this.closePanel(id);
  }

  toggleMission(game) {
    const opening = this.el.mission_panel.classList.contains("hidden");
    this.closeAllPanels();
    this.el.mission_panel.classList.toggle("hidden", !opening);
    if (opening) this.renderMission(game);
    return opening;
  }

  renderMission(game) {
    const details = game.missionDetails();
    this.el.mission_title.textContent = details.title;
    this.el.mission_objective.textContent = details.objective;
    this.el.mission_description.textContent = details.description;
    this.el.mission_indicator.textContent = String(details.index + 1).padStart(2, "0");
    this.el.mission_steps.replaceChildren();
    for (const mission of details.steps) {
      const entry = document.createElement("article");
      entry.className = `mission-step ${mission.state}`;
      const number = document.createElement("b");
      number.textContent = mission.state === "completed" ? "✓" : String(mission.step + 1).padStart(2, "0");
      const copy = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = mission.title;
      const objective = document.createElement("span");
      objective.textContent = mission.objective;
      copy.append(title, objective);
      entry.append(number, copy);
      this.el.mission_steps.append(entry);
    }
  }

  toggleStatus(player, game) {
    const opening = this.el.status_panel.classList.contains("hidden");
    this.closeAllPanels();
    this.el.status_panel.classList.toggle("hidden", !opening);
    if (opening) this.update(player, game);
    return opening;
  }

  toggleInventory(player, game) {
    const opening = this.el.inventory_panel.classList.contains("hidden");
    this.closeAllPanels();
    this.el.inventory_panel.classList.toggle("hidden", !opening);
    if (opening) this.renderInventory(player, game);
    return opening;
  }

  renderInventory(player, game) {
    if (this.selectedItemId && !findItem(player, this.selectedItemId)) this.selectedItemId = null;
    this.renderEquipment(player);
    this.el.inventory_grid.replaceChildren();
    const items = [...player.inventory].sort((a, b) => {
      const equippedA = Object.values(player.equipment).includes(a.id) ? 0 : 1;
      const equippedB = Object.values(player.equipment).includes(b.id) ? 0 : 1;
      return equippedA - equippedB;
    });
    const cells = Math.max(10, items.length);
    for (let index = 0; index < cells; index++) {
      const item = items[index];
      const slot = document.createElement("button");
      slot.className = "inventory-slot";
      if (!item) {
        slot.disabled = true;
        this.el.inventory_grid.append(slot);
        continue;
      }
      const definition = itemDefinition(item);
      slot.append(this.itemIcon(item,player.appearance?.sex));
      const name = document.createElement("small");
      name.textContent = definition.short;
      slot.append(name);
      const amount = this.itemAmount(item);
      if (amount) {
        const count = document.createElement("b");
        count.textContent = amount;
        slot.append(count);
      }
      if (item.id === this.selectedItemId) slot.classList.add("selected");
      slot.addEventListener("click", () => this.selectInventoryItem(item.id, player, game));
      this.el.inventory_grid.append(slot);
    }
    this.el.carry_weight.textContent = `${this.decimal(inventoryWeight(player))} / ${this.decimal(carryCapacity(player))} kg`;
    this.updateItemDetail(player);
    this.renderQuickbar(player);
  }

  renderEquipment(player) {
    this.el.equipment_grid.replaceChildren();
    for (const summary of equipmentSummary(player)) {
      const button = document.createElement("button");
      button.className = `equip-slot${summary.reserved ? " reserved" : ""}`;
      const label = document.createElement("small");
      label.textContent = summary.label;
      const value = document.createElement("strong");
      value.textContent = summary.reserved ? "ZWEIHÄNDIG" : summary.item ? itemDefinition(summary.item).short : "LEER";
      if(summary.item&&!summary.reserved)button.append(this.itemIcon(summary.item,player.appearance?.sex));
      button.append(label, value);
      button.disabled = !summary.item || summary.reserved;
      button.addEventListener("click", () => this.callbacks.unequip?.(summary.slot));
      this.el.equipment_grid.append(button);
    }
  }

  selectInventoryItem(id, player, game) {
    if (this.selectedItemId === id) {
      this.callbacks.useItem?.(id);
      return;
    }
    this.selectedItemId = id;
    this.renderInventory(player, game);
  }

  updateItemDetail(player) {
    const item = findItem(player, this.selectedItemId);
    const definition = itemDefinition(item);
    this.el.use_button.disabled = !item;
    this.el.drop_button.disabled = !item;
    this.el.customize_button.disabled = definition?.weaponKind !== "firearm";
    if (!item) {
      this.el.item_description.textContent = "Gegenstand auswählen";
      this.el.use_button.textContent = "BENUTZEN";
      return;
    }
    let extra = "";
    if (definition.weaponKind === "firearm") extra = ` · MUNITION ${ammoLabel(item)} · ZUSTAND ${Math.round(item.condition || 0)} %`;
    else if (definition.type === "magazine"||definition.shellCarrier) extra = ` · ${item.rounds || 0}/${definition.capacity}`;
    else if ("condition" in item) extra = ` · ZUSTAND ${Math.round(item.condition)} %`;
    if (definition.needs) {
      const required = ITEMS[definition.needs]?.name || definition.needs;
      extra += ` · BENÖTIGT: ${required.toUpperCase()}`;
    }
    extra += ` · ${itemWeight(item).toLocaleString("de-DE", {minimumFractionDigits: 2, maximumFractionDigits: 2})} KG`;
    this.el.item_description.textContent = `${definition.description}${extra}`;
    this.el.use_button.textContent = definition.type === "weapon" || definition.equipSlot ? "AUSRÜSTEN"
      : definition.type === "magazine" ? "BEFÜLLEN" : definition.type === "ammo" ? "NACHLADEN"
        : definition.type === "mod" ? "MONTIEREN" : "BENUTZEN";
  }

  openContainerPanel(object, player) {
    this.closeAllPanels();
    this.openContainer = object;
    this.el.container_panel.classList.remove("hidden");
    this.el.container_kind.textContent = object.survivor
      ? "VERSTORBENER ÜBERLEBENDER"
      : object.type === "corpse"
        ? "PERSON"
        : object.type === "car"
          ? "FAHRZEUG"
          : object.type === "shed"
            ? "SCHUPPEN"
            : "BEHÄLTER";
    this.el.container_name.textContent = object.name || "UNBEKANNT";
    this.renderContainer(object, player);
  }

  renderContainer(object, player) {
    this.el.container_items.replaceChildren();
    if (!object.items?.length) {
      const empty = document.createElement("div");
      empty.className = "container-empty";
      empty.textContent = "LEER";
      this.el.container_items.append(empty);
      return;
    }
    for (const item of object.items) {
      const definition = itemDefinition(item);
      if (!definition) continue;
      const button = document.createElement("button");
      button.className = "container-item";
      button.append(this.itemIcon(item,player.appearance?.sex));
      const name = document.createElement("small");
      name.textContent = definition.short;
      button.append(name);
      const amount = this.itemAmount(item);
      if (amount) {
        const count = document.createElement("b");
        count.textContent = amount;
        button.append(count);
      }
      button.addEventListener("click", () => this.callbacks.takeItem?.(object, item.id));
      this.el.container_items.append(button);
    }
  }

  toggleCharacter(player, game) {
    const opening = this.el.character_panel.classList.contains("hidden");
    this.closeAllPanels();
    this.el.character_panel.classList.toggle("hidden", !opening);
    if (opening) this.renderCharacter(player, game);
  }

  renderCharacter(player, game) {
    this.equipmentViews.renderCharacter(player);
    this.el.character_title.textContent = player.name.toUpperCase();
    this.el.character_background.textContent = `${backgroundName(player).toUpperCase()} · ÜBERLEBENDER ${String(player.survivorNumber).padStart(2, "0")}`;
    this.el.skill_list.replaceChildren();
    for (const [id, definition] of Object.entries(SKILLS)) {
      const value = player.skills[id] || 0;
      const row = document.createElement("div");
      row.className = "skill-row";
      const label = document.createElement("small");
      const name = document.createElement("span");
      name.textContent = definition.name.toUpperCase();
      const rank = document.createElement("span");
      rank.textContent = skillRank(value);
      label.append(name, rank);
      const bar = document.createElement("div");
      bar.className = "skill-bar";
      const fill = document.createElement("i");
      fill.style.width = `${value}%`;
      bar.append(fill);
      row.append(label, bar);
      this.el.skill_list.append(row);
    }

    this.el.condition_summary.replaceChildren();
    const infection = visibleInfectionState(player);
    const chips = [
      ["GESUNDHEIT", `${Math.round(player.hp)} %`],
      ["BLUTUNG", player.bleeding > 0.01 ? "AKTIV" : "KEINE"],
      ["INFEKTION", infection || "KEINE ANZEICHEN"],
      ["ABSCHÜSSE", String(player.kills || 0)],
    ];
    for (const [labelText, valueText] of chips) {
      const chip = document.createElement("div");
      chip.className = "condition-chip";
      const label = document.createElement("small");
      label.textContent = labelText;
      const value = document.createElement("strong");
      value.textContent = valueText;
      chip.append(label, value);
      this.el.condition_summary.append(chip);
    }

    this.el.wound_list.replaceChildren();
    if (!player.wounds?.length) {
      const empty = document.createElement("div");
      empty.className = "wound-empty";
      empty.textContent = "KEINE DOKUMENTIERTEN VERLETZUNGEN";
      this.el.wound_list.append(empty);
    } else {
      for (const wound of [...player.wounds].sort((a, b) => woundBleeding(b) - woundBleeding(a))) {
        const entry = document.createElement("article");
        entry.className = "wound-entry";
        const copy = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = woundDisplay(wound, player);
        const detail = document.createElement("small");
        detail.textContent = wound.bandaged
          ? wound.bandageType === "cloth" ? "Notverband · Restblutung. Mit sauberem Verband ersetzen." : "Blutung gestoppt · Wunde weiterhin vorhanden."
          : woundBleeding(wound) > 0 ? "Offen und blutend · zuerst verbinden." : "Offene Wunde · keine aktive Blutung.";
        copy.append(title, detail);
        entry.append(copy);
        const actions = document.createElement("div");
        actions.className = "wound-actions";
        for (const option of woundTreatmentOptions(player, wound)) {
          const button = document.createElement("button");
          button.className = `wound-action ${option.tone || ""}`;
          button.textContent = `${option.label} · ${countType(player, option.type)}`;
          button.addEventListener("click", event => {
            event.stopPropagation();
            this.callbacks.treatWound?.(wound.id, option.type);
          });
          actions.append(button);
        }
        if (!actions.childElementCount) {
          const empty = document.createElement("small");
          empty.className = "wound-no-action";
          empty.textContent = wound.normalInfected ? "KEIN PASSENDES MATERIAL" : "BEOBACHTEN";
          actions.append(empty);
        }
        entry.append(actions);
        this.el.wound_list.append(entry);
      }
    }
  }

  openWeaponPanel(weapon, player) {
    if (!weapon) return;
    const changed=this.weaponId!==weapon.id;
    const pickerOpen=!this.equipmentViews.el.weapon_slot_picker.classList.contains('hidden');
    this.closeAllPanels();
    if (changed) {this.weaponPreviewYaw = Math.PI/2;this.weaponPreviewPitch=0;this.equipmentViews.weaponSlot='stock';}
    this.weaponId = weapon.id;
    this.el.weapon_panel.classList.remove("hidden");
    this.renderWeaponPanel(weapon, player);
    if(pickerOpen&&!changed)this.equipmentViews.openWeaponPicker();
  }

  renderWeaponPanel(weapon, player) {
    this.equipmentViews.prepareWeapon(weapon);
    const definition = itemDefinition(weapon);
    this.el.weapon_title.textContent = definition.name.toUpperCase();
    this.el.weapon_ammo.textContent = `MUNITION ${ammoLabel(weapon)}`;
    this.el.weapon_condition.textContent = `ZUSTAND ${Math.round(weapon.condition || 0)} %`;
    const stats = weaponStats(weapon);
    this.el.weapon_inspection.classList.toggle("hidden", !hasWeaponModel(weapon));
    this.el.weapon_stats.textContent = `${itemWeight(weapon).toLocaleString("de-DE", {minimumFractionDigits: 2, maximumFractionDigits: 2})} kg · ${Math.round(tilesToMeters(stats.range))} m · Anschlag ${stats.aimTime.toFixed(2).replace(".", ",")} s${stats.recoilPerShot ? ` · Rückstoß ${Math.round(stats.recoilPerShot * 100)}` : ""}`;
    this.el.weapon_mode_button.classList.toggle("hidden", !definition.fireModes);
    this.el.weapon_mode_button.textContent = weaponFireMode(weapon) === "auto" ? "AUTO · HALTEN" : "SEMI · TIPPEN";
    this.el.weapon_reload_button.textContent = definition.feed === "magazine" ? "MAGAZIN WECHSELN" : "NACHLADEN";
    this.el.mod_slots.replaceChildren();
    for (const slot of [...(definition.feed === "magazine" ? ["magazine"] : []), ...weaponModSlots(weapon)]) {
      const installed = slot === "magazine" ? weapon.magazine : weapon.mods?.[slot];
      const button = document.createElement("button");
      button.className = "mod-slot";
      button.dataset.slot = slot;
      const label = document.createElement("small");
      label.textContent = MOD_SLOT_LABELS[slot] || slot.toUpperCase();
      const value = document.createElement("strong");
      value.textContent = installed ? slot === "magazine"||slot==='carrier' ? `${installed.rounds || 0}/${itemDefinition(installed).capacity}` : itemDefinition(installed).short : "LEER";
      button.append(label, value);
      button.disabled = false;
      if (installed) {
        button.title = itemDefinition(installed).description;
      }
      button.addEventListener('click',()=>this.equipmentViews.selectWeaponSlot(slot,weapon,player));
      this.el.mod_slots.append(button);
    }

    this.el.weapon_magazines.classList.toggle("hidden", definition.feed !== "magazine"&&!definition.shotgun);
    this.el.magazine_list.replaceChildren();
    const containers=definition.shotgun?[...player.inventory.filter(i=>itemDefinition(i).shellCarrier&&itemDefinition(i).compatible.includes(weapon.type)),...(weapon.mods?.carrier?[weapon.mods.carrier]:[])]:player.inventory.filter(item => definition.magazineTypes?.includes(item.type));
    for (const magazine of containers) {
      const row = document.createElement("div"); row.className = "magazine-row";
      const name = document.createElement("span"), capacity = itemDefinition(magazine).capacity;
      name.textContent = `${itemDefinition(magazine).short} ${magazine.rounds || 0}/${capacity} · ${Math.round(itemWeight(magazine) * 1000)} g`;
      row.append(name);
      for (const [label, action, disabled] of [
        [definition.shotgun?'MONTIEREN':"EINSETZEN", () => definition.shotgun?this.callbacks.installMod?.(weapon.id,magazine.id):this.callbacks.insertMagazine?.(weapon.id, magazine.id), magazine.id===weapon.mods?.carrier?.id],
        ["BEFÜLLEN", () => this.callbacks.fillMagazine?.(magazine.id), magazine.rounds >= capacity || !countType(player, itemDefinition(magazine).ammoType)],
        ["ENTLEEREN", () => this.callbacks.emptyMagazine?.(magazine.id), !magazine.rounds],
      ]) {
        const button = document.createElement("button"); button.textContent = label; button.disabled = disabled;
        button.addEventListener("click", action); row.append(button);
      }
      this.el.magazine_list.append(row);
    }
    if (!this.el.magazine_list.children.length) this.el.magazine_list.textContent = definition.shotgun?'KEIN PASSENDER PATRONENHALTER':"KEIN PASSENDES WECHSELMAGAZIN IM RUCKSACK";

    this.el.available_mods.replaceChildren();
    const available = compatibleMods(player, weapon).filter(mod=>itemDefinition(mod).modSlot===this.equipmentViews.weaponSlot);
    if (!available.length) {
      const empty = document.createElement("div");
      empty.className = "available-empty";
      empty.textContent = "KEINE PASSENDEN TEILE IM RUCKSACK";
      this.el.available_mods.append(empty);
    } else {
      for (const mod of available) {
        const definitionMod = itemDefinition(mod);
        const button = document.createElement("button");
        button.className = "mod-item";
        button.append(this.itemIcon(mod,player.appearance?.sex));
        const name = document.createElement("small");
        name.textContent = definitionMod.short;
        button.append(name);
        button.addEventListener("click", () => this.callbacks.installMod?.(weapon.id, mod.id));
        this.el.available_mods.append(button);
      }
    }
    this.equipmentViews.renderWeapon(weapon);
  }

  drawWeaponPreview(game) {
    this.equipmentViews.draw(game);
  }

  renderQuickbar(player) {
    this.el.quickbar.replaceChildren();
    const weapon = activeWeapon(player);
    const candidates = [
      weapon,
      ...player.inventory.filter(item => ["medical", "food", "drink"].includes(itemDefinition(item)?.type)),
    ].filter(Boolean);
    const unique = [...new Map(candidates.map(item => [item.id, item])).values()].slice(0, 4);
    for (const item of unique) {
      const definition = itemDefinition(item);
      const button = document.createElement("button");
      button.className = `quick-slot${weapon?.id === item.id ? " selected" : ""}`;
      button.append(this.itemIcon(item,player.appearance?.sex));
      const amount = this.itemAmount(item);
      if (amount) {
        const count = document.createElement("b");
        count.textContent = amount;
        button.append(count);
      }
      button.title = definition.name;
      button.addEventListener("click", () => this.callbacks.useItem?.(item.id));
      this.el.quickbar.append(button);
    }
  }

  itemAmount(item) {
    const definition = itemDefinition(item);
    if (definition?.type === "magazine") return `${item.rounds || 0}`;
    if (definition?.weaponKind === "firearm") return `${roundsInWeapon(item)}`;
    return item.count > 1 ? String(item.count) : "";
  }

  itemIcon(item,sex) {
    return createItemIcon(item,sex);
  }

  refreshAll(player, game) {
    this.update(player, game);
    this.renderQuickbar(player);
    if (!this.el.mission_panel.classList.contains("hidden")) this.renderMission(game);
    if (!this.el.inventory_panel.classList.contains("hidden")) this.renderInventory(player, game);
    if (!this.el.character_panel.classList.contains("hidden")) this.renderCharacter(player, game);
    if (!this.el.weapon_panel.classList.contains("hidden")) {
      const weapon = findItem(player, this.weaponId);
      if (weapon) this.renderWeaponPanel(weapon, player);
      else this.closePanel("weapon-panel");
    }
    if (!this.el.container_panel.classList.contains("hidden") && this.openContainer) this.renderContainer(this.openContainer, player);
  }

  setPaused(paused) {
    this.objectChoices?.hide();
    this.el.pause_panel.classList.toggle("hidden", !paused);
  }

  hidePause() {
    this.el.pause_panel.classList.add("hidden");
  }

  setDiagnostics(enabled, text = "– FPS") {
    this.el.debug_stats.classList.toggle("hidden", !enabled);
    this.el.debug_stats.textContent = text;
    this.el.diagnostics_button.textContent = enabled ? "DIAGNOSE AUSBLENDEN" : "DIAGNOSEANZEIGE";
  }

  showDeath(player) {
    this.closeAllPanels();
    this.el.death_panel.classList.remove("hidden");
    this.el.survived_time.textContent = `ÜBERLEBENDER ${String(player.survivorNumber).padStart(2, "0")} · ${player.kills || 0} INFIZIERTE`;
    this.el.death_cause.textContent = player.deathCause || "Der Sperrkreis bleibt zurück.";
  }

  hideDeath() {
    this.el.death_panel.classList.add("hidden");
  }

  decimal(value) {
    return Number(value || 0).toFixed(1).replace(".", ",");
  }
}
