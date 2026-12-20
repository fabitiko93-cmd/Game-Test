import {AnimationController,animationInputKey,presentFreshShot} from './animation-controller.js';
import {appliedAnimation} from './animation-library.js';
import { AnimationClip, AnimationMixer, Box3, Group, LoopOnce, Quaternion, Vector3 } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { activeWeapon, itemDefinition } from "./inventory.js";
import { defaultStyle, playerModelScale, QUATERNIUS_MODELS } from "./quaternius-catalog.js";
import { bindKnifeAnimations } from './knife-animations.js';
import { PUNCH_ANIMATION, bindPunchAnimation } from './punch-animations.js';
import { HAMMER_ANIMATION, bindHammerAnimation } from './hammer-animations.js';
import { createMeleeModel, MELEE_GRIPS } from './melee-models.js';
import { PlayerMotion } from "./player-motion.js";
import { WeaponModels, weaponModelSignature } from "./weapon-models.js";
import { hasWeaponModel } from './weapon-catalog.js';
import { applyRiflePose, captureRifleRig, restoreRiflePose } from "./rifle-pose.js";
import { createSoleProbes, drawSoleShadows, sampleSoleContacts } from "./character-shadow.js";
import {metersToTiles} from './world-scale.js';
import { rebindPart, disposeClothing } from './character-parts.js';
import {bareWaist} from './character-legs.js';
import {smoothBareBody} from './character-abdomen.js';
import {BODY_SOURCES} from './clothing-catalog.js';
import {restoreCharacterPose} from './character-pose.js';

const PARTS=["head","torso","legs","feet"];
const LEG_ROTATION = /^(UpperLeg|LowerLeg|Foot|Toe)[LR]\.quaternion$/;

function bindPunchGuard(entity) {
  if (entity.actions.has('Punch_Guard')) return;
  bindPunchAnimation(entity);
  // Keep the idle breathing and foot placement. The first key of the approved
  // one-two already has the correct guard, including the closed fingers.
  const idle = entity.actions.get('Idle_Neutral').getClip();
  const punch = entity.actions.get(PUNCH_ANIMATION.name).getClip();
  const arms = /^(Shoulder|UpperArm|LowerArm|Wrist|Index\d|Middle\d|Ring\d|Pinky\d|Thumb\d)[LR]\.quaternion$/;
  const tracks = idle.tracks.filter(track => !arms.test(track.name));
  for (const track of punch.tracks) {
    if (arms.test(track.name)) tracks.push(track.clone().trim(0, 0));
  }
  const guard = new AnimationClip('Punch_Guard', idle.duration, tracks);
  entity.actions.set(guard.name, entity.mixer.clipAction(guard).setEffectiveTimeScale(0));
}

function applyMeleeFootwork(entity, footwork) {
  if (!footwork) return;
  entity.gaitTracks ??= new Map();
  const clip = entity.actions.get(footwork.clip).getClip();
  if (!entity.gaitTracks.has(clip)) {
    const tracks = clip.tracks.filter(track => LEG_ROTATION.test(track.name)).map(track => ({
      bone: entity.model.getObjectByName(track.name.split('.')[0]),
      sample: track.createInterpolant(),
      original: new Quaternion(),
    }));
    entity.gaitTracks.set(clip, tracks);
  }
  const rotation = entity.gaitRotation ??= new Quaternion();
  entity.appliedGaitTracks = entity.gaitTracks.get(clip);
  for (const { bone, sample, original } of entity.appliedGaitTracks) {
    original.copy(bone.quaternion);
    rotation.fromArray(sample.evaluate(footwork.progress * clip.duration));
    bone.quaternion.slerp(rotation, footwork.weight);
  }
}

export class PlayerModels {
  constructor(pass,library) {
    this.pass=pass;this.library=library;this.entities=new Map();this.used=new Set();this.prepared=new Map();this.motion=new PlayerMotion();this.weapons=new WeaponModels();
    this.controller=new AnimationController();
    this.ready=Promise.all(["male-Casual_2","male-Casual_Hoodie","female-Casual","female-Suit","male-Beach","female-Formal","male-Worker","female-Worker","male-Swat","male-Adventurer","Knife","player-motion"].map(key=>library.request(key)));
  }
  beginFrame(){this.used.clear();this.prepared.clear();if(this.updatedPlayer){this.used.add(this.updatedPlayer);this.updatedPlayer=null;}}

  entity(player,appearance) {
    const baseKey=`${appearance.sex}-${defaultStyle(appearance.sex)}`,base=this.library.get(baseKey);
    const motions=this.library.get('player-motion');
    const needed=PARTS.map(slot=>this.library.get(appearance[slot]));if(!base||!motions||needed.some(x=>!x))return null;
    const hat=appearance.headwear?this.library.get(appearance.headwear):null;if(appearance.headwear&&!hat)return null;
    const needsBody=appearance.bare?.some(slot=>slot==='torso'||slot==='legs'),beach=this.library.get('male-Beach');
    if(needsBody&&!beach)return null;
    const signature=JSON.stringify([appearance.sex,...PARTS.map(slot=>appearance[slot]),appearance.bare,appearance.headwear]);
    let entity=this.entities.get(player);
    if(entity?.signature===signature)return entity;
    if(entity)this.release(entity);
    const model=clone(base.scene),root=new Group();root.add(model);
    model.traverse(o=>{if(o.isMesh)o.visible=false;});
    const armature=model.getObjectByName("CharacterArmature");
    const clothing={};
    const bodyLegs=needsBody?rebindPart(beach.scene.getObjectByName(QUATERNIUS_MODELS.characters['male-Beach'].parts.legs),model,{sourceSex:'male',targetSex:appearance.sex,slot:'legs',bare:true}):null;
    const waist=bodyLegs?bareWaist(bodyLegs):null;
    const bodyKey=BODY_SOURCES[appearance.sex].torso;
    const bodyTorso=needsBody?rebindPart(this.library.get(bodyKey).scene.getObjectByName(QUATERNIUS_MODELS.characters[bodyKey].parts.torso),model,{sourceSex:appearance.sex,targetSex:appearance.sex,slot:'torso',bare:true,waist}):null;
    if(bodyTorso)smoothBareBody(bodyTorso,bodyLegs,appearance.sex);
    for(let i=0;i<PARTS.length;i++) {
      const slot=PARTS[i],name=QUATERNIUS_MODELS.characters[appearance[slot]].parts[slot];
      const part=appearance.bare?.includes(slot)&&slot==='torso'?bodyTorso:slot==='legs'&&appearance.bare?.includes(slot)?bodyLegs:rebindPart(needed[i].scene.getObjectByName(name),model,{sourceSex:QUATERNIUS_MODELS.characters[appearance[slot]].sex,targetSex:appearance.sex,slot,bare:appearance.bare?.includes(slot),coverHair:slot==='head'&&appearance.headwear==='male-Swat',waist});
      clothing[slot]=part;
      part.traverse(o=>{o.visible=true;});armature.add(part);
    }
    if(bodyLegs!==clothing.legs&&bodyLegs){bodyLegs.traverse(m=>m.skeleton?.dispose());disposeClothing(bodyLegs);}
    if(bodyTorso!==clothing.torso&&bodyTorso){bodyTorso.traverse(m=>m.skeleton?.dispose());disposeClothing(bodyTorso);}
    if(hat){
      const definition=QUATERNIUS_MODELS.characters[appearance.headwear];
      const part=rebindPart(hat.scene.getObjectByName(definition.parts.head),model,{sourceSex:definition.sex,targetSex:appearance.sex,headwear:true,sourceKey:appearance.headwear});
      part.traverse(o=>{o.visible=true;});armature.add(part);clothing.headwear=part;
    }
    const mixer=new AnimationMixer(model),actions=new Map([...base.animations,...motions.animations].map(clip=>{
      const action=mixer.clipAction(clip).setEffectiveTimeScale(0);
      if(!["Walk","Run","Idle_Neutral","Idle_Gun","Idle_Gun_Pointing","Crouch_Walk","Crouch_Idle"].includes(clip.name)){action.setLoop(LoopOnce,1);action.clampWhenFinished=true;}
      return [clip.name,action];
    }));
    root.scale.setScalar(playerModelScale(appearance));
    root.position.y=QUATERNIUS_MODELS.characters[appearance.feet].groundOffset*root.scale.y;
    if(appearance.bare?.includes('feet'))root.position.y-=.016*root.scale.y;
    entity={root,model,mixer,actions,clothing,signature,modelSex:appearance.sex,current:null,clip:null,weapon:null,weaponKind:null};
    entity.rifleHands=captureRifleRig(model);
    const neutral=actions.get('Idle_Neutral').getClip();
    entity.handgunCarry=new Map(['ShoulderR','UpperArmR','LowerArmR','WristR'].map(name=>{
      const bone=model.getObjectByName(name),track=neutral.tracks.find(t=>t.name===`${name}.quaternion`);
      return [bone,track?new Quaternion().fromArray(track.createInterpolant().evaluate(neutral.duration*.2)):bone.quaternion.clone()];
    }));
    entity.soles=createSoleProbes(root,clothing.feet);
    this.entities.set(player,entity);return entity;
  }

  equip(entity,player) {
    const item=activeWeapon(player),definition=itemDefinition(item),kind=definition?.weaponKind||null;
    if(item?.type==='kitchen_knife')bindKnifeAnimations(entity);
    if(item?.type==='claw_hammer')bindHammerAnimation(entity);
    const bag=Boolean(player.equipment?.back),key=`${kind}-${weaponModelSignature(item)}-${bag}`;
    if(entity.weaponKind===key)return;
    entity.animationEvaluationKey=null;
    entity.reloadLast=null;entity.supportElbow=null;entity.supportTwist=null;entity.handgunCrouchBlend=null;entity.handgunCrouchHold=0;
    entity.weaponMotion=null;entity.handgunUpperRest=null;entity.handgunRecoil=false;
    entity.kitPose=null;entity.kitBasePose=null;entity.kitStance=null;entity.kitTransition=null;entity.kitReturning=false;entity.kitReturnElapsed=0;
    entity.oneHandMotion=null;entity.oneHandCrouch=null;entity.oneHandTrigger=null;
    entity.shotgunReload=null;entity.shotgunSupportPose=null;
    entity.pistolCrouch=null;entity.pistolCrouchHold=0;entity.pistolWeaponPose=null;entity.pistolSupportPose=null;entity.pistolBodyPose=null;entity.pistolContactPole=null;entity.pistolReloadPose=null;
    entity.pistolFits=null;entity.pistolPreviousFit=null;entity.pistolAutoFits=null;entity.pistolReloadClearance=0;
    entity.pistolSupportReachAngle=null;entity.pistolSupportShoulder=null;entity.pistolReferenceWeight=null;
    if(entity.weapon){
      entity.weapon.parent.remove(entity.weapon);
      if(entity.weapon.userData.generated)entity.weapon.traverse(o=>o.geometry?.dispose());
      entity.weapon=null;
    }
    if(entity.backpack){entity.backpack.parent.remove(entity.backpack);entity.backpack=null;}
    if(hasWeaponModel(item)) {
      const model=this.weapons.create(item);if(!model)return;
      entity.weapon=model;entity.model.getObjectByName("WristR").add(model);
    } else if(MELEE_GRIPS[item?.type]) {
      entity.weapon=createMeleeModel(item.type,entity.modelSex);
      entity.model.getObjectByName("WristR").add(entity.weapon);
    }
    if(bag) {
      const asset=this.library.get("male-Adventurer");if(!asset)return;
      const original=asset.scene.getObjectByName("Backpack");
      if(original){entity.backpack=rebindPart(original,entity.model);entity.model.getObjectByName("CharacterArmature").add(entity.backpack);}
    }
    if(entity.weapon){entity.weapon.userData.weaponId=item?.id;entity.weapon.userData.weaponType=item?.type;}
    entity.weaponKind=key;
  }

  pose(entity,pose) {
    restoreRiflePose(entity);
    restoreCharacterPose(entity);
    if (entity.appliedGaitTracks) {
      for (const { bone, original } of entity.appliedGaitTracks) bone.quaternion.copy(original);
      entity.appliedGaitTracks = null;
    }
    const clip=pose.clip;
    if(clip==='Punch_Guard')bindPunchGuard(entity);
    if(clip===PUNCH_ANIMATION.name)bindPunchAnimation(entity);
    if(clip===HAMMER_ANIMATION.name||clip==='Hammer_Idle')bindHammerAnimation(entity);
    const action=entity.actions.get(clip);
    if(entity.clip!==clip){action.reset().setEffectiveTimeScale(0).setEffectiveWeight(1).play();if(entity.current)entity.current.crossFadeTo(action,pose.blendDuration??.16,false);entity.current=action;entity.clip=clip;}
    action.time=Math.min(.999999,pose.progress)*action.getClip().duration;entity.mixer.update(pose.delta);
    applyMeleeFootwork(entity, pose.footwork);
    entity.poseProgress=pose.progress;
    for(const other of entity.actions.values())if(other!==action&&other.getEffectiveWeight()===0)other.stop();
    const grip=MELEE_GRIPS[entity.weapon?.userData.weaponType]?.[entity.modelSex];
    if(grip){
      entity.rifleRestore=new Map();
      const carry=entity.weapon.userData.weaponType==='claw_hammer'&&!clip.startsWith('Hammer_')?grip.carry:{};
      for(const [name,rotation] of Object.entries({...carry,...grip.fingers})){
        const {bone}=entity.rifleHands.get(name);
        entity.rifleRestore.set(bone,bone.quaternion.clone());
        bone.quaternion.fromArray(rotation);
      }
    }
    entity.root.rotation.y=pose.yaw;entity.root.updateMatrixWorld(true);
  }

  update(player,time){presentFreshShot(player);this.updatedPlayer=player;return this.prepare(player,time);}

  prepare(player,time,options={}) {
    const library=appliedAnimation(),revision=options.revision??library.revision;
    const weapon=activeWeapon(player);
    if(hasWeaponModel(weapon)&&!this.weapons.entry(weapon).asset)this.weapons.request(weapon);
    const resources=`${this.weapons.revision||0}:${this.library.revision||0}`;
    const key=animationInputKey(player,time,revision)+JSON.stringify([options.posture,options.preview,options.pose,options.document===null,resources]);
    const existing=this.entities.get(player);
    if(existing?.animationEvaluationKey===key){this.used.add(player);this.prepared.set(player,{entity:existing,time});return existing;}
    const pose=options.pose||this.motion.sample(player,time),entity=this.entity(player,pose.appearance);if(!entity)return false;
    this.used.add(player);this.equip(entity,player);this.pose(entity,pose);
    entity.animationDocument=options.document===undefined?library.document:options.document;
    entity.animationPreview=options.preview;
    this.controller.evaluate(entity,player,pose,options.posture);
    entity.animationEvaluationKey=key;
    entity.animationResources=resources;
    entity.animationRevision=revision;entity.animationTime=time;entity.animationStateKey=animationInputKey(player,time,revision);
    this.prepared.set(player,{entity,time});return entity;
  }

  faceShot(player){if(this.motion.faceShot(player)){const entity=this.entities.get(player);if(entity){entity.animationEvaluationKey=null;entity.animationStateKey=null;}}}

  socketEntity(player,time){
    const entity=this.entities.get(player);
    if(entity?.animationTime===time&&entity.animationResources===`${this.weapons.revision||0}:${this.library.revision||0}`&&entity.animationStateKey===animationInputKey(player,time,entity.animationRevision))return entity;
    return this.prepare(player,time);
  }

  shotMuzzle(player,time){
    const entity=this.socketEntity(player,time);if(!entity?.weapon)return null;
    if(hasWeaponModel(activeWeapon(player))){
      // Sample the currently visible grip without changing its posture or blend.
      // The following shot impulse acts on that same pose, including hip fire.
      entity.weapon.updateMatrixWorld(true);
      const point=entity.weapon.localToWorld(entity.weapon.userData.muzzle.clone());
      const direction=new Vector3(0,0,1).applyQuaternion(entity.weapon.getWorldQuaternion(new Quaternion()));
      return {x:player.x+metersToTiles(point.x),y:player.y+metersToTiles(point.z),height:point.y,direction:{x:direction.x,y:direction.z,height:direction.y}};
    }
    const direction=new Vector3(player.facingX||0,0,player.facingY??1).normalize(),points=[];
    entity.weapon.traverseVisible(mesh=>{if(!mesh.isMesh)return;mesh.skeleton?.update();const positions=mesh.geometry.attributes.position;
      for(let i=0;i<positions.count;i++)points.push(mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld));});
    if(!points.length)return null;
    const furthest=Math.max(...points.map(p=>p.dot(direction))),front=points.filter(p=>p.dot(direction)>furthest-.002);
    const point=front.reduce((sum,p)=>sum.add(p),new Vector3()).multiplyScalar(1/front.length);
    return {x:player.x+metersToTiles(point.x),y:player.y+metersToTiles(point.z),height:point.y};
  }

  ejectionSocket(player,time,cylinder=false){
    const entity=this.socketEntity(player,time),weapon=entity?.weapon;if(!weapon)return null;
    let at=weapon.userData.mechanism?.ejection;
    if(cylinder){
      const part=weapon.getObjectByName('Cylinder');if(!part)return null;
      if(!part.geometry.boundingBox)part.geometry.computeBoundingBox();
      const p=part.geometry.boundingBox.getCenter(new Vector3());p.z=part.geometry.boundingBox.min.z-.012;
      const world=part.localToWorld(p),q=part.getWorldQuaternion(new Quaternion());
      return{x:player.x+metersToTiles(world.x),y:player.y+metersToTiles(world.z),height:world.y,rotation:q.toArray(),unload:true};
    }
    if(!at){const a=weapon.userData.anchors||{};at=[.025,a.muzzle?.[1]??.07,(a.magazine?.[2]??.1)+.03];}
    const p=weapon.localToWorld(new Vector3().fromArray(at)),q=weapon.getWorldQuaternion(new Quaternion());
    return{x:player.x+metersToTiles(p.x),y:player.y+metersToTiles(p.z),height:p.y,rotation:q.toArray()};
  }

  drawShadow(ctx,player,time,point) {
    const entity=this.prepare(player,time);if(!entity)return false;
    entity.root.updateMatrixWorld(true);
    drawSoleShadows(ctx,sampleSoleContacts(entity.soles),point,entity.root.scale.y);return true;
  }

  draw(ctx,player,time,point) {
    const prepared=this.prepared.get(player);
    const entity=prepared?.time===time?prepared.entity:this.prepare(player,time);if(!entity)return false;
    this.prepared.delete(player);
    return this.pass.draw(ctx,entity.root,point,{software:true,hurt:player.hurtFlash>0});
  }

  drawCorpse(ctx,corpse,point) {
    const appearance=corpse.playerAppearance,entity=this.entity(corpse,appearance);if(!entity)return false;this.used.add(corpse);
    if(!entity.corpse){
      entity.root.position.set(0,0,0);
      this.pose(entity,{clip:"Death",progress:1,delta:1,yaw:corpse.facingYaw||0,crouched:false});
      entity.root.updateMatrixWorld(true);const bounds=new Box3();
      entity.root.traverseVisible(mesh=>{if(mesh.isMesh)bounds.union(new Box3().setFromObject(mesh,true));});
      entity.root.position.add(new Vector3(-(bounds.min.x+bounds.max.x)/2,-bounds.min.y,-(bounds.min.z+bounds.max.z)/2));
      const size=bounds.getSize(new Vector3());
      corpse.footprint={x:metersToTiles(size.x/2),y:metersToTiles(size.z/2)};
      corpse.heightMeters=size.y;
      entity.corpse=true;
    }
    return this.pass.draw(ctx,entity.root,point,{software:true});
  }

  release(entity) {
    entity.mixer.stopAllAction();entity.mixer.uncacheRoot(entity.model);
    const skeletons=new Set();entity.root.traverse(o=>{if(o.isSkinnedMesh)skeletons.add(o.skeleton);});for(const skeleton of skeletons)skeleton.dispose();
    if(entity.weapon?.userData.generated)entity.weapon.traverse(o=>o.geometry?.dispose());
    disposeClothing(entity.root);
  }
  endFrame(){for(const [player,entity] of this.entities)if(!this.used.has(player)){this.release(entity);this.entities.delete(player);}}
}
