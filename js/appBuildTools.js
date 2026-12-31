import {
  GRID_SIZE,
  LEVEL_H,
  WATER_Y,
  DIR_W,
  DIR_E,
  TOOLS,
  PALETTES,
} from './constants.js';
import {
  gridToWorld,
  worldToGrid,
  isSwitchTile,
  maskToDirs,
  isInsideBottle,
  BOTTLE_RADIUS,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import { syncTopBannerBodyClass } from './uxHelpers.js';
import { planThemedTown } from './townGrower.js';
import { isToolAllowedInEdition } from './editionConfig.js';
import {
  NATURE_VARIANTS,
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
} from './guidance.js';
import { findNearestSeaWorldPos } from './sceneEffects.js';

export function installAppBuildToolsMethods(proto) {
  Object.assign(proto, {
    refreshToolLockUi(newlyUnlocked = []) {
      const newSet = new Set(Array.isArray(newlyUnlocked) ? newlyUnlocked : []);
      document.querySelectorAll('#tool-list .tool-btn').forEach(btn => {
        const toolId = btn.dataset.tool;
        const toolDef = TOOLS.find(t => t.id === toolId);
        if (!toolDef) return;
        const unlocked = isToolUnlocked(toolId, this.state);
        btn.classList.toggle('locked', !unlocked);
        btn.setAttribute('aria-disabled', String(!unlocked));
        const lockBadge = btn.querySelector('.tool-lock-badge');
        if (lockBadge) {
          lockBadge.classList.toggle('hidden', unlocked);
        }
        btn.title = unlocked
          ? `${toolDef.name} (${toolDef.key})`
          : `${toolDef.name} (${toolDef.key}) · 🔒 ${getUnlockHintText(toolId)}`;
        if (unlocked && newSet.has(toolId)) {
          btn.classList.remove('just-unlocked');
          void btn.offsetWidth;
          btn.classList.add('just-unlocked');
          const oldTimer = this._justUnlockedTimers.get(toolId);
          if (oldTimer) clearTimeout(oldTimer);
          this._justUnlockedTimers.set(toolId, setTimeout(() => {
            btn.classList.remove('just-unlocked');
            this._justUnlockedTimers.delete(toolId);
          }, 3800));
        }
      });
    },

    renderColorPaletteBar() {
      const pBar = document.getElementById('palette-bar');
      if (!pBar) return;
      pBar.innerHTML = '';
      for (const p of PALETTES) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'color-dot' + (p.id === this.currentColor ? ' active' : '');
        dot.style.background = p.hex;
        dot.title = p.name;
        dot.dataset.color = p.id;
        dot.addEventListener('click', () => this.selectColor(p.id));
        pBar.appendChild(dot);
      }
    },

    renderNatureVariantBar() {
      const pBar = document.getElementById('palette-bar');
      if (!pBar) return;
      pBar.innerHTML = '';
      for (const v of NATURE_VARIANTS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nature-chip' + (v.id === this.currentNatureVariant ? ' active' : '');
        btn.dataset.variant = v.id;
        btn.textContent = `${v.icon} ${v.label}`;
        btn.addEventListener('click', () => {
          this.currentNatureVariant = v.id;
          pBar.querySelectorAll('.nature-chip').forEach(el => {
            el.classList.toggle('active', el.dataset.variant === v.id);
          });
        });
        pBar.appendChild(btn);
      }
    },

    selectColor(colorId) {
      this.currentColor = colorId;
      document.querySelectorAll('#palette-bar .color-dot').forEach(el => {
        el.classList.toggle('active', el.dataset.color === colorId);
      });
    },

    showGuideHints(cells, tipText = '', targetWishId = null, targetItemIdx = null) {
      this.clearGuideHints();
      const list = Array.isArray(cells) ? cells.slice(0, this.guideRingPool.length) : [];
      for (let i = 0; i < list.length; i++) {
        const cell = list[i];
        const ring = this.guideRingPool[i];
        if (!ring || !cell || !this.state?.inBounds(cell.gx, cell.gz)) continue;
        const tile = this.state.getTile(cell.gx, cell.gz);
        const { wx, wz } = gridToWorld(cell.gx, cell.gz);
        let baseY = !tile || tile.level <= 0 ? WATER_Y : tile.level * LEVEL_H;
        if (tile?.building?.type === 'house' && (tile.building.floors || 1) === 1) {
          baseY += 0.06;
        }
        ring.position.set(wx, baseY + 0.04, wz);
        ring.scale.set(1, 1, 1);
        ring.visible = true;
      }
      this.guideHintActive = list.length > 0;
      this.guideHintExpireTimer = this.guideHintActive ? 12.0 : 0;
      this.guideHintTarget = (this.guideHintActive && targetWishId)
        ? { wishId: targetWishId, itemIdx: targetItemIdx }
        : null;
      const tipEl = document.getElementById('tool-tip');
      if (tipEl && tipText) {
        tipEl.textContent = tipText;
      }
    },

    _getDefaultToolTip(toolId) {
      if (toolId === 'interact') {
        return '拖动旋转 · 双指/Space 平移 · 点击互动 · 选工具点击建造';
      }
      if (toolId === 'nature') {
        return '选择上方款式条种植樱花、红枫、海松或野花';
      }
      const toolDef = TOOLS.find(t => t.id === toolId) || TOOLS[0];
      return toolDef.tip;
    },

    clearGuideHints() {
      const wasActive = this.guideHintActive;
      this.guideHintActive = false;
      this.guideHintExpireTimer = 0;
      this.guideHintTarget = null;
      if (Array.isArray(this.guideRingPool)) {
        for (const ring of this.guideRingPool) {
          ring.visible = false;
        }
      }
      if (wasActive && this.currentTool !== 'interact') {
        const tipEl = document.getElementById('tool-tip');
        const toolDef = TOOLS.find(t => t.id === this.currentTool);
        if (tipEl && toolDef) {
          tipEl.textContent = this._getDefaultToolTip(this.currentTool);
        }
      }
    },

    dropTool() {
      const wasHoldingTool = this.currentTool !== 'interact';
      this.lastPaintCell = null;
      this.strokeHistoryPushed = false;
      this._tapCandidate = null;
      this._cancelHoldDemolish();
      this.clearGuideHints?.();
      if (wasHoldingTool) {
        this.selectTool('interact');
      } else {
        document.body.classList.remove('tool-held');
        document.getElementById('btn-drop-tool')?.classList.add('hidden');
        this.refreshInteractControls();
      }
      if (wasHoldingTool && this.onboarding?.active) {
        this.onboarding.droppedOnce = true;
        if (this.onboarding.step === 'build_hints') {
          if (this.onboarding.buildCount >= 3) {
            this.finishOnboarding();
          } else {
            this._setOnboardingToast('🚃 放下工具后可点电车互动，再铺几段铁轨即完成引导');
          }
        }
      }
    },

    selectTool(toolId, opts = {}) {
      if (this.possessedVillager && toolId !== 'interact') {
        return false;
      }
      if (toolId !== 'interact') {
        this.hideVillagerPossessBubble();
      }
      if (toolId !== 'interact' && !isToolUnlocked(toolId, this.state)) {
        this.showToast('🔒', getUnlockHintText(toolId) || '暂未解锁该工具');
        return false;
      }
      const toggleSame = opts?.toggleSame !== false;
      if (toggleSame && toolId !== 'interact' && toolId === this.currentTool) {
        this.dropTool();
        return true;
      }
      if (!opts?.keepHints) {
        this.clearGuideHints?.();
      }
      this._tapCandidate = null;
      this._cancelHoldDemolish();
      if (toolId === 'nature' && opts?.variant && NATURE_VARIANTS.some(v => v.id === opts.variant)) {
        this.currentNatureVariant = opts.variant;
      }
      this.currentTool = toolId;
      const held = toolId !== 'interact';
      const toolDef = TOOLS.find(t => t.id === toolId) || TOOLS[0];
      document.body.classList.toggle('tool-held', held);
      document.getElementById('btn-drop-tool')?.classList.toggle('hidden', !held);
      document.querySelectorAll('#tool-list .tool-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tool === toolId);
      });
      const pBar = document.getElementById('palette-bar');
      if (pBar) {
        if (toolId === 'nature') {
          this.renderNatureVariantBar();
          pBar.classList.remove('hidden');
        } else if (toolDef.hasColor) {
          this.renderColorPaletteBar();
          pBar.classList.remove('hidden');
        } else {
          pBar.classList.add('hidden');
        }
      }
      const tipEl = document.getElementById('tool-tip');
      if (tipEl) {
        tipEl.textContent = this._getDefaultToolTip(toolId);
      }
      if (!held) {
        this.clearGuideHints?.();
      }

      this.refreshInteractControls();
      return true;
    },

    closeAllPopovers(exceptId = null) {
      const pairs = [
        ['atmo-popover', 'btn-atmo'],
        ['settings-popover', 'btn-settings'],
        ['train-panel', 'btn-train-chip'],
      ];
      for (const [popId, btnId] of pairs) {
        if (popId === exceptId) continue;
        document.getElementById(popId)?.classList.add('hidden');
        document.getElementById(btnId)?.classList.remove('active');
      }
    },

    openTrainPanel(show) {
      const panel = document.getElementById('train-panel');
      const chip = document.getElementById('btn-train-chip');
      if (!panel) return;
      const next = typeof show === 'boolean' ? show : panel.classList.contains('hidden');
      if (next) {
        this.closeAllPopovers('train-panel');
        panel.classList.remove('hidden');
        chip?.classList.add('active');
      } else {
        panel.classList.add('hidden');
        chip?.classList.remove('active');
      }
    },

    handleToyInteraction(ud, point) {
      const t = ud.interactType;
      if (t === 'train') {
        this.trainSys.bounceTrain(ud.trainId);
        const tr = this.trainSys.trains[ud.trainId];
        this.audio.playHorn(Boolean(tr?.skin?.isSteam));
        this.showToast('🚃', `${tr?.skin?.name || '小电车'}鸣笛出发！`);
        if (!this.onboarding?.active) {
          this._openedTrainFromCanvas = true;
          if (this._openedTrainTimer) clearTimeout(this._openedTrainTimer);
          this._openedTrainTimer = setTimeout(() => {
            this._openedTrainFromCanvas = false;
            this._openedTrainTimer = 0;
          }, 200);
          this.openTrainPanel(true);
        }
      } else if (t === 'switch') {
        const tile = this.state.getTile(ud.gx, ud.gz);
        if (tile && isSwitchTile(tile)) {
          tile.switchIdx = (tile.switchIdx + 1) % Math.max(1, maskToDirs(tile.trackMask).length - 1);
          this.rebuildAffectedRegion([[ud.gx, ud.gz]], [[ud.gx, ud.gz]]);
          this.audio.playSwitchClick();
          this.scheduleAutoSave();
          this.showToast('🔀', '咔哒！道岔已切换方向');
        }
      } else if (t === 'sakura') {
        const tr = this.dynamicRefs.trees.find(item => item.gx === ud.gx && item.gz === ud.gz);
        if (tr) tr.shakeTimer = 0.5;
        this.atmosphere.burstPetals(point.x, point.y + 0.15, point.z, 18);
        this.audio.playBuildPop('build');
      } else if (t === 'cat') {
        const cat = this.dynamicRefs.cats.find(c => c.gx === ud.gx && c.gz === ud.gz);
        if (cat) cat.bounceTimer = 0.4;
        this.audio.playMeow();
        this.showToast('🐈', '屋顶小橘猫：喵呜～');
      } else if (t === 'onsen') {
        for (let i = 0; i < 6; i++) {
          this.atmosphere.spawnSteam(point.x, point.y + 0.1, point.z, 1.35);
        }
        this.audio.playBuildPop('build');
        this.showToast('♨️', '露天汤泉飘起了暖雾～');
      } else if (t === 'crossing') {
        this.audio.playCrossingBell();
      } else if (t === 'traveler') {
        if (ud.wishId) {
          this.openTravelerModal(ud.wishId);
        }
      } else if (t === 'festival_stall') {
        this.trainSys?.summonNearestFestivalVillagerToStall?.(ud.gx, ud.gz, this.state);
        this.audio.playBuildPop('build');
        this.showToast('🏮', '摊位飘香，游客凑过来逛啦！');
      } else if (t === 'harbor_market') {
        this.trainSys?.summonNearestVillagerToCell?.(ud.gx, ud.gz, this.state, ['🐟', '⚓', '🌊']);
        this.sceneEffects?.scatterHarborGulls?.(point.x, point.z, this.audio);
        this.audio.playBuildPop('build');
        this.showToast('🐟', '渔港早市热闹起来，海鸥扑棱棱飞起！');
      } else if (t === 'snow_onsen') {
        this.sceneEffects?.burstOnsenSteam?.(point.x, point.y + 0.12, point.z, 14);
        this.atmosphere.spawnSteam(point.x, point.y + 0.1, point.z, 1.35);
        this.trainSys?.summonNearestVillagerToCell?.(ud.gx, ud.gz, this.state, ['♨️', '❄️', '🍵']);
        this.audio.playWaterDrop(0.85);
        this.showToast('♨️', '温热汤烟袅袅升起，游客围向汤池～');
      } else if (t === 'starlight_cape') {
        const timeMode = this.atmosphere?.timeMode || 'day';
        const bursted = this.sceneEffects?.burstCapeFireflies?.(point.x, point.y + 0.12, point.z, this.audio, timeMode);
        if (bursted) {
          this.showToast('✨', '海岬萤火随风旋舞起来～');
        } else {
          this.audio.playBuildPop('build');
          this.showToast('✨', '黄昏或夜晚再来海岬，就能唤醒萤火与星芒哦');
        }
      } else if (t === 'sakura_approach') {
        this.sceneEffects?.burstApproachPetals?.(point.x, point.y + 0.3, point.z);
        this.audio.playBuildPop('build');
        this.showToast('🌸', '一阵微风拂过落樱参道～');
      } else if (t === 'villager') {
        if (ud.villager && !this.possessedVillager) {
          this.showVillagerPossessBubble(ud.villager);
        }
      }
    },

    _launchManualFireworkAtPointer(e, hitPoint = null) {
      const timeMode = this.atmosphere?.timeMode || 'day';
      if ((this.activeScenes?.get('summer_festival')?.length || 0) === 0) return false;
      if (timeMode !== 'sunset' && timeMode !== 'night') return false;

      let wx = null;
      let wz = null;
      if (hitPoint) {
        const { gx, gz } = worldToGrid(hitPoint.x, hitPoint.z);
        const tile = isInsideBottle(gx, gz) ? this.state.getTile(gx, gz) : null;
        if (tile && tile.level === 0) {
          wx = hitPoint.x;
          wz = hitPoint.z;
        } else {
          const sea = findNearestSeaWorldPos(this.state, null, { wx: hitPoint.x, wz: hitPoint.z });
          wx = sea.wx;
          wz = sea.wz;
        }
      } else {
        this.updatePointerNDC(e);
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        const ray = this.raycaster.ray;
        let tx = 0;
        let tz = 0;
        if (ray.direction.y < -0.02) {
          const t = (WATER_Y - ray.origin.y) / ray.direction.y;
          tx = ray.origin.x + ray.direction.x * t;
          tz = ray.origin.z + ray.direction.z * t;
        } else {
          const hLen = Math.hypot(ray.direction.x, ray.direction.z);
          if (hLen > 1e-4) {
            tx = ray.origin.x + (ray.direction.x / hLen) * 6.0;
            tz = ray.origin.z + (ray.direction.z / hLen) * 6.0;
          }
        }
        const r = Math.hypot(tx, tz);
        const maxR = Math.max(1, BOTTLE_RADIUS - 0.7);
        if (r > maxR) {
          tx = (tx / r) * maxR;
          tz = (tz / r) * maxR;
        }
        const sea = findNearestSeaWorldPos(this.state, null, { wx: tx, wz: tz });
        wx = sea.wx;
        wz = sea.wz;
      }
      return Boolean(
        this.sceneEffects?.launchManualFirework?.(wx, wz, timeMode, this.audio, performance.now() / 1000)
      );
    },

    /**
     * 拖拽画线时自动对快速跨格做曼哈顿一步步插值，确保铁轨/道路连贯不断裂
     */
    applyToolStrokeTo(gx, gz) {
      if (!this.lastPaintCell) {
        this.applyToolAtCell(gx, gz, this.drawModeAction, true);
        return;
      }
      let cx = this.lastPaintCell.gx;
      let cz = this.lastPaintCell.gz;
      if (cx === gx && cz === gz) return;

      // 只允许 drag-paint 的工具：terrain, track, road, nature, erase
      const dragAllowed = ['terrain', 'track', 'road', 'nature', 'erase'].includes(this.currentTool);
      if (!dragAllowed) return;

      let steps = 0;
      while ((cx !== gx || cz !== gz) && steps < 20) {
        steps++;
        if (Math.abs(gx - cx) >= Math.abs(gz - cz)) {
          cx += Math.sign(gx - cx);
        } else {
          cz += Math.sign(gz - cz);
        }
        this.applyToolAtCell(cx, cz, this.drawModeAction, false);
      }
    },

    ensureStrokeHistory() {
      if (!this.strokeHistoryPushed) {
        this.state.pushHistory();
        this.strokeHistoryPushed = true;
      }
    },

    applyToolAtCell(gx, gz, mode, isSingleClick) {
      if (this.isInteractEffective() || this.possessedVillager) return;
      if (this.growJob) this.finishGrowThemedTown(false);
      if (!isInsideBottle(gx, gz)) return;
      const tile = this.state.getTile(gx, gz);
      if (!tile) return;
      const prevLevel = tile.level;

      const prevCell = this.lastPaintCell;
      const isSameCell = prevCell && prevCell.gx === gx && prevCell.gz === gz;
      if (!isSingleClick && isSameCell) return;

      const touched = [];
      const animCells = [];
      let changed = false;
      let soundKind = 'build';

      // 右键或橡皮擦模式（自上而下逐层拆除：建筑 -> 植物 -> 小路 -> 铁轨 -> 地形）
      if (mode === 'erase' || this.currentTool === 'erase') {
        soundKind = 'erase';
        if (tile.building) {
          this.ensureStrokeHistory();
          tile.building = null;
          changed = true;
        } else if (tile.nature) {
          this.ensureStrokeHistory();
          tile.nature = null;
          changed = true;
        } else if (tile.road) {
          this.ensureStrokeHistory();
          tile.road = false;
          changed = true;
        } else if (tile.trackMask > 0) {
          this.ensureStrokeHistory();
          touched.push(...this.state.removeTrackAt(gx, gz));
          // 保护东西两处穿球入口门环自身向外连接位
          if (gx === PORTAL_WEST.gx && gz === PORTAL_WEST.gz) tile.trackMask |= DIR_W;
          if (gx === PORTAL_EAST.gx && gz === PORTAL_EAST.gz) tile.trackMask |= DIR_E;
          changed = true;
        } else if (tile.level > 0 && (mode === 'erase' || this.currentTool === 'terrain' || this.currentTool === 'erase')) {
          this.ensureStrokeHistory();
          tile.level--;
          if (tile.level === 0) {
            tile.building = null;
            tile.nature = null;
          } else if (tile.level < 2 && tile.trackMask > 0) {
            tile.nature = null;
            if (tile.building && tile.building.type !== 'station') {
              tile.building = null;
            }
          }
          changed = true;
        }
        if (changed) {
          touched.push([gx, gz]);
          animCells.push([gx, gz]);
        }
      } else if (this.currentTool === 'terrain') {
        this.ensureStrokeHistory();
        if (isSingleClick) {
          // 点击：在 0->1->2->3 间抬升；若已到 3 顶部且再点击则保持或需右键降
          if (tile.level < 3) {
            tile.level++;
            changed = true;
          }
        } else {
          // 拖拽默认把海面抬成海岛平地，防止误拖拽全飙到 3 级山峰
          if (tile.level === 0) {
            tile.level = 1;
            changed = true;
          }
        }
        if (changed) {
          touched.push([gx, gz]);
          animCells.push([gx, gz]);
        }
      } else if (this.currentTool === 'track') {
        if (prevCell && Math.abs(prevCell.gx - gx) + Math.abs(prevCell.gz - gz) === 1) {
          this.ensureStrokeHistory();
          if (this.state.connectTrack(prevCell.gx, prevCell.gz, gx, gz)) {
            touched.push([prevCell.gx, prevCell.gz], [gx, gz]);
            animCells.push([gx, gz]);
            changed = true;
          }
        } else if (isSingleClick) {
          this.ensureStrokeHistory();
          const res = this.state.placeTrackAuto(gx, gz);
          if (res.length > 0) {
            touched.push(...res);
            animCells.push([gx, gz]);
            changed = true;
          }
        }
      } else if (this.currentTool === 'road') {
        if (!tile.road) {
          this.ensureStrokeHistory();
          tile.road = true;
          if (tile.building) tile.building = null;
          if (tile.nature) tile.nature = null;
          touched.push([gx, gz]);
          animCells.push([gx, gz]);
          changed = true;
        }
      } else if (['station', 'house', 'onsen', 'shrine', 'lighthouse'].includes(this.currentTool)) {
        this.ensureStrokeHistory();
        // 若在海面直接点击放建筑，温柔自动帮他先浮出一块岛屿地面！零挫败！
        if (tile.level === 0) tile.level = 1;
        tile.nature = null;
        // Lv.2+ 山体支持在隧道上方立体叠建（车站需建在轨面旁，其余建筑直接叠建山顶）
        if (tile.trackMask > 0 && (this.currentTool === 'station' || tile.level < 2)) {
          touched.push(...this.state.removeTrackAt(gx, gz));
        }
        tile.road = false;

        if (this.currentTool === 'house' && tile.building?.type === 'house') {
          // 再次点击町屋：叠高 2 层 ↔ 变1层 & 切小店样式！
          if ((tile.building.floors || 1) === 1) {
            tile.building.floors = 2;
          } else {
            tile.building.floors = 1;
            tile.building.variant = (tile.building.variant + 1) % 3;
          }
          tile.building.color = this.currentColor;
        } else {
          tile.building = {
            type: this.currentTool,
            color: this.currentColor,
            floors: 1,
            variant: (gx + gz) % 3,
          };
        }
        touched.push([gx, gz]);
        animCells.push([gx, gz]);
        changed = true;
      } else if (this.currentTool === 'nature') {
        const variant = this.currentNatureVariant || 'sakura';
        const canShareTunnel = tile.level >= 2 || tile.trackMask === 0;
        const alreadySame =
          tile.level >= 1 &&
          !tile.building &&
          !tile.road &&
          canShareTunnel &&
          tile.nature?.type === variant;
        if (!alreadySame) {
          this.ensureStrokeHistory();
          if (tile.level === 0) tile.level = 1;
          if (tile.trackMask > 0 && tile.level < 2) {
            touched.push(...this.state.removeTrackAt(gx, gz));
          }
          tile.building = null;
          tile.road = false;
          tile.nature = { type: variant, seed: gx * 37 + gz * 19 };
          touched.push([gx, gz]);
          animCells.push([gx, gz]);
          changed = true;
        }
      }

      this.lastPaintCell = { gx, gz };

      if (changed) {
        this._lastBuildCell = { gx, gz };
        const { wx, wz } = gridToWorld(gx, gz);
        const topY = tile.level === 0 ? WATER_Y : tile.level * LEVEL_H;
        this.atmosphere.burstDust(wx, topY, wz);
        if (prevLevel === 0 || tile.level === 0) {
          this.waterSys?.addDropWorld(wx, wz, 0.036, 0.22);
        }
        this.audio.playBuildPop(soundKind);
        const sceneDiff = this.refreshActiveScenes(false, true, true);
        const mergedCoords = sceneDiff?.dirtyCells?.length
          ? [...touched, ...sceneDiff.dirtyCells]
          : touched;
        this.rebuildAffectedRegion(mergedCoords, animCells);
        this.trainSys.revalidateAllTrains(this.state);
        this._rebuildCrittersSafely();
        this.syncDiscoveryAndWishes(false);
        if (this.onboarding?.active && mode !== 'erase' && this.currentTool !== 'erase') {
          this.advanceOnboardingOnBuild(gx, gz);
        }
        this.scheduleAutoSave();
      }
    },

    performUndo() {
      if (this.possessedVillager) return;
      if (this.state.undo()) {
        this._lastBuildCell = null;
        this.refreshActiveScenes(false, true, true);
        this.rebuildAllTiles();
        this.trainSys.revalidateAllTrains(this.state);
        this._rebuildCrittersSafely();
        this.syncDiscoveryAndWishes(true);
        this.audio.playBuildPop('erase');
        this.scheduleAutoSave();
        this.showToast('↩️', '已撤销上一步搭建');
      }
    },

    performRedo() {
      if (this.possessedVillager) return;
      if (this.state.redo()) {
        this._lastBuildCell = null;
        this.refreshActiveScenes(false, true, true);
        this.rebuildAllTiles();
        this.trainSys.revalidateAllTrains(this.state);
        this._rebuildCrittersSafely();
        this.syncDiscoveryAndWishes(true);
        this.audio.playBuildPop('build');
        this.scheduleAutoSave();
        this.showToast('↪️', '已重做搭建');
      }
    },

    _rebuildCrittersSafely() {
      if (this.possessedVillager) {
        this.exitPossessionMode('布局变化，已回到俯瞰视角');
      }
      this.hideVillagerPossessBubble();
      this.trainSys.rebuildCritters(this.state, this.sceneContext || null);
    },

    triggerHorn() {
      const tr = this.trainSys.getActiveTrain();
      if (tr) {
        tr.bounceTimer = 0.3;
        this.audio.playHorn(Boolean(tr.skin?.isSteam));
        this.trainSys.triggerHornWave(tr, this.state, this.dynamicRefs, this.elapsedTime, {
          timeMode: this.atmosphere?.timeMode || 'day',
          weatherMode: this.atmosphere?.weatherMode || 'clear',
          activeScenes: this.activeScenes || [],
          onSakuraPetalBurst: (wx, wy, wz, cnt) => this.atmosphere?.burstPetals?.(wx, wy, wz, cnt),
          onVillagerEmote: (wx, wy, wz, emoji) => this.showVillagerEmote(wx, wy, wz, emoji),
          onFestivalFirework: (wx, wz) => this.sceneEffects?.launchManualFirework?.(wx, wz, this.atmosphere?.timeMode || 'day', this.audio),
          onCapeFireflies: (wx, wy, wz) => this.sceneEffects?.burstCapeFireflies?.(wx, wy, wz, this.audio, this.atmosphere?.timeMode || 'day'),
          onOnsenBurst: (wx, wy, wz, cnt) => this.sceneEffects?.burstOnsenSteam?.(wx, wy, wz, cnt),
          onWaterSplash: (wx, wz, r, s) => this.waterSys?.addDropWorld?.(wx, wz, r, s),
        });
      } else {
        this.audio.playHorn(false);
      }
    },

    startGrowThemedTown(themeId) {
      if (this.possessedVillager) this.exitPossessionMode('布局变化，已回到俯瞰视角');
      if (this.growJob) this.finishGrowThemedTown(false);
      this._lastBuildCell = null;
      document.getElementById('modal-world')?.classList.add('hidden');
      const plan = planThemedTown(themeId);
      this.state.pushHistory();

      // 先重置瓶内格为澄澈海面，随后逐批演出性格化小镇生长
      for (let gz = 0; gz < GRID_SIZE; gz++) {
        for (let gx = 0; gx < GRID_SIZE; gx++) {
          if (!isInsideBottle(gx, gz)) continue;
          const t = this.state.getTile(gx, gz);
          t.level = 0;
          t.trackMask = 0;
          t.switchIdx = 0;
          t.road = false;
          t.building = null;
          t.nature = null;
        }
      }
      this.state.presetName = plan.character.id;
      this.setTimeMode(plan.character.timeMode || 'day', false);
      this.setWeatherMode(plan.character.weatherMode || 'sakura', false);
      this.refreshActiveScenes(true, true, true);
      this.rebuildAllTiles();

      this.growJob = { plan, cursor: 0, total: plan.steps.length, batchTick: 0 };
      this.growStepTimer = 0;
      document.getElementById('grow-banner')?.classList.remove('hidden');
      syncTopBannerBodyClass();
      const txtEl = document.getElementById('grow-banner-text');
      if (txtEl) txtEl.textContent = `🌱 正在生长「${plan.character.name}」… 0%`;
      this.showToast(plan.character.icon, `开始按「${plan.character.name}」脉络延时生长小镇`);
    },

    _applyGrowPatch(cur, patch) {
      if (!cur || !patch) return;
      if (patch.level !== undefined) cur.level = patch.level;
      if (patch.trackMask !== undefined) cur.trackMask = patch.trackMask;
      if (patch.switchIdx !== undefined) cur.switchIdx = patch.switchIdx;
      if (patch.road !== undefined) cur.road = patch.road;
      if (patch.building !== undefined) {
        if (patch.building && !isToolAllowedInEdition(patch.building.type)) {
          cur.building = null;
        } else {
          cur.building = patch.building ? { ...patch.building } : null;
        }
      }
      if (patch.nature !== undefined) cur.nature = patch.nature ? { ...patch.nature } : null;
    },

    updateGrowPlayback(dt) {
      if (!this.growJob) return;
      this.growStepTimer += dt;
      if (this.growStepTimer < 0.065) return;
      this.growStepTimer = 0;

      const { plan } = this.growJob;
      const touched = [];
      const animCells = [];
      let lastPos = null;
      for (let i = 0; i < 6 && this.growJob.cursor < plan.steps.length; i++) {
        const step = plan.steps[this.growJob.cursor++];
        const cur = this.state.getTile(step.gx, step.gz);
        if (cur) {
          this._applyGrowPatch(cur, step.patch);
          touched.push([step.gx, step.gz]);
          animCells.push([step.gx, step.gz]);
          lastPos = { gx: step.gx, gz: step.gz, level: cur.level };
        }
      }

      if (touched.length > 0) {
        this.rebuildAffectedRegion(touched, animCells, true);
        this.growJob.batchTick++;
        if (lastPos) {
          const { wx, wz } = gridToWorld(lastPos.gx, lastPos.gz);
          const topY = lastPos.level === 0 ? WATER_Y : lastPos.level * LEVEL_H;
          this.atmosphere.burstDust(wx, topY, wz);
        }
        if (this.growJob.batchTick % 2 === 1) {
          this.audio.playBuildPop('build');
        }
      }

      const pct = Math.min(100, Math.round((this.growJob.cursor / Math.max(1, this.growJob.total)) * 100));
      const txtEl = document.getElementById('grow-banner-text');
      if (txtEl) txtEl.textContent = `🌱 正在生长「${plan.character.name}」… ${pct}%`;

      if (this.growJob.cursor >= plan.steps.length) {
        this.finishGrowThemedTown(true);
      }
    },

    finishGrowThemedTown(showToast = true) {
      if (!this.growJob) return;
      const { plan } = this.growJob;
      while (this.growJob.cursor < plan.steps.length) {
        const step = plan.steps[this.growJob.cursor++];
        const cur = this.state.getTile(step.gx, step.gz);
        if (cur) {
          this._applyGrowPatch(cur, step.patch);
        }
      }
      this.growJob = null;
      document.getElementById('grow-banner')?.classList.add('hidden');
      syncTopBannerBodyClass();
      this.refreshActiveScenes(!showToast, true, true);
      this.rebuildAllTiles();
      this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
      this.trainSys.revalidateAllTrains(this.state);
      this._rebuildCrittersSafely();
      const newly = syncUnlockedTools(this.state, { includeTiles: false });
      this.refreshToolLockUi(newly);
      this._lastBuildCell = null;
      this.syncDiscoveryAndWishes(false, { instantTravelers: true, resetTravelers: true });
      this.clearGuideHints();
      this.scheduleAutoSave();
      if (showToast) {
        this.audio.playDiscoveryChime();
        this.showToast('✨', `「${plan.character.name}」已落成！`);
      }
    },
  });
}
