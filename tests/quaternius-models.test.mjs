import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { Box3, Quaternion, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ModelPass } from "../docs/src/model-pass.js";
import { PlayerModels } from "../docs/src/player-models.js";
import { PlayerMotion } from "../docs/src/player-motion.js";
import { CombatSystem } from "../docs/src/combat.js";
import { QuaterniusAssets } from "../docs/src/quaternius-assets.js";
import { WorldModels } from "../docs/src/world-models.js";
import { KNIFE_ANIMATIONS } from "../docs/src/knife-animations.js";
import { MELEE_GRIPS } from '../docs/src/melee-models.js';
import { QUATERNIUS_MODELS as metadata, createPlayerAppearance, playerHeight,
  playerModelAppearance, FURNITURE_MODELS, furnishingDimensions, furnishingFootprint } from "../docs/src/quaternius-catalog.js";
import { World } from "../docs/src/world.js";
import { createPlayer } from "../docs/src/character.js";
import { createItem, equipItem, addItem } from "../docs/src/inventory.js";
import { Game } from "../docs/src/game.js";
import { canInteract } from "../docs/src/interaction.js";
import { pathToPlayerInteraction, playerSegmentClear } from "../docs/src/player-navigation.js";
import { tilesToMeters, pixelsPerMeter } from "../docs/src/world-scale.js";

const root=new URL('../docs/assets/quaternius/',import.meta.url),parsed=new Map();
async function load(url) {
  const name=new URL(url).pathname.split('/').at(-1);
  if(!parsed.has(name)) parsed.set(name,(async()=>{
    const compressed=await readFile(new URL(name,root));
    assert.ok(name.includes(createHash('sha256').update(compressed).digest('hex').slice(0,12)));
    const raw=gunzipSync(compressed);
    return new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
  })());
  return parsed.get(name);
}
const fakeRenderer=()=>({domElement:{addEventListener(){}},setClearColor(){},setPixelRatio(){},setSize(){},clear(){},render(){}});
const context=()=>({globalAlpha:1,save(){},restore(){},drawImage(){}});
const visibleBounds=root=>{root.updateMatrixWorld(true);const bounds=new Box3();root.traverseVisible(o=>{if(o.isMesh)bounds.union(new Box3().setFromObject(o,true));});return bounds;};

test("all 21 original characters keep four independent clothing slots and every authored clip",async()=>{
  assert.equal(Object.keys(metadata.characters).length,21);assert.equal(Object.keys(metadata.interiors).length,123);
  for(const [key,definition] of Object.entries(metadata.characters)) {
    const asset=await load(new URL(definition.file,root));
    assert.deepEqual(Object.keys(definition.parts).sort(),['feet','head','legs','torso']);
    for(const name of Object.values(definition.parts))assert.ok(asset.scene.getObjectByName(name),`${key}: ${name}`);
    assert.equal(asset.animations.length,24);
    for(const clip of asset.animations){assert.ok(clip.tracks.length>100);assert.ok(clip.tracks.some(t=>t.times.length>10));}
    for(const clip of ['Walk','Run','Death','Sword_Slash','Gun_Shoot','Idle_Neutral'])assert.ok(definition.clips[clip]);
    assert.ok(definition.clips.Walk.distance>1&&definition.clips.Run.distance>1.5);
  }
});

test("actual modular clothing uses one posed rig and stable male/female metre scales without exploding or floating",async()=>{
  const library=new QuaterniusAssets({loadAsset:load}),pass=new ModelPass({createRenderer:fakeRenderer});pass.beginFrame(2);
  const models=new PlayerModels(pass,library);await models.ready;
  for(const [key,definition] of Object.entries(metadata.characters)) {
    await library.request(key);
    const player=createPlayer({appearance:{sex:definition.sex,style:definition.style}});
    const entity=models.entity(player,createPlayerAppearance({sex:definition.sex,style:definition.style}));
    models.pose(entity,{clip:'Idle_Neutral',progress:0,delta:1,yaw:0});
    const bounds=visibleBounds(entity.root),size=bounds.getSize(new Vector3());
    assert.ok(Math.abs(bounds.min.y)<.035,`${key}: sole height ${bounds.min.y}`);
    assert.ok(Math.abs(size.y-playerHeight(player.appearance))<.2,`${key}: height ${size.y}`);
    assert.ok(size.x<1.2&&size.z<.8,`${key}: skeleton and meshes must stay in the same body`);
    let skins=0;entity.root.traverseVisible(mesh=>{if(mesh.isSkinnedMesh){skins++;assert.ok(mesh.skeleton.bones.every(Boolean));}});assert.ok(skins>=4);
    models.endFrame();
  }
  const player=createPlayer(),first=playerModelAppearance(player);
  assert.equal(first.torso,'male-Beach');assert.equal(first.legs,'male-Beach');assert.deepEqual(first.bare,['torso','legs','feet']);
  const jacket=createItem('punk_vest');addItem(player,jacket);equipItem(player,jacket.id);
  assert.equal(playerModelAppearance(player).torso,'male-Punk');
  const saved=JSON.parse(JSON.stringify(player));assert.deepEqual(playerModelAppearance(saved),playerModelAppearance(player));
  const female=createPlayerAppearance({sex:'female',head:'male-Casual_2',style:'Worker'});
  assert.equal(female.head,'female-Casual');assert.equal(female.torso,'female-Worker','foreign skeleton families are not mixed');
});

test("walking and sprinting animation phases follow real metres at 30/60/120 Hz and stop with the player",()=>{
  const travel=(fps,running)=>{
    const player=createPlayer(),motion=new PlayerMotion();Object.assign(player,{moving:true,running});motion.sample(player,0);
    let pose;for(let frame=1;frame<=fps;frame++){player.x=8+frame/fps*.5;pose=motion.sample(player,frame/fps);}
    const result=motion.sample(player,1);assert.equal(result.progress,pose.progress);assert.equal(result.delta,0);
    return result;
  };
  for(const running of [false,true]) {
    const a=travel(30,running),b=travel(60,running),c=travel(120,running);
    assert.ok(Math.abs(a.progress-b.progress)<1e-12&&Math.abs(b.progress-c.progress)<1e-12);
    assert.equal(a.clip,running?'Run':'Walk');
    assert.ok(Math.abs(a.progress*metadata.characters['male-Casual_2'].clips[a.clip].distance*a.scale-1)<1e-10);
  }
});

test("authored crouch clips retarget to both modular rigs with grounded shoes and connected legs",async()=>{
  const library=new QuaterniusAssets({loadAsset:load}),pass=new ModelPass({createRenderer:fakeRenderer});pass.beginFrame(2);
  const models=new PlayerModels(pass,library);await models.ready;
  for(const sex of ['male','female'])for(const moving of [false,true]){
    const player=createPlayer({appearance:{sex}});Object.assign(player,{stance:'sneak',moving});
    for(let i=0;i<32;i++){
      player.x+=moving?.01:0;models.draw(context(),player,i/16,{x:0,y:0});
      const entity=models.entities.get(player),bounds=visibleBounds(entity.root);
      assert.equal(entity.clip,moving?'Crouch_Walk':'Crouch_Idle');
      assert.ok(bounds.max.y<1.48&&bounds.max.y>.85,'natural crouched height: '+bounds.max.y);
      assert.ok(bounds.min.y>-.04&&bounds.min.y<.04,'sole contact: '+bounds.min.y);
      for(const side of ['L','R']){
        const foot=entity.model.getObjectByName('Foot'+side).getWorldPosition(new Vector3()),knee=entity.model.getObjectByName('LowerLeg'+side).getWorldPosition(new Vector3());
        assert.ok(foot.distanceTo(knee)>.25&&foot.distanceTo(knee)<.6,'the separate foot bone follows its shin');
      }
    }
  }
});

test("an unarmed attack plays the 1–2 on both rigs at 20 FPS and resolves each hit at contact", async () => {
  const library = new QuaterniusAssets({ loadAsset: load });
  const models = new PlayerModels({}, library);
  const combat = new CombatSystem();
  const step = 1 / 20;
  await models.ready;
  for (const sex of ['male', 'female']) {
    const player = createPlayer({ appearance: { sex } });
    const target = { id: 'target', x: player.x, y: player.y + .4, state: 'chase', hp: 100 };
    Object.assign(player.combat, { enabled: true, targetId: target.id });
    const sounds = [], hitTimes = [], damage = [];
    const game = {
      player, zombies: [target], world: { emitNoise() {}, hasLineOfSight: () => true, blood: [] },
      renderer: { burst() {} }, random: () => .25, sound: name => sounds.push(name), elapsed: 0,
    };
    const entity = models.prepare(player, 0);
    const chest = entity.model.getObjectByName('Chest');
    const leftWrist = entity.model.getObjectByName('WristL');
    const rightWrist = entity.model.getObjectByName('WristR');
    let sawJab = false, sawCross = false;
    assert.equal(entity.clip, 'Punch_Guard');
    for (const wrist of [leftWrist, rightWrist]) {
      const offset = entity.root.worldToLocal(wrist.getWorldPosition(new Vector3()))
        .sub(entity.root.worldToLocal(chest.getWorldPosition(new Vector3())));
      assert.ok(offset.y > .1 && offset.z > .1, sex);
    }
    assert.equal(player.combat.meleeAttack, null);
    assert.ok(combat.orderMelee(game, combat.meleeContext(game)));
    for (let frame = 1; frame < 24; frame++) {
      game.elapsed = frame * step;
      const hp = target.hp;
      combat.update(game, step);
      assert.equal(models.prepare(player, game.elapsed), entity);
      assert.equal(entity.clip, 'Punch_OneTwo');
      assert.equal(entity.current.getClip().name, `Punch_OneTwo_${sex}`);
      const chestZ = entity.root.worldToLocal(chest.getWorldPosition(new Vector3())).z;
      const leftReach = entity.root.worldToLocal(leftWrist.getWorldPosition(new Vector3())).z - chestZ;
      const rightReach = entity.root.worldToLocal(rightWrist.getWorldPosition(new Vector3())).z - chestZ;
      if (entity.current.time < .38 && leftReach > .45 && rightReach < .25) sawJab = true;
      if (entity.current.time > .55 && rightReach > .45 && leftReach < .3) sawCross = true;
      if (hp !== target.hp) {
        hitTimes.push(entity.current.time);
        damage.push(hp - target.hp);
      }
    }
    assert.ok(sawJab && sawCross, sex);
    assert.ok(entity.poseProgress > .95, sex);
    assert.deepEqual(sounds, ['swing', 'hit', 'hit']);
    assert.equal(game.world.blood.length, 2);
    assert.ok(hitTimes[0] >= .19 && hitTimes[0] < .29, sex);
    assert.ok(hitTimes[1] >= .62 && hitTimes[1] < .74, sex);
    for (const hit of damage) assert.ok(hit > 4 && hit < 6, sex);

    game.elapsed = 24 * step;
    combat.update(game, step);
    assert.equal(player.combat.meleeAttack.sequence, 2);
    models.prepare(player, game.elapsed);
    assert.equal(entity.clip, 'Punch_OneTwo');
    assert.equal(entity.poseProgress, 0);
    assert.deepEqual(sounds, ['swing', 'hit', 'hit', 'swing']);
  }
});

test("normal knife attacks load both approved clips and keep their fitted grip on both rigs", async () => {
  const library = new QuaterniusAssets({ loadAsset: load });
  const models = new PlayerModels({}, library);
  const combat = new CombatSystem();
  await models.ready;
  for (const sex of ['male', 'female']) {
    const player = createPlayer({ appearance: { sex } });
    const knife = createItem('kitchen_knife');
    addItem(player, knife);
    equipItem(player, knife.id);
    const target = { id: 'target', x: player.x, y: player.y - .4, state: 'chase', hp: 100 };
    Object.assign(player.combat, { enabled: true, targetId: target.id });
    const game = {
      player, zombies: [target], world: { emitNoise() {}, hasLineOfSight: () => true, blood: [] },
      renderer: { burst() {} }, ui: { showMessage() {} }, random: () => .99, sound() {}, elapsed: 0,
    };
    const entity = models.prepare(player, 0);
    const { clips } = KNIFE_ANIMATIONS.rigs[sex];
    const grip = MELEE_GRIPS.kitchen_knife[sex];
    const wrist = entity.model.getObjectByName('WristR');
    assert.equal(entity.weapon.parent, wrist);
    assert.deepEqual(entity.weapon.position.toArray(), grip.position);
    assert.deepEqual(entity.weapon.quaternion.toArray(), grip.rotation);
    assert.deepEqual(entity.weapon.scale.toArray(), grip.scale);
    const playedClips = [];
    assert.equal(combat.strike(game, combat.meleeContext(game)).ok, true);
    for (let frame = 1; frame <= 90; frame++) {
      game.elapsed = frame / 60;
      combat.update(game, 1 / 60);
      if (player.combat.meleeAttack.sequence === 1 && player.combat.attackCooldown <= 1e-7) {
        assert.equal(combat.strike(game, combat.meleeContext(game)).ok, true);
      }
      assert.equal(models.prepare(player, game.elapsed), entity);
      const source = clips[entity.clip];
      if (!source) continue;
      if (playedClips.at(-1) !== entity.clip) playedClips.push(entity.clip);
      assert.equal(entity.current.getClip().name, source.name);
      assert.equal(entity.current.getClip().duration, source.duration);
      for (const [name, rotation] of Object.entries(grip.fingers)) {
        assert.deepEqual(entity.model.getObjectByName(name).quaternion.toArray(), rotation);
      }
      const thumb = entity.model.getObjectByName('Thumb3R').getWorldPosition(new Vector3());
      const approvedThumb = sex === 'male' ? [.02501518,.01958633,-.00059391] : [.01897040,.02508692,-.00193990];
      assert.ok(entity.weapon.worldToLocal(thumb).distanceTo(new Vector3(...approvedThumb)) < .00001, sex);
      if (entity.current.getEffectiveWeight() > .999) {
        const track = entity.current.getClip().tracks.find(track => track.name === 'WristR.quaternion');
        const expected = new Quaternion().fromArray(track.createInterpolant().evaluate(entity.current.time)).normalize();
        assert.ok(wrist.quaternion.clone().normalize().angleTo(expected) < 1e-4, sex);
      }
    }
    assert.deepEqual(playedClips, ['Knife_Stab', 'Knife_Cut']);
    Object.assign(player, { moving: true, running: true });
    player.navigation.source = 'manual';
    models.prepare(player, game.elapsed + 1 / 60);
    assert.equal(entity.clip, 'Run');
    player.equipment.mainHand = null;
    models.prepare(player, game.elapsed + 2 / 60);
    assert.equal(entity.weapon, null);
  }
});

test("the original door panel and fridge have the reference dimensions; all 123 furniture assets are grounded",async()=>{
  for(const [key,definition] of Object.entries(metadata.interiors)) {
    const asset=await load(new URL(definition.file,root)),bounds=new Box3().setFromObject(asset.scene,true),size=bounds.getSize(new Vector3());
    assert.ok(Math.abs(bounds.min.y)<1e-6,key);
    assert.ok(Math.abs(size.x-definition.dimensions.width)<1e-5&&Math.abs(size.y-definition.dimensions.height)<1e-5&&Math.abs(size.z-definition.dimensions.depth)<1e-5,key);
  }
  const fridge=metadata.interiors.Kitchen_Fridge.dimensions;assert.deepEqual(fridge,{width:.6,height:1.86,depth:.665});
  const door=metadata.interiors.Door_1;assert.equal(door.dimensions.width,.86);assert.equal(door.dimensions.height,1.985);assert.equal(door.panelDepth,.04);
  assert.equal(metadata.interiors.Door_Double.dimensions.width,1.72);
  assert.ok(Math.abs(metadata.interiors.Bed_Single.dimensions.depth-1.97)<1e-8);
});

test("world collision uses the imported furniture footprint and all changed containers stay usable",()=>{
  const world=new World(),player=createPlayer();
  for(const door of world.objects.filter(o=>o.type==='door')){door.closed=false;door.solid=false;door.blocksSight=false;door.locked=false;}world.touchSight();
  for(const object of world.objects.filter(o=>furnishingDimensions(o))) {
    assert.deepEqual(object.footprint,furnishingFootprint(object));
    if(!object.interactable)continue;
    const path=pathToPlayerInteraction(world,player,object,{allowDoors:true});assert.ok(path.length,object.name);
    let previous=player;for(const point of path){assert.ok(playerSegmentClear(world,previous,point,{allowDoors:true}));previous=point;}
    assert.ok(canInteract(world,path.at(-1),object),object.name);
  }
});

test("the shared no-WebGL pass draws real posed triangles and static models are cached at device resolution",async()=>{
  const pass=new ModelPass({createRenderer:()=>{throw new Error('no WebGL');}});pass.beginFrame(3);
  const library=new QuaterniusAssets({loadAsset:load}),models=new PlayerModels(pass,library);await models.ready;
  let triangles=0;const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},fill(){triangles++;}};
  assert.equal(models.draw(ctx,createPlayer(),0,{x:100,y:100}),true);assert.ok(triangles>500);
  let canvases=0,draws=0;
  const worldModels=new WorldModels(pass,library,{createCanvas:()=>{canvases++;return{getContext:()=>({...ctx,setTransform(){}})};}});await worldModels.ready;
  const screen={drawImage(){draws++;}},fridge={type:'fridge'};
  assert.equal(worldModels.draw(screen,fridge,{x:100,y:100}),true);
  const rendered=triangles;worldModels.draw(screen,fridge,{x:120,y:110});
  assert.equal(canvases,1);assert.equal(draws,2);assert.equal(triangles,rendered,'stationary furniture never re-evaluates its geometry each frame');
  pass.beginFrame(2);worldModels.draw(screen,fridge,{x:120,y:110});assert.equal(canvases,2);
});

test("a new player corpse keeps the chosen modular appearance and uses the authored death pose",async()=>{
  const game=Object.create(Game.prototype),world=new World(),player=createPlayer({appearance:{sex:'female',style:'Worker'}});
  Object.assign(game,{world,player,dead:false,input:{},renderer:{destination:null},ui:{closeAllPanels(){},showDeath(){}},clearNavigation(){},sound(){},save(){}});
  const expectedAppearance=playerModelAppearance(player);
  game.die('Test');const corpse=world.objects.find(o=>o.survivorId===player.id);
  assert.deepEqual(corpse.playerAppearance,expectedAppearance);
  const restored=new World();restored.restore(JSON.parse(JSON.stringify(world.serialize())));
  assert.deepEqual(restored.objects.find(o=>o.id===corpse.id).playerAppearance,corpse.playerAppearance);
  const library=new QuaterniusAssets({loadAsset:load}),pass=new ModelPass({createRenderer:fakeRenderer});pass.beginFrame(2);
  const models=new PlayerModels(pass,library);await models.ready;
  assert.equal(models.drawCorpse(context(),corpse,{x:50,y:50}),true);
  const entity=models.entities.get(corpse),bounds=visibleBounds(entity.root);
  assert.equal(entity.clip,'Death');assert.ok(bounds.max.y<.8&&bounds.min.y>-.02,'the chosen player lies on the ground');
});

test('the three placed human corpses have matching people and clothes, frozen grounded original meshes and matching selection dimensions',async()=>{
  const world=new World(),corpses=world.objects.filter(o=>o.type==='corpse');assert.equal(corpses.length,3);
  const police=corpses.find(o=>o.name==='POLIZIST'),pharmacist=corpses.find(o=>o.name==='APOTHEKERIN'),civilian=corpses.find(o=>o.name==='REGLOSE PERSON');
  assert.equal(police.playerAppearance.torso,'male-Swat');assert.equal(police.playerAppearance.sex,'male');
  assert.equal(pharmacist.playerAppearance.sex,'female');assert.equal(pharmacist.playerAppearance.torso,'female-Casual');assert.equal(pharmacist.playerAppearance.legs,'female-Suit');
  assert.equal(civilian.playerAppearance.torso,'male-Casual_2');
  assert.equal(new Set(corpses.map(o=>o.facingYaw)).size,3);
  const restored=new World();restored.restore(JSON.parse(JSON.stringify(world.serialize())));
  for(const corpse of corpses)assert.deepEqual(restored.objects.find(o=>o.id===corpse.id).playerAppearance,corpse.playerAppearance);
  const pass=new ModelPass({createRenderer:()=>{throw Error('No WebGL');}});pass.beginFrame(2);
  const library=new QuaterniusAssets({loadAsset:load}),models=new PlayerModels(pass,library);await models.ready;
  let triangles=0;const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},fill(){triangles++;}};
  for(const corpse of corpses)for(const yaw of [corpse.facingYaw,0,Math.PI/2,Math.PI,-Math.PI/2]){
    const body={...corpse,facingYaw:yaw};models.beginFrame();
    const before=triangles;assert.equal(models.drawCorpse(ctx,body,{x:100,y:100}),true);assert.ok(triangles-before>500,'draw original model triangles without WebGL');
    const entity=models.entities.get(body),bounds=visibleBounds(entity.root),size=bounds.getSize(new Vector3());
    assert.equal(entity.clip,'Death');assert.ok(size.y<.8&&Math.max(size.x,size.z)>1.2,'a metre-sized prone person');
    assert.ok(Math.abs(bounds.min.y)<1e-6,'visible body touches the ground');
    assert.ok(Math.abs(bounds.min.x+bounds.max.x)<1e-6&&Math.abs(bounds.min.z+bounds.max.z)<1e-6,'body centre equals interaction anchor');
    assert.ok(Math.abs(body.footprint.x-size.x/4)<1e-6&&Math.abs(body.footprint.y-size.z/4)<1e-6);
    assert.ok(Math.abs(body.heightMeters-size.y)<1e-6);
    const frozen=entity.model.getObjectByName('WristR').getWorldPosition(new Vector3());
    models.drawCorpse(ctx,body,{x:100,y:100});assert.ok(entity.model.getObjectByName('WristR').getWorldPosition(new Vector3()).distanceTo(frozen)<1e-10);
    models.endFrame();
  }
  const pistol=(await library.request('male-Swat')).scene.getObjectByName('Pistol');assert.ok(pistol,'the retained 9-mm pistol is an authored model');
  const knife=(await library.request('Knife')).scene;assert.ok(visibleBounds(knife).getSize(new Vector3()).length()>.1,'the retained knife is an authored model');
});
